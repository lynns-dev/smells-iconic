const PREFERENCE='si-browser-ads-opt-out',GRANT='si-meta-ads-grant-v2';
let verified=null,pending=null,revision=0;
function savedChoice(){
 if(typeof window==='undefined')return 'unknown';
 const nav=window.navigator;
 if(nav?.globalPrivacyControl===true||nav?.doNotTrack==='1'||window.doNotTrack==='1')return 'denied';
 try{const c=window.localStorage.getItem(PREFERENCE);return c==='0'?'explicit':c==='1'?'denied':'unknown';}catch{return 'denied';}
}
function productionHost(){return typeof window!=='undefined'&&['smellsiconic.com','www.smellsiconic.com'].includes(window.location.hostname);}
export function adsPreference(){const c=savedChoice();if(!productionHost()||c==='denied')return 'denied';return verified?.expiresAt>Date.now()&&(c==='explicit'?verified.mode==='explicit':verified.mode==='regional')?'allowed':'unknown';}
export function adsPermissionMode(){return adsPreference()==='allowed'?verified.mode:'off';}
export function adsConsentId(){return adsPreference()==='allowed'?verified.id:null;}
function storedId(){try{return JSON.parse(window.localStorage.getItem(GRANT)||'null')?.id||null;}catch{return null;}}
function clearAdStorage(){try{window.localStorage.removeItem('si-meta-click');window.sessionStorage.removeItem('si-fbc-synced');for(const n of ['_fbp','_fbc']){document.cookie=n+'=; Max-Age=0; Path=/; SameSite=Lax';document.cookie=n+'=; Max-Age=0; Path=/; Domain=.smellsiconic.com; SameSite=Lax';}}catch{}}
function changed(){try{window.dispatchEvent(new Event('si-ads-preference-changed'));}catch{}}
export function syncAdsPreference(force=false){
 if(!productionHost())return Promise.resolve(false);
 const choice=savedChoice();
 if(choice==='denied'){verified=null;clearAdStorage();}
 if(pending&&!force)return pending;
 const epoch=++revision,id=storedId();
 pending=(async()=>{try{
  const response=await fetch('/api/track/ads-preference',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,choice}),keepalive:true,signal:AbortSignal.timeout(1800)});
  const grant=response.ok?await response.json():null;
  if(epoch!==revision||savedChoice()!==choice)return false;
  verified=grant?.id&&['explicit','regional'].includes(grant.mode)&&grant.expiresAt>Date.now()?grant:null;
  if(verified)window.localStorage.setItem(GRANT,JSON.stringify(verified));else{window.localStorage.removeItem(GRANT);clearAdStorage();}
  changed();return adsPreference()==='allowed';
 }catch{if(epoch===revision){verified=null;clearAdStorage();changed();}return false;}finally{if(epoch===revision)pending=null;}})();
 return pending;
}
export function setAdsPreference(off){if(typeof window==='undefined')return false;try{if(!off&&(window.navigator?.globalPrivacyControl===true||window.navigator?.doNotTrack==='1'||window.doNotTrack==='1'))return false;window.localStorage.setItem(PREFERENCE,off?'1':'0');verified=null;if(off)clearAdStorage();changed();void syncAdsPreference(true);return true;}catch{return false;}}
