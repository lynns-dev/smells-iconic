import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Exercise actual pricing sources with synthetic discount storage and no processor calls.
const historicalNow = Date.parse('2026-12-15T12:00:00-08:00');
class Clock extends Date { static now() { return historicalNow; } }
const context = {
  Date: Clock,
  process: {env: {NEXT_PUBLIC_SI_DADDY_FIRST_ORDER_TEST: 'true'}},
  puertoRicoShippingAddressError: () => null,
  getDiscounts: async () => [{ code: 'QA15', type: 'percent', value: 15 }, { code: 'QA50', type: 'fixed', value: 50 }],
  findPromo: () => null,
  getRecoveryOffer: async () => null,
  verifyOffer: () => null,
  offerSavings: () => 0,
  offerLabel: () => '',
  offerEconomics: () => ({}),
  withBringBackAvailability: product => product,
  getBringBackCount: async () => 0,
  RETURN_PRODUCT: 'not-used-in-test',
};
function load(relativePath, exports) {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8')
    .replace(/^import .*\n/gm, '').replace(/\bexport (?:default )?/g, '');
  Object.assign(context, runInNewContext(`(() => { ${source}\nreturn {${exports}}; })()`, context));
}
load('../lib/products.js', 'getProductById,UPSELL_ID,UPSELL_PRICE,BABYGIRL_PERFUME_ID,BABYGIRL_PERFUME_TEST_PRICE');
load('../lib/bodySprayPolicy.js', 'discountableCents,couponSavingsCents');
load('../lib/shipping.js', 'shippingFor');
load('../lib/newYearBogo.js', 'newYearBogoActive,bogoSavingsCents,BOGO_LABEL,BOGO_NONSTACK');
load('../lib/firstOrderMist.js', 'ADDON_ID, ADDON_PRICE, ADDON_LABEL, hasMistOffer');
load('../lib/checkoutRecoveryCode.js', 'isRecoveryCode');
load('../lib/checkoutCodeFallback.js', 'checkoutCodeFallback,findCheckoutCodeFallback');
load('../pages/api/validate-discount.js', 'handler');
load('../lib/shopPayQuote.js', 'quoteShopPayCart');
load('../lib/validateCheckout.js', 'validateCheckout');

const { quoteShopPayCart, validateCheckout, discountableCents, couponSavingsCents, shippingFor } = context;
assert.deepEqual([shippingFor(49.99), shippingFor(50), shippingFor(50.01)], [5, 5, 0]);
const mist = [{ id: 'babygirl', quantity: 1, price: 0.01 }];
const mixed = [...mist, { id: 'babygirl-perfume', quantity: 1 }];
const one = await quoteShopPayCart(mist, ' qa15 ');
assert.deepEqual([one.subtotal, one.discount, one.shipping, one.total], [28, 4.2, 5, 28.8]);
// A mist set is eligible in the shared browser/server calculation. The
// live catalog currently hides these sets, so do not make them purchasable.
const setCents = discountableCents([{ id: 'pick-your-role-duo', price: 56, quantity: 1 }]);
assert.equal(couponSavingsCents({ type: 'percent', value: 15 }, setCents), 840);
await assert.rejects(() => quoteShopPayCart([{ id: 'pick-your-role-duo', quantity: 1 }], 'QA15'), /no longer available/);
const mix = await quoteShopPayCart(mixed, 'QA15');
assert.deepEqual([mix.subtotal, mix.discount, mix.shipping], [87, 13.05, 0]);
const empty = await quoteShopPayCart(mist, '');
assert.deepEqual([empty.discount, empty.total], [0, 33]);
const fixed = await quoteShopPayCart(mist, 'QA50');
assert.deepEqual([fixed.discount, fixed.total], [28, 5]);
await assert.rejects(() => quoteShopPayCart(mist, 'NO_VALID_CODE'), /no longer valid/);
assert.equal((await validateCheckout({ items: mist, discountCode: 'QA15', amount: 28.80 })).total, 28.80);
await assert.rejects(() => validateCheckout({ items: mist, discountCode: 'QA15', amount: 33 }), /total changed/);
console.log('PASS: single mist, hidden mist set policy, mixed cart, valid/invalid/fixed/no code, $50 shipping threshold, and Stripe server charge amount; no payment.');

const daddy = {id:'daddy-is-a-state-of-mind', quantity:1,price:0.01,firstOrderMist:true};
const pair = [...mist,daddy];
const regularPair = await quoteShopPayCart(pair,'');
assert.deepEqual([regularPair.items[1].price,regularPair.total],[28,56]);
const discountedPair = await validateCheckout({ items: pair, discountCode: 'QA15', amount: 47.60 });
assert.deepEqual([discountedPair.subtotal, discountedPair.discount, discountedPair.shipping, discountedPair.total], [56, 8.40, 0, 47.60]);
const firstPair = await validateCheckout({items:pair,amount:47},{firstOrderMistAllowed:true});
assert.deepEqual([firstPair.items[1].price,firstPair.merchandiseTotal,firstPair.total],[14,42,47]);
assert.equal((await quoteShopPayCart(pair,'QA15',null,{firstOrderMistAllowed:true})).total,40.7);
assert.equal((await quoteShopPayCart([daddy],'',null,{firstOrderMistAllowed:true})).total,33);
assert.equal((await quoteShopPayCart([mist[0],{...daddy, quantity:2}],'',null,{firstOrderMistAllowed:true})).total,84);
await assert.rejects(()=>validateCheckout({items:pair,amount:47,firstOrderMistAllowed:true}),/total changed/);
console.log('PASS: $47 incl. $5 shipping for an eligible pair; regular price for ineligible, forged, or missing anchor; current coupon still accepted.');

async function checkCode(code, allowCheckoutFallback = false) {
  let status, data;
  await context.handler({ method: 'POST', body: { code, allowCheckoutFallback } }, {
    status(n) { status = n; return this; }, json(value) { data = value; return this; },
  });
  return [status, data];
}
assert.equal((await checkCode('   ', true))[0], 400);
assert.equal((await checkCode('UNRECOGNIZED20'))[1].valid, false);
assert.equal((await checkCode('UNRECOGNIZED'))[1].valid, false);
assert.equal((await checkCode('QA50', true))[1].value, 50);
for (const [input, value, expectedTotal] of [
  ['RANDOM', 15, 28.80], ['HOLIDAY15', 15, 28.80], ['HOLIDAY20', 20, 27.40], ['15-20', 20, 27.40],
]) {
  const [status, data] = await checkCode(input, true);
  assert.equal(status, 200);
  assert.equal(data.checkoutFallback, true);
  assert.equal(data.code, `Checkout offer ${value}%`);
  assert.equal(data.value, value);
  assert.equal((await validateCheckout({ items: mist, discountCode: data.code, amount: expectedTotal })).total, expectedTotal);
}
console.log('PASS: fallback requires opt-in, preserves valid code, validates canonical amounts server-side.');

load('../lib/stripeExpressCheckout.js', 'walletSessionFields');
const walletFields = context.walletSessionFields(discountedPair);
assert.equal(walletFields.shipping_options[0].shipping_rate_data.fixed_amount.amount, 0);
assert.equal(walletFields.shipping_options[0].shipping_rate_data.display_name, 'Free standard shipping');
assert.equal(walletFields.line_items[0].price_data.unit_amount, 4760);
console.log('PASS: Stripe express rate matches the qualifying discounted pair.');
