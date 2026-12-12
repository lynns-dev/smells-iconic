import { BRAND } from './email/brand';
import { getSettings } from './email/settingsStore';
import { shopChat } from './liveShopChatConfig';

// Only use an unambiguous email actually submitted by this shopper in this
// conversation. Never infer a recipient from presence, orders or another chat.
const addressPattern = /(?<![\w.!#$%&'*+/=?^`{|}~@-])([a-z0-9_!#$%&'*+/=?^`{|}~-]+(?:\.[a-z0-9_!#$%&'*+/=?^`{|}~-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,63})(?![\w@-]|\.[\w-])/gi;
export function chatEmailAddress(messages=[]) {
  const candidates=new Map();
  for(const message of messages){
    if(message.role!=='visitor' || typeof message.text!=='string')continue;
    for(const [,address] of message.text.matchAll(addressPattern)){
      const [local,domain]=address.split('@');
      if(address.length>254 || local.length>64 || domain.split('.').some(part=>part.length>63))continue;
      candidates.set(local+'@'+domain.toLowerCase(),address);
    }
  }
  if(candidates.size!==1)return null;
  const address=candidates.values().next().value;
  return /@(?:example\.(?:com|net|org)|(?:[^@]+\.)?(?:example|invalid|localhost|test))$/i.test(address)?null:address;
}

export async function sendChatEmail({room,messageId,recipient,text}) {
  const apiKey=process.env.RESEND_API_KEY;
  if(!apiKey)return {status:503,error:'Email isn’t configured for this store.'};
  const settings=await getSettings().catch(()=>null);
  const address=settings?.senderEmail || process.env.RESEND_FROM_EMAIL || BRAND.defaultFrom;
  if(!address)return {status:503,error:'Set a sender in Email Settings before sending.'};
  const name=settings?.senderName || process.env.RESEND_FROM_NAME || shopChat.brand;
  const from=address.includes('<')?address:`${name} <${address}>`;
  const replyTo=process.env.RESEND_REPLY_TO || BRAND.replyTo || (address.match(/<([^<>]+)>/)?.[1] ?? address);
  try{
    const response=await fetch('https://api.resend.com/emails',{
      method:'POST',
      headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json','Idempotency-Key':`shop-chat/${shopChat.id}/${room}/${messageId}`},
      body:JSON.stringify({from,reply_to:replyTo,to:[recipient],subject:`A reply to your ${shopChat.brand} chat`,text}),
      signal:AbortSignal.timeout(8000),
    });
    if(response.ok)return {accepted:true};
    if(response.status===409 || response.status>=500)return {status:503,error:'Email status couldn’t be confirmed. Retry this same draft to avoid sending twice.'};
    return {status:502,error:'The email provider didn’t accept this message. Check the store’s email settings and try again.'};
  }catch{
    return {status:503,error:'Email status couldn’t be confirmed. Retry this same draft to avoid sending twice.'};
  }
}
