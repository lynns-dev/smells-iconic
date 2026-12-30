import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const pixelSource = fs.readFileSync('lib/fbPixel.js', 'utf8');
const sessionSource = fs.readFileSync('lib/session.js', 'utf8');
const purchaseSource = fs.readFileSync('lib/browserPurchase.js','utf8');
const checkout = fs.readFileSync('pages/checkout.jsx','utf8');
const privacy = fs.readFileSync('pages/privacy.jsx','utf8');
function setup({gpc=false,dnt='0',optedOut=false,path='/checkout',sharedStorage=undefined,sharedSession=undefined}={}) {
  const storage = sharedStorage || new Map(optedOut ? [['si-browser-ads-opt-out','1']] : []);
  storage.set('si-identity',JSON.stringify({email:'stale@example.invalid',phone:'15555550123'}));
  const session = sharedSession || new Map();
  const get = m=>({getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)});
  const window={location:{hostname:'www.smellsiconic.com',pathname:path},navigator:{globalPrivacyControl:gpc,doNotTrack:dnt},localStorage:get(storage),sessionStorage:get(session)};
  let scriptCount=0;
  const document={querySelector:()=>scriptCount?{}:null,createElement:()=>({}),head:{appendChild:()=>scriptCount++}};
  const context=vm.createContext({window,document,process:{env:{}},console});
  vm.runInContext(sessionSource.replaceAll('export function','function')+'\n'+pixelSource.replace(/^import .*;$/gm,'').replaceAll('export function','function')+'\n'+purchaseSource.replace(/^import .*;$/gm,'').replaceAll('export function','function')+'\nthis.api={trackVerifiedPurchase,loadPixel,refreshPixelIdentity,invalidatePixelIdentity,fbTrack,browserAdsOptedOut,setBrowserAdsOptOut,rememberPixelPaymentEmail,consumePixelPaymentEmail,clearPixelPaymentEmail};',context);
  return {api:context.api,queue:()=>JSON.parse(JSON.stringify(window.fbq?.queue?.map(a=>Array.from(a))||[])),scripts:()=>scriptCount,storage,session};
}
{
 const {api,queue,scripts}=setup();
 assert.equal(api.fbTrack('PageView'),true);
 assert.deepEqual(queue()[0],['init','1947838263296973',{}]);
 assert.equal(api.refreshPixelIdentity('bad@'),false);
 assert.equal(api.refreshPixelIdentity(' Test@Example.invalid '),true);
 assert.equal(api.refreshPixelIdentity('test@example.invalid'),true);
 assert.equal(api.fbTrack('Purchase',{value:42,currency:'USD'},'same-event'),true);
 const q=queue();
 assert.equal(q.filter(x=>x[0]==='init').length,2);
 assert.equal(q[2][2].em,'test@example.invalid');
 assert.equal(Object.hasOwn(q[2][2],'ph'),false);
 assert.ok(q[2][2].external_id);
 assert.equal(q.filter(x=>x[0]==='track'&&x[1]==='Purchase').length,1);
 assert.equal(q.at(-1)[3].eventID,'same-event');
 assert.equal(scripts(),1);
 assert.equal(api.invalidatePixelIdentity('other@example.invalid'),false);
 assert.equal(api.fbTrack('PageView'),false);
 assert.deepEqual(queue().at(-1),['consent','revoke']);
 assert.equal(api.refreshPixelIdentity('other@example.invalid'),false);
}
for(const flags of [{gpc:true},{dnt:'1'},{optedOut:true},{path:'/admin'},{path:'/birthday'}]){
 const {api,queue,scripts}=setup(flags);
 assert.equal(api.fbTrack('PageView'),false);
 assert.equal(api.refreshPixelIdentity('test@example.invalid'),false);
 assert.equal(queue().length,0);assert.equal(scripts(),0);
}
{
 const {api,queue}=setup();
 api.fbTrack('PageView');
 assert.equal(api.setBrowserAdsOptOut(true),true);
 assert.equal(api.browserAdsOptedOut(),true);
 assert.equal(api.fbTrack('Purchase',{},'x'),false);
 assert.deepEqual(queue().at(-1),['consent','revoke']);
}
{
 const {api,session,storage}=setup();
 assert.equal(api.rememberPixelPaymentEmail('cs_test_exact','Buyer@Example.invalid'),true);
 const returned=setup({path:'/stripe-return',sharedStorage:storage,sharedSession:session});
 returned.api.fbTrack('PageView');
 assert.equal(returned.api.consumePixelPaymentEmail('cs_test_exact'),true);
 assert.equal(returned.api.trackVerifiedPurchase({amount:42,orderId:'dummy-order',eventId:'same-event'}),true);
 assert.equal(returned.api.trackVerifiedPurchase({amount:42,orderId:'dummy-order',eventId:'same-event'}),true);
 assert.equal(returned.queue().filter(x=>x[0]==='track'&&x[1]==='Purchase').length,1);
 assert.equal(returned.queue().at(-1)[3].eventID,'same-event');
 assert.equal(returned.queue().find(x=>x[0]==='init'&&x[2].em)[2].em,'buyer@example.invalid');
 assert.equal(returned.api.consumePixelPaymentEmail('cs_test_exact'),false);
 assert.equal(session.has('si-pixel-payment-email'),false);
}
for(const bad of ['mismatch','expired','optedout']) {
 const {api,session,storage}=setup();api.rememberPixelPaymentEmail('cs_test_exact','buyer@example.invalid');
 if(bad==='expired') { const data=JSON.parse(session.get('si-pixel-payment-email')); data.at-=16*60*1000;session.set('si-pixel-payment-email',JSON.stringify(data)); }
 if(bad==='optedout')storage.set('si-browser-ads-opt-out','1');
 const returned=setup({path:'/stripe-return',sharedStorage:storage,sharedSession:session});
 assert.equal(returned.api.consumePixelPaymentEmail(bad==='mismatch'?'cs_test_other':'cs_test_exact'),false);
 assert.equal(session.has('si-pixel-payment-email'),false);
 assert.equal(returned.queue().length,0);
}
for(const name of ['ExpressStripeCheckout.jsx','DeferredStripePayment.jsx','StripeCheckoutButton.jsx']){
 const src=fs.readFileSync('components/'+name,'utf8');
 assert.match(src,/rememberPixelPaymentEmail\(result\.session\.id,/);
 assert.ok(src.indexOf('rememberPixelPaymentEmail(result.session.id,')<src.indexOf('window.location.assign'));
}
const returnPage=fs.readFileSync('pages/stripe-return.jsx','utf8');
assert.ok(returnPage.indexOf("data.state === 'paid'")<returnPage.indexOf('consumePixelPaymentEmail(router.query.session_id);'));
assert.ok(returnPage.indexOf('consumePixelPaymentEmail(router.query.session_id);')<returnPage.indexOf('trackVerifiedPurchase(data.purchase);'));
assert.equal((checkout.match(/invalidatePixelIdentity\(e\.target\.value\)/g)||[]).length,2);
assert.doesNotMatch(checkout,/placeholder="Phone/i);
assert.match(privacy,/server-side conversions and your other privacy rights are separate/);
console.log('PASS: anonymous initialization, valid email-only update, one Purchase and event ID, duplicate prevention, stale identity and opt-out protections, both checkout variants without phone.');

