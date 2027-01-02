import {resolveAdsGrant,validAdsConsentId,canonicalRequest} from '../../../lib/metaConsent';
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return res.status(405).end();
 if(!canonicalRequest(req))return res.status(200).json({mode:'off'});
 try{if(new URL(req.headers.origin).host!==req.headers.host)return res.status(403).end();}catch{return res.status(403).end();}
 const {id,choice}=req.body||{};
 if((id!=null&&!validAdsConsentId(id))||!['explicit','denied','unknown'].includes(choice))return res.status(400).end();
 return res.status(200).json(await resolveAdsGrant(req,id,choice));
}
