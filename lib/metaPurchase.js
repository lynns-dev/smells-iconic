// Every eligible, opted-in paid order may be reported to Meta as a server-side Purchase, and the
// outcome is kept on the order itself (order.meta) so nothing is lost
// silently: lib/orderFulfillment.js sends it at checkout, and
// pages/api/meta/resend-purchases.js (hourly cron) retries any order Meta
// didn't accept.
//
// Deduplication: the event_id is the same one the browser Pixel's Purchase
// on /success used, so Meta counts a pixel+server pair once; an order with
// no browser event id gets a stable `order_<id>` instead. A retry only ever
// resends an order whose earlier send was never accepted, and always with
// the same event_id, so it can't add a second Purchase for the same order.
//
// Website action_source permits browser/server deduplication. Historical
// orders without recorded active advertising consent are not forwarded.

import { sendCapiEvent, buildUserData, sanitizeMetaEventUrl } from './metaCapi';
import { parseFbc, buildFbc } from './metaClickId';

// Meta rejects website events whose event_time is more than 7 days old; a
// small margin keeps a retry from racing that cutoff.
export const RESEND_WINDOW_MS = 7 * 24 * 60 * 60 * 1000 - 60 * 60 * 1000;
export const MAX_ATTEMPTS = 24;

// What's stored on the order for a later resend: the event id plus the
// shopper's own match data (IP, user agent, _fbp/_fbc) captured from the
// checkout request, since a retry's own request is the cron's, not theirs.
export function initialMetaRecord({ orderId, eventId, url, browser, sessionId }) {
  return {
    eventId: eventId || `order_${orderId}`,
    datasetId: String(process.env.NEXT_PUBLIC_META_PIXEL_ID || '').trim() || null,
    url: sanitizeMetaEventUrl(url) || null,
    browser: browser?.adsConsentId ? browser : null,
    sessionId: browser?.adsConsentId ? sessionId || null : null,
    sent: false,
    attempts: 0,
  };
}

// For an order saved before order.meta existed (see the header comment).
export function backfillMetaRecord(order) {
  return {
    eventId: `order_${order.id}`,
    actionSource: 'other',
    url: null,
    browser: null,
    sessionId: null,
    sent: false,
    attempts: 0,
    backfilled: true,
  };
}

// The click ID for an order whose request didn't carry the _fbc cookie,
// taken from what the browser recorded with the order (lib/attribution.js):
// the stored click ID itself where there is one, otherwise Meta's fbc format
// rebuilt from the fbclid on the order's ad touch. The timestamp is when the
// click was seen, which is what Meta asks for — falling back to the order
// time only for orders saved before that was recorded.
export function fbcFromAttribution(order) {
  const attr = order.attribution;
  if (!attr) return null;
  const stored = parseFbc(attr.fbc);
  if (stored) return buildFbc(stored.fbclid, stored.at);
  if (!attr.fbclid) return null;
  const orderTime = new Date(order.createdAt || Date.now()).getTime();
  const seenAt = Date.parse(attr.capturedAt);
  const at = Number.isFinite(seenAt) && seenAt <= orderTime ? seenAt : orderTime;
  return `fb.1.${at}.${attr.fbclid}`;
}

// Sends the Purchase for an order and resolves to its updated meta record.
// Never throws.
export async function sendOrderPurchase(order, meta) {
  // Historical retries belong to the previous pixel, not the new dataset.
  if (String(process.env.NEXT_PUBLIC_META_PIXEL_ID || '').trim() === '1947838263296973' && meta.datasetId !== '1947838263296973') {
    return { ...meta, lastError: 'Purchase belongs to the previous dataset; not forwarded.' };
  }
  if (!meta.browser?.adsConsentId) return { ...meta, lastError: 'Advertising permission was not recorded; not forwarded.' };
  if(order.status!=='paid'||order.isMinor===true||order.knownMinor===true||order.advertisingRestricted===true||order.sensitiveData===true)return {...meta,lastError:'Purchase is not eligible for advertising measurement.'};
  const time=Date.parse(order.createdAt);if(!Number.isFinite(time)||time>Date.now()||Date.now()-time>RESEND_WINDOW_MS)return {...meta,lastError:'Purchase time not eligible.'};
  const items = order.items || [];
  if(items.some(i=>i?.advertisingRestricted===true||i?.sensitiveData===true))return {...meta,lastError:'Restricted data; not forwarded.'};
  const actionSource = meta.actionSource || 'website';
  const browser = { ...(meta.browser || {}) };
  // Use click data captured in the opted-in shopper request, never infer it
  // from first-party attribution recorded before permission was given.
  const result = await sendCapiEvent({
    eventName: 'Purchase',
    eventId: meta.eventId,
    adsConsentId: browser.adsConsentId,
    actionSource,
    eventSourceUrl: actionSource === 'website' ? (meta.url || undefined) : undefined,
    eventTime: Math.floor(time/1000),
    userData: buildUserData(browser, {
      email: order.email,
      phone: order.shipping?.phone,
      purchaseShipping: order.shipping,
      externalId: meta.sessionId || undefined,
    }),
    customData: {
      currency: 'USD',
      value: order.amount,
      // order_id, content_type, and num_items were the gap Meta's own
      // Purchase-event diagnostic flagged (a low match/parameter-
      // completeness score) — order_id in particular also lets Meta dedupe
      // against Shop/catalog-sourced orders of the same purchase, not just
      // against this event's own pixel/CAPI pair.
      order_id: order.id,
      content_type: 'product',
      content_ids: items.map((i) => i.id),
      contents: items.map((i) => ({ id: i.id, quantity: i.quantity, item_price: i.price })),
      num_items: items.reduce((sum, i) => sum + i.quantity, 0),
    },
  });
  return {
    ...meta,
    sent: result.ok,
    attempts: (meta.attempts || 0) + (result.disabled ? 0 : 1),
    ...(result.ok ? { sentAt: new Date().toISOString(), lastError: null } : { lastError: result.error || 'unknown error' }),
  };
}
