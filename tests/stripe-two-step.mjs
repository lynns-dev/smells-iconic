// Checkout-page regression test. Stripe, analytics, and contact storage are
// stubbed; the test does not use real cards, credentials, or network requests.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const babel = require('next/dist/compiled/babel/core');
const { code } = babel.transformFileSync('pages/checkout.jsx', {
  babelrc: false, configFile: false,
  presets: [[require.resolve('next/babel'), {'preset-env': {modules: false, targets: {node: 'current'}}, 'preset-react': {runtime: 'classic'}}]],
});
const layout = fs.readFileSync('components/OnePageCheckout.jsx', 'utf8');
const storeConfig = fs.readFileSync('lib/checkoutExperimentConfig.js', 'utf8');
const puertoRicoCode = fs.readFileSync('lib/puertoRicoShipping.js', 'utf8');
const fakeShipping = { name: 'Test Buyer', address: '1 Example Way', apt: '', city: 'Los Angeles', state: 'CA', zip: '90012', phone: '' };
const sampleEmail = 'buyer@example.test';

async function fixture(saved = null, singlePage = false, scenario = {}) {
  const slots = [];
  let index = 0;
  let submits = 0;
  const tracked = [];
  const discountCalls = [];
  const effects = [];
  let releaseManualDiscount;
  const React = {
    Fragment: Symbol('Fragment'),
    createElement: (type, props, ...children) => ({type, props: {...props, children}}),
    useState: initial => {
      const i = index++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useRef: value => {
      const i = index++;
      return slots[i] ??= {current: value};
    },
    useMemo: fn => {
      const i = index++;
      return slots[i] ??= fn();
    },
    useCallback: fn => fn,
    useEffect: (callback) => { effects.push(callback); },
  };
  const cart = { cart: [{id: 'babygirl', quantity: 1, price: 28}], total: 28, discountedTotal: 23.8,
    codeDiscountAmount: 4.2, appliedDiscount: {code: 'JINGLE15'}, hydrated: true, canApplyDiscount: true };
  if (scenario.fresh) {
    cart.appliedDiscount = null;
    cart.discountedTotal = 28;
    cart.codeDiscountAmount = 0;
  } else if (scenario.manual) {
    cart.appliedDiscount = {code:'BETTER20'};
    cart.discountedTotal = 22.4;
    cart.codeDiscountAmount = 5.6;
  }
  cart.applyDiscount = async (code, options) => {
    discountCalls.push({code, automatic:options?.automatic === true});
    if (scenario.delayedManual && !options?.automatic) await new Promise(resolve => { releaseManualDiscount = resolve; });
    if (!scenario.invalid && !options?.signal?.aborted) {
      cart.appliedDiscount = {code, automatic:options?.automatic === true};
      cart.discountedTotal = code === 'SAVE20' ? 22.4 : 23.8;
      cart.codeDiscountAmount = code === 'SAVE20' ? 5.6 : 4.2;
    }
    return {valid:!scenario.invalid, code};
  };
  cart.clearDiscount = () => { cart.appliedDiscount=null; cart.discountedTotal=28; cart.codeDiscountAmount=0; };
  cart.clearAutomaticDiscount = () => { if (cart.appliedDiscount?.automatic) cart.clearDiscount(); };
  const methods = {
    react: {default: React},
    navigation: {useRouter: () => ({query: {}})},
    useCart: {useCart: () => cart},
    useReviews: {useAllReviews: () => ({})},
    theme: {T: {ink: '#111', line: '#ddd'}, S: {}},
    deliveryEstimate: {checkoutDeliveryEstimate: () => 'Dec 12–16'},
    shipping: {shippingFor: () => 5},
    checkoutProgress: {loadCheckoutProgress: () => saved, saveCheckoutProgress: () => {}, clearCheckoutProgress: () => {}},
    checkoutStage: {setCheckoutStep: () => {}},
    cartTracking: {trackCart: name => tracked.push(name)},
    attribution: {getStoredAttribution: () => ({})},
    fbPixel: {generateEventId: () => 'test-event', fbTrack: () => {}, refreshPixelIdentity: () => {}},
    funnelTracking: {firstTimeToday: () => false, cartSignature: () => 'mock'},
    firstOrderMist: {ADDON_ID:'daddy-is-a-state-of-mind',ADDON_PRICE:14,MIST_TEST_ON:Boolean(scenario.daddy),checkoutEmail: e => e,hasMistOffer: () => Boolean(scenario.daddy)},
    experiments: {exposedExperiments: () => ({})},
    bodySprayPolicy: {couponSavingsCents: () => 0,discountableCents: () => 0},
    checkoutRecoveryCode: {isRecoveryCode: () => false},
    automaticCheckoutDiscount: {AUTOMATIC_CHECKOUT_CODE: 'JINGLE15'},
    identity: {rememberIdentity: () => {}, getIdentity: () => ({})},
    session: {getVisitorId: () => 'test-visitor', getSessionId: () => 'test-session'},
    consent: {SMS_CONSENT_TEXT: ''},
    products: {thumbImages: () => []},
    squareClient: Object.fromEntries(['createSquareCard','tokenizeSquareCard','createApplePayButton','createGooglePayButton','tokenizeWallet'].map(x => [x, () => { throw new Error('Unexpected Square method'); }])),
    qbPayments: {tokenizeCard: () => { throw new Error('Unexpected QuickBooks method'); }},
    paymentFetch: {paymentFetch: () => { throw new Error('Unexpected processor request'); }},
  };
  const context = vm.createContext({
    console, URLSearchParams, AbortController, setTimeout, clearTimeout, window: {location: {href: 'https://shop.example.test/checkout', search: scenario.search || ''}},
    process: {env: {NEXT_PUBLIC_STRIPE_CHECKOUT_ENABLED: 'true'}},
    fetch: async url => {
      assert.equal(url, '/api/subscribe', 'the browser never called a live API');
      return {ok: true};
    },
  });
  const mod = new vm.SourceTextModule(code, {context});
  await mod.link(spec => {
    const name = spec.split('/').at(-1).replace(/\.mjs$/, '');
    if (name === 'checkoutExperimentConfig') {
      return new vm.SourceTextModule(singlePage ? "export const CHECKOUT_WINNER = 'single_page';" : storeConfig, {context});
    }
    if (name === 'puertoRicoShipping') return new vm.SourceTextModule(puertoRicoCode, {context});
    const vals = spec.startsWith('@babel/runtime/') ? {default: require('next/dist/compiled/' + spec)}
      : spec === 'next/router' ? methods.navigation : methods[name] || {default: name};
    return new vm.SyntheticModule(Object.keys(vals), function () {
      for (const [k,v] of Object.entries(vals)) this.setExport(k, v);
    }, {context});
  });
  await mod.evaluate();
  function render() {
    index = 0;
    effects.length = 0;
    return mod.namespace.default();
  }
  const event = () => ({preventDefault() {}});
  function walk(node, visible = true) {
    if (!node || typeof node !== 'object') return [];
    if (Array.isArray(node)) return node.flatMap(n => walk(n, visible));
    if ((node.props?.hidden || node.props?.['aria-hidden'] === true) && visible) return [];
    return [node, ...walk(node.props?.children, visible)];
  }
  const visible = (match) => walk(render()).find(match);
  const button = name => visible(n => n.type === 'button' && n.props.children.includes(name));
  const form = name => visible(n => n.type === 'form' && n.props['aria-label'] === name);
  const wallet = () => visible(n => n.type === 'ExpressStripeCheckout');
  const fields = () => visible(n => n.type === 'DeferredStripePayment');
  const nearPayDiscount = () => visible(n => n.type === 'CheckoutDiscount');
  const nearPayTotal = () => visible(n => n.props['data-testid'] === 'checkout-pay-total');
  const summary = () => visible(n => n.type === 'OnePageCheckout').props.summary.props;
  const address = prefix => visible(n => n.type === 'AddressFields' && n.props.idPrefix === prefix);
  const email = () => visible(n => n.type === 'input' && n.props.type === 'email');
  function ready() {
    const p = fields().props;
    p.submitRef.current = async () => { submits++; };
    p.onReady(true);
  }
  async function runAutoDiscount() {
    render();
    const effect = effects.find(callback => String(callback).includes("applyDiscount(AUTOMATIC_CHECKOUT_CODE"));
    assert.ok(effect, 'the checkout schedules the automatic coupon effect');
    effect();
    await Promise.resolve();
    await Promise.resolve();
  }
  return {render, runAutoDiscount, discountCalls, wallet, fields, nearPayDiscount, nearPayTotal, summary, releaseManual: () => releaseManualDiscount(), address, email, form, button, event, ready, visible, tracked, submits: () => submits};
}
const qa = await fixture();
assert.equal(qa.wallet().props.amount, 28.8);
assert.equal(qa.wallet().props.discountCode, 'JINGLE15');
assert.equal(qa.wallet().props.freeShipping, false);
const firstWalletSettle = qa.wallet().props.onSettled;
assert.ok(qa.button('Continue to payment'));
assert.equal(qa.nearPayDiscount(), undefined, 'the second field is only on the payment step');
assert.equal(qa.fields(), undefined, 'manual payment fields do not appear on delivery');
assert.equal(qa.nearPayTotal(), undefined, 'the amount near Pay now is not on delivery');
const preloadedPayment = JSON.stringify(qa.render(), (key, value) => key === 'current' ? undefined : value);
assert.match(preloadedPayment, /DeferredStripePayment/, 'the Stripe payment host starts before delivery without showing its fields');
await qa.form('Contact and delivery').props.onSubmit(qa.event());
assert.ok(qa.visible(n => n.props.role === 'alert'), 'invalid delivery stays on step one');
assert.equal(qa.fields(), undefined);
qa.email().props.onChange({target: {value: sampleEmail}});
qa.address('ship').props.onChange({...fakeShipping, zip: '00901'});
await qa.form('Contact and delivery').props.onSubmit(qa.event());
assert.equal(qa.fields(), undefined, 'PR and state mismatch does not advance');
qa.address('ship').props.onChange(fakeShipping);
await qa.form('Contact and delivery').props.onSubmit(qa.event());
assert.ok(qa.fields(), 'valid delivery enters Stripe payment');
assert.equal(qa.email(), undefined, 'the delivery form is not visible on payment');
assert.equal(qa.wallet().props.onSettled, firstWalletSettle, 'wallet startup is not restarted on step change');
assert.equal(qa.fields().props.getPayload().shipping, fakeShipping);
assert.equal(qa.fields().props.getPayload().amount, 28.8);
assert.equal(qa.fields().props.getPayload().discountCode, 'JINGLE15');
assert.equal(qa.button('Pay now').props.disabled, true, 'not yet ready to pay');
qa.ready();
assert.equal(qa.button('Pay now').props.disabled, false);
const checkbox = qa.visible(n => n.type === 'input' && n.props.type === 'checkbox');
checkbox.props.onChange({target: {checked: false}});
assert.equal(qa.button('Pay now').props.disabled, true, 'separate billing requires a complete address');
qa.address('bill').props.onChange({...fakeShipping, address: '2 Example Way'});
assert.equal(qa.button('Pay now').props.disabled, false);
await qa.form('Payment details').props.onSubmit(qa.event());
assert.equal(qa.submits(), 1);
qa.button('Back to delivery').props.onClick();
assert.equal(qa.email().props.value, sampleEmail);
assert.equal(qa.address('ship').props.value, fakeShipping);
assert.equal(qa.fields(), undefined, 'visited payment details are hidden while editing delivery');
await qa.form('Contact and delivery').props.onSubmit(qa.event());
assert.ok(qa.fields());
assert.equal(qa.address('bill').props.value.address, '2 Example Way');
assert.equal(qa.submits(), 1, 'continue and back do not submit payment');
assert.deepEqual(qa.tracked, ['address','address']);

const resumed = await fixture({step: 2, email: sampleEmail, shipping: {...fakeShipping, city: 'San Juan', state: 'PR', zip: '00901'}});
assert.ok(resumed.form('Payment details'), 'valid PR delivery resumes at payment on reload');
assert.equal(resumed.fields().props.getBillingAddress().state, 'PR');
assert.ok(resumed.wallet());
const invalidResume = await fixture({step: 2, email: sampleEmail, shipping: {...fakeShipping, state: 'PR', zip: '90012'}});
assert.ok(invalidResume.form('Contact and delivery'), 'stale invalid address reloads at delivery');
const onePage = await fixture(null, true);
assert.ok(onePage.address('ship') && onePage.wallet() && onePage.fields(), 'single-page fallback still works');
assert.equal(onePage.button('Continue to payment'), undefined);
assert.equal(onePage.nearPayDiscount(), undefined, 'single-page layout keeps one entry point');
assert.equal(onePage.nearPayTotal(), undefined, 'the one-page variant is unchanged');
assert.match(layout, /checkout-pay-total\) \{ display: none; \}/);
assert.match(layout, /@media \(max-width: 760px\) \{[\s\S]*?checkout-pay-total\) \{\s*display: flex/);

const codeTest = await fixture({step: 2, email: sampleEmail, shipping: fakeShipping}, false, {delayedManual:true});
codeTest.ready();
assert.ok(codeTest.nearPayDiscount(), 'payment step adds a code field');
const paymentMarkup = JSON.stringify(codeTest.form('Payment details'), (key,val)=>key === 'current' ? undefined : val);
assert.ok(paymentMarkup.indexOf('CheckoutDiscount') < paymentMarkup.indexOf('Pay now'), 'discount is above Pay now');
assert.ok(paymentMarkup.indexOf('CheckoutDiscount') < paymentMarkup.indexOf('checkout-pay-total'));
assert.ok(paymentMarkup.indexOf('checkout-pay-total') < paymentMarkup.indexOf('Pay now'), 'mobile total is directly above Pay now');
const getDisplayedTotal = qa => qa.nearPayTotal().props.children[1].props.children.join('');
assert.equal(getDisplayedTotal(codeTest), '$28.80');
assert.equal(codeTest.summary().appliedDiscount.code, 'JINGLE15');
assert.equal(codeTest.nearPayDiscount().props.appliedDiscount.code, 'JINGLE15');
codeTest.nearPayDiscount().props.setDiscountCode('SAVE20');
assert.equal(codeTest.summary().discountCode, 'SAVE20', 'both inputs mirror the same draft');
const applyPromise = codeTest.nearPayDiscount().props.handleApplyDiscount();
assert.equal(codeTest.nearPayDiscount().props.checkingDiscount, true);
assert.equal(codeTest.summary().checkingDiscount, true);
assert.equal(codeTest.button('Pay now').props.disabled, true, 'do not charge the old price while validating');
assert.equal(codeTest.wallet().props.disabled, true, 'a wallet cannot confirm the old price either');
await codeTest.form('Payment details').props.onSubmit(codeTest.event());
assert.equal(codeTest.submits(), 0);
await codeTest.summary().handleApplyDiscount('OTHER20');
assert.equal(codeTest.discountCalls.length, 1, 'both controls share a single in-flight validation');
codeTest.releaseManual();
await applyPromise;
assert.equal(codeTest.nearPayDiscount().props.checkingDiscount, false);
assert.equal(codeTest.summary().appliedDiscount.code, 'SAVE20');
assert.equal(codeTest.nearPayDiscount().props.appliedDiscount.code, 'SAVE20');
assert.equal(codeTest.summary().grandTotal, 27.4, 'one 20% discount plus $5 standard shipping');
assert.equal(getDisplayedTotal(codeTest), '$27.40', 'mobile total updates with the exact checkout amount');
assert.equal(codeTest.fields().props.getPayload().amount, 27.4);
assert.equal(codeTest.wallet().props.amount, 27.4);
assert.equal(codeTest.submits(), 0, 'applying a code never submits payment');
console.log('PASS two-step delivery validation, upfront express, unchanged price/coupon, step navigation, guarded payment, separate billing, and Puerto Rico resume.');

const jingle = await fixture(null, false, {fresh:true});
assert.equal(jingle.wallet().props.preparing, true, 'wait for the coupon before mounting any wallet');
await jingle.runAutoDiscount();
assert.deepEqual(jingle.discountCalls,[{code:'JINGLE15',automatic:true}]);
assert.equal(jingle.wallet().props.amount, 28.8);
assert.equal(jingle.wallet().props.discountCode, 'JINGLE15');
assert.equal(jingle.wallet().props.preparing, false);
jingle.email().props.onChange({target: {value: sampleEmail}});
jingle.address('ship').props.onChange(fakeShipping);
await jingle.form('Contact and delivery').props.onSubmit(jingle.event());
assert.equal(jingle.fields().props.getPayload().discountCode, 'JINGLE15');
assert.equal(jingle.fields().props.getPayload().amount, 28.8);

const optedOut = await fixture({promoDismissed:true}, false, {fresh:true});
await optedOut.runAutoDiscount();
assert.equal(optedOut.discountCalls.length, 0);
assert.equal(optedOut.wallet().props.amount, 33);
const manual = await fixture(null, false, {manual:true});
await manual.runAutoDiscount();
assert.equal(manual.discountCalls.length, 0);
assert.equal(manual.wallet().props.discountCode, 'BETTER20');
const recovery = await fixture(null, false, {fresh:true,search:'?utm_content=recovery_text_1'});
await recovery.runAutoDiscount();
assert.equal(recovery.discountCalls.length, 0, 'recipient recovery offers remain separate from JINGLE15');
assert.equal(recovery.wallet().props.discountCode, '');
const daddy = await fixture(null, false, {fresh:true,daddy:true});
await daddy.runAutoDiscount();
assert.equal(daddy.discountCalls.length, 0, 'first-order offer stays separate from JINGLE15');
const inactive = await fixture(null, false, {fresh:true,invalid:true});
await inactive.runAutoDiscount();
assert.equal(inactive.wallet().props.discountCode, '');
assert.equal(inactive.wallet().props.amount,33);
assert.equal(inactive.wallet().props.preparing,false,'an inactive code does not block payment');
console.log('Automatic checkout discount, preserved alternatives, and inactive code passed.');
