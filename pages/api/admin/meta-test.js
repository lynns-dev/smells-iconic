import { randomUUID } from 'crypto';
import { verifySession, SESSION_COOKIE } from '../../../lib/adminAuth';
import { sendCapiEvent, getRequestUserData, metaPixelId } from '../../../lib/metaCapi';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST required' });
  if (!await verifySession(req.cookies[SESSION_COOKIE])) return res.status(401).json({ error: 'Admin login required' });
  if (req.headers.origin !== 'https://www.smellsiconic.com' && req.headers.origin !== 'https://smellsiconic.com') return res.status(403).json({ error: 'Invalid origin' });
  const code = String(req.body?.code || '').trim();
  if (!/^TEST\d{4,12}$/.test(code)) return res.status(400).json({ error: 'A valid Meta test event code is required' });
  if (metaPixelId() !== '1270406107885515') return res.status(409).json({ error: 'Configured pixel does not match LYNNS01' });
  const eventNames = ['ViewContent','AddToCart','InitiateCheckout','Purchase'];
  const results = [];
  for (const eventName of eventNames) {
    const eventId = 'capi-test-' + randomUUID();
    const result = await sendCapiEvent({
      eventName, eventId, explicitTestCode: code,
      eventSourceUrl: 'https://www.smellsiconic.com/product/babygirl',
      userData: await getRequestUserData(req, {}),
      customData: { currency: 'USD', value: 28, content_ids: ['babygirl'], content_type: 'product', contents: [{ id: 'babygirl', quantity: 1, item_price: 28 }] }
    });
    results.push({ eventName, eventId, ...result });
  }
  return res.status(200).json({ pixelId: metaPixelId(), results });
}
