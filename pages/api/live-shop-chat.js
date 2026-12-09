import { shopChat } from '../../lib/liveShopChatConfig';
import { allowRequest, automaticReply, cleanPage, cleanText, configured, getRoomId, idPattern, isEnabled, minimalHeaders, msg, mutate, locationLabel, presenceKey, setRoomCookie, stripId, validOrigin } from '../../lib/liveShopChat';
export const config={api:{bodyParser:{sizeLimit:'4kb'}}};
export default async function handler(req,res) {
  minimalHeaders(res);
  if(req.method==='GET') {
    try {return res.json({enabled:configured() && await isEnabled()});}
    catch {return res.json({enabled:false});}
  }
  if(req.method!=='POST'){res.setHeader('Allow','GET, POST');return res.status(405).end();}
  if(!validOrigin(req))return res.status(403).end();
  const {action,text,messageId,path,engaged,opened,visit}=req.body || {};
  if(!['ping','say','ask'].includes(action))return res.status(400).end();
  if(action==='say' && (!idPattern.test(messageId || '') || !cleanText(text)))return res.status(400).json({error:'Enter a message.'});
  try {
    if(!configured() || !await isEnabled())return res.json({enabled:false});
    let id=getRoomId(req);
    if(!await allowRequest(req,id))return res.status(429).json({error:'Chat is busy. Please try again in a moment.'});
    if(!id && action!=='ping')return res.status(409).json({error:'Open the chat, then try again.'});
    id ||= setRoomCookie(res);
    const page=cleanPage(path);
    const handoff=msg('notice','I’ve left this for the shop team. They can reply here when available.');
    const op=action==='say'
      ? {kind:'visitor',page,message:msg('visitor',cleanText(text),messageId),reply:automaticReply(cleanText(text)),handoff}
      : action==='ask'
        ? {kind:'ask',page,handoff}
        : {kind:'ping',page,engaged:engaged===true && page!=='/checkout',opened:opened===true,hello:msg('assistant',page==='/checkout'?shopChat.checkoutHello:shopChat.welcome)};
    return res.json({enabled:true,room:stripId(await mutate(id,{...op,presence:presenceKey(visit),location:locationLabel(req)}))});
  } catch {return res.status(503).json({error:'Chat is temporarily unavailable.'});}
}
