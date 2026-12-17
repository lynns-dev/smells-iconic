import { createHmac } from 'node:crypto';

function settings() {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  // A dedicated, stable secret keeps email addresses out of storage and logs.
  const secret = process.env.META_PRIVACY_SUPPRESSION_SECRET;
  if (!url || !token || !secret || secret.length < 32) throw new Error('Ad privacy storage unavailable');
  return { url, token, secret };
}
function keyFor(email, secret) {
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return null;
  return 'ads:suppressed:v1:' + createHmac('sha256', secret).update(email.trim().toLowerCase()).digest('hex');
}
async function kv(command, { url, token }) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(1800),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Ad privacy storage unavailable');
  const reply = await response.json();
  if (reply.error || !Object.hasOwn(reply, 'result')) throw new Error('Ad privacy storage unavailable');
  return reply.result;
}
export async function suppressAdMatch(email) {
  const cfg = settings();
  const key = keyFor(email, cfg.secret);
  if (!key) return false;
  if (await kv(['SET', key, '1'], cfg) !== 'OK') throw new Error('Could not record ad privacy request');
  return true;
}
export async function mayEnrichPurchase(email) {
  try {
    const cfg = settings();
    const key = keyFor(email, cfg.secret);
    return key !== null && await kv(['GET', key], cfg) === null;
  } catch { return false; }
}
