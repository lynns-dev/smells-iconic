// Use actual item prices before coupons. A $50.00 cart still pays standard shipping.
export function shippingFor(subtotal) {
  return Math.round(subtotal * 100) > 5000 ? 0 : 5;
}
