import { sendSavedTracking } from '../../../../lib/orderShipping';

// /api/admin/* requires the existing verified store-admin session.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  try {
    if (!req.headers.origin || new URL(req.headers.origin).host !== req.headers.host ||
        req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') {
      return res.status(403).json({ error: 'Open this order in the store admin before sending.' });
    }
  } catch { return res.status(403).json({ error: 'Invalid request origin.' }); }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
    return res.status(415).json({ error: 'Expected a tracking email request.' });
  }
  try {
    return res.status(200).json(await sendSavedTracking(req.body || {}));
  } catch (err) {
    return res.status(err.status || 503).json({ error: err.status ? err.message : 'Tracking email could not be confirmed. Refresh and check the email log before trying again.' });
  }
}
