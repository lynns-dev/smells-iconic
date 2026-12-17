import { createHash } from 'node:crypto';

const hash = value => createHash('sha256').update(value).digest('hex');
const text = value => typeof value === 'string' && value.length <= 120 ? value.trim().toLowerCase() : '';

export function purchaseMatchOptedOut(headers = {}, consentCookie) {
  if (headers['sec-gpc'] !== undefined && String(headers['sec-gpc']) !== '0') return true;
  if (headers.dnt !== undefined && String(headers.dnt) !== '0') return true;
  const entries = String(headers.cookie || '').split(';').map(part => part.trim());
  const values = entries.filter(entry => entry.startsWith(consentCookie + '='));
  return values.some(entry => entry !== consentCookie + '=granted');
}

export function purchaseMatchAllowed(headers = {}, consentCookie, enabled = process.env.META_PURCHASE_MATCHING_V1) {
  if (enabled !== 'true' || purchaseMatchOptedOut(headers, consentCookie)) return false;
  const entries = String(headers.cookie || '').split(';').map(part => part.trim());
  return entries.filter(entry => entry.startsWith(consentCookie + '=')).length === 1;
}

// Use the paid Stripe Session's customer details, never a shipping recipient,
// a support record, a browser-supplied Meta profile, or a historical order.
export function buildPurchaseMatchData(details) {
  const address = details?.address;
  const country = text(address?.country);
  if (country !== 'us') return {}; // No guessing or unsupported normalization.
  const names = text(details?.name).split(/\s+/);
  const normalizeName = s => (s || '').replace(/[^\p{L}\p{M}]/gu, '');
  const city = text(address?.city).replace(/[^\p{L}\p{M}\d]/gu, '');
  const state = text(address?.state);
  const zip = text(address?.postal_code).match(/^(\d{5})(?:[- ]?\d{4})?$/)?.[1];
  const candidates = {
    fn: names.length === 2 ? normalizeName(names[0]) : '',
    ln: names.length === 2 ? normalizeName(names[1]) : '',
    ct: city,
    st: /^[a-z]{2}$/.test(state) ? state : '',
    zp: zip,
    country,
  };
  return Object.fromEntries(Object.entries(candidates).filter(([, value]) => value)
    .map(([key, value]) => [key, [hash(value)]]));
}
