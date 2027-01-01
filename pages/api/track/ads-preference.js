import { updateAdsConsent, requestPrivacyBlocked, validAdsConsentId } from '../../../lib/metaConsent';
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'POST') return res.status(405).end();
  try {
    if (new URL(req.headers.origin).host !== req.headers.host) return res.status(403).end();
  } catch { return res.status(403).end(); }
  const { id, allowed } = req.body || {};
  if (!validAdsConsentId(id) || typeof allowed !== 'boolean') return res.status(400).end();
  const ok = await updateAdsConsent(id, allowed && !requestPrivacyBlocked(req));
  return res.status(ok ? 204 : 503).end();
}
