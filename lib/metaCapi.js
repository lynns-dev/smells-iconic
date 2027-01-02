// Meta Conversions API — server-side event sends, paired with the browser
// Pixel (lib/fbPixel.js) via a shared event_id so Meta dedupes a pixel+CAPI
// pair instead of double-counting. Wired into pages/api/track/event.js
// (AddToCart, InitiateCheckout) and lib/orderFulfillment.js (Purchase).

import crypto from 'crypto';
import {isIP} from 'node:net';
import { requestAdsConsentId, adsConsentActive, productionAdsAllowed } from './metaConsent';

// Meta retires Marketing API versions on a schedule (v19.0, which this used
// to call, was retired Feb 2025; everything before v24.0 on June 9, 2026),
// and a call to a retired version can be rejected outright — silently
// losing every server-side event. Overridable with META_GRAPH_API_VERSION
// so the next bump doesn't need a code change; check
// developers.facebook.com/docs/graph-api/changelog/versions.
export const GRAPH_VERSION = process.env.META_GRAPH_API_VERSION || 'v25.0';

// The pixel id and Conversions API token, cleaned of what tends to come
// along when they're pasted into Vercel: surrounding spaces, line breaks,
// quotes. A stray character in either is enough for Meta to reject every
// server event.
function cleanSetting(value) {
  return String(value || '').replace(/^[\s'"]+|[\s'"]+$/g, '');
}
export function metaPixelId() {
  return cleanSetting(process.env.NEXT_PUBLIC_META_PIXEL_ID);
}
function rawMetaAccessToken() {
  // Never reuse the old dataset credential during this pixel migration.
  return String(String(process.env.NEXT_PUBLIC_META_PIXEL_ID || '').trim() === '1947838263296973'
    ? process.env.META_CAPI_ACCESS_TOKEN_1947838263296973 || '' : process.env.META_CAPI_ACCESS_TOKEN || '');
}
function metaAccessToken() {
  return cleanSetting(rawMetaAccessToken());
}

// Last accepted / last failed send, kept in KV so admin's dashboard can
// show whether Meta is actually receiving server events (Events Manager's
// "data freshness" goes blank when it isn't). Best-effort: a KV hiccup
// never affects the event send itself.
const STATUS_KEY = { ok: 'meta_capi:last_ok', error: 'meta_capi:last_error' };

async function recordStatus(kind, payload) {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return;
  try {
    await fetch(`${url}/set/${STATUS_KEY[kind]}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...payload, at: new Date().toISOString(), graphVersion: GRAPH_VERSION }),
    });
  } catch {
    // best-effort — see above
  }
}

export async function getCapiStatus() {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  const read = async (key) => {
    if (!url || !token) return null;
    try {
      const res = await fetch(`${url}/get/${key}`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      return data.result ? JSON.parse(data.result) : null;
    } catch {
      return null;
    }
  };
  const [lastOk, lastError] = await Promise.all([read(STATUS_KEY.ok), read(STATUS_KEY.error)]);
  return {
    configured: Boolean(metaPixelId() && metaAccessToken()),
    graphVersion: GRAPH_VERSION,
    testMode: Boolean(process.env.META_CAPI_TEST_EVENT_CODE),
    lastOk,
    lastError,
  };
}

// Meta v25 normalization of already available matching fields; only the
// paid-order path supplies purchaseShipping.
const sha256=v=>crypto.createHash('sha256').update(v).digest('hex');
function hashEmail(email){const e=typeof email==='string'?email.trim().toLowerCase():'';return e.length<=200&&/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)?sha256(e):undefined;}
function hashPhone(phone){
 if(typeof phone!=='string'||! /^[+()\s.\d-]{8,40}$/.test(phone.trim()))return;
 const international=phone.trim().startsWith('+');let d=phone.replace(/\D/g,'').replace(/^0+/,'');
 if(!international&&d.length===10)d='1'+d;
 if(!international&&!/^1\d{10}$/.test(d))return;
 if(!/^[1-9]\d{7,14}$/.test(d)||(/^1/.test(d)&&!/^1[2-9]\d{2}[2-9]\d{6}$/.test(d))||/^(\d)\1+$/.test(d))return;
 return sha256(d);
}
const usStates=new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR'.split(' '));
const clean=v=>typeof v==='string'?v.trim():'';
function normalizeName(v){
 const raw=clean(v);if(!raw||raw.length>80||! /^[\p{L}\p{M} '’.-]+$/u.test(raw))return;
 const l=raw.normalize('NFC').toLowerCase();const n=/[^\p{Script=Latin}\p{M} .'’\-]/u.test(l)?l.replace(/[^\p{L}\p{M}]/gu,''):l.normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^\p{L}]/gu,'');
 return n.length>=2?n:undefined;
}
function normalizeCity(v){const raw=clean(v);if(!raw||raw.length>100||! /^[\p{L}\p{M} .'-]+$/u.test(raw))return;const n=raw.normalize('NFKD').toLowerCase().replace(/\p{M}/gu,'').replace(/[ .'-]/g,'');return /^[a-z]{2,100}$/.test(n)?n:undefined;}
export function purchaseAddressData(s){
 if(!s||typeof s!=='object')return {};
 const sr=clean(s.state).toUpperCase(),state=['US-PR','PUERTO RICO'].includes(sr)?'PR':sr,c=clean(s.country).toUpperCase(),zip=clean(s.zip),validZip=/^\d{5}(?:-\d{4})?$/.test(zip),validState=usStates.has(state);
 const country=['US','PR'].includes(c)?c.toLowerCase():!c&&validState&&state!=='PR'&&validZip&&!/^00[679]/.test(zip)?'us':undefined;
 const consistent=(!c||['US','PR'].includes(c))&&(c!=='PR'||!validState||state==='PR')&&(!validState||!validZip||((state==='PR')===/^00[679]/.test(zip)));
 let first=clean(s.firstName),last=clean(s.lastName);
 if(!last){const parts=(clean(s.name)||first).split(/\s+/);[first,last]=parts.length===2&&!/^(mr|mrs|ms|dr|prof|jr|sr|ii|iii)\.?$/i.test(parts[0])&&!/^(jr|sr|ii|iii)\.?$/i.test(parts[1])?parts:[];}
 const fn=normalizeName(first),ln=normalizeName(last),ct=normalizeCity(s.city);
 return {...(fn&&ln?{fn:sha256(fn),ln:sha256(ln)}:{}),...(consistent&&ct?{ct:sha256(ct)}:{}),...(consistent&&validState?{st:sha256(state.toLowerCase())}:{}),...(consistent&&validZip&&(validState||country)?{zp:sha256(zip.slice(0,5))}:{}),...(consistent&&country?{country:sha256(country)}:{})};
}
function validMetaCookie(v,kind){
 if(typeof v!=='string')return;const m=v.match(kind==='fbc'?/^fb\.\d\.(\d{10,13})\.([A-Za-z0-9_.-]{8,1000})$/:/^fb\.\d\.(\d{10,13})\.(\d{1,22})$/);if(!m)return;
 const age=Date.now()-Number(m[1])*(m[1].length===10?1000:1);return age>=-300000&&age<7776000000?v:undefined;
}

// Strips the wrappers proxies add — [::1]:443 brackets-and-port, a %eth0
// zone id — and unwraps IPv4-mapped IPv6 (::ffff:1.2.3.4), which is an IPv4
// address wearing a colon and must not be mistaken for a real IPv6 one.
function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  const bracketed = ip.match(/^\[(.+)\](?::\d+)?$/);
  if (bracketed) ip = bracketed[1];
  // A bare "1.2.3.4:5678" — an IPv6 address has more than one colon, so a
  // single one here is always a port.
  else if ((ip.match(/:/g) || []).length === 1 && ip.includes('.')) ip = ip.split(':')[0];
  ip = ip.split('%')[0];
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  return mapped ? mapped[1] : ip;
}

function isIpv6(ip) {
  return ip.includes(':');
}

// Loopback, LAN, and link-local addresses identify a proxy hop rather than
// the shopper, so they're worthless to Meta as match data — and one of them
// arriving from req.socket would otherwise beat a real client IPv4 in the
// "prefer IPv6" check below and get sent instead.
function isRoutable(ip) {
  if (!ip || !isIP(ip)) return false;
  if (isIpv6(ip)) return !/^(::$|::1$|fe[89ab][0-9a-f]:|f[cd]|ff)/i.test(ip);
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return false;
  return !/^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
}

// Picks the client's real IP from every source Vercel/Next can offer, and
// prefers a routable IPv6 address when one's available among them — Meta's
// own Events Manager recommends IPv6 client_ip_address over IPv4 where
// possible (many mobile carriers are IPv6-only, so an IPv4-only proxy hop
// upstream of this app would otherwise silently discard that signal).
//
// Preference order: public IPv6, then public IPv4, then whatever's left, so
// a request that only ever sees a private address still sends something
// rather than nothing.
function pickClientIp(req) {
  const forwardedFor = req.headers['x-forwarded-for'];
  const candidates = [
    ...(forwardedFor ? forwardedFor.split(',') : []),
    req.headers['x-real-ip'],
    req.socket?.remoteAddress,
  ]
    .filter(Boolean)
    .map(normalizeIp)
    .filter(Boolean);

  return (
    candidates.find((ip) => isIpv6(ip) && isRoutable(ip)) ||
    candidates.find(isRoutable) ||
    null
  );
}

// fbp/fbc cookies, IP, and user agent all improve Meta's match quality —
// none of this is sensitive PII, so no hashing is needed (unlike email/phone
// below). Split out from getRequestUserData so a Purchase can be stored on
// its order (lib/metaPurchase.js) and resent later with the shopper's own
// match data — the retry runs from a cron, whose own request says nothing
// about the buyer.
export async function getBrowserContext(req) {
  const adsConsentId = requestAdsConsentId(req);
  if (!adsConsentId || !await adsConsentActive(adsConsentId,req)) return {};
  const cookies = req?.cookies || {};
  return {
    adsConsentId,
    clientIp: req ? pickClientIp(req) : null,
    userAgent: req?.headers?.['user-agent'] || null,
    fbp: cookies._fbp || null,
    fbc: cookies._fbc || null,
  };
}

// email/phone/externalId are optional — pass whatever's actually known at
// the call site (e.g. Purchase has them, a bare AddToCart usually doesn't)
// and this only includes the fields it actually got.
export function buildUserData(browser, { email, phone, externalId, purchaseShipping } = {}) {
  const em = hashEmail(email);
  const ph = hashPhone(phone);
  const ip=normalizeIp(browser?.clientIp), ua=typeof browser?.userAgent==='string'&&browser.userAgent.length<=1024&&!/[\r\n]/.test(browser.userAgent)?browser.userAgent:undefined;
  const fbp=validMetaCookie(browser?.fbp,'fbp'),fbc=validMetaCookie(browser?.fbc,'fbc');
  return {
    ...(isRoutable(ip)?{client_ip_address:ip}:{}),...(ua?{client_user_agent:ua}:{}),...(fbp?{fbp}:{}),...(fbc?{fbc}:{}),
    ...(em ? { em } : {}),
    ...(ph ? { ph } : {}),
    ...purchaseAddressData(purchaseShipping),
    ...(typeof externalId === 'string' && /^[\w.-]{4,120}$/.test(externalId) ? { external_id: externalId } : {}),
  };
}

export async function getRequestUserData(req, identifiers) {
  return buildUserData(await getBrowserContext(req), identifiers);
}

// Resolves to { ok, error } and never throws. eventTime (unix seconds)
// defaults to now; a resend passes the original purchase time instead —
// Meta rejects website events older than 7 days. Revalidate the recorded
// advertising grant immediately before any send; unknown grants never send.
export function sanitizeMetaEventUrl(source) {
  try {
    const url = new URL(source);
    if (url.protocol !== 'https:' || !['smellsiconic.com','www.smellsiconic.com'].includes(url.hostname) || url.username || url.password) return undefined;
    if (!/^\/(?:|(?:shop|checkout|success|stripe-return)\/?|product\/[a-z0-9-]+\/?)$/.test(url.pathname)) return undefined;
    return url.origin + url.pathname;
  } catch { return undefined; }
}
export async function sendCapiEvent({ eventName, eventId, eventSourceUrl, userData, customData, eventTime, actionSource = 'website', explicitTestCode, adsConsentId }) {
  if (!productionAdsAllowed()) return {ok:false,disabled:true,error:'Advertising disabled outside production.'};
  const writeStatus = explicitTestCode ? async () => {} : recordStatus;
  const presence = { eventName, source: actionSource, emailPresent: Boolean(userData?.em), externalIdPresent: Boolean(userData?.external_id), phonePresent:Boolean(userData?.ph), fbcPresent:Boolean(userData?.fbc),fbpPresent:Boolean(userData?.fbp),ipPresent:Boolean(userData?.client_ip_address),userAgentPresent:Boolean(userData?.client_user_agent),namePresent:Boolean(userData?.fn&&userData?.ln),cityPresent:Boolean(userData?.ct),statePresent:Boolean(userData?.st),zipPresent:Boolean(userData?.zp),countryPresent:Boolean(userData?.country) };
  if (!await adsConsentActive(adsConsentId)) return { ok: false, disabled: true, error: 'Advertising permission absent, expired or withdrawn.' };
  const cleanUrl = sanitizeMetaEventUrl(eventSourceUrl);
  if (actionSource === 'website' && !cleanUrl) return { ok: false, disabled: true, error: 'Valid storefront URL missing.' };
  const pixelId = metaPixelId();
  const accessToken = metaAccessToken();
  if (pixelId === '1947838263296973' && !accessToken) return { ok: false, disabled: true, error: 'New dataset access token is not configured.' };
  if (!pixelId || !accessToken) {
    console.error('NEXT_PUBLIC_META_PIXEL_ID / META_CAPI_ACCESS_TOKEN are not set — skipping CAPI event.');
    await writeStatus('error', { eventName, error: 'NEXT_PUBLIC_META_PIXEL_ID / META_CAPI_ACCESS_TOKEN are not set.' });
    return { ok: false, error: 'NEXT_PUBLIC_META_PIXEL_ID / META_CAPI_ACCESS_TOKEN are not set.' };
  }

  const body = {
    data: [
      {
        event_name: eventName,
        event_time: eventTime || Math.floor(Date.now() / 1000),
        event_id: eventId,
        action_source: actionSource,
        ...(cleanUrl ? { event_source_url: cleanUrl } : {}),
        user_data: userData,
        custom_data: customData,
      },
    ],
  };
  const testEventCode = explicitTestCode || process.env.META_CAPI_TEST_EVENT_CODE;
  if (testEventCode) body.test_event_code = testEventCode;

  try {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${pixelId}/events?access_token=${accessToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || Number(data?.events_received) !== 1) {
      console.error('Meta CAPI event failed:', res.status);
      const message = `Meta rejected event (HTTP ${res.status}).`;
      await writeStatus('error', { ...presence, accepted: false, status: res.status, error: message });
      return { ok: false, error: message };
    }
    await writeStatus('ok', { ...presence, accepted: true });
    return { ok: true };
  } catch (err) {
    console.error('Meta CAPI request failed.');
    await writeStatus('error', { ...presence, accepted: false, error: 'Meta request failed.' });
    return { ok: false, error: 'Meta request failed.' };
  }
}

// Admin's "Check Meta connection": asks Meta directly whether the saved
// token can see the saved pixel, and who the token belongs to, so a
// rejected-event error can be pinned on the token, the pixel id, or
// neither. Read-only — sends no event. Never returns the token itself.
export async function checkMetaConnection() {
  const rawPixel = String(process.env.NEXT_PUBLIC_META_PIXEL_ID || '');
  const rawToken = rawMetaAccessToken();
  const pixelId = metaPixelId();
  const token = metaAccessToken();
  const result = {
    graphVersion: GRAPH_VERSION,
    pixelId: pixelId || null,
    pixelIdHadExtraCharacters: rawPixel !== pixelId && Boolean(rawPixel),
    tokenSet: Boolean(token),
    tokenHadExtraCharacters: rawToken !== token && Boolean(rawToken),
    tokenPreview: token ? `${token.slice(0, 6)}…${token.slice(-4)} (${token.length} characters)` : null,
  };
  if (!pixelId || !token) return { ...result, verdict: 'Pixel id or access token is not set in Vercel.' };

  const graph = async (path) => {
    try {
      const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${path}${path.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`);
      const data = await res.json().catch(() => ({}));
      return res.ok ? { ok: true, data } : { ok: false, error: data?.error?.message || `HTTP ${res.status}`, code: data?.error?.code };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  };

  const [owner, pixel] = await Promise.all([
    graph('me?fields=id,name'),
    graph(`${encodeURIComponent(pixelId)}?fields=id,name,last_fired_time`),
  ]);
  result.tokenOwner = owner.ok ? { id: owner.data.id, name: owner.data.name || null } : { error: owner.error };
  result.pixel = pixel.ok
    ? { id: pixel.data.id, name: pixel.data.name || null, lastFired: pixel.data.last_fired_time || null }
    : { error: pixel.error };

  if (!owner.ok) {
    result.verdict = 'Meta does not accept this access token at all (expired, revoked or pasted incorrectly). Generate a new one from the pixel\'s Settings → Conversions API.';
  } else if (!pixel.ok) {
    result.verdict = `The token is valid (it belongs to "${owner.data.name || owner.data.id}") but cannot reach pixel ${pixelId}. Either the token was generated for a different pixel/business, or this pixel id is wrong. Generate the token from this exact pixel's Settings → Conversions API, or in Business Settings assign that system user to this dataset with full control.`;
  } else {
    result.verdict = `Connected: the token can send to "${pixel.data.name || pixelId}". If an older error still shows above, it was from before this was fixed — the next event will clear it.`;
  }
  return result;
}
