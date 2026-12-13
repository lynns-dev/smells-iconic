// Send a notice for an already-saved label, never from a cron or on deploy.
import { createHash } from 'node:crypto';
import { dateKeysForRange, getOrders } from './analyticsStore.js';
import { sendOrderShippedEmail } from './orderShippedEmail.js';
import { emailLogEntry, orderEmailLog } from './emailLog.js';
import { withTrackingLock } from './stripeTracking.js';

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const safeTracking = /^[a-z0-9][a-z0-9 -]{0,79}$/i;
const noticeTTL = 60 * 24 * 60 * 60;
const issue = (status, message) => Object.assign(new Error(message), { status });

async function redis(command) {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) throw issue(503, 'Tracking email storage is unavailable.');
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command), signal: AbortSignal.timeout(8000),
  });
  const data = await response.json();
  if (!response.ok || data.error) throw issue(503, 'Tracking email storage is unavailable.');
  return data.result;
}

// Append to the current ledger atomically; an unrelated order update in
// this date bucket must not be overwritten by an earlier ledger snapshot.
const appendNotice = `
local raw = redis.call('GET', KEYS[1])
if not raw then return nil end
local orders = cjson.decode(raw)
local entry = cjson.decode(ARGV[4])
for _,o in ipairs(orders) do
  if o.id == ARGV[1] and o.trackingNumber == ARGV[2] and o.email == ARGV[3] then
    local log = o.emailLog
    if type(log) ~= 'table' then log = {} end
    for _,e in ipairs(log) do
      if e.type == 'order_shipped' and e.ok and (e.trackingNumber == entry.trackingNumber or not e.trackingNumber) then
        return cjson.encode(o)
      end
    end
    log[#log+1] = entry
    o.emailLog = log
    redis.call('SET', KEYS[1], cjson.encode(orders), 'KEEPTTL')
    return cjson.encode(o)
  end
end
return nil`;

function decode(raw) { return typeof raw === 'string' ? JSON.parse(raw) : raw; }

export async function sendSavedTracking({ orderId, orderDay, trackingNumber }, deps = {}) {
  const kv = deps.redis || redis;
  const lock = deps.lock || withTrackingLock;
  const ordersFor = deps.ordersFor || getOrders;
  const dateKeys = deps.dateKeys || dateKeysForRange;
  const mail = deps.mail || sendOrderShippedEmail;
  if (typeof orderId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(orderId) ||
      typeof orderDay !== 'string' || !dateKeys('45d').includes(orderDay) ||
      typeof trackingNumber !== 'string' || !safeTracking.test(trackingNumber.trim())) {
    throw issue(400, 'Select an order with a saved tracking number.');
  }

  return lock(orderId, async () => {
    const order = (await ordersFor(orderDay)).find(o => o.id === orderId);
    if (!order) throw issue(404, 'Order not found.');
    if ((order.status && order.status !== 'paid') || order.refundedAt || order.cancelledAt || order.canceledAt) {
      throw issue(409, 'Tracking email is only available for active, paid orders.');
    }
    if (!order.shippedAt || order.trackingNumber !== trackingNumber.trim()) {
      throw issue(409, 'The saved tracking changed. Refresh the order before sending.');
    }
    if (typeof order.email !== 'string' || order.email.length > 254 || !EMAIL.test(order.email)) {
      throw issue(409, 'This order does not have a valid checkout email.');
    }
    const already = orderEmailLog(order).some(e => e.type === 'order_shipped' && e.ok &&
      (!e.trackingNumber || e.trackingNumber === order.trackingNumber));
    if (already) return { order, alreadySent: true };

    const hash = createHash('sha256').update(JSON.stringify([order.id, order.trackingNumber.toUpperCase().replace(/[ -]/g, '')])).digest('hex');
    const key = `order:tracking-email:v1:${hash}`;
    let entry = decode(await kv(['GET', key]));
    const previouslySent = Boolean(entry?.ok);
    if (entry && !entry.ok) throw issue(409, 'A previous email attempt is unconfirmed. Check email delivery before trying again.');
    if (!entry) {
      // An older notice may have been sent from the support Inbox instead.
      // Recognize only a recorded outbound reply to this exact checkout email
      // containing this exact tracking code, never a customer inbound message.
      const inbox = decode(await kv(['GET', 'inbox'])) || [];
      const mailKey = order.email.toLowerCase();
      const escaped = order.trackingNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const trackingInReply = new RegExp(`(?:^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`, 'i');
      const pastReply = inbox.filter(i => i.email?.trim().toLowerCase() === mailKey)
        .flatMap(i => Array.isArray(i.replies) ? i.replies : [])
        .find(r => typeof r.text === 'string' && trackingInReply.test(r.text));
      if (pastReply) {
        const notice = { ...emailLogEntry('order_shipped', order.email, { ok: true, id: pastReply.emailId }), trackingNumber: order.trackingNumber, at: pastReply.at, source: 'inbox' };
        const logged = decode(await kv(['EVAL', appendNotice, 1, `orders:${orderDay}`, order.id, order.trackingNumber, order.email, JSON.stringify(notice)]));
        return { order: logged || order, alreadySent: true };
      }
      if (await kv(['SET', key, '{"pending":true}', 'NX', 'EX', noticeTTL]) !== 'OK') {
        throw issue(409, 'A tracking email has already been requested. Refresh this order.');
      }
      const result = await mail({ order, carrier: order.carrier, trackingNumber: order.trackingNumber, idempotencyKey: `tracking/${hash}` });
      if (!result.ok) {
        // Only release when the provider definitively rejected the request.
        // Never retry a timeout/unknown result under a fresh key.
        if (result.notAccepted) await kv(['DEL', key]);
        throw issue(result.notAccepted ? 502 : 503, result.error || 'The tracking email could not be confirmed.');
      }
      entry = { ...emailLogEntry('order_shipped', order.email, result), trackingNumber: order.trackingNumber };
      await kv(['SET', key, JSON.stringify(entry), 'EX', noticeTTL]);
    }
    const updated = decode(await kv(['EVAL', appendNotice, 1, `orders:${orderDay}`, order.id, order.trackingNumber, order.email, JSON.stringify(entry)]));
    // The durable notice prevents a repeat even if the order changed after the send.
    return { order: updated || { ...order, emailLog: [...orderEmailLog(order), entry] }, alreadySent: previouslySent };
  });
}
