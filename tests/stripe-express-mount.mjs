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
async function fixture({offerEmail, amount = 33} = {}) {
  let height = 8, frame, timers = new Map(), id = 0, slots = [], effects = [], cursor = 0, handlers, releaseStripe, failStripe, providerAmount = amount;
  const counts = { api: 0, elements: 0, destroyed: 0, settled: 0, script: 0, confirm: 0 };
  const React = {
    createElement: (type, props, ...children) => ({type, props: {...props, children}}),
    useState: value => { const i = cursor++; slots[i] ??= value; return [slots[i], v => { slots[i] = v; }]; },
    useRef: value => { const i = cursor++; return slots[i] ??= {current: value}; },
    useEffect: cb => { const i = cursor++; if (!slots[i]) { slots[i] = true; effects.push(cb); } },
  };
  const props = {amount, firstOrderMistEmail: offerEmail, items: [{id: 'p', quantity: 1, price: 28}], getContext: () => ({}), onSettled: () => counts.settled++};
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
    createExpressCheckoutElement: () => {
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
    stripeJs: {loadStripe: () => {
      counts.script++;
      return new Promise((resolve, reject) => {
        releaseStripe = () => resolve(() => ({initCheckoutElementsSdk: mockSDK}));
        failStripe = () => reject(new Error('blocked'));
      });
    }},
    paymentFetch: {paymentFetch: async (_url, options) => {
      counts.api++;
      assert.equal(JSON.parse(options.body).checkoutFlow, 'express');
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
    return tree;
  }
  render();
  const close = effects[0]();
  async function runTimer(delay) {
    const hit = [...timers].find(([,r]) => r.ms === delay);
    assert.ok(hit, 'timer ' + delay);
    timers.delete(hit[0]);
    hit[1].f();
    await pump();
  }
  return {counts, props, render, close, runTimer, height: n => height = n, handlers: () => handlers, providerAmount: n => providerAmount = n,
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
for (let i = 0; i < 17; i++) await qa.runTimer(125);
assert.equal(qa.counts.settled, 0);
assert.equal(qa.counts.elements, 1);
await qa.runTimer(125);
assert.equal(qa.counts.elements, 2);
assert.equal(qa.counts.api, 1, 'the retry reuses the same Stripe session');
qa.height(56);
qa.handlers().ready({availablePaymentMethods: {amazonPay: true}});
assert.equal(qa.counts.settled, 1);
assert.doesNotMatch(JSON.stringify(qa.render()), /Loading express options/);
await qa.handlers().confirm({expressPaymentType:'amazon_pay'});
assert.equal(qa.counts.confirm, 1);
qa.close();
assert.equal(qa.counts.destroyed, 2);

const delayed = await fixture();
await delayed.release();
delayed.handlers().ready({availablePaymentMethods: {amazonPay: true}});
for (let i = 0; i < 12; i++) await delayed.runTimer(125);
delayed.height(56);
await delayed.runTimer(125);
assert.equal(delayed.counts.elements, 1, 'a slow valid frame was not destroyed early');
assert.equal(delayed.counts.settled, 1);
assert.match(JSON.stringify(delayed.render()), /"data-checkout-state":"ready"/);
delayed.close();

const recover = await fixture();
await recover.fail();
assert.equal(recover.counts.script, 2);
await recover.release();
const old = recover.handlers();
old.loaderror();
assert.equal(recover.counts.elements, 2);
await old.confirm({paymentFailed() {}});
assert.equal(recover.counts.confirm, 0, 'an old iframe cannot confirm');
await recover.runTimer(5500);
assert.equal(recover.counts.settled, 1, 'the no-ready retry terminates');
assert.equal(recover.counts.api, 1);
assert.equal(recover.render().props.children[0].props['aria-hidden'], true);
recover.close();

const ineligible = await fixture();
await ineligible.release();
ineligible.handlers().ready({availablePaymentMethods: {}});
assert.equal(ineligible.counts.elements, 1);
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
  window, document: {head: {appendChild: s => tags.push(s)}, createElement: () => ({remove() {this.removed = true;}})},
  setTimeout: (fn, ms) => { assert.equal(ms, 5000); timers.set(++next, fn); return next; },
  clearTimeout: id => timers.delete(id),
})});
await loader.link(() => {});
await loader.evaluate();
const {loadStripe} = loader.namespace;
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
