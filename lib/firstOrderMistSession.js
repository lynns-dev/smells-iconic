// The tab's capability controls quote replacement; the email lock makes the
// first-order price single-use across tabs/devices. Analytics IDs are not auth.
import { createHash, randomUUID } from 'node:crypto';
import { stripeKV } from './stripeCheckout';

const release = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";
const digest = value => createHash('sha256').update(value).digest('hex');
const error = message => Object.assign(new Error(message), { statusCode: 409 });
const conflict = () => error('The first-order price changed or couldn’t be confirmed. Return to delivery to review your bag and try again.');
const inFlight = () => error('A payment for this checkout may already be processing. Check your confirmation before trying to pay again.');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const ttl = 50 * 60;
const options = { apiVersion: '2026-10-28.endive', timeout: 12000, maxNetworkRetries: 0 };
const paymentContextValid = context => typeof context?.id === 'string' &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(context.id) &&
  Number.isSafeInteger(context.revision) && context.revision >= 1;

async function held(kv, lock, run) {
  const nonce = randomUUID();
  for (let n = 0; n < 25; n++) {
    if ((await kv(['SET', lock, nonce, 'EX', 90, 'NX'])) === 'OK') {
      try { return await run(); }
      finally { await kv(['EVAL', release, '1', lock, nonce]).catch(() => {}); }
    }
    await delay(180);
  }
  throw conflict();
}

function parse(raw) { return raw && (typeof raw === 'string' ? JSON.parse(raw) : raw); }

async function readSession(stripe, id) {
  const current = await stripe.checkout.sessions.retrieve(id, { expand: ['payment_intent'] }, options);
  const intent = typeof current.payment_intent === 'object' ? current.payment_intent?.status : null;
  if (current.payment_status === 'paid' || (current.status === 'complete' &&
    !['canceled', 'requires_payment_method'].includes(intent)) || ['processing', 'succeeded', 'requires_capture'].includes(intent)) {
    throw inFlight();
  }
  if (current.status !== 'open' && current.status !== 'expired' && current.status !== 'complete') throw conflict();
  return current;
}

async function retire(stripe, prior) {
  if (!prior?.id) return;
  const current = await readSession(stripe, prior.id);
  if (current.status !== 'open') return;
  try {
    const expired = await stripe.checkout.sessions.expire(prior.id, {}, options);
    if (expired.status !== 'expired') throw conflict();
  } catch {
    // If another request or Stripe changed the state, verify it. Do not
    // guess that an in-flight payment was canceled or open a replacement.
    if ((await readSession(stripe, prior.id)).status !== 'expired') throw conflict();
  }
}

export async function firstOrderStripeSession({ stripe, email, context, quote, create, kv = stripeKV }) {
  const discounted = quote.firstOrderMist === true;
  if (!context && !discounted) return create(); // Standard checkout is unchanged.
  if (!paymentContextValid(context) || (discounted && !email)) throw conflict();
  const owner = digest(context.id);
  const key = `first-mist-cart:${owner}`;
  return held(kv, `${key}:lock`, async () => {
    const prior = parse(await kv(['GET', key]));
    if ((prior?.revision || 0) > context.revision) throw conflict();
    const fingerprint = digest(JSON.stringify([discounted, discounted ? email : null, quote.total, quote.shipping, quote.discountCode, quote.items]));
    if (prior?.revision === context.revision && prior.fingerprint !== fingerprint) throw conflict();
    if (!discounted) {
      await retire(stripe, prior);
      await kv(['SET', key, JSON.stringify({ revision: context.revision, fingerprint }), 'EX', ttl]);
      return create();
    }
    const emailKey = `first-mist-session:${digest(email)}`;
    return held(kv, `${emailKey}:lock`, async () => {
      const forEmail = parse(await kv(['GET', emailKey]));
      if (forEmail) {
        const current = await readSession(stripe, forEmail.id);
        if (current.status === 'open') {
          if (forEmail.owner !== owner) throw conflict();
          if (prior?.revision === context.revision && prior.id === current.id && current.client_secret) {
            return { session: current, reference: forEmail.reference };
          }
          if (prior?.id !== current.id) await retire(stripe, forEmail);
        }
      }
      await retire(stripe, prior);
      // Reserve this revision before creation so a delayed older request never
      // reopens an already replaced quote, even if creating this one fails.
      await kv(['SET', key, JSON.stringify({ revision: context.revision, fingerprint }), 'EX', ttl]);
      const next = await create();
      try {
        const record = { id: next.session.id, reference: next.reference, owner, revision: context.revision, fingerprint };
        // Publish both indexes together; neither can point at an untracked session.
        const saved = await kv(['EVAL', "redis.call('SET',KEYS[1],ARGV[1],'EX',ARGV[2]); redis.call('SET',KEYS[2],ARGV[1],'EX',ARGV[2]); return 1", '2', key, emailKey, JSON.stringify(record), String(ttl)]);
        if (saved !== 1) throw conflict();
      } catch (err) {
        await retire(stripe, { id: next.session.id });
        throw err;
      }
      return next;
    });
  });
}

// A recovery offer shares one Stripe session across the delivery form and
// Express row. Serialize checkout creation per code and persist the Stripe
// idempotency reference before sending the request so an uncertain creation
// cannot turn into a second discounted session.
export async function recoveryStripeSession({ stripe, stripeRoute = 'legacy', recoveryOffer, quote, create, kv = stripeKV }) {
  const key = `${recoveryOffer.key}:checkout`;
  const fingerprint = digest(JSON.stringify([quote.total, quote.shipping, quote.items, quote.discountCode]));
  return held(kv, `${key}:lock`, async () => {
    const now = Math.floor(Date.now() / 1000);
    if (await kv(['GET', `${recoveryOffer.key}:redeemed`])) {
      throw error('This discount code has already been used.');
    }
    const prior = parse(await kv(['GET', key]));
    if (prior?.id) {
      const session = await readSession(stripe, prior.id);
      if (session.status === 'open' && prior.fingerprint === fingerprint && session.client_secret) {
        return { session, reference: prior.reference };
      }
      // Do not replace a complete session while payment may still settle.
      await retire(stripe, prior);
    }
    if (prior && !prior.id && prior.fingerprint !== fingerprint) {
      throw error('Your discounted checkout is still starting. Return to your saved bag to try again.');
    }
    const retrying = prior && !prior.id;
    const next = retrying ? prior : { reference: randomUUID(), expiresAt: now + 35 * 60, fingerprint, stripeRoute };
    if (retrying && next.expiresAt < now + 30 * 60) {
      throw error('Could not confirm the previous discounted checkout. Please try again shortly.');
    }
    const ttl = Math.max(1, recoveryOffer.expires - now + 2 * 86400);
    if (await kv(['SET', key, JSON.stringify(next), 'EX', ttl]) !== 'OK') throw conflict();
    const ready = await create(next);
    if (await kv(['SET', key, JSON.stringify({ ...next, id: ready.session.id }), 'EX', ttl]) !== 'OK') throw conflict();
    return ready;
  });
}
