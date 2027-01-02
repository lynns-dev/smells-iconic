import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const adsSource = fs.readFileSync('lib/adsPreference.js', 'utf8');
const pixelSource = fs.readFileSync('lib/fbPixel.js', 'utf8');
const sessionSource = fs.readFileSync('lib/session.js', 'utf8');
const purchaseSource = fs.readFileSync('lib/browserPurchase.js','utf8');
const checkout = fs.readFileSync('pages/checkout.jsx','utf8');
const privacy = fs.readFileSync('pages/privacy.jsx','utf8');
async function setup({gpc=false,dnt='0',optedOut=false,unknown=false,search='',path='/checkout',regional=false,host='www.smellsiconic.com',sharedStorage=undefined,sharedSession=undefined}={}) {
  const storage = sharedStorage || new Map(unknown ? [] : [['si-browser-ads-opt-out',optedOut?'1':'0'],['si-meta-ads-grant','12345678-1234-4abc-8abc-123456789abc']]);
  storage.set('si-identity',JSON.stringify({email:'stale@example.invalid',phone:'15555550123'}));
  const session = sharedSession || new Map();
  const get = m=>({getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)});
  const window={location:{hostname:host,pathname:path,search},navigator:{globalPrivacyControl:gpc,doNotTrack:dnt},localStorage:get(storage),sessionStorage:get(session), crypto:{randomUUID:()=> '12345678-1234-4abc-8abc-123456789abc'}};
  let scriptCount=0;
  const document={querySelector:()=>scriptCount?{}:null,createElement:()=>({}),head:{appendChild:()=>scriptCount++}};
  const context=vm.createContext({window,document,URLSearchParams,AbortSignal,process:{env:{}},fetch:async(url,opts)=>({ok:true,json:async()=>JSON.parse(opts.body).choice==='explicit'||(regional&&JSON.parse(opts.body).choice==='unknown')?{id:'12345678-1234-4abc-8abc-123456789abc',mode:JSON.parse(opts.body).choice==='explicit'?'explicit':'regional',expiresAt:Date.now()+3600000}:{mode:'off'}}),console});
  vm.runInContext(sessionSource.replaceAll('export function','function')+'\n'+adsSource.replaceAll('export function','function')+'\n'+pixelSource.replace(/^import .*;$/gm,'').replaceAll('export function','function')+'\n'+purchaseSource.replace(/^import .*;$/gm,'').replaceAll('export function','function')+'\nthis.api={syncAdsPreference,trackVerifiedPurchase,loadPixel,refreshPixelIdentity,invalidatePixelIdentity,fbTrack,browserAdsOptedOut,setBrowserAdsOptOut,rememberPixelPaymentEmail,consumePixelPaymentEmail,clearPixelPaymentEmail};',context);
  await context.api.syncAdsPreference();
  return {api:context.api,queue:()=>JSON.parse(JSON.stringify(window.fbq?.queue?.map(a=>Array.from(a))||[])),scripts:()=>scriptCount,storage,session};
}
{
 const {api,queue,scripts}=await setup();
 assert.equal(api.fbTrack('PageView'),true);
 assert.deepEqual(queue()[0],['set','autoConfig',false,'1947838263296973']);
 assert.deepEqual(queue()[1],['init','1947838263296973',{}]);
 assert.equal(api.refreshPixelIdentity('bad@'),false);
 assert.equal(api.refreshPixelIdentity(' Test@Example.invalid '),true);
 assert.equal(api.refreshPixelIdentity('test@example.invalid'),true);
 assert.equal(api.fbTrack('Purchase',{value:42,currency:'USD'},'same-event'),true);
 const q=queue();
 assert.equal(q.filter(x=>x[0]==='init').length,2);
 assert.equal(q[3][2].em,'test@example.invalid');
 assert.equal(Object.hasOwn(q[3][2],'ph'),false);
 assert.ok(q[3][2].external_id);
 assert.equal(q.filter(x=>x[0]==='track'&&x[1]==='Purchase').length,1);
 assert.equal(q.at(-1)[3].eventID,'same-event');
 assert.equal(scripts(),1);
 assert.equal(api.invalidatePixelIdentity('other@example.invalid'),false);
 assert.equal(api.fbTrack('PageView'),false);
 assert.deepEqual(queue().at(-1),['consent','revoke']);
 assert.equal(api.refreshPixelIdentity('other@example.invalid'),false);
}
for(const flags of [{unknown:true},{path:'/stripe-return',search:'?session_id=cs_test_secret'},{path:'/unsubscribe'},{search:'?token=secret'},{gpc:true},{dnt:'1'},{optedOut:true},{path:'/admin'},{path:'/birthday'}]){
 const {api,queue,scripts}=await setup(flags);
 assert.equal(api.fbTrack('PageView'),false);
 assert.equal(api.refreshPixelIdentity('test@example.invalid'),false);
 assert.equal(queue().length,0);assert.equal(scripts(),0);
}
{
 const {api,queue}=await setup();
 api.fbTrack('PageView');
 assert.equal(api.setBrowserAdsOptOut(true),true);
 assert.equal(api.browserAdsOptedOut(),true);
 assert.equal(api.fbTrack('Purchase',{},'x'),false);
 assert.deepEqual(queue().at(-1),['consent','revoke']);
}
{
 const {api,session,storage}=await setup();
 assert.equal(api.rememberPixelPaymentEmail('cs_test_exact','Buyer@Example.invalid'),true);
 const returned=await setup({path:'/stripe-return',sharedStorage:storage,sharedSession:session});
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
for(const bad of ['mismatch','expired','optedout','new-tab']) {
 const {api,session,storage}=await setup();api.rememberPixelPaymentEmail('cs_test_exact','buyer@example.invalid');
 if(bad==='expired') { const data=JSON.parse(session.get('si-pixel-payment-email')); data.at-=16*60*1000;session.set('si-pixel-payment-email',JSON.stringify(data)); }
 if(bad==='optedout')storage.set('si-browser-ads-opt-out','1');
 if(bad==='new-tab')session.set('si-session-id','another-tab');
 const returned=await setup({path:'/stripe-return',sharedStorage:storage,sharedSession:session});
 assert.equal(returned.api.consumePixelPaymentEmail(bad==='mismatch'?'cs_test_other':'cs_test_exact'),false);
 assert.equal(session.has('si-pixel-payment-email'),false);
 assert.equal(returned.queue().length,0);
}
{
 const {api,session,storage}=await setup();
 assert.equal(api.rememberPixelPaymentEmail('cs_test_exact',null),true);
 const externalId=session.get('si-session-id');
 const returned=await setup({path:'/stripe-return',sharedStorage:storage,sharedSession:session});
 assert.equal(returned.api.consumePixelPaymentEmail('cs_test_exact'),true);
 assert.equal(returned.api.trackVerifiedPurchase({amount:42,orderId:'dummy-order',eventId:'same-event'}),true);
 assert.equal(returned.queue().find(x=>x[0]==='init'&&x[2].external_id)[2].external_id,externalId);
 assert.equal(returned.queue().some(x=>x[0]==='init'&&x[2].em),false);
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
assert.match(privacy,/Browser and direct server Meta measurement honor this choice/);
{
 const {api,queue}=await setup();
 assert.equal(api.trackVerifiedPurchase({amount:42,orderId:'dummy-order'}),true);
 assert.equal(queue().at(-1)[3].eventID,'order_dummy-order');
}
{
 const {api,queue}=await setup({unknown:true});
 assert.equal(api.fbTrack('PageView'),false);
 assert.equal(api.setBrowserAdsOptOut(false),true);
 await api.syncAdsPreference();
 assert.equal(api.fbTrack('PageView'),true);
 assert.equal(queue().filter(x=>x[0]==='track').length,1);
}
{
 const {api,storage}=await setup({unknown:true,regional:true,path:'/product/babygirl',search:'?utm_source=facebook&fbclid=synthetic'});
 assert.equal(api.fbTrack('PageView'),true);assert.equal(storage.has('si-browser-ads-opt-out'),false);
}
const preview=await setup({host:'preview.vercel.app'});assert.equal(preview.api.fbTrack('PageView'),false);
const app=fs.readFileSync('pages/_app.jsx','utf8');assert.doesNotMatch(app,/AdsChoice|loadClarity/);
console.log('PASS: anonymous initialization, valid email-only update, one Purchase and event ID, duplicate prevention, stale identity and opt-out protections, both checkout variants without phone.');

