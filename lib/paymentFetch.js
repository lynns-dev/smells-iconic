import { shippingFor } from './shipping';
import { firstOrderPaymentContext } from './firstOrderMist';
let selectedCode = '';
let selectedOfferToken = '';
export function setPaymentOffer(token) { selectedOfferToken = token || ''; }
export function setPaymentDiscount(discount) { selectedCode = discount?.code || ''; }
export function paymentFetch(url, options) {
  const body = JSON.parse(options.body);
  const items = body.items || body.cart || [];
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const payload = { ...body,
    offerToken: selectedOfferToken,
    discountCode: selectedOfferToken ? selectedCode : (body.discountCode ?? selectedCode),
    freeShipping: shippingFor(subtotal) === 0,
  };
  if (url === '/api/stripe/session') {
    const context = firstOrderPaymentContext(payload);
    if (context) payload.firstOrderPaymentContext = context;
  }
  return fetch(url, { ...options, body: JSON.stringify(payload) });
}
