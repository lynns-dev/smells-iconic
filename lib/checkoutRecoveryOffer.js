import { createHash, createHmac } from 'node:crypto';
import { isRecoveryCode, RECOVERY_PERCENT } from './checkoutRecoveryCode';
import { stripeKV } from './stripeCheckout';

const DAY = 86400;
const OFFER_SECONDS = 14 * DAY;
const SESSION_SECONDS = 40 * 60;
const hash = value => createHash('sha256').update(value).digest('hex');

export function recoveryOfferKey(code) {
  return `si:checkout-recovery:${hash(code.trim().toUpperCase())}`;
}

export async function issueRecoveryCode({ email, checkoutAt }, kv = stripeKV) {
  if (!process.env.CRON_SECRET || !email || !Number.isFinite(Date.parse(checkoutAt))) {
    throw new Error('Could not create a checkout recovery offer.');
  }
  const token = createHmac('sha256', process.env.CRON_SECRET)
    .update(JSON.stringify(['si-checkout-recovery-v1', email.toLowerCase(), checkoutAt]))
    .digest('hex').slice(0, 24).toUpperCase();
  const code = `SI15-${token}`;
  const expires = Math.floor(Date.parse(checkoutAt) / 1000) + OFFER_SECONDS;
  const ttl = expires - Math.floor(Date.now() / 1000);
  if (ttl <= SESSION_SECONDS) throw new Error('Checkout recovery offer is no longer available.');
  const key = recoveryOfferKey(code);
  const saved = await kv(['SET', key, JSON.stringify({ email, expires }), 'EX', ttl, 'NX']);
  if (saved !== 'OK' && !(await kv(['GET', key]))) throw new Error('Could not save the checkout recovery offer.');
  return code;
}

export async function getRecoveryOffer(value, kv = stripeKV) {
  if (!isRecoveryCode(value)) return null;
  const code = value.trim().toUpperCase();
  const key = recoveryOfferKey(code);
  const raw = await kv(['GET', key]);
  const saved = raw && (typeof raw === 'string' ? JSON.parse(raw) : raw);
  if (!saved?.email || saved.expires - Math.floor(Date.now() / 1000) <= SESSION_SECONDS) return null;
  if (await kv(['GET', `${key}:redeemed`])) return null;
  return { code, type: 'percent', value: RECOVERY_PERCENT, key, email: saved.email, expires: saved.expires };
}

export async function markRecoveryOfferRedeemed(key, paymentId, kv = stripeKV) {
  if (!/^si:checkout-recovery:[a-f0-9]{64}$/.test(key || '')) throw new Error('Invalid recovery record.');
  await kv(['SET', `${key}:redeemed`, paymentId, 'EX', 30 * DAY]);
}
