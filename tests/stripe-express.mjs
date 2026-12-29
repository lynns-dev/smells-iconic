// Run in the store repo with node --experimental-vm-modules tests/stripe-express.mjs.
// No network requests, processor calls, or customer records are used.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const origin = 'https://store.example.test';
const env = { STRIPE_CHECKOUT_ORIGIN: origin, STRIPE_CHECKOUT_MODE: 'test', STRIPE_CHECKOUT_ENABLED: 'true' };
const entries = new Map();
const orders = [];
const created = [];
const product = { id: 'item', name: 'Test item', price: 28, quantity: 1 };
const addr = { name: 'Test Recipient', address: { line1: '1 Example Way', line2: 'Unit 2', city: 'Los Angeles', state: 'CA', postal_code: '90001', country: 'US' } };
const pr = { ...addr, address: { ...addr.address, city: 'San Juan', state: 'PR', postal_code: '00901', country: 'PR' } };
const kv = async ([cmd, key, value, ...args]) => {
  if (cmd === 'GET') return entries.get(key) ?? null;
  if (cmd === 'DEL') return entries.delete(key);
  if (cmd === 'INCR') {
    const n = Number(entries.get(key) || 0) + 1;
    entries.set(key, n);
    return n;
  }
  if (cmd === 'SET') {
    if (args.includes('NX') && entries.has(key)) return null;
    entries.set(key, value);
  }
  return 'OK';
};
const context = vm.createContext({ console, URL, Date, Intl, performance, process: { env }, fetch: async (_url, options) => ({ ok: true, json: async () => ({ result: await kv(JSON.parse(options.body)) }) }) });
const src = path => readFile(path, 'utf8').then(source => new vm.SourceTextModule(source, { context }));
const mock = values => new vm.SyntheticModule(Object.keys(values), function () {
  for (const [key, value] of Object.entries(values)) this.setExport(key, value);
}, { context });
const wallet = await src('lib/stripeExpressCheckout.js');
await wallet.link(() => { throw new Error('Unexpected wallet dependency'); });
await wallet.evaluate();
const { walletSessionFields, walletShipping, walletOrderContact, canConfirmWalletShipping } = wallet.namespace;

assert.equal(walletShipping(addr, '555-0100').apt, 'Unit 2');
assert.equal(walletShipping(pr).state, 'PR');
assert.equal(walletShipping({ ...pr, address: { ...pr.address, country: 'US' } }).state, 'PR');
assert.equal(walletShipping({ ...pr, address: { ...pr.address, postal_code: '90001' } }), null);
assert.equal(walletShipping({ ...addr, address: { ...addr.address, country: 'CA' } }), null);
assert.equal(walletShipping(null), null);
for (const method of ['amazon_pay', 'paypal', 'klarna']) {
  assert.equal(canConfirmWalletShipping({ expressPaymentType: method }), true, 'Stripe collects delivery during the redirect');
  assert.equal(canConfirmWalletShipping({ expressPaymentType: method, shippingAddress: { ...addr, address: { ...addr.address, country: 'CA' } } }), false);
}
assert.equal(canConfirmWalletShipping({ expressPaymentType: 'apple_pay' }), false);
assert.equal(canConfirmWalletShipping({ expressPaymentType: 'apple_pay', shippingAddress: pr }), true);
assert.equal(walletSessionFields({ total: 33, shipping: 5, items: [product] }).line_items[0].price_data.unit_amount, 2800);
assert.equal(walletSessionFields({ total: 28, shipping: 0, items: [product] }).shipping_options[0].shipping_rate_data.fixed_amount.amount, 0);
const currentTotal = (amount, rates, shipping) => ({currency:'usd',total:{total:{minorUnitsAmount:amount}},shippingOptions:rates,shipping});
const rate = {id:'shr_test',currency:'USD',minorUnitsAmount:500};
let provider = currentTotal(4200,[rate],null);
let choices=0;
const actions = {getSession:()=>provider, updateShippingOption:async id=>{assert.equal(id,rate.id);choices++;provider=currentTotal(4700,[rate],{shippingOption:rate});}};
assert.equal(await wallet.namespace.firstOrderStripeTotalMatches(actions,47),true);
assert.equal(await wallet.namespace.firstOrderStripeTotalMatches(actions,47),true);
assert.equal(await wallet.namespace.firstOrderStripeTotalMatches(actions,48),false);
provider=currentTotal(4200,[rate,{id:'other',currency:'usd',minorUnitsAmount:650}],null);
assert.equal(await wallet.namespace.firstOrderStripeTotalMatches(actions,47),false);
assert.equal(choices,1);
assert.throws(() => walletSessionFields({ total: 3, shipping: 3, items: [product] }), /does not support/);
assert.throws(() => walletOrderContact({ customer_details: { email: 'buyer@example.test' } }), /missing verified/);

let references = 0;
let retrievedSession;
let retrieveParams;
const stripe = () => ({ checkout: { sessions: { create: async (params, options) => {
  created.push({ params, options });
  return { id: `cs_test_${created.length}`, client_secret: 'mock_secret', livemode: false };
}, retrieve: async (id, params) => { retrieveParams = { id, ...params }; return retrievedSession; } } } });
const mocked = {
  checkoutRecoveryCode:await src('lib/checkoutRecoveryCode.js'),checkoutRecoveryOffer:mock({getRecoveryOffer:async()=>null,markRecoveryOfferRedeemed:async()=>{}}),
  firstOrderMist: mock({ checkoutEmail: e => e || '', MIST_TEST_ON: false }),
  firstOrderMistServer: mock({ qualifiesForFirstOrderMist: async () => false }),
  firstOrderMistSession: mock({ recoveryStripeSession: () => { throw Error('Unexpected recovery checkout'); }, firstOrderStripeSession: async () => { throw new Error('Never called for the ordinary checkout'); } }),
  crypto: mock({ default: { randomUUID: () => `ref_${++references}`, createHash: () => ({ update: () => ({ digest: () => 'example_hash' }) }) } }),
  ipFilter: mock({ isExcludedTraffic: () => false, isExcludedIp: () => false, isOutsideServiceArea: () => false }),
  journeys: mock({ visitorIdFrom: () => null }),
  stripeExperimentPurchase: mock({ snapshotExperimentAttribution: () => null, recordStripeExperimentPurchase: async () => {} }),
  stripeServer: mock({ getStripe: stripe, getMigrationStripe:()=>{throw new Error('unexpected migration');}, useMigrationStripe:()=>false, findStripeCheckoutSession: async (...args)=>({resource:await stripe().checkout.sessions.retrieve(...args)}) }), stripeCheckoutServer: mock({ getCheckoutStripe: stripe }),
  products: mock({ BABYGIRL_PERFUME_ID: 'perfume', BABYGIRL_PERFUME_TEST_PRICE: 59, BABYGIRL_PRICE_TEST: 'babygirl-test' }),
  metaCapi: mock({ getBrowserContext: () => ({}) }),
  validateCheckout: mock({ validateCheckout: async body => {
    if (body.checkoutFlow === 'express') assert.equal(body.shipping, undefined);
    if (body.amount !== 33) throw new Error('Order total changed');
    return { total: 33, shipping: 5, items: [product] };
  } }),
  stripeCheckout: mock({ stripeCheckoutEnabled: () => true, stripeKV: kv }),
  stripeExpressCheckout: wallet,
  orderFulfillment: mock({ fulfillOrder: async order => orders.push(order) }),
  analyticsStore: mock({ getOrders: async () => orders }),
};
const link = spec => {
  const mod = mocked[spec.split('/').at(-1)];
  assert.ok(mod, `missing test fixture for ${spec}`);
  return mod;
};
const route = await src('pages/api/stripe/session.js');
await route.link(link);
await route.evaluate();
const fulfill = await src('lib/stripeCheckout.js');
await fulfill.link(link);
await fulfill.evaluate();
const start = async (body, requestOrigin = origin) => {
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(data) { this.data = data; return this; } };
  await route.namespace.default({ method: 'POST', headers: { origin: requestOrigin }, body }, res);
  return res;
};

const blankForm = { amount: 33, items: [product], discountCode: '', freeShipping: false };
assert.equal((await start(blankForm)).code, 400, 'card checkout still requires contact');
assert.equal(created.length, 0);
assert.equal((await start({ ...blankForm, checkoutFlow: 'express' })).code, 200, 'wallets start before contact');
const first = created[0].params;
assert.equal(first.ui_mode, 'elements');
assert.equal(first.customer_email, undefined);
assert.equal(first.line_items[0].price_data.unit_amount, 2800);
assert.equal(first.shipping_options[0].shipping_rate_data.fixed_amount.amount, 500);
assert.equal(first.phone_number_collection.enabled, false, 'no store-requested phone collection in wallet checkout');
assert.deepEqual(Array.from(first.shipping_address_collection.allowed_countries), ['US', 'PR']);
assert.equal(first.allowed_payment_method_types, undefined, 'express session follows Dashboard');
assert.equal(first.payment_method_types, undefined);
const expressPending = JSON.parse(entries.get(`stripe:pending:${first.client_reference_id}`));
assert.equal(expressPending.express, true);
assert.equal(expressPending.email, null);
assert.equal(expressPending.shipping, null);
assert.equal((await start({ ...blankForm, amount: 1, checkoutFlow: 'express' })).code, 400);
assert.equal(created.length, 1);
env.STRIPE_EXPRESS_EARLY_ENABLED = 'false';
assert.equal((await start({ ...blankForm, checkoutFlow: 'express' })).code, 503);
assert.equal(created.length, 1);
assert.equal((await start({ ...blankForm, email: 'card@example.test', shipping: walletShipping(addr) })).code, 200);
assert.equal(created[1].params.customer_email, 'card@example.test');
assert.equal(created[1].params.allowed_payment_method_types, undefined, 'contact-first session follows Dashboard');
assert.equal(created[1].params.payment_method_types, undefined);
assert.equal(created[1].params.line_items[0].price_data.unit_amount, 3300);
assert.equal(created[1].params.shipping_address_collection, undefined);

const complete = fulfill.namespace.completeStripeSession;
const paid = {
  metadata: first.metadata, livemode: false, client_reference_id: first.client_reference_id, id: 'cs_test_1',
  payment_status: 'paid', currency: 'usd', amount_total: 3300, payment_intent: 'pi_test_express',
  customer_details: { email: 'wallet@example.test', phone: '555-0100' },
  collected_information: { shipping_details: pr },
};
assert.equal(await complete({ ...paid, payment_status: 'unpaid' }, {}), null);
await assert.rejects(complete({ ...paid, collected_information: null }, {}), /missing verified/);
assert.equal(orders.length, 0);
assert.equal((await complete(paid, {})).orderId, 'pi_test_express');
assert.equal(orders[0].email, 'wallet@example.test');
assert.equal(orders[0].shipping.state, 'PR');
assert.equal(orders[0].shipping.phone, '555-0100');
await complete(paid, {});
assert.equal(orders.length, 1, 'a replay records no extra order');
console.log('PASS: early wallet session, canonical total, domestic delivery, no contact on creation, unchanged card gate, paid wallet fulfillment and replay guard.');

const status = fulfill.namespace.retrieveStripeCheckoutStatus;
retrievedSession = { ...paid, status: 'complete', payment_status: 'unpaid', payment_intent: { id: 'pi_test_express', status: 'processing' } };
assert.equal((await status(paid.id, {})).state, 'pending');
assert.equal(retrieveParams.id, paid.id);
assert.deepEqual(Array.from(retrieveParams.expand), ['payment_intent']);
assert.equal(orders.length, 1, 'processing does not create paid records');
retrievedSession = { ...retrievedSession, payment_intent: { id: 'pi_test_express', status: 'requires_payment_method' } };
assert.equal((await status(paid.id, {})).state, 'not_paid');
retrievedSession = { ...retrievedSession, status: 'expired' };
assert.equal((await status(paid.id, {})).state, 'not_paid');
retrievedSession = { ...retrievedSession, status: 'open' };
assert.equal((await status(paid.id, {})).state, 'confirming');
retrievedSession = { ...paid, status: 'complete', payment_intent: { id: 'pi_test_express', status: 'succeeded' } };
assert.equal((await status(paid.id, {})).state, 'paid');
assert.equal(orders.length, 1, 'return and webhook do not double-record');
retrievedSession = { ...retrievedSession, metadata: { origin: 'https://other.example.test' } };
await assert.rejects(status(paid.id, {}), /belongs to another store/);
console.log('PASS: Dashboard-driven methods; redirect contact guard; confirmed-only completion; pending/failed/expired return states.');

// A wallet can supply a complete deliverable order without a phone. The
// order ledger retains supplied numbers but must accept this blank value.
const noPhone = { ...paid, payment_intent: 'pi_test_wallet_no_phone', customer_details: { email: 'wallet@example.test' } };
assert.equal((await complete(noPhone, {})).orderId, 'pi_test_wallet_no_phone');
assert.equal(orders.find(o => o.id === noPhone.payment_intent).shipping.phone, '');
console.log('PASS wallet fulfillment without a phone.');
