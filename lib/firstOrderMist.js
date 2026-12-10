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
export const canOfferMist = items => MIST_TEST_ON && Array.isArray(items) &&
  items.length === 1 && items[0].id === ANCHOR_ID && items[0].quantity === 1;
export const hasMistOffer = items => MIST_TEST_ON && Array.isArray(items) &&
  items.some(item => item?.id === ANCHOR_ID && Number.isInteger(item.quantity) && item.quantity > 0) &&
  items.some(item => item?.id === ADDON_ID && item.quantity === 1 && item.firstOrderMist === true);
export const mistTreatment = assignments => MIST_TEST_ON && assignments?.[MIST_TEST] === 'with_addon';
