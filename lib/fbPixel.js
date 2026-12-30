// Meta Pixel — client-side event firing. Paired with server-side
// Conversions API calls (lib/metaCapi.js) via a shared event_id so Meta
// dedupes a pixel+CAPI pair instead of double-counting the same action.
// Wiring: PageView/init in pages/_app.jsx, ViewContent in
// pages/product/[id].jsx, AddToCart in lib/useCart.js, InitiateCheckout in
// pages/checkout.jsx, Purchase in pages/success.jsx.

import { getSessionId } from './session';

export function generateEventId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// The Pixel SDK only accepts a second init carrying matching data when the
// existing pixel has no manual user data. Start anonymous; attach one
// verified checkout email later, without firing a second conversion event.
// Do not pull contact details from persistent storage or restore the phone field.
let matchedEmail = '';
let identityChanged = false;
let consentRevoked = false;
const ADS_KEY = 'si-browser-ads-opt-out';
const PAYMENT_KEY = 'si-pixel-payment-email';
const PAYMENT_TTL_MS = 15 * 60 * 1000;
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);

export function browserAdsOptedOut() {
  if (typeof window === 'undefined') return true;
  const nav = window.navigator;
  if (nav?.globalPrivacyControl === true || nav?.doNotTrack === '1' || window.doNotTrack === '1') return true;
  try { return window.localStorage.getItem(ADS_KEY) === '1'; } catch { return true; }
}

function revokePixel() {
  if (typeof window !== 'undefined' && typeof window.fbq === 'function' && !consentRevoked) {
    consentRevoked = true;
    try { window.fbq('consent', 'revoke'); } catch { /* Never block checkout. */ }
  }
}

// This setting controls the browser Meta Pixel only. Server-side conversions
// and order processing are separate; don't misrepresent this as a sitewide
// advertising opt-out.
export function setBrowserAdsOptOut(off) {
  if (typeof window === 'undefined') return false;
  try {
    if (off) { window.localStorage.setItem(ADS_KEY, '1'); clearPixelPaymentEmail(); }
    else window.localStorage.removeItem(ADS_KEY);
  } catch {
    if (off) revokePixel();
    return false;
  }
  if (off) revokePixel();
  return true;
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
    if (browserAdsOptedOut() || !validEmail(normalized) || typeof sessionId !== 'string' || !sessionId || sessionId.length > 200) return false;
    window.sessionStorage.setItem(PAYMENT_KEY, JSON.stringify({ sessionId, email: normalized, at: Date.now() }));
    return true;
  } catch { return false; }
}
export function consumePixelPaymentEmail(sessionId) {
  try {
    const raw = window.sessionStorage.getItem(PAYMENT_KEY);
    clearPixelPaymentEmail();
    const data = JSON.parse(raw || 'null');
    if (!data || data.sessionId !== sessionId || browserAdsOptedOut() || Date.now() - data.at < 0 || Date.now() - data.at > PAYMENT_TTL_MS) return false;
    return refreshPixelIdentity(data.email);
  } catch { return false; }
}

export function invalidatePixelIdentity(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (matchedEmail && normalized !== matchedEmail) {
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
  return typeof window !== 'undefined' && !/^\/(?:admin(?:\/|$)|birthday(?:\/|$))/.test(window.location.pathname);
}

export function loadPixel(pixelId = configuredPixel()) {
  if (!isStorefront() || !/^\d+$/.test(pixelId || '')) return false;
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
