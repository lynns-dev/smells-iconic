// One-time, automatic New Year's sale in Pacific time. Catalog unit prices
// are supplied by the same pricing code used by the UI and server.
export const BOGO_START = Date.parse('2026-12-26T00:00:00-08:00');
export const BOGO_END = Date.parse('2027-01-05T00:00:00-08:00');
export const BOGO_LABEL = 'Buy 1 Get 1 50% Off';
export const BOGO_ANNOUNCEMENT = 'Buy ONE, Get one 50% OFF • Automatic • Ends 1/4';
export const BOGO_COPY = 'NEW YEAR SALE EXTENDED: BUY ONE, GET ONE 50% OFF • AUTOMATIC • CAN’T COMBINE WITH CODES • ENDS JAN 4 PT';
export const BOGO_NONSTACK = 'The automatic Buy One, Get One 50% Off offer can’t be combined with discount codes.';
export const newYearBogoActive = (now = Date.now()) => now >= BOGO_START && now < BOGO_END;

export function bogoSavingsCents(items, getProduct, now = Date.now()) {
  if (!newYearBogoActive(now)) return 0;
  const unitPrices = [];
  for (const item of items || []) {
    const product = getProduct(item.id);
    if (!product || product.archived || ['set', 'gift', 'gift-card'].includes(product.category)) continue;
    // Exclude already-discounted merchandise, including conditional solid
    // perfume upsells, but allow the existing Babygirl perfume price test.
    if (item.price < product.price || item.originalPrice > item.price || product.originalPrice > product.price) continue;
    const cents = Math.round(Number(item.price) * 100);
    if (!Number.isFinite(cents) || cents <= 0) continue;
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) continue;
    for (let n = 0; n < Math.min(item.quantity, 20); n++) unitPrices.push(cents);
  }
  // Pair the highest priced units together; discount the lower of each pair.
  unitPrices.sort((a, b) => b - a);
  let savings = 0;
  for (let i = 1; i < unitPrices.length; i += 2) savings += Math.round(unitPrices[i] / 2);
  return savings;
}
