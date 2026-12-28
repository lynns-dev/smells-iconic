import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
let instant = Date.parse('2026-12-27T12:00:00-08:00');
class Clock extends Date { static now() { return instant; } }
const context = vm.createContext({
  Date: Clock, Intl, process:{env:{NEXT_PUBLIC_SI_DADDY_FIRST_ORDER_TEST:'true'}},
  getDiscounts:async()=>[{code:'ICONIC15',type:'percent',value:15}],
  verifyOffer:()=>null, offerSavings:()=>0, offerLabel:()=>'', offerEconomics:()=>({}),
  withBringBackAvailability:product=>product, getBringBackCount:async()=>0, RETURN_PRODUCT:'ginger-creme',
  puertoRicoShippingAddressError:()=>null,
});
function load(file,exports) {
  const source=readFileSync(new URL('../'+file,import.meta.url),'utf8').replace(/^import .*\n/gm,'').replace(/\bexport (?:default )?/g,'');
  Object.assign(context,vm.runInContext(`(()=>{${source}\nreturn {${exports}};})()`,context));
}
load('lib/products.js','getProductById,UPSELL_ID,UPSELL_PRICE,BABYGIRL_PERFUME_ID,BABYGIRL_PERFUME_TEST_PRICE');
load('lib/newYearBogo.js','newYearBogoActive,bogoSavingsCents,BOGO_LABEL,BOGO_COPY,BOGO_START,BOGO_END,BOGO_NONSTACK');
load('lib/bodySprayPolicy.js','discountableCents,couponSavingsCents');
load('lib/shipping.js','shippingFor');
load('lib/firstOrderMist.js','ADDON_ID,ADDON_PRICE,ADDON_LABEL,hasMistOffer');
load('lib/checkoutRecoveryCode.js','isRecoveryCode');
load('lib/checkoutCodeFallback.js','findCheckoutCodeFallback');
load('lib/promos.js','findPromo,activePromo');
load('lib/shopPayQuote.js','quoteShopPayCart');
load('lib/validateCheckout.js','validateCheckout');
const {getProductById, bogoSavingsCents, newYearBogoActive, activePromo, findPromo, quoteShopPayCart, validateCheckout, BOGO_START, BOGO_END}=context;
const mist={id:'babygirl',quantity:1,price:28};
const perfume={id:'babygirl-perfume',quantity:1,price:59};
const daddy={id:'daddy-is-a-state-of-mind',quantity:1,price:28};
const pair=[mist,perfume];
assert.equal(bogoSavingsCents([mist],getProductById),0);
assert.equal(bogoSavingsCents(pair,getProductById),1400);
assert.equal(bogoSavingsCents([mist,daddy,{...perfume,quantity:2}],getProductById),4350);
assert.equal(bogoSavingsCents([{...mist,quantity:3}],getProductById),1400);
assert.equal(bogoSavingsCents([mist,{id:'pick-your-role-duo',price:56,quantity:1}],getProductById),0);
assert.equal(bogoSavingsCents([mist,{...daddy,price:14,firstOrderMist:true}],getProductById),0);
assert.equal(bogoSavingsCents([{...mist,price:0.01},perfume],getProductById),0);
const mixed=await quoteShopPayCart([{...mist,price:0.01},{...perfume,price:0.01}],'');
assert.deepEqual([mixed.subtotal,mixed.discount,mixed.shipping,mixed.total],[87,14,0,73]);
assert.equal(mixed.discountCode,context.BOGO_LABEL);
assert.equal((await quoteShopPayCart([{...mist,quantity:2}],'')).total,42);
assert.equal((await quoteShopPayCart([mist],'ICONIC15')).total,28.8);
await assert.rejects(quoteShopPayCart(pair,'ICONIC15'),/can’t be combined/);
await assert.rejects(validateCheckout({items:pair,amount:72.99}),/total changed/);
assert.equal((await validateCheckout({items:pair,amount:73})).total,73);
const firstOrder = await quoteShopPayCart([mist,{...daddy,firstOrderMist:true}],'',undefined,{firstOrderMistAllowed:true});
assert.equal(firstOrder.total,42);
assert.equal(activePromo().type,'bogo');
assert.match(activePromo().banner,/AUTOMATIC.*CAN’T COMBINE.*JAN 4 PT/);
assert.equal(findPromo('JINGLE15'),null);
assert.equal(newYearBogoActive(BOGO_START-1),false);
assert.equal(newYearBogoActive(BOGO_START),true);
assert.equal(BOGO_END,Date.parse('2027-01-05T00:00:00-08:00'));
assert.equal(newYearBogoActive(Date.parse('2027-01-01T00:00:00-08:00')),true);
assert.equal(newYearBogoActive(BOGO_END-1),true);
assert.equal(newYearBogoActive(BOGO_END),false);
instant=BOGO_END;
assert.equal((await quoteShopPayCart(pair,'ICONIC15')).discount,13.05);
assert.notEqual(activePromo()?.type,'bogo');
console.log('PASS: auto BOGO, lower-price pair, odd/repeated quantity, excludes sets and discounted goods, canonical tamper-proof totals, rejects stacking, unaffected single-item coupons, first-order offer prevented during campaign, banner, PT time boundaries, regular codes resume.');
