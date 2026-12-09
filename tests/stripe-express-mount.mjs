import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require=createRequire(process.cwd()+'/package.json');
const babel=require('next/dist/compiled/babel/core');
const filename='components/ExpressStripeCheckout.jsx';
const {code}=babel.transformFileSync(filename,{babelrc:false,configFile:false,presets:[[require.resolve('next/babel'),{'preset-env':{modules:false,targets:{node:'current'}},'preset-react':{runtime:'classic'}}]]});
let currentHeight=8, frame, counts={ api:0, elements:0, destroyed:0, settled:0 }, timers=new Map(), id=0, slots=[], effects=[], cursor=0, cleanedUp;
const React={createElement:(type,props,...children)=>({type,props:{...props,children}}),
 useState:value=>{const i=cursor++;slots[i]??=value;return[slots[i],v=>{slots[i]=v;}];},
 useRef:value=>{const i=cursor++;return slots[i]??={current:value};},
 useEffect:cb=>{const i=cursor++;if(!slots[i]){slots[i]=true;effects.push(cb);}},
};
const props={amount:33,items:[{id:'p',quantity:1,price:28}],discountCode:'',freeShipping:false,getContext:()=>({}),onSettled:()=>counts.settled++};
function render(component){cursor=0;const tree=component(props);const walk=node=>{if(!node||typeof node!=='object')return;if(node.props?.ref) node.props.ref.current={querySelector:()=>frame};for(const child of node.props?.children||[])walk(child);};walk(tree);return tree;}
const context=vm.createContext({process:{env:{NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY:'mock',NEXT_PUBLIC_STRIPE_CHECKOUT_PUBLISHABLE_KEY:'mock'}},window:{matchMedia:()=>({matches:false})},setTimeout:(f,ms)=>{timers.set(++id,{f,ms});return id;},clearTimeout:k=>timers.delete(k)});
const mockSDK=()=>({loadActions:async()=>({type:'success',actions:{}}),createExpressCheckoutElement:()=>{
  counts.elements++;const listeners={};frame={getBoundingClientRect:()=>({height:currentHeight})};
  return {on:(event,cb)=>{listeners[event]=cb;},mount:()=>listeners.ready({availablePaymentMethods:{amazonPay:true}}),destroy:()=>{counts.destroyed++;}};
}});
const mod=new vm.SourceTextModule(code,{context});
await mod.link(s=>{const vals=s.startsWith('@babel/runtime/')?{default:require('next/dist/compiled/'+s)}:s==='react'?{default:React}:s.includes('StripeCheckoutButton')?{loadStripe:async()=>()=>({initCheckoutElementsSdk:mockSDK})}:s.includes('paymentFetch')?{paymentFetch:async()=>{counts.api++;return{ok:true,json:async()=>({clientSecret:'mock'})};}}:s.includes('experiments')?{exposedExperiments:()=>({})}:s.includes('theme')?{T:{ink:'#000'}}:{canConfirmWalletShipping:()=>true};return new vm.SyntheticModule(Object.keys(vals),function(){for(const [k,v] of Object.entries(vals))this.setExport(k,v);},{context});});
await mod.evaluate();
const component=mod.namespace.default;render(component);for(const effect of effects)cleanedUp=effect();
async function runTimer(delay){const hit=[...timers].find(([,r])=>r.ms===delay);assert.ok(hit,'timer '+delay);timers.delete(hit[0]);hit[1].f();for(let i=0;i<12;i++)await Promise.resolve();}
await runTimer(150);assert.equal(counts.api,1);assert.equal(counts.elements,1);
await runTimer(100);assert.equal(counts.settled,0);
await runTimer(450);assert.equal(counts.elements,2);assert.equal(counts.api,1,'never create another payment session just to recover the express frame');
currentHeight=56;
await runTimer(100);assert.equal(counts.settled,1);assert.equal(render(component).props.children[0].props['aria-hidden'],false);
cleanedUp();assert.equal(counts.destroyed,2);
console.log('PASS empty first express mount retries with same Stripe Session; card latch resolves on visible wallet row.');
