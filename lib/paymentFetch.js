import { shippingFor } from './shipping';
import { adsConsentId } from './adsPreference';
import { firstOrderPaymentContext } from './firstOrderMist';
const pendingStripeSetups = new Map();
const stripeSetupCooldown = new Map();

function waitForResponse(request, signal) {
  const copy = response => response.clone();
  if (!signal) return request.then(copy);
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    request.then(response => {
      try { resolve(copy(response)); } catch (error) { reject(error); }
    }, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

function startStripeSetup(url, options, payload) {
  const flow = payload.checkoutFlow;
  const now = Date.now();
  const blockedUntil = stripeSetupCooldown.get(flow) || 0;
  if (blockedUntil > now) {
    return Promise.resolve(new Response(null, {
      status: 429, headers: { 'Retry-After': String(Math.ceil((blockedUntil - now) / 1000)) },
    }));
  }
  // Remounts of the same payment form share only their in-flight quote.
  // Never share between card and express, or reuse a completed session.
  const { eventId, ...quote } = payload;
  const identity = JSON.stringify(quote);
  let request = pendingStripeSetups.get(identity);
  if (!request) {
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 13_000);
    request = fetch(url, { ...options, signal: controller.signal, body: JSON.stringify(payload) })
      .then(response => {
        if (response.status === 429) {
          const seconds = Number(response.headers.get('Retry-After')) || 60;
          stripeSetupCooldown.set(flow, Date.now() + Math.min(3600, Math.max(1, seconds)) * 1000);
        }
        return response;
      })
      .finally(() => {
        clearTimeout(deadline);
        pendingStripeSetups.delete(identity);
      });
    pendingStripeSetups.set(identity, request);
  }
  return waitForResponse(request, options.signal);
}

let selectedCode = '';
let selectedOfferToken = '';
export function setPaymentOffer(token) { selectedOfferToken = token || ''; }
export function setPaymentDiscount(discount) { selectedCode = discount?.code || ''; }
export function paymentFetch(url, options) {
  const body = JSON.parse(options.body);
  const items = body.items || body.cart || [];
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const payload = { ...body, adsConsentId: adsConsentId(),
    offerToken: selectedOfferToken,
    discountCode: selectedOfferToken ? selectedCode : (body.discountCode ?? selectedCode),
    freeShipping: shippingFor(subtotal) === 0,
  };
  if (url === '/api/stripe/session') {
    const context = firstOrderPaymentContext(payload);
    if (context) payload.firstOrderPaymentContext = context;
    if (payload.checkoutFlow === 'delivery' || payload.checkoutFlow === 'express') {
      return startStripeSetup(url, options, payload);
    }
  }
  return fetch(url, { ...options, body: JSON.stringify(payload) });
}
