import { markRecoveryOfferRedeemed } from './checkoutRecoveryOffer';
import { recordStripeExperimentPurchase } from './stripeExperimentPurchase';
import { getStripe } from './stripeServer';
import { mayEnrichPurchase } from './metaAdSuppression.mjs';
import { buildPurchaseMatchData, purchaseMatchOptedOut } from './metaPurchaseMatch.mjs';
import { fulfillOrder } from './orderFulfillment';
import { walletOrderContact } from './stripeExpressCheckout';
import { getOrders } from './analyticsStore';

export const stripeCheckoutEnabled = () => process.env.STRIPE_CHECKOUT_ENABLED === 'true' && Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET && process.env.STRIPE_CHECKOUT_ORIGIN && process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
export async function stripeKV(command) {
  const response = await fetch(process.env.KV_REST_API_URL, { method: 'POST', headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(command) });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error('Payment order storage unavailable');
  return data.result;
}
export async function completeStripeSession(session, req) {
  if (session.metadata?.origin !== new URL(process.env.STRIPE_CHECKOUT_ORIGIN).origin) throw new Error('Checkout belongs to another store');
  if (typeof session.livemode !== 'boolean' || session.livemode !== (process.env.STRIPE_CHECKOUT_MODE !== 'test')) throw new Error('Checkout mode mismatch');
  if (session.payment_status !== 'paid') return null;
  const pendingRaw = await stripeKV(['GET', `stripe:pending:${session.client_reference_id}`]);
  if (!pendingRaw) throw new Error('Payment order details unavailable');
  const pending = typeof pendingRaw === 'string' ? JSON.parse(pendingRaw) : pendingRaw;
  if (pending.origin !== session.metadata.origin || pending.stripeSessionId !== session.id) throw new Error('Checkout identity mismatch');
  if (session.currency !== 'usd' || session.amount_total !== Math.round(pending.amount * 100)) throw new Error('Payment total mismatch');
  const id = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  if (!id) throw new Error('Missing confirmed payment identifier');
  if (pending.recoveryOfferKey) await markRecoveryOfferRedeemed(pending.recoveryOfferKey, id);
  const purchase = { orderId: id, amount: pending.amount, eventId: pending.eventId, contentIds: pending.items.map(i => i.id), contents: pending.items.map(i => ({ id: i.id, quantity: i.quantity, item_price: i.price })) };
  if (await stripeKV(['GET', `stripe:fulfilled:${id}`])) { await recordStripeExperimentPurchase(pending, id); return purchase; }
  const lockKey = `stripe:lock:${id}`;
  const lock = await stripeKV(['SET', lockKey, '1', 'NX', 'EX', 120]);
  if (!lock) throw new Error('Payment confirmation in progress; retry shortly');
  try {
    const dateKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const fulfillmentDate = pending.fulfillmentDate || dateKey;
    const exists = async () => (await Promise.all([...new Set([fulfillmentDate, dateKey])].map(day => getOrders(day)))).flat().some(order => order.id === id);
    if (!(await exists())) {
      if (!pending.fulfillmentDate) {
        pending.fulfillmentDate = dateKey;
        await stripeKV(['SET', `stripe:pending:${session.client_reference_id}`, JSON.stringify(pending), 'EX', 60 * 60 * 24 * 30]);
      }
      const contact = pending.express || pending.delivery ? walletOrderContact(session) : {};
      if (pending.delivery && !contact.shipping.phone) {
        const phone = await stripeKV(['GET', `stripe:delivery-phone:${session.client_reference_id}`]);
        if (typeof phone === 'string') contact.shipping.phone = phone;
      }
      // Enrich only this immediate, verified paid Stripe order. Do not persist
      // these identifiers in retry state or use the delivery recipient's name.
      const ageMs = Date.now() - pending.purchaseMatchEligibleAt;
      const purchaseMatchData = process.env.META_PURCHASE_MATCHING_V1 === 'true'
        && Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= 35 * 60 * 1000
        && !pending.express && !pending.delivery
        && !purchaseMatchOptedOut(req?.headers, 'smellsiconic_ads_consent')
        && await mayEnrichPurchase(session.customer_details?.email || pending.email)
        ? buildPurchaseMatchData(session.customer_details)
        : undefined;
      await fulfillOrder({ ...pending, ...contact, purchaseMatchData, id, processor: 'stripe', paymentMethod: 'Stripe', req });
    }
    // Existing fulfillment suppresses errors. Never acknowledge the webhook
    // until we can read the paid order back from the durable ledger.
    if (!(await exists())) throw new Error('Paid order is not yet recorded');
    await recordStripeExperimentPurchase(pending, id);
    await stripeKV(['SET', `stripe:fulfilled:${id}`, '1', 'EX', 60 * 60 * 24 * 180]);
    return purchase;
  } finally { await stripeKV(['DEL', lockKey]); }
}
export async function retrieveStripeCheckoutStatus(sessionId, req) {
  if (!/^cs_(test_|live_)?[a-zA-Z0-9_]+$/.test(sessionId || '')) throw new Error('Invalid checkout session');
  const session = await getStripe().checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] }, { apiVersion: '2026-10-28.endive' });
  // This also verifies the store and payment mode, including for unpaid sessions.
  const purchase = await completeStripeSession(session, req);
  if (purchase) return { state: 'paid', purchase };
  const intent = typeof session.payment_intent === 'object' ? session.payment_intent : null;
  if (intent?.status === 'processing' || intent?.status === 'succeeded') return { state: 'pending', purchase: null };
  if (session.status === 'expired' || (session.status === 'complete' && ['canceled', 'requires_payment_method'].includes(intent?.status))) {
    return { state: 'not_paid', purchase: null };
  }
  return { state: session.status === 'complete' ? 'pending' : 'confirming', purchase: null };
}
