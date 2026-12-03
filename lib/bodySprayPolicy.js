import { getProductById } from './products';

const MIST_SET_IDS = new Set(['pick-your-role-duo', 'current-drops-set', 'the-archive-trio']);

export const isBodySprayLine = (id) => MIST_SET_IDS.has(id) || getProductById(id)?.category === 'body-mist';
export const discountableCents = (items) => items.reduce((sum, item) => (
  isBodySprayLine(item.id) ? sum : sum + Math.round(Number(item.price) * 100) * item.quantity
), 0);

export const couponSavingsCents = (coupon, eligibleCents) => !coupon || eligibleCents <= 0 ? 0
  : Math.min(eligibleCents, Math.max(0, coupon.type === 'percent'
    ? Math.round(eligibleCents * Number(coupon.value) / 100)
    : Math.round(Number(coupon.value) * 100)));

export const CHRISTMAS_BODY_SPRAY_CUTOFF = Date.parse('2026-12-18T00:00:00-08:00');
export const christmasBodySprayDeliveryActive = (now = Date.now()) => now < CHRISTMAS_BODY_SPRAY_CUTOFF;
export const CHRISTMAS_BODY_SPRAY_COPY = 'Order by December 17 (Pacific time) for expected delivery before Christmas. In-stock body sprays only, shipping within the contiguous U.S.';
