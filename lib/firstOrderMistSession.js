// One open discounted Checkout Session per email. Both checkout elements
// reuse that session; Stripe itself allows it to complete only once.
import { createHash, randomUUID } from 'node:crypto';
import { stripeKV } from './stripeCheckout';

const release = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";
const scopedHash = value => createHash('sha256').update(value).digest('hex');
const conflict = () => Object.assign(new Error('We couldn’t confirm the first-order price right now. Check your email or remove the add-on.'), { statusCode: 409 });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function firstOrderStripeSession({ stripe, email, visitorId, sessionId, quote, create, kv = stripeKV }) {
  const identity = [visitorId, sessionId].find(thing => typeof thing === 'string' && /^[a-z0-9_-]{6,100}$/i.test(thing));
  if (!identity) throw conflict();
  const key = 'first-mist-session:' + scopedHash(email);
  const lock = key + ':lock';
  const owner = scopedHash(identity);
  const fingerprint = scopedHash(JSON.stringify([quote.total, quote.shipping, quote.discountCode, quote.items]));
  const nonce = randomUUID();
  let locked = false;
  for (let n = 0; n < 10; n++) {
    locked = (await kv(['SET', lock, nonce, 'EX', 30, 'NX'])) === 'OK';
    if (locked) break;
    await delay(180);
  }
  if (!locked) throw conflict();
  try {
    const raw = await kv(['GET', key]);
    const prior = raw && (typeof raw === 'string' ? JSON.parse(raw) : raw);
    if (prior) {
      const current = await stripe.checkout.sessions.retrieve(prior.id);
      if (current.status === 'complete' || current.payment_status === 'paid') throw conflict();
      if (current.status === 'open') {
        if (prior.owner !== owner) throw conflict();
        if (prior.fingerprint === fingerprint && current.client_secret) return { session: current, reference: prior.reference };
        // A cart change must invalidate the old discounted amount before
        // we issue a replacement. If it completed in between, stop here.
        const expired = await stripe.checkout.sessions.expire(prior.id);
        if (expired.status !== 'expired') throw conflict();
      } else if (current.status !== 'expired') {
        throw conflict();
      }
    }
    const next = await create();
    await kv(['SET', key, JSON.stringify({ id: next.session.id, reference: next.reference, owner, fingerprint }), 'EX', 40 * 60]);
    return next;
  } finally {
    await kv(['EVAL', release, '1', lock, nonce]).catch(() => {});
  }
}
