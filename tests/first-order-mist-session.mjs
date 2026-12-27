import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';

const storage = new Map();
const context = vm.createContext({ setTimeout, URL, console, window: { crypto: { randomUUID }, sessionStorage: {
  getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key),
} }, process: { env: { NEXT_PUBLIC_SI_DADDY_FIRST_ORDER_TEST:'true' } } });
const mod = async path => new vm.SourceTextModule(await readFile(path,'utf8'),{context});
const mock = values => new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v] of Object.entries(values)) this.setExport(k,v);},{context});
const client=await mod('lib/firstOrderMist.js');
const qualification=await mod('lib/firstOrderMistServer.js');
await client.link(() => mock({newYearBogoActive: () => false}));
let checks=0;
await qualification.link(s=>s.endsWith('/firstOrderMist')?client:mock({getSubscriber:async email=>{checks++;return email.startsWith('returning')?{sources:['order']}:email.startsWith('old')?{lastOrderAt:'2025-10-01'}:{sources:['newsletter']};}}));
await qualification.evaluate();
const { qualifiesForFirstOrderMist }=qualification.namespace;
const pair=[{id:'babygirl',quantity:1},{id:'daddy-is-a-state-of-mind',quantity:1,firstOrderMist:true}];
const experiment={daddy_first_order_v1:'with_addon'};
assert.equal(await qualifiesForFirstOrderMist({email:'  New@Buyer.test ',items:pair,experiments:experiment}),true);
assert.equal(await qualifiesForFirstOrderMist({email:'returning@buyer.test',items:pair,experiments:experiment}),false);
assert.equal(await qualifiesForFirstOrderMist({email:'old@buyer.test',items:pair,experiments:experiment}),false);
assert.equal(await qualifiesForFirstOrderMist({email:'new@buyer.test',items:pair,experiments:{daddy_first_order_v1:'control'}}),false);
assert.equal(await qualifiesForFirstOrderMist({email:'new@buyer.test',items:[pair[1]],experiments:experiment}),false);
assert.equal(checks,3);
const request = { items: pair, firstOrderMistEmail: ' New@Buyer.test ', discountCode: '', freeShipping: false, offerToken: '' };
const { firstOrderPaymentContext, clearFirstOrderPaymentContext } = client.namespace;
assert.equal(firstOrderPaymentContext({ items: [pair[0]] }),undefined, 'an untouched regular checkout never acquires the additional scope');
const scope = firstOrderPaymentContext(request);
assert.match(scope.id,/^[0-9a-f-]{36}$/);
assert.equal(scope.revision,1);
assert.equal(firstOrderPaymentContext({...request,checkoutFlow:'delivery'}),scope);
assert.equal(firstOrderPaymentContext({...request,checkoutFlow:'express'}),scope);
const regularScope = firstOrderPaymentContext({ ...request, firstOrderMistEmail: undefined, items: [pair[0]] });
assert.equal(regularScope.id,scope.id);
assert.equal(regularScope.revision,2);
assert.doesNotMatch(JSON.stringify([...storage.values()]),/buyer\.test|babygirl/);
clearFirstOrderPaymentContext();
assert.equal(firstOrderPaymentContext({ items: [pair[0]] }),undefined);

const sessionMod=await mod('lib/firstOrderMistSession.js');
await sessionMod.link(s=>s.startsWith('node:')?mock({createHash,randomUUID}):mock({stripeKV:()=>{throw Error('Unexpected connection');}}));
await sessionMod.evaluate();
const {firstOrderStripeSession}=sessionMod.namespace;
const data=new Map(),sessions=new Map();
const kv=async ([cmd,key,value,...args])=>{
  if(cmd==='GET')return data.get(key);
  if(cmd==='SET'){if(args.includes('NX')&&data.has(key))return null;data.set(key,value);return 'OK';}
  if(cmd==='EVAL' && value==='1'){const [lock,nonce]=args;if(data.get(lock)===nonce)data.delete(lock);return 1;}
  if(cmd==='EVAL' && value==='2'){const [a,b,record]=args;data.set(a,record);data.set(b,record);return 1;}
  throw Error('Unexpected '+cmd);
};
const stripe={checkout:{sessions:{
  retrieve:async id=>sessions.get(id),
  expire:async id=>{const s=sessions.get(id);assert.equal(s.status,'open');s.status='expired';return s;},
}}};
let creates=0;
const create=async()=>{const n=++creates;const session={id:'cs_test_'+n,status:'open',payment_status:'unpaid',client_secret:'test_secret_'+n};sessions.set(session.id,session);return {session,reference:'ref_'+n};};
const opts={email:'new@buyer.test',context:scope,quote:{total:47,shipping:5,firstOrderMist:true,items:pair},stripe,create,kv};
const [express,card]=await Promise.all([firstOrderStripeSession(opts),firstOrderStripeSession(opts)]);
assert.equal(express.session.id,card.session.id);
assert.equal(creates,1);
await assert.rejects(()=>firstOrderStripeSession({...opts,context:{id:randomUUID(),revision:1}}),/confirm/);
const newTotals=await firstOrderStripeSession({...opts,context:regularScope,quote:{...opts.quote,total:40.7,discountCode:'QA15'}});
assert.notEqual(newTotals.session.id,express.session.id);
assert.equal(express.session.status,'expired');
await assert.rejects(()=>firstOrderStripeSession(opts),/confirm/, 'a delayed older request must not bring back the retired price');
const changedEmail = await firstOrderStripeSession({...opts, context:{...scope,revision:3},email:'next@buyer.test'});
assert.equal(newTotals.session.status,'expired','changing the email retires the previous quote');
const fallback = await firstOrderStripeSession({...opts,context:{...scope,revision:4},email:undefined,quote:{total:33,shipping:5,items:[pair[0]]}});
assert.equal(changedEmail.session.status,'expired','removing Daddy expires the old discounted session before opening regular checkout');
assert.equal(fallback.session.status,'open');
await assert.rejects(()=>firstOrderStripeSession({...opts,context:{...scope,revision:3},email:'next@buyer.test'}),/confirm/);
const restarted = await firstOrderStripeSession({...opts,context:{...scope,revision:5}});
restarted.session.payment_intent={status:'processing'};
await assert.rejects(()=>firstOrderStripeSession({...opts,context:{...scope,revision:6},email:undefined,quote:{total:33,shipping:5,items:[pair[0]]}}),/already be processing/);
restarted.session.status='complete';restarted.session.payment_status='paid';
await assert.rejects(()=>firstOrderStripeSession({...opts,context:{id:randomUUID(),revision:1}}),/already be processing/);
assert.equal(creates,5);
console.log('PASS first-order eligibility, unchanged regular startup, shared card and express quote, code and email changes, regular fallback, rejection of delayed quotes, and payment-in-progress protection.');

// Verify the actual server entry point requests retirement for a regular bag,
// not merely that the standalone helper can retire an old quote.
Object.assign(context.process.env,{STRIPE_CHECKOUT_ORIGIN:'https://store.example.test'});
const route=await mod('pages/api/stripe/session.js');
const wallet=await mod('lib/stripeExpressCheckout.js');
const starts=[];
stripe.checkout.sessions.create=async params=>{
  const n=await create();
  starts.push({id:n.session.id, params});
  return n.session;
};
const routeStorage = async args => args[0]==='INCR' ? 1 : args[0]==='EXPIRE' ? 1 : kv(args);
const mocks={
  checkoutRecoveryCode:await mod('lib/checkoutRecoveryCode.js'),checkoutRecoveryOffer:mock({getRecoveryOffer:async()=>null}),
  firstOrderMist:client,firstOrderMistServer:qualification,firstOrderMistSession:mock({firstOrderStripeSession:opts=>firstOrderStripeSession({...opts,kv}),recoveryStripeSession:()=>{throw Error('Unexpected recovery checkout');}}),
  ipFilter:mock({isExcludedTraffic:()=>true}),stripeExperimentPurchase:mock({snapshotExperimentAttribution:()=>null}),
  crypto:mock({default:{createHash,randomUUID}}),products:mock({BABYGIRL_PERFUME_ID:'edp',BABYGIRL_PERFUME_TEST_PRICE:59,BABYGIRL_PRICE_TEST:'edp'}),
  stripeServer:mock({getStripe:()=>stripe}),validateCheckout:mock({validateCheckout:async (body,{firstOrderMistAllowed=false}={})=>{
    const items=body.items.map(item=>({...item,name:item.id,price: item.id===pair[1].id && firstOrderMistAllowed ? 14 : 28}));
    return {items, firstOrderMist:firstOrderMistAllowed, total:items.reduce((subtotal,item)=>subtotal+item.price,5),shipping:5};
  }}),stripeExpressCheckout:wallet,metaCapi:mock({getBrowserContext:()=>({})}),
  stripeCheckout:mock({stripeCheckoutEnabled:()=>true,stripeKV:routeStorage}),
};
await route.link(s=>mocks[s.split('/').at(-1)]);
await route.evaluate();
const begin=async body=>{
  const res={status(code){this.code=code;return this;},json(result){this.result=result;return this;}};
  await route.namespace.default({method:'POST',headers:{origin:'https://store.example.test'},body},res);
  return res;
};
const routeScope={id:randomUUID(),revision:1};
const routeInput={items:pair,experiments:experiment,firstOrderMistEmail:'route-new@buyer.test',firstOrderPaymentContext:routeScope};
const walletStarted=await begin({...routeInput,checkoutFlow:'express'});
const cardStarted=await begin({...routeInput,checkoutFlow:'delivery'});
assert.equal(walletStarted.code,200);
assert.equal(cardStarted.result.clientSecret,walletStarted.result.clientSecret);
assert.equal(starts.length,1);
assert.equal(starts[0].params.line_items[0].price_data.unit_amount,4200);
assert.equal(starts[0].params.shipping_options[0].shipping_rate_data.fixed_amount.amount,500);
const regularStarted=await begin({items:[pair[0]],checkoutFlow:'express',firstOrderPaymentContext:{...routeScope,revision:2}});
assert.equal(regularStarted.code,200);
assert.equal(starts[1].params.line_items[0].price_data.unit_amount,2800);
assert.equal(sessions.get(starts[0].id).status,'expired');
assert.equal((await begin({...routeInput,checkoutFlow:'express'})).code,409);
assert.equal(starts.length,2);
console.log('PASS actual checkout API with mocked Stripe: $47 shared wallet/card quote and switch to $33 normal cart expire the earlier provider session.');
