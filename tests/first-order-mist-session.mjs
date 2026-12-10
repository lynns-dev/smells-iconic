import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';

const context = vm.createContext({ setTimeout, process: { env: { NEXT_PUBLIC_SI_DADDY_FIRST_ORDER_TEST:'true' } } });
const mod = async path => new vm.SourceTextModule(await readFile(path,'utf8'),{context});
const mock = values => new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v] of Object.entries(values)) this.setExport(k,v);},{context});
const client=await mod('lib/firstOrderMist.js');
const qualification=await mod('lib/firstOrderMistServer.js');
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

const sessionMod=await mod('lib/firstOrderMistSession.js');
await sessionMod.link(s=>s.startsWith('node:')?mock({createHash,randomUUID}):mock({stripeKV:()=>{throw Error('Unexpected connection');}}));
await sessionMod.evaluate();
const {firstOrderStripeSession}=sessionMod.namespace;
const data=new Map(),sessions=new Map();
const kv=async ([cmd,key,value,...args])=>{
  if(cmd==='GET')return data.get(key);
  if(cmd==='SET'){if(args.includes('NX')&&data.has(key))return null;data.set(key,value);return 'OK';}
  if(cmd==='EVAL'){const [lock,nonce]=args;if(data.get(lock)===nonce)data.delete(lock);return 1;}
  throw Error('Unexpected '+cmd);
};
const stripe={checkout:{sessions:{
  retrieve:async id=>sessions.get(id),
  expire:async id=>{const s=sessions.get(id);assert.equal(s.status,'open');s.status='expired';return s;},
}}};
let creates=0;
const create=async()=>{const n=++creates;const session={id:'cs_test_'+n,status:'open',payment_status:'unpaid',client_secret:'test_secret_'+n};sessions.set(session.id,session);return {session,reference:'ref_'+n};};
const opts={email:'new@buyer.test',visitorId:'visitor-0001',sessionId:'tab-0001',quote:{total:47,shipping:5,items:pair},stripe,create,kv};
const [express,card]=await Promise.all([firstOrderStripeSession(opts),firstOrderStripeSession({...opts,sessionId:'tab-0002'})]);
assert.equal(express.session.id,card.session.id);
assert.equal(creates,1);
await assert.rejects(()=>firstOrderStripeSession({...opts,visitorId:'visitor-0002'}),/confirm/);
const newTotals=await firstOrderStripeSession({...opts,quote:{...opts.quote,total:40.7,discountCode:'QA15'}});
assert.notEqual(newTotals.session.id,express.session.id);
assert.equal(express.session.status,'expired');
newTotals.session.status='complete';newTotals.session.payment_status='paid';
await assert.rejects(()=>firstOrderStripeSession(opts),/confirm/);
assert.equal(creates,2);
console.log('PASS first-order rules and one open discounted charge session shared across Stripe paths; stale amounts expire; completed orders cannot re-open.');
