import { createHash } from 'node:crypto';
import { checkoutEmail, hasMistOffer, mistTreatment } from '../../lib/firstOrderMist';
import { qualifiesForFirstOrderMist } from '../../lib/firstOrderMistServer';
import { stripeKV } from '../../lib/stripeCheckout';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  res.setHeader('Cache-Control', 'no-store');
  const body = req.body || {};
  if (!checkoutEmail(body.email) || !hasMistOffer(body.items) || !mistTreatment(body.experiments)) return res.status(200).json({ applies: false });
  try {
    if (req.headers.origin !== new URL(process.env.STRIPE_CHECKOUT_ORIGIN).origin) return res.status(403).end();
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
    const bucket = Math.floor(Date.now() / 60000);
    const key = 'first-mist-check:' + createHash('sha256').update(ip + ':' + bucket).digest('hex');
    const count = await stripeKV(['INCR', key]);
    if (count === 1) await stripeKV(['EXPIRE', key, 120]);
    if (count > 15) return res.status(429).json({ error: 'Offer could not be checked right now.' });
    return res.status(200).json({ applies: await qualifiesForFirstOrderMist(body) });
  } catch {
    return res.status(503).json({ error: 'Offer could not be checked right now.' });
  }
}
