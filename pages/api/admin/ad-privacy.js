import { suppressAdMatch } from '../../../lib/metaAdSuppression.mjs';

export const config = { api: { bodyParser: { sizeLimit: '1kb' } } };

// /api/admin/* is authenticated by the store's admin middleware.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).end(); }
  try {
    const origin = new URL(req.headers.origin || '');
    if (origin.protocol !== 'https:' || origin.host !== req.headers.host || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) return res.status(403).end();
  } catch { return res.status(403).end(); }
  try {
    if (!await suppressAdMatch(req.body?.email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    return res.status(200).json({ ok: true });
  } catch { return res.status(503).json({ error: 'Opt-out was not saved. Try again.' }); }
}
