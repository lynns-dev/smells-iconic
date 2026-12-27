import { newYearBogoActive } from './newYearBogo';

// The optional first-order cart test stays off unless expressly enabled.
export const MIST_TEST = 'daddy_first_order_v1';
export const MIST_TEST_ON = process.env.NEXT_PUBLIC_SI_DADDY_FIRST_ORDER_TEST === 'true';
export const ADDON_ID = 'daddy-is-a-state-of-mind';
export const ANCHOR_ID = 'babygirl';
export const ADDON_PRICE = 14;
export const ADDON_LABEL = 'First-order mist offer';
export const checkoutEmail = email => {
  const value = typeof email === 'string' ? email.trim().toLowerCase() : '';
  return value.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) ? value : '';
};
export const canOfferMist = items => MIST_TEST_ON && !newYearBogoActive() && Array.isArray(items) &&
  items.length === 1 && items[0].id === ANCHOR_ID && items[0].quantity === 1;
export const hasMistOffer = items => MIST_TEST_ON && !newYearBogoActive() && Array.isArray(items) &&
  items.some(item => item?.id === ANCHOR_ID && Number.isInteger(item.quantity) && item.quantity > 0) &&
  items.some(item => item?.id === ADDON_ID && item.quantity === 1 && item.firstOrderMist === true);
export const mistTreatment = assignments => MIST_TEST_ON && assignments?.[MIST_TEST] === 'with_addon';

const paymentStorage = 'si-first-mist-payment';
let paymentContext;
let quoteKey;

// A checkout capability, not an analytics ID. Persist only its opaque ID and
// revision, never the email or cart. Both payment methods submit the same epoch.
export function firstOrderPaymentContext(payload) {
  if (!MIST_TEST_ON || typeof window === 'undefined') return;
  const activeOffer = checkoutEmail(payload.firstOrderMistEmail);
  try {
    paymentContext ??= JSON.parse(window.sessionStorage.getItem(paymentStorage) || 'null');
  } catch { /* Storage can be blocked. Keep the in-page context if available. */ }
  if (!paymentContext && !activeOffer) return;
  if (!paymentContext) paymentContext = { id: window.crypto.randomUUID(), revision: 0 };
  const next = JSON.stringify([activeOffer, payload.discountCode, payload.offerToken, payload.freeShipping,
    payload.items?.map(i => [i.id, i.quantity, i.price, i.upsell, i.firstOrderMist])]);
  if (next !== quoteKey) {
    paymentContext = { ...paymentContext, revision: paymentContext.revision + 1 };
    quoteKey = next;
    try { window.sessionStorage.setItem(paymentStorage, JSON.stringify(paymentContext)); } catch { /* In-page fallback. */ }
  }
  return paymentContext;
}

export function clearFirstOrderPaymentContext() {
  paymentContext = undefined;
  quoteKey = undefined;
  try { window.sessionStorage.removeItem(paymentStorage); } catch { /* Nothing to persist. */ }
}
