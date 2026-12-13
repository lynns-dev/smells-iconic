import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Next.js resolves these legacy extensionless module imports in a build.
registerHooks({ resolve(specifier, context, nextResolve) {
  try { return nextResolve(specifier, context); }
  catch (e) {
    if (e.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
      return nextResolve(`${specifier}.js`, context);
    }
    throw e;
  }
} });
const { sendSavedTracking } = await import('../lib/orderShipping.js');
const { renderOrderShippedEmail, sendOrderShippedEmail } = await import('../lib/orderShippedEmail.js');
const { default: route } = await import('../pages/api/admin/orders/tracking-email.js');
const day = '2026-12-12';
const label = '9400000000000000000001';
const id = 'pi_local0001';
const customer = 'test-checkout@example.invalid';
const sample = { id, status: 'paid', email: customer, orderNumber: 123, shippedAt: day,
  carrier: 'USPS', trackingNumber: label, trackingUrl: 'https://invalid.example/ignore-me',
  shipping: {name: '<i>Test', address: 'sensitive address'}, items: [{name:'private line item'}], emailLog: [] };
function state(order = sample, inbox = [], mailResult = {ok:true,id:'simulated-email'}) {
  let saved = structuredClone(order), calls = 0;
  const storage = new Map([['inbox',JSON.stringify(inbox)]]);
  const deps = {
    dateKeys: () => [day], ordersFor: async () => [saved], lock: async (orderId, action) => { assert.equal(orderId,id); return action(); },
    mail: async ({order,trackingNumber,idempotencyKey}) => {
      calls++;
      assert.equal(order.email, customer);
      assert.equal(trackingNumber,label);
      assert.match(idempotencyKey,/^tracking\/[a-f0-9]{64}$/);
      return mailResult;
    },
    redis: async ([cmd,key,value,...args]) => {
      if (cmd === 'GET') return storage.get(key) || null;
      if (cmd === 'SET') {
        if (args.includes('NX') && storage.has(key)) return null;
        storage.set(key,value);
        return 'OK';
      }
      if (cmd === 'DEL') return Number(storage.delete(key));
      if (cmd === 'EVAL') {
        assert.match(key,/KEEPTTL/);
        const [dayKey,orderId,number,email,payload] = args;
        assert.equal(dayKey,`orders:${day}`); assert.equal(orderId,id); assert.equal(email,customer); assert.equal(number,label);
        saved = {...saved,emailLog:[...saved.emailLog,JSON.parse(payload)]};
        return JSON.stringify(saved);
      }
      throw new Error(`Unexpected test KV command ${cmd}`);
    },
  };
  return {deps, get calls(){return calls;}};
}
const req = {orderId:id,orderDay:day,trackingNumber:label,to:'untrusted@example.invalid'};
const first = state();
const result = await sendSavedTracking(req,first.deps);
assert.equal(result.alreadySent,false);
assert.equal(result.order.emailLog[0].id,'simulated-email');
assert.equal((await sendSavedTracking(req,first.deps)).alreadySent,true);
assert.equal(first.calls,1);
const changed = state();
await assert.rejects(sendSavedTracking({...req,trackingNumber:'other123'},changed.deps),/saved tracking changed/i);
assert.equal(changed.calls,0);
for (const o of [state({...sample,status:'refunded'}),state({...sample,status:'cancelled'}),state({...sample,shippedAt:null}),state({...sample,email:'test@example.invalid,other@example.invalid'})]) {
  await assert.rejects(sendSavedTracking(req,o.deps)); assert.equal(o.calls,0);
}
const historic = state(sample,[{email:customer,replies:[{text:`USPS: https://tools.usps.com/?tLabels=${label}`,at:day,emailId:'existing'}]},{email:'other@example.invalid',replies:[]}]);
assert.equal((await sendSavedTracking(req,historic.deps)).alreadySent,true); assert.equal(historic.calls,0);
const wrongRecipient = state(sample,[{email:'other@example.invalid',replies:[{text:label}]}]);
assert.equal((await sendSavedTracking(req,wrongRecipient.deps)).alreadySent,false); assert.equal(wrongRecipient.calls,1);
const unclear = state(sample,[],{ok:false,error:'Timed out'});
await assert.rejects(sendSavedTracking(req,unclear.deps),/Timed out/);
await assert.rejects(sendSavedTracking(req,unclear.deps),/unconfirmed/);
assert.equal(unclear.calls,1);
const rendered = renderOrderShippedEmail({order:sample,carrier:'USPS',trackingNumber:label,trackingUrl:sample.trackingUrl});
assert.equal(rendered.subject,'Tracking for your Smells Iconic order #123');
assert.match(rendered.html,/&lt;i&gt;Test/);
assert.match(rendered.text,/once the carrier scans/);
assert.match(rendered.html,new RegExp(`tLabels=${label}`));
assert.doesNotMatch(rendered.html,/invalid\.example|sensitive address|private line item|it just shipped/);

const oldFetch=globalThis.fetch;
try {
  process.env.RESEND_API_KEY='synthetic';
  globalThis.fetch=async(url,options)=>{
    assert.equal(url,'https://api.resend.com/emails');
    assert.equal(options.headers['Idempotency-Key'],'pretend-stable');
    const payload=JSON.parse(options.body);
    assert.deepEqual(payload.to,[customer]); assert.match(payload.from,/@smellsiconic\.com/);
    return {ok:true,json:async()=>({id:'mock-accepted'})};
  };
  assert.deepEqual(await sendOrderShippedEmail({order:sample,carrier:'USPS',trackingNumber:label,idempotencyKey:'pretend-stable'}),{ok:true,id:'mock-accepted'});
} finally { globalThis.fetch=oldFetch; delete process.env.RESEND_API_KEY; }
const mock = () => ({setHeader(){},status(n){this.code=n;return this;},json(v){this.body=v;return this;}});
const get = mock(); await route({method:'GET',headers:{}},get); assert.equal(get.code,405);
const foreign = mock(); await route({method:'POST',headers:{origin:'https://unrelated.example.invalid',host:'smellsiconic.com','content-type':'application/json'}},foreign); assert.equal(foreign.code,403);
const wrongType = mock(); await route({method:'POST',headers:{origin:'https://smellsiconic.com',host:'smellsiconic.com','content-type':'text/plain'}},wrongType); assert.equal(wrongType.code,415);
console.log('Tracking email: exact order and checkout recipient, active/paid guard, deduplication, prior Inbox replies, timeout safety, canonical links, and request guards passed. No real mail sent.');
