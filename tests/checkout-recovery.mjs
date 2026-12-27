import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const storage = new Map(), sessions = new Map();
const kv = async ([op, key, value, ...args]) => {
  if (op === 'GET') return storage.get(key) ?? null;
  if (op === 'SET') {
    if (args.includes('NX') && storage.has(key)) return null;
    storage.set(key, value); return 'OK';
  }
  if (op === 'EVAL' && value === '1') {
    const [lock, nonce] = args;
    if (storage.get(lock) === nonce) storage.delete(lock);
    return 1;
  }
  if (op === 'INCR') return 1;
  if (op === 'EXPIRE') return 1;
  throw new Error(`Unexpected storage command: ${op}`);
};
const origin = 'https://store.example.test';
const env = {
  CRON_SECRET: 'local-tests-only',
  STRIPE_CHECKOUT_ORIGIN: origin,
  NEXT_PUBLIC_SI_DADDY_FIRST_ORDER_TEST: 'true',
};
const context = vm.createContext({ newYearBogoActive: () => false, bogoSavingsCents: () => 0, console, URL, Buffer, process: { env }, setTimeout,
  createHash: crypto.createHash, createHmac: crypto.createHmac, randomUUID: crypto.randomUUID, crypto,
  stripeKV: kv, stripeCheckoutEnabled: () => true,
  isExcludedTraffic: () => true, snapshotExperimentAttribution: () => null, getBrowserContext: () => ({}),
  qualifiesForFirstOrderMist: async () => false,
  puertoRicoShippingAddressError: () => null,
  getDiscounts: async () => [{ code: 'QA15', type: 'percent', value: 15 }],
  findPromo: () => null, verifyOffer: () => null, offerSavings: () => 0, offerLabel: () => '', offerEconomics: () => ({}),
  withBringBackAvailability: product => product, getBringBackCount: async () => 0, RETURN_PRODUCT: 'not-used',
});
function load(path, exports) {
  const source = readFileSync(path,'utf8').replace(/^import .*\n/gm,'').replace(/export default async function handler/, 'async function handler').replace(/\bexport /g,'');
  Object.assign(context, vm.runInContext(`(() => { ${source}\nreturn {${exports}}; })()`,context));
}

load('lib/checkoutRecoveryCode.js','isRecoveryCode,RECOVERY_PERCENT');
load('lib/checkoutRecoveryOffer.js','getRecoveryOffer,issueRecoveryCode,markRecoveryOfferRedeemed');
load('lib/checkoutRecoveryCopy.js','recoveryEmail,canSendRecoveryDiscount,RECOVERY_DELAYS_MS,recoveryReleaseTime');
load('lib/firstOrderMist.js','checkoutEmail,MIST_TEST_ON,hasMistOffer,ADDON_ID,ADDON_PRICE,ADDON_LABEL');
load('lib/firstOrderMistSession.js','recoveryStripeSession,firstOrderStripeSession');
load('lib/stripeExpressCheckout.js','walletSessionFields,EXPRESS_COUNTRIES');
load('lib/products.js','getProductById,UPSELL_ID,UPSELL_PRICE,BABYGIRL_PERFUME_ID,BABYGIRL_PERFUME_TEST_PRICE,BABYGIRL_PRICE_TEST');
load('lib/bodySprayPolicy.js','discountableCents,couponSavingsCents');
load('lib/shipping.js','shippingFor');
load('lib/shopPayQuote.js','quoteShopPayCart');
load('lib/validateCheckout.js','validateCheckout');
load('lib/abandonedCheckout.js','dueCheckoutStep,sendViaResend,runAbandonedCheckoutEmails');
load('pages/api/stripe/session.js','handler');
const sessionHandler = context.handler;
load('pages/api/validate-discount.js','handler');

const stage = { email:'checkout-fixture@example.test', consent:true, lastCheckoutAt:new Date().toISOString(), checkoutRecoveryPermission:true, checkoutRecoveryConflictingOffer:false, cart:[{id:'babygirl',quantity:1}] };
const at = Date.parse(stage.lastCheckoutAt);
const timing = Array.from(context.RECOVERY_DELAYS_MS);
assert.deepEqual(timing, [30*60_000,6*3600_000,24*3600_000]);
const orders = new Map();
assert.equal(context.dueCheckoutStep(stage, at+timing[0]-1, orders, true), -1);
for (let index=0;index<timing.length;index++) {
  const past = index ? {checkoutAt:stage.lastCheckoutAt,step:index-1,sentAt:new Date(at+timing[index-1]).toISOString()} : null;
  const sub = {...stage,checkoutRecovery:past};
  assert.equal(context.dueCheckoutStep(sub, at+timing[index]-1, orders, true), -1);
  assert.equal(context.dueCheckoutStep(sub, at+timing[index], orders, true), index);
  assert.equal(context.dueCheckoutStep({...sub,unsubscribedAt:stage.lastCheckoutAt}, at+timing[index], orders, true), -1);
  assert.equal(context.dueCheckoutStep({...sub,lastOrderAt:stage.lastCheckoutAt}, at+timing[index], orders, true), -1);
}
assert.equal(context.dueCheckoutStep({...stage,checkoutRecovery:{checkoutAt:stage.lastCheckoutAt,step:0,sentAt:new Date(at+timing[0]).toISOString()}}, at+timing[1], orders),-1);
assert.equal(context.recoveryReleaseTime({}),null);
assert.equal(context.recoveryReleaseTime({NEXT_PUBLIC_SI_CHECKOUT_RECOVERY:'true',SI_CHECKOUT_RECOVERY_START_AT:stage.lastCheckoutAt}),at);
assert.equal(context.canSendRecoveryDiscount(stage),true);
assert.equal(context.canSendRecoveryDiscount({...stage,checkoutRecoveryPermission:false}),false);
assert.equal(context.canSendRecoveryDiscount({...stage,checkoutRecoveryConflictingOffer:true}),false,'keep the old $14 Daddy quote out of a plain SKU restore');
let emailBody;
context.fetch = async (_url, req) => { emailBody=JSON.parse(req.body); return {ok:true,json:async()=>({id:'fixture'})}; };
env.RESEND_API_KEY = 'local-fixture';
const code = await context.issueRecoveryCode({email:stage.email,checkoutAt:stage.lastCheckoutAt});
assert.equal(code,await context.issueRecoveryCode({email:stage.email,checkoutAt:stage.lastCheckoutAt}));
assert.notEqual(code,await context.issueRecoveryCode({email:'different@example.test',checkoutAt:stage.lastCheckoutAt}));
assert.equal(await context.getRecoveryOffer('anything'),null);
const old = await context.getRecoveryOffer(code);
assert.equal(old.value,15);
for (let step=0;step<timing.length;step++) {
  const input = { step, code, link:'https://store.example.test/checkout?restore=babygirl%3A1', unsub:'https://store.example.test/unsubscribe', physicalAddress:'123 Fixture St, Los Angeles, CA 90000' };
  const email = context.recoveryEmail(input);
  assert.match(email.subject,/15%/); assert.match(email.text,/15%/);
  assert.ok(email.text.includes(code)); assert.ok(email.text.includes(input.link));
  assert.ok(email.text.includes(input.physicalAddress)); assert.ok(email.text.includes(input.unsub));
  await context.sendViaResend({to:stage.email,...email});
  assert.ok(emailBody.text); assert.ok(!('html' in emailBody));
  assert.equal(emailBody.headers['List-Unsubscribe-Post'],'List-Unsubscribe=One-Click');
  assert.throws(()=>context.recoveryEmail({...input,physicalAddress:''}),/not ready/);
}

const regular = await context.quoteShopPayCart(stage.cart,'QA15');
assert.equal(regular.total,28.80);
const trusted = await context.quoteShopPayCart(stage.cart,code,null,{recoveryOffer:old});
assert.deepEqual([trusted.subtotal,trusted.discount,trusted.shipping,trusted.total],[28,4.20,5,28.80]);
await assert.rejects(()=>context.quoteShopPayCart(stage.cart,code),/no longer valid/);

let creates = 0;
const attempts = new Map();
const stripe = { checkout:{sessions:{
  retrieve:async id=>sessions.get(id),
  expire:async id=>{ const s=sessions.get(id); assert.equal(s.status,'open'); s.status='expired'; return s; },
  create:async (params, options)=>{
    if (attempts.has(options.idempotencyKey)) return attempts.get(options.idempotencyKey);
    const id=`cs_test_${++creates}`;
    const s={ id, params, options, status:'open', payment_status:'unpaid', client_secret:`qa_secret_${id}`};
    sessions.set(id,s); attempts.set(options.idempotencyKey,s);
    return s;
  }
}} };
context.getStripe=()=>stripe;
const begin=async body=>{
  const res={status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
  await sessionHandler({method:'POST',headers:{origin},body},res);
  return res;
};
const input = { items:stage.cart, amount:28.8, discountCode:code };
const check = async code => {
  const res={status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
  await context.handler({method:'POST',body:{code}},res);
  return res.body;
};
const discountPreview=await check(code);
assert.equal(discountPreview.value,15);
assert.ok(!('email' in discountPreview) && !('key' in discountPreview));
assert.equal((await begin({...input,firstOrderMistEmail:stage.email,checkoutFlow:'delivery'})).code,400);
assert.equal((await begin({...input,amount:1,checkoutFlow:'express'})).code,400);
const [express, card] = await Promise.all(['express','delivery'].map(checkoutFlow=>begin({...input, checkoutFlow})));
assert.equal(express.code,200); assert.equal(card.code,200);
assert.equal(express.body.clientSecret,card.body.clientSecret);
assert.equal(creates,1,'ordinary and wallet share one provider session');
const active=sessions.get(card.body.sessionId);
assert.equal(active.params.line_items[0].price_data.unit_amount,2380);
assert.equal(active.params.shipping_options[0].shipping_rate_data.fixed_amount.amount,500);
assert.equal(active.params.customer_email,stage.email);
const replacement = await begin({...input,checkoutFlow:'delivery',items:[{id:'babygirl',quantity:2}],amount:52.60});
assert.equal(replacement.code,200);
assert.equal(active.status,'expired','changed order retires the original discounted session');
const newer = sessions.get(replacement.body.sessionId);
newer.payment_intent={status:'processing'};
assert.equal((await begin({...input, checkoutFlow:'express'})).code,409);
assert.equal(creates,2);
await context.markRecoveryOfferRedeemed(old.key,'pi_fixture');
assert.equal((await check(code)).valid,false);
assert.equal((await begin({...input, checkoutFlow:'express'})).code,400);
assert.equal(creates,2);
console.log('PASS: 30m/6h/24h without old-journey compression, purchase/opt-out/offer holds, text-only MIME, stable code, $28.80 actual quote, shared wallet/card payment session, replacement and single use.');

// Run the actual cron logic with controlled time, verified settings, and no
// network. Only the one eligible, fresh, non-purchasing shopper gets mail.
let now = at + timing[0];
const mockSent = [];
const after = (hours) => new Date(now - hours * 3600_000).toISOString();
const cohort = [
  {...stage,key:stage.email,cart:[{id:'babygirl',quantity:1,price:28}]},
  {...stage,key:'optout@example.test',email:'optout@example.test',unsubscribedAt:stage.lastCheckoutAt},
  {...stage,key:'paid@example.test',email:'paid@example.test',lastOrderAt:stage.lastCheckoutAt},
  {...stage,key:'held-addon@example.test',email:'held-addon@example.test',checkoutRecoveryConflictingOffer:true},
  {...stage,key:'suppressed@example.test',email:'suppressed@example.test'},
  {...stage,key:'pricechanged@example.test',email:'pricechanged@example.test',cart:[{id:'babygirl',quantity:1,price:20}]},
].map(s=>({...s,lastCheckoutAt:after(.5)}));
class FakeDate extends Date { static now() { return now; } }
Object.assign(env, {NEXT_PUBLIC_SI_CHECKOUT_RECOVERY:'true',SI_CHECKOUT_RECOVERY_START_AT:new Date(at-60_000).toISOString()});
Object.assign(context, {
  Date:FakeDate,
  getSubscribers:async()=>cohort,
  getSubscriber:async key=>cohort.find(s=>s.key===key),
  getMarketingSubscribers:async()=>[{email:'suppressed@example.test',status:'suppressed'}],
  getOrders:async()=>[],dateKeysForRange:()=>[],
  claimOnce:async()=>true,getCheckoutLayoutTest:async()=>({enabled:false,type:'layout'}),
  getSettings:async()=>({physicalAddress:'123 Fixture St, Los Angeles, CA 90000'}),
  markAbandonedEmailSent:async(key, checkoutAt, _subject, _flow, step)=>{
    cohort.find(s=>s.key===key).checkoutRecovery={checkoutAt,step,sentAt:new Date(now).toISOString()};
  },
  bumpFlowStat:async()=>{},
  fetch:async(_url,req)=>{mockSent.push(JSON.parse(req.body));return {ok:true,json:async()=>({id:'fixture'})};},
});
for (const step of [0,1,2]) {
  now = at + timing[step];
  assert.equal((await context.runAbandonedCheckoutEmails()).sent,1);
}
assert.ok(mockSent.every(m=>m.to[0]===stage.email && !m.html && m.text.includes(code)));
assert.equal((await context.runAbandonedCheckoutEmails()).sent,0);
console.log('PASS: actual cron through all three deliveries using fixtures, no customer sends, only eligible recipients.');
