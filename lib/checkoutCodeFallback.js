// Generic checkout promotions, never the raw entered code or a recovery token.
const options = [15, 20].map(value => ({ code: `Checkout offer ${value}%`, type: 'percent', value }));
export function checkoutCodeFallback(code) {
  if (typeof code !== 'string' || !code.trim()) return null;
  return options[code.includes('20') ? 1 : 0];
}

export function findCheckoutCodeFallback(code) {
  return options.find(option => option.code.toUpperCase() === code);
}
