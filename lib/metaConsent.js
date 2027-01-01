// Advertising authorization is a separate, short-lived, revocable grant.
// It never authorizes checkout, never contains a customer's contact data,
// and its failure is not a payment failure.
const GRANT_TTL = 2 * 60 * 60;
const DENY_TTL = 7 * 24 * 60 * 60;
export const validAdsConsentId = id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
export function requestPrivacyBlocked(req) {
  return req?.headers?.['sec-gpc'] === '1' || req?.headers?.dnt === '1';
}
export function requestAdsConsentId(req) {
  const id = req?.body?.adsConsentId;
  return !requestPrivacyBlocked(req) && validAdsConsentId(id) ? id : null;
}
const key = id => `meta_ads:consent:${id}`;
async function command(args) {
  const url = process.env.KV_REST_API_URL, token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  try {
    const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(1500) });
    const data = await res.json();
    return res.ok && !data.error ? data.result : null;
  } catch { return null; }
}
export async function updateAdsConsent(id, allowed) {
  if (!validAdsConsentId(id)) return false;
  // A revoked ID cannot be reactivated by an older request. A fresh
  // explicitly chosen grant uses a different ID.
  if (!allowed) return (await command(['SET', key(id), 'denied', 'EX', DENY_TTL])) === 'OK';
  await command(['SET', key(id), 'allowed', 'NX', 'EX', GRANT_TTL]);
  return await adsConsentActive(id);
}
export async function adsConsentActive(id) {
  return validAdsConsentId(id) && (await command(['GET', key(id)])) === 'allowed';
}
