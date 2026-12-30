import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/package.json');
const babel = require('next/dist/compiled/babel/core');
const {code} = babel.transformFileSync('components/ExpressStripeCheckout.jsx', {
  babelrc: false, configFile: false,
  presets: [[require.resolve('next/babel'), {'preset-env': {modules: false, targets: {node: 'current'}}, 'preset-react': {runtime: 'classic'}}]],
});
async function pump() { for (let i = 0; i < 16; i++) await Promise.resolve(); }
async function fixture({offerEmail, amount = 33, preparing = false} = {}) {
  let height = 8, frame, timers = new Map(), id = 0, slots = [], effects = [], cursor = 0, handlers, releaseStripe, failStripe, providerAmount = amount;
  const pixelMatches=[];
  const counts = { api: 0, elements: 0, destroyed: 0, settled: 0, script: 0, confirm: 0 };
  let sharedStripe;
  const React = {
    createElement: (type, props, ...children) => ({type, props: {...props, children}}),
    useState: value => { const i = cursor++; slots[i] ??= value; return [slots[i], v => { slots[i] = v; }]; },
    useRef: value => { const i = cursor++; return slots[i] ??= {current: value}; },
    useEffect: (cb, deps) => {
      const i = cursor++;
      const previous = slots[i];
      if (!previous || !deps.every((value, j) => Object.is(value, previous.deps[j]))) {
        const slot = slots[i] = { deps };
        effects.push(() => { previous?.cleanup?.(); slot.cleanup = cb(); });
      }
    },
  };
  const props = {amount, preparing, firstOrderMistEmail: offerEmail, items: [{id: 'p', quantity: 1, price: 28}], getContext: () => ({}), onSettled: () => counts.settled++};
  const context = vm.createContext({
    process: {env: {NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'mock'}},
    window: {matchMedia: () => ({matches: false}), location: {assign: () => {}}},
    AbortController,
    setTimeout: (f, ms) => { timers.set(++id, {f, ms}); return id; },
    clearTimeout: k => timers.delete(k),
  });
  const mockSDK = () => ({
    loadActions: async () => ({type: 'success', actions: {
      getSession: () => ({ currency: 'USD', total: { total: { minorUnitsAmount: Math.round(providerAmount * 100) } } }),
      confirm: async payload => {
        if (offerEmail) assert.equal(payload.email, offerEmail);
        counts.confirm++; return {type: 'success', session: {id: 'mock'}};
      },
    }}),
    createExpressCheckoutElement: options => {
      assert.equal(options.paymentMethods?.link, 'never', 'hide Link in express checkout');
      assert.deepEqual(Object.keys(options.paymentMethods), ['link'], 'other wallets retain Stripe defaults');
      counts.elements++;
      handlers = {};
      frame = {getBoundingClientRect: () => ({height})};
      const events = handlers;
      return {on: (event, cb) => { events[event] = cb; }, mount: () => {}, destroy: () => { counts.destroyed++; }};
    },
  });
  const mod = new vm.SourceTextModule(code, {context});
  const fixtures = {
    react: {default: React},
    fbPixel: {rememberPixelPaymentEmail:(session,email)=>pixelMatches.push({session,email})},
    stripeJs: {loadStripe: () => {
      if (sharedStripe) return sharedStripe;
      counts.script++;
      sharedStripe = new Promise((resolve, reject) => {
        releaseStripe = () => resolve(() => ({initCheckoutElementsSdk: mockSDK}));
        failStripe = () => { sharedStripe = undefined; reject(new Error('blocked')); };
      });
      return sharedStripe;
    }},
    paymentFetch: {paymentFetch: async (_url, options) => {
      counts.api++;
      const data = JSON.parse(options.body);
      assert.equal(data.checkoutFlow, 'express');
      counts.lastAmount = data.amount;
      counts.lastCode = data.discountCode;
      return {ok: true, json: async () => ({clientSecret: 'mock'})};
    }},
    experiments: {exposedExperiments: () => ({})}, theme: {T: {ink: '#000'}},
  };
  await mod.link(async spec => {
    if (spec.includes('checkoutRecoveryCode')) return new vm.SourceTextModule(fs.readFileSync('lib/checkoutRecoveryCode.js','utf8'),{context});
    if (spec.includes('stripeExpressCheckout')) return new vm.SourceTextModule(fs.readFileSync('lib/stripeExpressCheckout.js','utf8'),{context});
    const vals = spec.startsWith('@babel/runtime/') ? {default: require('next/dist/compiled/' + spec)} : fixtures[spec.split('/').at(-1)];
    return new vm.SyntheticModule(Object.keys(vals), function () {
      for (const [k,v] of Object.entries(vals)) this.setExport(k,v);
    }, {context});
  });
  await mod.evaluate();
  function render() {
    cursor = 0;
    const tree = mod.namespace.default(props);
    const walk = node => {
      if (!node || typeof node !== 'object') return;
      if (node.props?.ref) node.props.ref.current = {querySelectorAll: () => frame ? [frame] : []};
      for (const child of node.props?.children || []) walk(child);
    };
    walk(tree);
    for (const effect of effects.splice(0)) effect();
    return tree;
  }
  render();
  const close = () => { for (const slot of slots) slot?.cleanup?.(); };
  async function runTimer(delay) {
    const hit = [...timers].find(([,r]) => r.ms === delay);
    assert.ok(hit, 'timer ' + delay);
    timers.delete(hit[0]);
    hit[1].f();
    await pump();
  }
  return {counts, pixelMatches, props, render, close, runTimer, height: n => height = n, handlers: () => handlers, providerAmount: n => providerAmount = n,
    release: async () => { releaseStripe(); await pump(); },
    fail: async () => { failStripe(); await pump(); }};
}

const qa = await fixture();
assert.equal(qa.counts.api, 1, 'the session request starts before Stripe.js arrives');
assert.equal(qa.counts.elements, 0);
assert.match(JSON.stringify(qa.render()), /Loading express options/);
await qa.release();
assert.equal(qa.counts.elements, 1);
qa.handlers().ready({availablePaymentMethods: {amazonPay: true}});
for (let i = 0; i < 48; i++) await qa.runTimer(60);
assert.equal(qa.counts.settled, 0);
assert.equal(qa.counts.elements, 1, 'do not recreate a slow Stripe frame');
assert.equal(qa.counts.api, 1);
qa.height(56);
await qa.runTimer(60);
assert.equal(qa.counts.settled, 1);
assert.doesNotMatch(JSON.stringify(qa.render()), /Loading express options/);
await qa.handlers().confirm({expressPaymentType:'amazon_pay',billingDetails:{email:'wallet@example.test'}});
assert.equal(qa.counts.confirm, 1);
assert.deepEqual(qa.pixelMatches.at(-1),{session:'mock',email:'wallet@example.test'});
qa.close();
assert.equal(qa.counts.destroyed, 1);

const delayed = await fixture();
await delayed.release();
delayed.handlers().ready({availablePaymentMethods: {}});
await delayed.runTimer(750);
assert.equal(delayed.counts.destroyed, 0, 'initially empty wallet list does not destroy the provider frame');
assert.equal(delayed.render().props.children[0].props['aria-hidden'], true, 'the unusable row does not obstruct card checkout');
await delayed.handlers().confirm({paymentFailed() {}});
assert.equal(delayed.counts.confirm, 0, 'hidden wallet cannot confirm while eligibility is pending');
delayed.height(56);
delayed.handlers().availablepaymentmethodschange({paymentMethods:{amazonPay:{available:true}}});
await pump();
assert.equal(delayed.counts.elements, 1, 'late wallet eligibility uses the original frame');
assert.equal(delayed.counts.settled, 1);
assert.match(JSON.stringify(delayed.render()), /"data-checkout-state":"ready"/);
delayed.close();

const pricing = await fixture({preparing: true});
assert.equal(pricing.counts.api, 0, 'no wallet session using a provisional total');
assert.equal(pricing.counts.script, 1, 'SDK loading overlaps promo verification');
assert.match(JSON.stringify(pricing.render()), /Loading express options/);
Object.assign(pricing.props, {preparing:false, amount:28.8, discountCode:'JINGLE15'});
pricing.render();
assert.equal(pricing.counts.api, 1);
assert.equal(pricing.counts.script, 1, 'the priced session reuses the warmup');
assert.equal(pricing.counts.lastAmount, 28.8);
assert.equal(pricing.counts.lastCode, 'JINGLE15');
await pricing.release();
pricing.height(48);
pricing.handlers().ready({availablePaymentMethods:{googlePay:true}});
await pump();
assert.match(JSON.stringify(pricing.render()), /"data-checkout-state":"ready"/);
const oldPrice = pricing.handlers();
Object.assign(pricing.props, {amount:33, discountCode:''});
assert.match(JSON.stringify(pricing.render()), /"data-checkout-state":"loading"/, 'do not expose old-price wallet during transition');
await oldPrice.confirm({paymentFailed() {}});
assert.equal(pricing.counts.confirm, 0, 'old-price wallet cannot confirm');
assert.equal(pricing.counts.api, 2, 'new total gets a newly verified session');
pricing.close();

const recover = await fixture();
await recover.fail();
assert.equal(recover.counts.script, 2);
await recover.release();
const old = recover.handlers();
old.loaderror();
assert.equal(recover.counts.elements, 2);
await old.confirm({paymentFailed() {}});
assert.equal(recover.counts.confirm, 0, 'an old iframe cannot confirm');
await recover.runTimer(12500);
assert.equal(recover.counts.settled, 1, 'the no-ready retry terminates');
assert.equal(recover.counts.api, 1);
assert.equal(recover.render().props.children[0].props['aria-hidden'], true);
recover.close();

const ineligible = await fixture();
await ineligible.release();
ineligible.handlers().ready({availablePaymentMethods: {}});
await ineligible.runTimer(750);
assert.equal(ineligible.counts.elements, 1);
assert.equal(ineligible.counts.settled, 0);
assert.equal(ineligible.render().props.children[0].props['aria-hidden'], true);
await ineligible.runTimer(12500);
assert.equal(ineligible.counts.destroyed, 1, 'unsupported browsers release the unused iframe at the deadline');
assert.equal(ineligible.counts.settled, 1);
assert.equal(ineligible.render().props.children[0].props['aria-hidden'], true);
ineligible.close();

const stalled = await fixture();
await stalled.runTimer(12500);
await stalled.release();
assert.equal(stalled.counts.elements, 0, 'a late script cannot mount after the checkout deadline');
assert.equal(stalled.counts.settled, 1);
stalled.close();

const offer = await fixture({offerEmail:'new@example.test', amount:47});
await offer.release();
offer.height(56);
offer.handlers().ready({availablePaymentMethods:{applePay:true}});
await pump();
assert.match(JSON.stringify(offer.render()), /"data-checkout-state":"ready"/);
let declined = 0;
const event = email => ({expressPaymentType:'amazon_pay',billingDetails:{email},paymentFailed:()=>declined++});
await offer.handlers().confirm(event('different@example.test'));
assert.equal(declined,1);
assert.equal(offer.counts.confirm,0);
assert.match(JSON.stringify(offer.render()),/or pay by card/);
offer.providerAmount(42);
await offer.handlers().confirm(event('new@example.test'));
assert.equal(declined,2);
assert.equal(offer.counts.confirm,0);
assert.match(JSON.stringify(offer.render()),/different total/);
offer.providerAmount(47);
await offer.handlers().confirm(event('NEW@EXAMPLE.TEST'));
assert.equal(offer.counts.confirm,1);
offer.close();

const source = fs.readFileSync('lib/stripeJs.js', 'utf8');
const tags = [];
const window = {};
let next = 0; const timers = new Map();
const loader = new vm.SourceTextModule(source, {context: vm.createContext({
  window, document: {head: {appendChild: s => tags.push(s)},
    querySelector: selector => tags.find(tag => tag.rel === 'preconnect' && selector.includes(tag.href)),
    createElement: () => ({remove() {this.removed = true;}})},
  setTimeout: (fn, ms) => { assert.equal(ms, 5000); timers.set(++next, fn); return next; },
  clearTimeout: id => timers.delete(id),
})});
await loader.link(() => {});
await loader.evaluate();
const {loadStripe, preconnectStripe} = loader.namespace;
preconnectStripe();
preconnectStripe();
assert.deepEqual(tags.map(tag => tag.href), ['https://js.stripe.com', 'https://b.stripecdn.com']);
tags.length = 0;
const first = loadStripe();
assert.equal(loadStripe(), first, 'cart and checkout share a pending script');
tags[0].onload(); // Event fired but Stripe never appeared, e.g. a partial load.
await assert.rejects(first, /could not load/);
assert.equal(tags[0].removed, true);
const second = loadStripe();
assert.equal(tags.length, 2);
window.Stripe = () => {};
tags[1].onload();
assert.equal(await second, window.Stripe);
assert.equal(await loadStripe(), window.Stripe);
assert.equal(tags.length, 2);
console.log('PASS upfront wallet, delayed mount, retry, stale-element guard, and first-order wallet email/amount with card fallback guidance.');

const discountSource = fs.readFileSync('lib/automaticCheckoutDiscount.js', 'utf8');
let now = 100, requests = 0, failDiscount = false;
const discountFixture = new vm.SourceTextModule(discountSource, {context:vm.createContext({
  Date:{now: () => now}, AbortController, setTimeout, clearTimeout,
  fetch: async (url, options) => {
    requests++;
    assert.equal(url, '/api/validate-discount');
    assert.deepEqual(JSON.parse(options.body), {code: 'JINGLE15'});
    if (failDiscount) throw new Error('offline');
    return {ok:true, json: async () => ({valid:true, code:'JINGLE15', type:'percent', value:15})};
  },
})});
await discountFixture.link(() => {});
await discountFixture.evaluate();
const warm = discountFixture.namespace.automaticCheckoutDiscount;
const cartWarm = warm();
assert.equal(warm(), cartWarm, 'opening the cart and checkout share one automatic-code request');
assert.equal((await cartWarm).value, 15);
assert.equal(requests, 1);
now += 16000;
failDiscount = true;
assert.equal((await warm()).error, true);
failDiscount = false;
assert.equal((await warm()).valid, true, 'a failed warmup does not poison checkout');
assert.equal(requests, 3);
console.log('PASS automatic-code warmup deduplicates, expires, and recovers without creating a payment session.');
