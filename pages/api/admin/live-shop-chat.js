import { SESSION_COOKIE, verifySession } from '../../../lib/adminAuth';
import { cleanText, configured, enable, idPattern, inbox, isEnabled, minimalHeaders, msg, mutate, roomIdPattern, validOrigin } from '../../../lib/liveShopChat';
export const config={api:{bodyParser:{sizeLimit:'4kb'}}};
export default async function handler(req,res) {
  minimalHeaders(res);
  if(!['GET','POST'].includes(req.method)){res.setHeader('Allow','GET, POST');return res.status(405).end();}
  const token=req.cookies?.[SESSION_COOKIE];
  if(!/^[a-f0-9]{32}$/.test(token || ''))return res.status(401).end();
  if(req.method==='POST' && !validOrigin(req))return res.status(403).end();
  try {
    if(!await verifySession(token))return res.status(401).end();
    if(!configured())return res.status(503).json({error:'Live Chat storage is not configured.'});
    if(req.method==='GET'){
      const enabled=await isEnabled();
      const id=typeof req.query.room==='string' && roomIdPattern.test(req.query.room)?req.query.room:null;
      return res.json({enabled,...(enabled?await inbox(id):{visitors:[],selected:null})});
    }
    const {action,room,text,messageId,enabled}=req.body || {};
    if(action==='set-enabled' && typeof enabled==='boolean'){await enable(enabled);return res.json({enabled});}
    if(!roomIdPattern.test(room || '') || !['take','team','resume'].includes(action))return res.status(400).end();
    if(!await isEnabled())return res.status(409).json({error:'Live Chat is turned off.'});
    if(action==='team' && (!cleanText(text) || !idPattern.test(messageId || '')))return res.status(400).json({error:'Enter a message.'});
    const op=action==='team'
      ? {kind:'team',message:msg('team',cleanText(text),messageId)}
      : action==='take'
        ? {kind:'take',joined:msg('notice','A member of the shop team has joined the chat.')}
        : {kind:'resume',resumed:msg('notice','The shopping assistant can help with product and shipping questions again.')};
    const result=await mutate(room,op);
    if(!result)return res.status(404).json({error:'This conversation has expired.'});
    return res.json({selected:result});
  } catch {return res.status(503).json({error:'Live Chat is temporarily unavailable.'});}
}
