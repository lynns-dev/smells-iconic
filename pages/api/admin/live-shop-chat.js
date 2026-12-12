import { SESSION_COOKIE, verifySession } from '../../../lib/adminAuth';
import { cleanText, configured, enable, idPattern, inbox, isEnabled, minimalHeaders, msg, mutate, presenceKey, roomIdPattern, validOrigin } from '../../../lib/liveShopChat';
import { getLiveVisitors } from './live';
import { chatPageLabel } from '../../../lib/liveShopChatPage';
import { chatEmailAddress, sendChatEmail } from '../../../lib/liveShopChatEmail';
const addPageLabel=room=>room && ({...room,pageLabel:chatPageLabel(room.page)});
const selectedRoom=room=>room && ({...addPageLabel(room),emailAddress:chatEmailAddress(room.messages)});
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
      const data=await inbox(id);
      let otherOnline, presenceUnavailable;
      if(enabled && req.query.presence==='1'){
        try{
          const snapshot=await getLiveVisitors();
          const seen=new Set(data.visitors.filter(v=>v.online && v.presence).map(v=>v.presence));
          otherOnline=(snapshot.visitors||[]).flatMap(v=>{
            const key=presenceKey(v.sessionId);
            if(!key || seen.has(key))return [];
            const city=typeof v.city==='string'?v.city.slice(0,65):'';
            const country=/^[A-Z]{2}$/.test(v.country||'') && v.country!=='XX'?v.country:'';
            const location=[city,country].filter(Boolean).join(', ');
            return [{key,location,pageLabel:chatPageLabel(v.path)}];
          }).slice(0,50);
        }catch{presenceUnavailable=true;}
      }
      return res.json({enabled,...data,visitors:data.visitors.map(addPageLabel),selected:selectedRoom(data.selected),otherOnline,presenceUnavailable});
    }
    const {action,room,text,messageId,enabled,expectedRecipient}=req.body || {};
    if(action==='set-enabled' && typeof enabled==='boolean'){await enable(enabled);return res.json({enabled});}
    if(typeof room!=='string' || !roomIdPattern.test(room) || !['take','team','resume','email'].includes(action))return res.status(400).end();
    if(action==='email'){
      // The shop team writes this reply; don't strip order/tracking numbers.
      const message=typeof text==='string'?text.slice(0,700).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').trim():'';
      if(!message || typeof messageId!=='string' || !idPattern.test(messageId))return res.status(400).json({error:'Enter an email reply.'});
      const {selected}=await inbox(room,{selectedOnly:true});
      if(!selected)return res.status(404).json({error:'This conversation has expired.'});
      const recipient=chatEmailAddress(selected.messages);
      if(!recipient || recipient!==expectedRecipient)return res.status(409).json({error:'The chat no longer has the same single email address. Refresh the conversation before sending.'});
      if(selected.messages.some(m=>m.role==='email' && m.id===`email-${messageId}`))return res.json({accepted:true,selected:selectedRoom(selected)});
      const result=await sendChatEmail({room,messageId,recipient,text:message});
      if(!result.accepted)return res.status(result.status).json({error:result.error});
      try{
        const updated=await mutate(room,{kind:'email',message:msg('email',message,`email-${messageId}`)});
        if(updated)return res.json({accepted:true,selected:selectedRoom(updated)});
      }catch{ /* The email was accepted; do not ask the team to send it again. */ }
      return res.json({accepted:true,warning:'Email accepted, but it couldn’t be saved to this chat. Don’t send it again.'});
    }
    if(!await isEnabled())return res.status(409).json({error:'Live Chat is turned off.'});
    if(action==='team' && (!cleanText(text) || !idPattern.test(messageId || '')))return res.status(400).json({error:'Enter a message.'});
    const op=action==='team'
      ? {kind:'team',message:msg('team',cleanText(text),messageId)}
      : action==='take'
        ? {kind:'take',joined:msg('notice','A member of the shop team has joined the chat.')}
        : {kind:'resume',resumed:msg('notice','Shop Bestie is back to help with product and shipping questions.')};
    const result=await mutate(room,op);
    if(!result)return res.status(404).json({error:'This conversation has expired.'});
    return res.json({selected:selectedRoom(result)});
  } catch {return res.status(503).json({error:'Live Chat is temporarily unavailable.'});}
}
