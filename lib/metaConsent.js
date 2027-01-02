import {randomUUID} from 'crypto';
export const GRANT_TTL=7200;
const DENY_TTL=604800;
export const validAdsConsentId=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
export function requestPrivacyBlocked(req){return req?.headers?.['sec-gpc']==='1'||req?.headers?.dnt==='1';}
const states=new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' '));
function configuredRegions(){return (process.env.META_ADS_US_OPT_OUT_REGIONS||'').split(',').map(x=>x.trim().toUpperCase()).filter(x=>x==='ALL_US'||states.has(x));}
export function productionAdsAllowed(){return process.env.VERCEL==='1'&&process.env.VERCEL_ENV==='production';}
export function canonicalRequest(req){return productionAdsAllowed()&&['smellsiconic.com','www.smellsiconic.com'].includes(req?.headers?.host);}
export function trustedRegionalPermission(req){
 if(!canonicalRequest(req)||requestPrivacyBlocked(req)||req?.headers?.['x-vercel-ip-country']!=='US')return null;
 const region=req.headers['x-vercel-ip-country-region'],configured=configuredRegions();
 return configured.includes('ALL_US')?'ALL_US':states.has(region)&&configured.includes(region)?region:null;
}
export function requestAdsConsentId(req){const id=req?.body?.adsConsentId;return canonicalRequest(req)&&!requestPrivacyBlocked(req)&&validAdsConsentId(id)?id:null;}
const key=id=>'meta_ads:consent:'+id;
async function command(args){
 const url=process.env.KV_REST_API_URL,token=process.env.KV_REST_API_TOKEN;
 if(!url||!token)return null;
 try{const res=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(args),signal:AbortSignal.timeout(1500)});const data=await res.json();return res.ok&&!data.error?data.result:null;}catch{return null;}
}
export async function updateAdsConsent(id,allowed,provenance='explicit'){
 if(!validAdsConsentId(id))return false;
 if(!allowed)return await command(['SET',key(id),'denied','EX',DENY_TTL])==='OK';
 if(!productionAdsAllowed()||!(provenance==='explicit'||(provenance.startsWith('regional:')&&configuredRegions().includes(provenance.slice(9)))))return false;
 await command(['SET',key(id),provenance,'NX','EX',GRANT_TTL]);
 return await command(['GET',key(id)])===provenance;
}
export async function adsConsentActive(id,req){
 if(!productionAdsAllowed()||!validAdsConsentId(id)||(req&&(!canonicalRequest(req)||requestPrivacyBlocked(req))))return false;
 const source=await command(['GET',key(id)]);
 return source==='explicit'||(typeof source==='string'&&source.startsWith('regional:')&&configuredRegions().includes(source.slice(9))&&(!req||trustedRegionalPermission(req)===source.slice(9)));
}
export async function resolveAdsGrant(req,previousId,choice){
 const blocked=requestPrivacyBlocked(req)||!canonicalRequest(req)||choice==='denied',region=trustedRegionalPermission(req);
 const source=blocked?null:choice==='explicit'?'explicit':region?'regional:'+region:null;
 if(validAdsConsentId(previousId)){
  const previous=await command(['GET',key(previousId)]);
  if(source&&previous===source){const remaining=Number(await command(['TTL',key(previousId)]));if(remaining>0)return {id:previousId,mode:source==='explicit'?'explicit':'regional',expiresAt:Date.now()+remaining*1000};}
  await updateAdsConsent(previousId,false);
 }
 if(!source)return {mode:'off'};
 const id=randomUUID();return await updateAdsConsent(id,true,source)?{id,mode:source==='explicit'?'explicit':'regional',expiresAt:Date.now()+GRANT_TTL*1000}:{mode:'off'};
}
