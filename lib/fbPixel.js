// Meta Pixel — client-side event firing. Paired with server-side
// Conversions API calls (lib/metaCapi.js) via a shared event_id so Meta
// dedupes a pixel+CAPI pair instead of double-counting the same action.
// Wiring: PageView/init in pages/_app.jsx, ViewContent in
// pages/product/[id].jsx, AddToCart in lib/useCart.js, InitiateCheckout in
// pages/checkout.jsx, Purchase in pages/success.jsx.

import { getIdentity } from './identity';
import { getSessionId } from './session';

export function generateEventId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// Advanced Matching — the identifiers Meta attaches to every browser-side
// event. Without these the Pixel matches on cookies alone, which is what
// Events Manager reports as missing External ID / Email / Phone.
//
// Values are passed in plain form on purpose: fbevents.js normalizes and
// SHA-256 hashes each one in the browser before anything is sent, so the
// raw value never leaves the device. (Pre-hashing here would double-hash
// and silently match nothing.) external_id is the exception Meta calls out
// — it's a random per-session id, not personal data, and is sent as-is.
function advancedMatching() {
  const { email, phone } = getIdentity();
  const externalId = getSessionId();
  return {
    ...(email ? { em: email } : {}),
    ...(phone ? { ph: phone } : {}),
    ...(externalId ? { external_id: externalId } : {}),
  };
}

// Re-init with whatever is known now. Meta supports calling init again on
// the same pixel id to widen the matching data, so this is how an email
// typed at checkout starts riding along on subsequent events in the same
// visit rather than only being picked up on the next page load.
export function refreshPixelIdentity(pixelId) {
  if (typeof window === 'undefined' || typeof window.fbq !== 'function' || !pixelId) return;
  window.fbq('init', pixelId, advancedMatching());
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
    window.fbq('init', pixelId, advancedMatching());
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
