import fs from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const kv = new Map(); let writes = 0; let orders = []; let failLedger = false;
const env = { STRIPE_CHECKOUT_ORIGIN: 'https://anese.co', STRIPE_CHECKOUT_ENABLED: 'true', STRIPE_SECRET_KEY: 'mock', STRIPE_WEBHOOK_SECRET: 'mock', KV_REST_API_URL: 'https://kv.invalid', KV_REST_API_TOKEN: 'mock' };
const context = vm.createContext({ process: {env}, console, URL, Intl, Date, Set, JSON, Math, fetch: async (_url, opts) => { const [op,key,value,...args] = JSON.parse(opts.body); let result; if(op==='GET') result=kv.get(key)||null; if(op==='DEL'){ kv.delete(key); result=1; } if(op==='SET'){ if(args.includes('NX')&&kv.has(key)) result=null; else {kv.set(key,value);result='OK';} } return {ok:true,json:async()=>({result})}; }});
const mock = values=>new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v] of Object.entries(values))this.setExport(k,v);},{context});
const mods={ './checkoutRecoveryOffer':mock({markRecoveryOfferRedeemed:async()=>{}}), './stripeExpressCheckout': new vm.SourceTextModule(await fs.readFile('lib/stripeExpressCheckout.js', 'utf8'), { context }), './stripeExperimentPurchase':mock({recordStripeExperimentPurchase:async()=>{}}), './stripeServer':mock({findStripeCheckoutSession:async()=>({})}), './analyticsStore':mock({getOrders:async()=>orders}), './orderFulfillment':mock({fulfillOrder:async order=>{writes++;if(!failLedger)orders.push(order);}}) };
const mod = new vm.SourceTextModule(await fs.readFile('lib/stripeCheckout.js','utf8'),{context}); await mod.link(spec=>mods[spec]); await mod.evaluate();
const complete=mod.namespace.completeStripeSession;
const pending={origin:'https://anese.co',stripeSessionId:'cs_test_a',amount:25,items:[{id:'p',quantity:1,price:25}],eventId:'e'};
const session={livemode:true,id:'cs_test_a',client_reference_id:'r',payment_status:'paid',currency:'usd',amount_total:2500,payment_intent:'pi_a',metadata:{origin:'https://anese.co'}};
kv.set('stripe:pending:r',JSON.stringify(pending));
assert.equal(await complete({...session,payment_status:'unpaid'},{}),null);assert.equal(writes,0);
await assert.rejects(complete({...session,amount_total:1},{}),/total mismatch/);assert.equal(writes,0);
await assert.rejects(complete({...session,id:'cs_other'},{}),/identity mismatch/);
await assert.rejects(complete({...session,metadata:{origin:'https://other.test'}},{}),/another store/);
assert.equal((await complete(session,{})).orderId,'pi_a'); assert.equal(writes,1);
await complete(session,{});assert.equal(writes,1);
kv.delete('stripe:fulfilled:pi_a');await complete(session,{});assert.equal(writes,1,'existing durable order prevents replay');
orders=[];kv.delete('stripe:fulfilled:pi_a');failLedger=true;
await assert.rejects(complete(session,{}),/not yet recorded/);assert.equal(kv.has('stripe:fulfilled:pi_a'),false,'failed ledger must retry');
kv.set('stripe:lock:pi_a','1');await assert.rejects(complete(session,{}),/in progress/);
const endpoint=await fs.readFile('pages/api/stripe/session.js','utf8'); assert.ok(endpoint.includes('await validateCheckout(body, { recoveryOffer })')); assert.ok(endpoint.includes('req.headers.origin !== origin')); assert.ok(endpoint.includes('count > 20'));
console.log('PASS Stripe unpaid, spoofed amount, session binding, store isolation, duplicate replay, durable ledger failure, concurrent lock, canonical pricing and origin/rate checks');
// Exercise session handler with stubbed canonical-pricing and Stripe services.
let sessionOptions;let sessionParams;let sessionsCreated=0;let count=1;let pendingWrites=[];
const routeContext=vm.createContext({ performance,process:{env},console,URL,Date,JSON,Math,Number,String});
const routeMock = values=>new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v] of Object.entries(values))this.setExport(k,v);},{context:routeContext});
const routeMods={
 '../../../lib/checkoutRecoveryCode':new vm.SourceTextModule(await fs.readFile('lib/checkoutRecoveryCode.js','utf8'),{context:routeContext}),
 '../../../lib/checkoutRecoveryOffer':routeMock({getRecoveryOffer:async()=>null}),
 '../../../lib/firstOrderMist':routeMock({checkoutEmail:()=>'',MIST_TEST_ON:false}),
 '../../../lib/firstOrderMistServer':routeMock({qualifiesForFirstOrderMist:async()=>false}),
 '../../../lib/firstOrderMistSession':routeMock({firstOrderStripeSession:()=>{throw Error('Unexpected introductory quote');},recoveryStripeSession:()=>{throw Error('Unexpected recovery quote');}}),
 '../../../lib/stripeExpressCheckout': new vm.SourceTextModule(await fs.readFile('lib/stripeExpressCheckout.js', 'utf8'), { context: routeContext }),
 '../../../lib/products':routeMock({BABYGIRL_PERFUME_ID:'babygirl-perfume',BABYGIRL_PERFUME_TEST_PRICE:59,BABYGIRL_PRICE_TEST:'babygirl_perfume_price_v1'}),
 '../../../lib/stripeExperimentPurchase':routeMock({snapshotExperimentAttribution:()=>null}),
 '../../../lib/ipFilter':routeMock({isExcludedTraffic:()=>false,isExcludedIp:()=>false,isOutsideServiceArea:()=>false}),
 '../../../lib/journeys':routeMock({visitorIdFrom:()=>null}),
 'crypto':routeMock({default:{randomUUID:()=> '0f254d42-1c2d-43eb-8f58-a6cf9edf1001',createHash:()=>({update:()=>({digest:()=> 'hash'})})}}),
 '../../../lib/stripeServer':routeMock({ useMigrationStripe:()=>false, findStripeCheckoutSession:async()=>({}), getMigrationStripe:()=>{throw new Error('unexpected migration');}, getStripe:()=>({checkout:{sessions:{create:async (params, options)=>{sessionParams=params;sessionOptions=options;sessionsCreated++;return {id:'cs_test_new',client_secret:'cs_test_client_secret_mock'};}}}})}),
 '../../../lib/validateCheckout':routeMock({validateCheckout:async body=>{if(body.amount!==25)throw new Error('total changed');return {total:25,items:pending.items};}}),
 '../../../lib/metaCapi':routeMock({getBrowserContext:()=>({})}),
 '../../../lib/stripeCheckout':routeMock({stripeCheckoutEnabled:()=>true,stripeKV:async command=>{if(command[0]==='INCR')return count;if(command[0]==='SET')pendingWrites.push(command);
    if(command[0]==='GET')return pendingWrites.findLast(write=>write[1]===command[1])?.[2] ?? null;
    return 'OK';}}),
};
const route=new vm.SourceTextModule(endpoint,{context:routeContext});await route.link(spec=>routeMods[spec]);await route.evaluate();
const body={amount:25,items:pending.items,email:'buyer@example.test',shipping:{name:'Test Buyer',address:'1 Test',city:'Test',zip:'90001',state:'CA'}};
async function call(origin, data=body){const res={setHeader(){},status(n){this.code=n;return this;},json(x){this.data=x;return this;},end(){return this;}};await route.namespace.default({method:'POST',headers:{origin},body:data},res);return res;}
assert.equal((await call('https://attacker.test')).code,403);assert.equal(sessionsCreated,0);
assert.equal((await call(env.STRIPE_CHECKOUT_ORIGIN,{...body,amount:0.01})).code,400);assert.equal(sessionsCreated,0);
count=21;assert.equal((await call(env.STRIPE_CHECKOUT_ORIGIN)).code,429);assert.equal(sessionsCreated,0);
count=1;assert.equal((await call(env.STRIPE_CHECKOUT_ORIGIN)).code,200);assert.equal(sessionsCreated,1);assert.equal(JSON.parse(pendingWrites.at(-1)[2]).stripeSessionId,'cs_test_new');
console.log('PASS session API forged origin, invalid amount and rate limit prevent processor calls; confirmed session bound before redirect');

await assert.rejects(complete({...session,livemode:false},{}),/mode mismatch/); console.log('PASS test events rejected in live mode');

assert.equal(sessionParams.ui_mode,'elements');assert.ok(sessionParams.return_url.includes('/stripe-return'));assert.equal(sessionParams.success_url,undefined);assert.equal(sessionParams.cancel_url,undefined);assert.equal((await call(env.STRIPE_CHECKOUT_ORIGIN)).data.clientSecret,'cs_test_client_secret_mock');console.log('PASS native Elements session mode, return URL, client secret response; no hosted redirect');

assert.equal(sessionOptions.apiVersion,'2026-10-28.endive');console.log('PASS embedded session request explicitly pins compatible API version');

assert.equal(sessionParams.allowed_payment_method_types,undefined);assert.equal(sessionParams.payment_method_types,undefined);console.log('PASS current API uses Dashboard payment methods');

const deferred=await call(env.STRIPE_CHECKOUT_ORIGIN,{checkoutFlow:'delivery',amount:25,items:pending.items});
assert.equal(deferred.code,200);
assert.equal(deferred.data.sessionId,'cs_test_new');
assert.ok(deferred.data.deliveryReference);
assert.equal(sessionParams.customer_email,undefined);
assert.equal(sessionParams.phone_number_collection,undefined,'card checkout phone is optional');
assert.deepEqual(Array.from(sessionParams.shipping_address_collection.allowed_countries), ['US','PR']);
assert.equal(sessionParams.line_items[0].price_data.unit_amount,2500);
assert.equal(sessionParams.payment_method_types,undefined);
const deferredPending=JSON.parse(pendingWrites.at(-1)[2]);assert.equal(deferredPending.delivery,true);
assert.equal(deferredPending.shipping,null);assert.equal(deferredPending.email,null);
const phone={checkoutFlow:'delivery_phone',deliveryReference:deferred.data.deliveryReference,sessionId:deferred.data.sessionId,phone:'(787) 555-0199'};
assert.equal((await call('https://attacker.test',phone)).code,403);
assert.equal((await call(env.STRIPE_CHECKOUT_ORIGIN,{...phone,sessionId:'cs_test_other'})).code,404);
assert.equal((await call(env.STRIPE_CHECKOUT_ORIGIN,phone)).code,200);
assert.equal(pendingWrites.at(-1)[2],phone.phone);
const delayed={...session,client_reference_id:deferred.data.deliveryReference,id:'cs_test_new',payment_intent:'pi_deferred'};
failLedger=false;
kv.set(`stripe:pending:${delayed.client_reference_id}`,JSON.stringify(deferredPending));
kv.set(`stripe:delivery-phone:${delayed.client_reference_id}`,phone.phone);
await assert.rejects(complete(delayed,{}),/missing verified delivery/);
const contact={customer_details:{email:'returning@example.test'},collected_information:{shipping_details:{name:'Test',address:{country:'PR',state:'PR',city:'San Juan',postal_code:'00901',line1:'10 Test'}}}};
assert.equal((await complete({...delayed,...contact},{})).orderId,'pi_deferred');
assert.equal(orders.find(o=>o.id==='pi_deferred').shipping.phone,phone.phone);
console.log('PASS no-address session uses canonical amount and Stripe shipping collection; optional phone bound to session; paid delivery missing address cannot fulfill.');

// No manual phone field means there is no separate delivery_phone write for a
// fresh checkout. Fulfillment still records the complete shipping contact.
kv.delete(`stripe:delivery-phone:${delayed.client_reference_id}`);
const phoneFree = { ...delayed, ...contact, payment_intent: 'pi_deferred_no_phone' };
assert.equal((await complete(phoneFree, {})).orderId, phoneFree.payment_intent);
assert.equal(orders.find(o => o.id === phoneFree.payment_intent).shipping.phone, '');
console.log('PASS deferred/card fulfillment without a phone.');
