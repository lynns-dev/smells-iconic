import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import crypto from 'node:crypto';
const grant = '12345678-1234-4abc-8abc-123456789abc';
const second = '12345678-1234-4abc-8abc-123456789abd';
const events = [], status = [], kv = new Map();
const env = { NEXT_PUBLIC_META_PIXEL_ID:'1947838263296973', META_CAPI_ACCESS_TOKEN:'old-token-not-for-this-dataset', KV_REST_API_URL:'https://kv.example.test', KV_REST_API_TOKEN:'synthetic' };
const context=vm.createContext({URL,Date,AbortSignal,console,process:{env},fetch:async(url,options)=>{
  if (url.startsWith('https://graph.facebook.com/')) { events.push({url,payload:JSON.parse(options.body)}); return {ok:true,json:async()=>({events_received:1})}; }
  if (url.includes('/set/meta_capi:')) { status.push(JSON.parse(options.body)); return {ok:true,json:async()=>({result:'OK'})}; }
  if (url === env.KV_REST_API_URL) {
    const [op,key,value,...args] = JSON.parse(options.body);
    if (op === 'GET') return {ok:true,json:async()=>({result:kv.get(key)||null})};
    if (op === 'SET') { if (args.includes('NX') && kv.has(key)) return {ok:true,json:async()=>({result:null})}; kv.set(key,value); return {ok:true,json:async()=>({result:'OK'})}; }
  }
  throw Error('Unexpected synthetic request');
}});
const source = async p=>new vm.SourceTextModule(await fs.readFile(p,'utf8'),{context});
const synthetic=(values)=>new vm.SyntheticModule(Object.keys(values), function(){for(const[k,v]of Object.entries(values))this.setExport(k,v)},{context});
const consent=await source('lib/metaConsent.js'); await consent.link(()=>{throw Error('unexpected import')});await consent.evaluate();
const capi=await source('lib/metaCapi.js');await capi.link(spec=>spec==='crypto'?synthetic({default:crypto}):consent);await capi.evaluate();
const click=await source('lib/metaClickId.js');await click.link(()=>{throw Error('unexpected click import')});await click.evaluate();
const purchase=await source('lib/metaPurchase.js');await purchase.link(spec=>spec==='./metaCapi'?capi:click);await purchase.evaluate();
const {updateAdsConsent,requestAdsConsentId,adsConsentActive}=consent.namespace;
const {sendCapiEvent,buildUserData,getBrowserContext}=capi.namespace;
const {initialMetaRecord,sendOrderPurchase,backfillMetaRecord}=purchase.namespace;
const url='https://www.smellsiconic.com/stripe-return?session_id=cs_live_never_send#sensitive';
const ids = {eventName:'Purchase',eventId:'evt-synthetic',eventSourceUrl:url,userData:buildUserData({}, {email:' Buyer@Example.invalid ', externalId:'actual-session-1'}),customData:{currency:'USD',value:42}};
assert.equal(ids.userData.em,crypto.createHash('sha256').update('buyer@example.invalid').digest('hex'));
assert.equal(ids.userData.external_id,'actual-session-1');
assert.equal((await sendCapiEvent(ids)).ok,false);
assert.equal(events.length,0);
assert.equal(await updateAdsConsent(grant,true),true);
assert.equal((await sendCapiEvent({...ids,adsConsentId:grant})).error,'New dataset access token is not configured.');
assert.equal(events.length,0,'obsolete credential never used');
env.META_CAPI_ACCESS_TOKEN_1947838263296973='fake-new-token';
assert.equal(requestAdsConsentId({body:{adsConsentId:grant},headers:{'sec-gpc':'1'}}),null);
assert.equal(requestAdsConsentId({body:{adsConsentId:grant},headers:{dnt:'1'}}),null);
assert.equal(Object.keys(getBrowserContext({body:{},headers:{}})).length,0);
assert.equal((await sendCapiEvent({...ids,adsConsentId:grant})).ok,true);
assert.equal(events.length,1);
assert.ok(events[0].url.includes('fake-new-token'));
assert.equal(events[0].payload.data[0].event_source_url,'https://www.smellsiconic.com/stripe-return');
assert.equal(events[0].payload.data[0].event_id,'evt-synthetic');
assert.equal(status[0].emailPresent,true);
assert.equal(status[0].externalIdPresent,true);
assert.ok(!JSON.stringify(status[0]).includes('dummy-order'));
assert.ok(!JSON.stringify(status[0]).includes('actual-session-1'));
const order={id:'dummy-order',items:[{id:'test',price:42,quantity:1}],amount:42,email:'buyer@example.invalid',createdAt:new Date().toISOString()};
const meta=initialMetaRecord({orderId:order.id,url,browser:{adsConsentId:grant,clientIp:'192.0.2.1',userAgent:'synthetic'},sessionId:'actual-session-1'});
assert.equal(meta.eventId,'order_dummy-order');
assert.equal((await sendOrderPurchase(order,meta)).sent,true);
assert.equal(events[1].payload.data[0].event_id,'order_dummy-order');
assert.equal(events[1].payload.data[0].user_data.external_id,'actual-session-1');
assert.equal(await updateAdsConsent(grant,false),true);
assert.equal(await updateAdsConsent(grant,true),false,'stale allow cannot reactivate revoked permission');
assert.equal(await adsConsentActive(grant),false);
assert.equal((await sendOrderPurchase(order,meta)).sent,false,'revocation prevents retry');
assert.equal((await sendOrderPurchase(order,backfillMetaRecord(order))).sent,false,'never replay historical order');
assert.equal((await sendOrderPurchase(order,{...meta,browser:null})).sent,false);
assert.equal(events.length,2);
assert.equal(await updateAdsConsent(second,true),true);
assert.equal((await sendOrderPurchase(order,meta)).sent,false,'new consent does not reactivate old records');
assert.equal((await sendCapiEvent({...ids,adsConsentId:second,eventSourceUrl:'https://example.invalid/'})).ok,false);
assert.equal(events.length,2,'no external domain event URL');
kv.delete('meta_ads:consent:'+second);
assert.equal((await sendCapiEvent({...ids,adsConsentId:second})).ok,false,'expired grant prevents send');
console.log('PASS: explicit grant, blocked unknown/expired/revoked/GPC/DNT, old token isolation, original/fallback event ID, email hashing, same session ID, safe event URLs and presence-only diagnostics; Graph/Redis fully mocked.');
