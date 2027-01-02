// Meta Pixel — client-side event firing. Paired with server-side
// Conversions API calls (lib/metaCapi.js) via a shared event_id so Meta
// dedupes a pixel+CAPI pair instead of double-counting the same action.
// Wiring: PageView/init in pages/_app.jsx, ViewContent in
// pages/product/[id].jsx, AddToCart in lib/useCart.js, InitiateCheckout in
// pages/checkout.jsx, Purchase in pages/success.jsx.

import { getSessionId } from './session';
import { adsPreference, setAdsPreference } from './adsPreference';

export function generateEventId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// The Pixel SDK only accepts a second init carrying matching data when the
// existing pixel has no manual user data. Start anonymous; attach one
// verified checkout email later, without firing a second conversion event.
// Do not pull contact details from persistent storage or restore the phone field.
let matchedEmail = '';
let matchedSessionOnly = false;
let identityChanged = false;
let consentRevoked = false;
const PAYMENT_KEY = 'si-pixel-payment-email';
const PAYMENT_TTL_MS = 15 * 60 * 1000;
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);

export function browserAdsOptedOut() { return adsPreference() !== 'allowed'; }
export function currentPixelEmail() {
  return !browserAdsOptedOut() && !identityChanged && !consentRevoked && window.location.pathname === '/checkout' ? matchedEmail : '';
}
export function enforcePixelPreference() {
  if (browserAdsOptedOut()) { clearPixelPaymentEmail(); revokePixel(); }
}

function revokePixel() {
  if (typeof window !== 'undefined' && typeof window.fbq === 'function' && !consentRevoked) {
    consentRevoked = true;
    try { window.fbq('consent', 'revoke'); } catch { /* Never block checkout. */ }
  }
}

// Advertising controls do not change essential order processing.
export function setBrowserAdsOptOut(off) {
  if (off) { clearPixelPaymentEmail(); revokePixel(); }
  return setAdsPreference(off);
}

// A successful Stripe confirmation navigates to a new document. Hold only the
// checkout email for that exact returned session, once, for at most 15 min.
export function clearPixelPaymentEmail() {
  try { window.sessionStorage.removeItem(PAYMENT_KEY); } catch {}
}
export function rememberPixelPaymentEmail(sessionId, email) {
  try {
    clearPixelPaymentEmail();
    const normalized = String(email || '').trim().toLowerCase();
    const externalId = getSessionId();
    if (browserAdsOptedOut() || !externalId || typeof sessionId !== 'string' || !sessionId || sessionId.length > 200) return false;
    window.sessionStorage.setItem(PAYMENT_KEY, JSON.stringify({ sessionId, externalId, email: validEmail(normalized) ? normalized : '', at: Date.now() }));
    return true;
  } catch { return false; }
}
export function consumePixelPaymentEmail(sessionId) {
  try {
    const raw = window.sessionStorage.getItem(PAYMENT_KEY);
    clearPixelPaymentEmail();
    const data = JSON.parse(raw || 'null');
    if (!data || data.sessionId !== sessionId || !data.externalId || data.externalId !== getSessionId() || browserAdsOptedOut() || Date.now() - data.at < 0 || Date.now() - data.at > PAYMENT_TTL_MS) return false;
    if (validEmail(data.email)) return refreshPixelIdentity(data.email);
    // The checkout-bound record confirms the original session, but a
    // redirect wallet may only disclose its email to the server. Use the
    // actual session ID without inventing an email or returning plaintext
    // contact data from the public payment status endpoint.
    if (matchedEmail || matchedSessionOnly || !loadPixel()) return false;
    window.fbq('init', initializedPixel, { external_id: data.externalId });
    matchedSessionOnly = true;
    return true;
  } catch { return false; }
}

export function invalidatePixelIdentity(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (matchedSessionOnly || (matchedEmail && normalized !== matchedEmail)) {
    // The loaded SDK cannot safely replace a nonempty manual identity.
    // Stop this document's Pixel rather than attributing a different shopper
    // to the earlier email. A fresh page can start anonymous again.
    identityChanged = true;
    clearPixelPaymentEmail();
    revokePixel();
    return false;
  }
  return true;
}

export function refreshPixelIdentity(email) {
  try {
    const normalized = String(email || '').trim().toLowerCase();
    if (!invalidatePixelIdentity(normalized) || !validEmail(normalized) || !loadPixel()) return false;
    if (matchedEmail) return true;
    const externalId = getSessionId();
    window.fbq('init', initializedPixel, { em: normalized, ...(externalId ? { external_id: externalId } : {}) });
    matchedEmail = normalized;
    return true;
  } catch { return false; } // Advertising must never prevent a payment.
}

// Keep initialization independent of React's effect ordering: a landing-page
// ViewContent or payment-success event may run before the app's tracking effect.
// Only use the known production pixel as a fallback on the canonical storefront.
let initializedPixel;
function configuredPixel() {
  const configured = String(process.env.NEXT_PUBLIC_META_PIXEL_ID || '').replace(/^[\s'"]+|[\s'"]+$/g, '');
  if (/^\d+$/.test(configured)) return configured;
  return typeof window !== 'undefined' &&
    ['smellsiconic.com', 'www.smellsiconic.com'].includes(window.location.hostname)
    ? '1947838263296973' : '';
}

function isStorefront() {
  if (typeof window === 'undefined' || !['smellsiconic.com','www.smellsiconic.com'].includes(window.location.hostname) || /^\/(?:admin(?:\/|$)|birthday(?:\/|$)|privacy(?:\/|$)|contact(?:\/|$)|unsubscribe(?:\/|$)|afterpay\/return(?:\/|$))/.test(window.location.pathname)) return false;
  // Never load Pixel while a return URL carries payment/session credentials.
  if (/^\/(?:stripe-return|success)(?:\/|$)/.test(window.location.pathname) && (window.location.search || window.location.hash)) return false;
  // Unknown URL parameters can contain payment or account data. Only
  // ordinary campaign tags are eligible for browser advertising events.
  const search = window.location.search || '';
  if (search && [...new URLSearchParams(search).keys()].some(key => !/^(utm_(source|medium|campaign|content|term|id)|campaign_name|adset_name|ad_name|fbclid|gclid|adset_id|ad_id|placement)$/.test(key))) return false;
  if (window.location.hash) return false;
  if ([...new URLSearchParams(search).values()].some(v=>v.length>180||/@|(?:cs_|pi_|sk_|pk_)(?:live|test)_/i.test(v)))return false;
  return true;
}

export function exitPixelSensitiveDocument(href){try{const url=new URL(href,window.location.origin);if(/^\/(?:admin|birthday|contact|privacy|unsubscribe|afterpay)(?:\/|$)/.test(url.pathname))revokePixel();}catch{}}
export function loadPixel(pixelId = configuredPixel()) {
  if (!isStorefront() || !/^\d+$/.test(pixelId || '')) return false;
  if ((matchedEmail || matchedSessionOnly) && !/^\/(?:checkout|stripe-return|success)(?:\/|$)/.test(window.location.pathname)) { identityChanged = true; }
  if (browserAdsOptedOut() || identityChanged || consentRevoked) { revokePixel(); return false; }
  if (typeof window.fbq !== 'function') {
    // Canonical Meta Pixel queue contract. Queue before inserting the script
    // so early events are preserved even while the library loads asynchronously.
    const n = function () {
      n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
    };
    window.fbq = n;
    if (!window._fbq) window._fbq = n;
    n.push = n;
    n.loaded = true;
    n.version = '2.0';
    n.queue = [];
    initializedPixel = undefined;
  }

  if (initializedPixel !== pixelId) {
    window.fbq('set','autoConfig',false,pixelId);
    window.fbq('init', pixelId, {});
    initializedPixel = pixelId;
  }

  if (!document.querySelector('script[src="https://connect.facebook.net/en_US/fbevents.js"]') && !window.fbq.callMethod) {
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(script);
  }
  return true;
}

export function fbTrack(eventName, params, eventId) {
  if (!loadPixel()) return false;
  if (eventId) window.fbq('track', eventName, params || {}, { eventID: eventId });
  else window.fbq('track', eventName, params || {});
  return true;
}
