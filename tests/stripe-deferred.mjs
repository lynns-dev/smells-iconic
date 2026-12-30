import fs from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { transformSync } = require('next/dist/compiled/babel/core');
const source = await fs.readFile('components/DeferredStripePayment.jsx', 'utf8');
const { code } = transformSync(source, {filename:'DeferredStripePayment.jsx',babelrc:false,configFile:false,presets:[[require.resolve('next/babel'),{'preset-env':{modules:false,targets:{node:'current'}},'preset-react':{runtime:'classic'}}]]});
const pixelMatches=[];
let payload={amount:31,items:[{id:'p',price:28,quantity:1}],email:'',shipping:{},discountCode:'',freeShipping:false};
let paymentMounts=0, destroys=0, payments=[], requests=[], phones=[], updates=[], options=[], ready, error;
const props={getPayload:()=>payload,getBillingAddress:()=>payload.billing ?? payload.shipping,onReady:v=>{ready=v;},onError:v=>{error=v;},onBusy:v=>{props.disabled=v;},submitRef:{current:null},disabled:false};
let cursor=0, slots=[], effects=[];
const React={
  createElement:(type,props,...children)=>({type,props:{...props,children}}),
  useState:initial=>{const i=cursor++;if(!(i in slots))slots[i]=initial;return[slots[i],v=>slots[i]=typeof v==='function'?v(slots[i]):v];},
  useRef:initial=>{const i=cursor++;if(!(i in slots))slots[i]={current:initial};return slots[i];},
  useEffect:(f,d)=>{const i=cursor++;const before=slots[i];if(!before || !d || d.some((v,j)=>v!==before.deps[j])) effects.push(()=>{before?.cleanup?.(); slots[i]={deps:d,cleanup:f()};});},
};
let queued=new Map(),seq=0,amount=3100,redirect,invalid,holdActions,heldResolve,rendered,holdScript,scriptRelease,requestSignal,paymentHandlers;
const sdk={
 loadActions:async()=>{if(holdActions) await new Promise(resolve=>{heldResolve=resolve;});return {type:'success',actions:{
   getSession:()=>({currency:'usd',total:{total:{minorUnitsAmount:amount}}}),
   updateEmail:async e=>{updates.push(['email',e]);return{type:'success'};},
   updateShippingAddress:async a=>{updates.push(['shipping',a]);return{type:'success'};},
   confirm:async a=>{payments.push(a);return invalid?{type:'error',error:{message:'Declined'}}:{type:'success',session:{id:'cs_test_mock'}};},
 }};},
 createPaymentElement:o=>{options.push(o);const handlers={};paymentHandlers=handlers;return{on:(k,f)=>handlers[k]=f,mount:()=>{paymentMounts++;handlers.ready();},destroy:()=>{destroys++;}};},
};
const context=vm.createContext({process:{env:{NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY:'mock',NEXT_PUBLIC_STRIPE_CHECKOUT_PUBLISHABLE_KEY:'mock'}},window:{location:{assign:v=>{redirect=v;}},matchMedia:()=>({matches:false})},AbortController,setTimeout:(f,ms)=>{queued.set(++seq,{f,ms});return seq;},clearTimeout:n=>queued.delete(n),fetch:async(_url,o)=>{phones.push(JSON.parse(o.body));return{ok:true};},console});
const mod=new vm.SourceTextModule(code,{context});
const recovery=new vm.SourceTextModule(await fs.readFile('lib/checkoutRecoveryCode.js','utf8'),{context});
const wallet=new vm.SourceTextModule(await fs.readFile('lib/stripeExpressCheckout.js','utf8'),{context});
await mod.link(spec=>{
  if(spec.includes('checkoutRecoveryCode')) return recovery;
  if(spec.includes('stripeExpressCheckout')) return wallet;
  const values=spec.startsWith('@babel/runtime/')?{default:require('next/dist/compiled/'+spec)}:spec.includes('fbPixel')?{rememberPixelPaymentEmail:(session,email)=>pixelMatches.push({session,email})}:spec==='react'?{default:React}:spec.includes('stripeJs')?{loadStripe:async()=>{if(holdScript)await new Promise(resolve=>{scriptRelease=resolve;});return ()=>({initCheckoutElementsSdk:()=>sdk});}}:spec.includes('paymentFetch')?{paymentFetch:async(_url,o)=>{const data=JSON.parse(o.body);requestSignal=o.signal;requests.push(data);amount=Math.round(data.amount*100);return{ok:true,json:async()=>({clientSecret:'mock',deliveryReference:'test-ref',sessionId:'cs_test_mock'})};}}:spec.includes('experiments')?{exposedExperiments:()=>({})}:spec.includes('theme')?{T:{ink:'#000'}}:{getVisitorId:()=> 'test'};
  return new vm.SyntheticModule(Object.keys(values),function(){for(const[k,v]of Object.entries(values))this.setExport(k,v);},{context});
});
await mod.evaluate();
function walk(n){if(!n||typeof n!=='object')return;if(n.props?.ref)n.props.ref.current ??={};for(const c of n.props?.children||[]) walk(c);}
function nodes(n){if(!n||typeof n!=='object')return[];if(Array.isArray(n))return n.flatMap(nodes);return[n,...nodes(n.props?.children)];}
async function pump({deliveryTimers=true}={}){for(let i=0;i<24;i++){cursor=0;effects=[];rendered=mod.namespace.default(props);walk(rendered);for(const e of effects)e();for(const [k,{f,ms}] of queued){if(deliveryTimers&&ms===350){queued.delete(k);f();}}await Promise.resolve();await Promise.resolve();}}
await pump();
assert.equal(paymentMounts,1);assert.equal(requests.length,1);assert.equal(ready,true);
assert.equal(requests[0].checkoutFlow,'delivery');assert.equal(requests[0].email,undefined);assert.equal(requests[0].shipping,undefined);
assert.equal(options[0].wallets,undefined,'leave wallet eligibility to Stripe');
assert.equal(options[0].layout.type,'accordion');
assert.equal(options[0].layout.visibleAccordionItemsCount,0,'all eligible choices are visible');
assert.equal(options[0].paymentMethodOrder[0],'card','prioritize card without filtering out wallets');
assert.equal(options[0].fields.card.billingDetails.name,'always','Stripe collects the name inside the card form');
assert.equal(options[0].fields.billingDetails.name,'never','do not require a new name field on other methods');
await props.submitRef.current();assert.equal(payments.length,0);assert.match(error,/complete shipping address/);
const originalSubmit=props.submitRef.current;
payload={...payload,email:'test@example.test',shipping:{name:'Test Person',address:'50 Test',city:'San Juan',state:'CA',zip:'00901'}};
await pump();await props.submitRef.current();assert.equal(payments.length,0,'do not confirm mismatched PR address');
payload={...payload,shipping:{...payload.shipping,state:'PR',phone:'(787) 555-0199'}};
await pump();
assert.equal(requests.length,1);assert.equal(paymentMounts,1);assert.equal(destroys,0);
assert.equal(props.submitRef.current,originalSubmit,'delivery changes preserve the mounted payment element');
assert.ok(updates.some(v=>v[0]==='email'&&v[1]===payload.email));
assert.ok(updates.some(v=>v[0]==='shipping'&&v[1]?.address.country==='PR'));
invalid=true;await originalSubmit();assert.equal(error,'Declined');assert.equal(redirect,undefined);
assert.equal(phones[0].sessionId,'cs_test_mock');assert.equal(phones[0].phone,payload.shipping.phone);
payload={...payload,shipping:{...payload.shipping,phone:''},billing:{name:'Cardholder',address:'111 Test',city:'Albany',state:'NY',zip:'12201'}};
invalid=false;await originalSubmit();
assert.equal(payments[1].shippingAddress.address.postal_code,'00901');
assert.equal(payments[1].billingAddress.address.postal_code,'12201');
assert.equal(payments[1].billingAddress.name,undefined,'the cardholder name entered in Stripe must not be overwritten');
assert.equal(phones[1].phone,'');
assert.equal(redirect,'/stripe-return?session_id=cs_test_mock');assert.deepEqual(pixelMatches.at(-1),{session:'cs_test_mock',email:payload.email});
payload={...payload,amount:26.80,discountCode:'SAVINGS'};
await originalSubmit();assert.equal(payments.length,2,'stale total cannot be charged after changing the discount');
await pump();assert.equal(requests.length,2);assert.equal(requests[1].amount,26.80);assert.equal(paymentMounts,2);assert.ok(destroys>=1);
amount=1;await props.submitRef.current();assert.equal(payments.length,2,'never confirm a mismatched Stripe total');
// On page one a slow optional wallet may get a head start. Page two must not wait for it.
props.walletMounted=new Promise(()=>{});
holdScript=true;
holdActions=true;
payload={...payload,amount:30.25,discountCode:'NEWCODE'};
const beforeRequests=requests.length, beforeMounts=paymentMounts;
await pump();
assert.equal(requests.length,beforeRequests,'delivery-stage card can give the wallet its normal head start');
props.startImmediately=true;
await pump();
assert.equal(requests.length,beforeRequests+1,'page two starts the verified session while Stripe.js is still loading');
assert.equal(ready,false);
assert.equal(submitRefIsReady(),false);
const startupRequest=requestSignal;
holdScript=false;scriptRelease();
await pump();
assert.equal(paymentMounts,beforeMounts+1,'the provider frame mounts while confirmation actions remain pending');
assert.equal(ready,false,'an iframe alone is not a usable card form');
assert.ok(nodes(rendered).some(n=>n.props?.role==='status'&&n.props.children.includes('Loading secure payment options…')));
const startupDeadline=[...queued].find(([,t])=>t.ms===8000);
assert.ok(startupDeadline);
queued.delete(startupDeadline[0]); startupDeadline[1].f();
await pump();
assert.equal(startupRequest.aborted,true);
assert.equal(submitRefIsReady(),false);
assert.ok(nodes(rendered).some(n=>n.props?.role==='alert'&&n.props.children.join('').includes('taking longer')));
const retryControl=nodes(rendered).find(n=>n.type==='button'&&n.props.children.includes('Retry payment fields'));
assert.ok(retryControl,'a stalled Stripe handshake exposes an actionable retry');
holdActions=false;heldResolve();
await pump();
assert.equal(ready,false,'a late response from the failed attempt cannot enable Pay');
retryControl.props.onClick();
await pump();
assert.equal(requests.length,beforeRequests+2);
assert.equal(ready,true,'retry independently loads the still-current card session');
assert.equal(submitRefIsReady(),true);
paymentHandlers.change({value:{type:'amazon_pay'}});
await props.submitRef.current();
assert.equal(payments.at(-1).billingAddress.name,'Cardholder','other methods retain the existing billing contact');
function submitRefIsReady(){return typeof props.submitRef.current==='function';}
console.log('PASS blank delivery renders payment; guarded amounts, delivery updates, declines, PR and billing. PASS parallel startup, visible deadline and retry, and stale attempt protection.');
