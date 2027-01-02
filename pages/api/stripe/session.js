import { isRecoveryCode } from '../../../lib/checkoutRecoveryCode';
import { getRecoveryOffer } from '../../../lib/checkoutRecoveryOffer';
import { checkoutEmail, MIST_TEST_ON } from '../../../lib/firstOrderMist';
import { qualifiesForFirstOrderMist } from '../../../lib/firstOrderMistServer';
import { firstOrderStripeSession, recoveryStripeSession } from '../../../lib/firstOrderMistSession';
import { isExcludedTraffic } from '../../../lib/ipFilter';
import { snapshotExperimentAttribution } from '../../../lib/stripeExperimentPurchase';
import crypto from 'crypto';
import { BABYGIRL_PERFUME_ID, BABYGIRL_PERFUME_TEST_PRICE, BABYGIRL_PRICE_TEST } from '../../../lib/products';
import { findStripeCheckoutSession, getMigrationStripe, getStripe, useMigrationStripe } from '../../../lib/stripeServer';
import { validateCheckout } from '../../../lib/validateCheckout';
import { EXPRESS_COUNTRIES, walletSessionFields } from '../../../lib/stripeExpressCheckout';
import { getBrowserContext } from '../../../lib/metaCapi';
import { stripeCheckoutEnabled, stripeKV } from '../../../lib/stripeCheckout';
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  if (!stripeCheckoutEnabled()) return res.status(503).json({ error: 'Stripe checkout is not available.' });
  try {
    const origin = new URL(process.env.STRIPE_CHECKOUT_ORIGIN).origin;
    if (req.headers.origin !== origin) return res.status(403).json({ error: 'Checkout request origin not allowed.' });
    const body = req.body || {};
    const express = body.checkoutFlow === 'express';
    const delivery = body.checkoutFlow === 'delivery';
    const stripeCollectsDelivery = express || delivery;
    // Optional checkout phone is tied to its own newly issued session. It
    // never changes the payment, price, or Stripe-verified shipping address.
    if (body.checkoutFlow === 'delivery_phone') {
      const { deliveryReference, sessionId, phone } = body;
      if (typeof deliveryReference !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(deliveryReference) ||
          typeof sessionId !== 'string' || !/^cs_(test_|live_)?[a-zA-Z0-9_]+$/.test(sessionId) ||
          typeof phone !== 'string' || phone.length > 40) {
        return res.status(400).json({ error: 'Invalid delivery details.' });
      }
      const raw = await stripeKV(['GET', `stripe:pending:${deliveryReference}`]);
      const pending = raw && (typeof raw === 'string' ? JSON.parse(raw) : raw);
      if (pending?.delivery !== true || pending.origin !== origin || pending.stripeSessionId !== sessionId) {
        return res.status(404).json({ error: 'Checkout session not found.' });
      }
      await stripeKV(['SET', `stripe:delivery-phone:${deliveryReference}`, phone.trim(), 'EX', 60 * 60 * 24 * 30]);
      return res.status(200).json({ ok: true });
    }
    if (express && process.env.STRIPE_EXPRESS_EARLY_ENABLED === 'false') return res.status(503).json({ error: 'Express checkout is not available.' });
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
    const now = Date.now();
    const rateKey = `stripe:rate:${express ? 'express:' : delivery ? 'delivery:' : ''}${crypto.createHash('sha256').update(ip).digest('hex')}:${Math.floor(now / 3600000)}`;
    const rateStart = performance.now();
    const count = await stripeKV(['INCR', rateKey]);
    if (count === 1) await stripeKV(['EXPIRE', rateKey, 3600]);
    if (count > 20) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((3600000 - (now % 3600000)) / 1000))));
      return res.status(429).json({ error: 'Payment is temporarily unavailable. Your bag is saved.' });
    }
    const quoteStart = performance.now();
    let quote, walletFields, recoveryOffer;
    const offerEmail = checkoutEmail(body.firstOrderMistEmail);
    try {
      if (isRecoveryCode(body.discountCode)) {
        recoveryOffer = await getRecoveryOffer(body.discountCode);
        if (!recoveryOffer) {
          return res.status(400).json({ error: 'That checkout recovery discount code is no longer available.' });
        }
        if (!stripeCollectsDelivery || body.firstOrderMistEmail || body.offerToken) {
          return res.status(400).json({ error: 'This discount code can’t be combined with another offer.' });
        }
      }
      const firstOrderMistAllowed = Boolean(offerEmail && await qualifiesForFirstOrderMist({ ...body, email: offerEmail }));
      if (body.firstOrderMistEmail && !firstOrderMistAllowed) {
        return res.status(409).json({ error: 'We couldn’t confirm first-order pricing. Return to delivery to check your email or remove the add-on.' });
      }
      quote = stripeCollectsDelivery
        ? await validateCheckout({ ...body, shipping: undefined }, { firstOrderMistAllowed, recoveryOffer })
        : await validateCheckout(body, { recoveryOffer });
      if (recoveryOffer && quote.discountCode !== recoveryOffer.code) throw new Error('This discount code needs an eligible item.');
      if (express) walletFields = walletSessionFields(quote);
    } catch (e) { return res.status(400).json({ error: e.message }); }
    if (!stripeCollectsDelivery && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email || '') || !body.shipping?.address || !body.shipping?.city || !body.shipping?.zip || !body.shipping?.state || !body.shipping?.name)) return res.status(400).json({ error: 'Enter your email and complete shipping address first.' });
    if (!origin.startsWith('https://')) throw new Error('Secure checkout origin required');
    const sessionStart = performance.now();
    const standardReference = crypto.randomUUID();
    const experimentTrackingExcluded = isExcludedTraffic(req);
    const experiments = { ...body.experiments };
    const perfume = quote.items.find(item => item.id === BABYGIRL_PERFUME_ID);
    const perfumeVariant = perfume?.price === BABYGIRL_PERFUME_TEST_PRICE ? 'price_59' : 'control';
    if (!perfume || experiments[BABYGIRL_PRICE_TEST] !== perfumeVariant) delete experiments[BABYGIRL_PRICE_TEST];
    const experimentAttribution = experimentTrackingExcluded ? null : snapshotExperimentAttribution(experiments, body.visitorId || body.sessionId, body.experimentDevice);
    const pending = { offerExperiment: quote.offerExperiment || null, firstOrderMist: quote.firstOrderMist === true, merchandiseTotal: quote.merchandiseTotal, experimentTrackingExcluded, experimentAttribution, origin, amount: quote.total, items: quote.items, email: stripeCollectsDelivery ? null : body.email, shipping: stripeCollectsDelivery ? null : body.shipping, ...(express ? { express: true } : {}), ...(delivery ? { delivery: true } : {}), eventId: body.eventId, url: body.url, attribution: body.attribution, sessionId: body.sessionId, shippingProtection: Number(body.shippingProtection || 0), browser: await getBrowserContext(req) };
    const supportsMigration = req.headers['x-stripe-migration-client'] === '1';
    const migrated = supportsMigration && await useMigrationStripe();
    const migrationAware = { checkout: { sessions: {
      retrieve: async (...args) => (await findStripeCheckoutSession(...args)).resource,
      expire: async (id, params, options) => {
        const { stripe } = await findStripeCheckoutSession(id, {}, options);
        return stripe.checkout.sessions.expire(id, params, options);
      },
    } } };
    const create = async (recoveryAttempt) => {
      const reference = recoveryAttempt?.reference || standardReference;
      // A recovery retry must use the exact account used for its idempotency key.
      const useNew = recoveryAttempt ? recoveryAttempt.stripeRoute === 'migration' : migrated;
      const stripe = useNew ? getMigrationStripe() : getStripe();
      const route = useNew ? { stripeRoute: 'migration' } : {};
      const sharedMist = quote.firstOrderMist === true;
      const shared = sharedMist || Boolean(recoveryOffer);
      const order = { ...pending, ...route, ...(shared ? { express: true, delivery: true } : {}),
        ...(recoveryOffer ? { recoveryOfferKey: recoveryOffer.key } : {}) };
      // A fresh express session can't be used until its client secret is returned.
      // Persist the order and session ID together before returning that secret.
      if (!express || shared) {
        await stripeKV(['SET', `stripe:pending:${reference}`, JSON.stringify(order), 'EX', 60 * 60 * 24 * 30]);
      }
      // Dashboard payment settings and Stripe's eligibility rules govern both checkout paths.
      const session = await stripe.checkout.sessions.create({ mode: 'payment', ui_mode: 'elements', client_reference_id: reference, ...(shared ? { customer_email: recoveryOffer?.email || offerEmail } : {}), ...((express || shared) ? { ...(walletFields || walletSessionFields(quote)), expires_at: recoveryAttempt?.expiresAt || Math.floor(Date.now() / 1000) + 35 * 60 } : { ...(delivery ? { shipping_address_collection: { allowed_countries: [...EXPRESS_COUNTRIES] } } : { customer_email: body.email }), line_items: [{ price_data: { currency: 'usd', unit_amount: Math.round(quote.total * 100), product_data: { name: 'Your order', description: quote.items.map(i => `${i.quantity} × ${i.name}`).join(', ').slice(0, 500) } }, quantity: 1 }] }), return_url: `${origin}/stripe-return?session_id={CHECKOUT_SESSION_ID}`, metadata: { reference, origin, ...route }, payment_intent_data: { metadata: { reference, origin, ...route } } }, { idempotencyKey: reference, apiVersion: '2026-10-28.endive', ...(shared ? { timeout: 12000, maxNetworkRetries: 0 } : {}) });
      await stripeKV(['SET', `stripe:pending:${reference}`, JSON.stringify({ ...order, stripeSessionId: session.id }), 'EX', 60 * 60 * 24 * 30]);
      return { session, reference };
    };
    const context = MIST_TEST_ON ? body.firstOrderPaymentContext : undefined;
    const start = recoveryOffer ? () => recoveryStripeSession({ stripe: migrationAware, stripeRoute: migrated ? 'migration' : 'legacy', recoveryOffer, quote, create }) : create;
    const ready = quote.firstOrderMist || context
      ? await firstOrderStripeSession({ stripe: migrationAware, email: offerEmail, context, quote, create: start })
      : await start();
    if (express) {
      const duration = (start, end) => (end - start).toFixed(1);
      res.setHeader('Server-Timing', [
        `rate;dur=${duration(rateStart, quoteStart)}`,
        `quote;dur=${duration(quoteStart, sessionStart)}`,
        `session;dur=${duration(sessionStart, performance.now())}`,
      ].join(', '));
    }
    const onNewAccount = ready.session.metadata?.stripeRoute === 'migration';
    if (onNewAccount && !supportsMigration) return res.status(409).json({ error: 'Refresh checkout to continue with your saved bag.' });
    const publishableKey = onNewAccount ? process.env.NEXT_PUBLIC_STRIPE_MIGRATION_PUBLISHABLE_KEY : undefined;
    if (onNewAccount && !publishableKey) throw new Error('Stripe publishable key not configured');
    res.status(200).json({ clientSecret: ready.session.client_secret, ...(publishableKey ? { publishableKey } : {}), ...(delivery ? { sessionId: ready.session.id, deliveryReference: ready.reference } : {}) });
  } catch (e) { if (e.statusCode === 409) return res.status(409).json({ error: e.message }); console.error('Stripe checkout session failed:', e.message); res.status(500).json({ error: 'Could not start secure checkout. Please refresh and try again.' }); }
}
