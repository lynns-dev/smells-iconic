import { getMigrationStripe } from '../../../lib/stripeServer';
import { completeStripeSession } from '../../../lib/stripeCheckout';

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  const secret = process.env.STRIPE_MIGRATION_WEBHOOK_SECRET;
  if (!secret || !process.env.STRIPE_MIGRATION_SECRET_KEY) return res.status(503).end();
  let event;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += Buffer.byteLength(chunk);
      if (size > 1024 * 1024) return res.status(413).end();
      chunks.push(Buffer.from(chunk));
    }
    event = getMigrationStripe().webhooks.constructEvent(Buffer.concat(chunks), req.headers['stripe-signature'], secret);
  } catch {
    return res.status(400).json({ error: 'Invalid signature' });
  }
  if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
    return res.status(200).json({ received: true, ignored: true });
  }
  const session = event.data.object;
  if (session.metadata?.stripeRoute !== 'migration' ||
      session.metadata?.origin !== new URL(process.env.STRIPE_CHECKOUT_ORIGIN).origin) {
    return res.status(200).json({ received: true, ignored: true });
  }
  try {
    await completeStripeSession(session, req);
    return res.status(200).json({ received: true });
  } catch {
    return res.status(503).json({ error: 'Order recording pending; retry' });
  }
}
