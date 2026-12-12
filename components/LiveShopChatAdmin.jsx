import React from 'react';
import {shopChat} from '../lib/liveShopChatConfig';
import {LiveShopChatMessages} from './LiveShopChat';
const endpoint='/api/admin/live-shop-chat';
const b={border:'1px solid #c8bbb2',borderRadius:8,background:'#fff',color:'#251d1a',padding:'8px 12px',cursor:'pointer',font:'inherit'};
const primary={...b,background:shopChat.color,color:'#fff',borderColor:shopChat.color};
const box={border:'1px solid #e3dcd7',borderRadius:12,padding:12,minWidth:0,background:'#fff'};
const modeName={auto:'Shop Bestie',waiting:'Wants team',team:'Shop team'};

function VisitorContext({city,page,online=true}) {
  const muted={fontSize:11,marginTop:3,color:'#645b56',overflowWrap:'anywhere'};
  return <div style={muted}>
    <span>{city || 'Location unavailable'}{city ? ' (approx.)' : ''}</span>
    <span> · </span>
    <span><strong>{online?'On':'Last on'}:</strong> {page || 'Page unavailable'}</span>
  </div>;
}

export default function LiveShopChatAdmin(){
  const [data,setData]=React.useState(null),[id,setId]=React.useState(''),[draft,setDraft]=React.useState('');
  const [busy,setBusy]=React.useState(false),[error,setError]=React.useState('');
  const [emailTo,setEmailTo]=React.useState(''),[emailDraft,setEmailDraft]=React.useState('');
  const [emailFeedback,setEmailFeedback]=React.useState(null);
  const request=React.useRef(0), identity=React.useRef(''), changing=React.useRef(false), messageId=React.useRef(null);
  const emailId=React.useRef(null);
  const log=React.useRef(null), last=React.useRef(''), otherChecked=React.useRef(0);
  const refresh=React.useCallback(async room=>{
    if(changing.current)return;
    const version=++request.current;
    try{
      const includePresence=Date.now()-otherChecked.current>12000;
      const params=new URLSearchParams();
      if(room)params.set('room',room);
      if(includePresence)params.set('presence','1');
      const search=params.toString();
      const r=await fetch(endpoint+(search?'?'+search:''),{cache:'no-store'});
      if(!r.ok)throw Error(r.status===401?'Sign in to open Live Chat.':'Live Chat is temporarily unavailable.');
      const result=await r.json();
      if(version===request.current && room===identity.current){
        if(includePresence)otherChecked.current=Date.now();
        setData(previous=>({...result,otherOnline:result.otherOnline ?? previous?.otherOnline ?? []}));
        if(!changing.current)setError('');
      }
    }catch(e){if(version===request.current && room===identity.current)setError(e.message);}
  },[]);
  React.useEffect(()=>{
    refresh(id);
    const tick=setInterval(()=>{if(document.visibilityState==='visible')refresh(id);}, id ? 3000 : 5000);
    return()=>{clearInterval(tick);++request.current;};
  },[id,refresh]);
  React.useEffect(()=>{
    const latest=data?.selected?.messages?.at(-1)?.id || '';
    if(latest!==last.current){last.current=latest;if(log.current)log.current.scrollTop=log.current.scrollHeight;}
  },[data?.selected]);

  function choose(value){
    if(changing.current)return;
    identity.current=value;
    setId(value);setDraft('');messageId.current=null;
    setEmailTo('');setEmailDraft('');setEmailFeedback(null);emailId.current=null;
    setData(current=>current?{...current,selected:null}:null);
  }
  async function mutate(action,extra={}){
    if(changing.current)return;
    changing.current=true;++request.current;setBusy(true);setError('');
    let ok=false;
    try{
      const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,room:id,...extra})});
      const j=await r.json().catch(()=>({}));
      if(!r.ok)throw Error(j.error || 'Couldn’t save that change.');
      if(action==='email' && !j.accepted)throw Error('No email confirmation. Retry this same draft to avoid sending twice.');
      if(j.selected)setData(current=>({...current,selected:j.selected}));
      if(action==='team'){setDraft('');messageId.current=null;}
      if(action==='email'){
        setEmailTo('');setEmailDraft('');emailId.current=null;
        setEmailFeedback({text:j.warning || `Email queued for ${extra.expectedRecipient}.`});
      }
      ok=true;
    }catch(e){
      if(action==='email')setEmailFeedback({failed:true,text:e instanceof TypeError?'Email status couldn’t be confirmed. Retry this same draft to avoid sending twice.':e.message});
      else setError(e.message);
    }
    finally{changing.current=false;setBusy(false);if(ok)await refresh(identity.current);}
  }
  function reply(e){
    e.preventDefault();if(!draft.trim() || busy || data?.selected?.id!==id)return;
    messageId.current ||= crypto.randomUUID();
    mutate('team',{text:draft,messageId:messageId.current});
  }

  const selected=data?.selected?.id===id ? data.selected : null;
  function emailReply(e){
    e.preventDefault();
    if(busy || !emailDraft.trim() || !emailTo || emailTo!==selected?.emailAddress)return;
    emailId.current ||= crypto.randomUUID();
    setEmailFeedback(null);
    mutate('email',{text:emailDraft,expectedRecipient:emailTo,messageId:emailId.current});
  }
  function closeEmail(){setEmailTo('');setEmailDraft('');setEmailFeedback(null);emailId.current=null;}
  const online=data?.visitors?.filter(v=>v.online).length || 0;
  const readyKeys=new Set(data?.visitors?.filter(v=>v.online && v.presence).map(v=>v.presence)||[]);
  const other=(data?.otherOnline||[]).filter(v=>!readyKeys.has(v.key));
  return <section aria-label={shopChat.brand+' Live Chat'} style={{fontFamily:'system-ui,sans-serif',color:'#251d1a',fontSize:13}}>
    <div style={{display:'flex',gap:12,alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',marginBottom:12}}>
      <div><strong>{data ? (data.enabled?'Live Chat on':'Live Chat off') : 'Loading Live Chat…'}</strong>
        <div style={{marginTop:4,color:'#645b56'}}>Read Shop Bestie’s chats, choose an active visitor, or take over a conversation.</div></div>
      {data && <button type="button" aria-label={data.enabled?'Turn Live Chat off':'Turn Live Chat on'} onClick={()=>mutate('set-enabled',{enabled:!data.enabled})} disabled={busy} style={data.enabled?b:primary}>{data.enabled?'Turn off':'Turn on'}</button>}
    </div>
    {error && <p role="alert" style={{color:'#8a3329'}}>{error}</p>}
    {data && (data.enabled || data.visitors.length > 0) && <>
      <p style={{color:'#645b56'}}>{data.enabled ? 'Automatic greetings are on for engaged visitors.' : 'Chat is off. You can still read recent conversations.'} No gifts or discounts are issued from chat.</p>
      <div className="live-shop-chat-columns">
        <aside style={box} aria-label="Visitors and chats">
          <strong>{online} ready to chat</strong>
          {data.visitors.length===0 && other.length===0 && <p>No active shoppers or recent chats yet.</p>}
          <div style={{maxHeight:512,overflowY:'auto',display:'grid',gap:6,marginTop:8}}>
            {data.visitors.map(v=><button key={v.id} type="button" aria-pressed={v.id===id} onClick={()=>choose(v.id)} style={{...b,textAlign:'left',background:v.id===id?'#f5ede8':'#fff',width:'100%'}}>
              <div><strong>Shopper {v.id.slice(-5).toUpperCase()}</strong> · {v.online?'Online':'Away'} · {modeName[v.mode]}</div>
              <VisitorContext city={v.location} page={v.pageLabel} online={v.online}/>
              {v.last && <div style={{fontSize:11,marginTop:4,color:'#645b56',overflowWrap:'anywhere'}}>{v.last.text.slice(0,85)}</div>}
            </button>)}
          </div>
          {data.enabled && other.length>0 && <div aria-label="Online without chat connection" style={{marginTop:12}}>
            <strong>{other.length} online without chat</strong>
            <p style={{fontSize:11,color:'#645b56',margin:'4px 0 8px'}}>These visitors are in the store’s Live view but haven’t connected to chat, often because they opened the page before it was added. They can receive messages after the chat loads.</p>
            {other.map(v=><div key={v.key} style={{fontSize:12,margin:'7px 0'}}>Shopper {v.key.slice(-5).toUpperCase()}<VisitorContext city={v.location} page={v.pageLabel}/></div>)}
          </div>}
        </aside>
        <div style={box}>
          {!selected && <p>{id?'Opening chat…':'Select a shopper to read the conversation or send a greeting.'}</p>}
          {selected && <>
            <div style={{display:'flex',gap:5,justifyContent:'space-between',alignItems:'center',flexWrap:'wrap'}}>
              <div><strong>{modeName[selected.mode]} · {selected.online?'Shopper online':'Shopper away'}</strong>
                <VisitorContext city={selected.location} page={selected.pageLabel} online={selected.online}/>
              </div>
              <div style={{display:'flex',gap:5}}>
                {selected.mode!=='team' && <button style={primary} type="button" disabled={busy || !data.enabled} onClick={()=>mutate('take')}>Take over</button>}
                {selected.mode!=='auto' && <button style={b} type="button" disabled={busy || !data.enabled} onClick={()=>mutate('resume')}>Resume Shop Bestie</button>}
              </div>
            </div>
            <div ref={log} role="log" aria-label="Conversation" aria-live="polite" style={{minHeight:115,maxHeight:320,overflowY:'auto',marginTop:10}}>
              <LiveShopChatMessages messages={selected.messages} own="team"/>
              {selected.messages.length===0 && <p>No messages yet.</p>}
            </div>
            <form onSubmit={reply} style={{display:'flex',alignItems:'stretch',marginTop:9,gap:6}}>
              <textarea rows={2} aria-label="Message to shopper" maxLength={700} placeholder="Type a message" value={draft} onChange={e=>{setDraft(e.target.value);messageId.current=null;}} style={{...b,flex:1,minWidth:0,textAlign:'left'}}/>
              <button type="submit" disabled={busy || !data.enabled || !draft.trim()} style={primary}>{selected.mode==='team'?'Send':'Take over & send'}</button>
            </form>
            {emailFeedback && <p role={emailFeedback.failed?'alert':'status'} style={{color:emailFeedback.failed?'#8a3329':'#645b56',overflowWrap:'anywhere'}}>{emailFeedback.text}</p>}
            {emailTo ? <form aria-label="Email reply" onSubmit={emailReply} style={{...box,marginTop:10,display:'grid',gap:8}}>
              <div style={{overflowWrap:'anywhere'}}><strong>To:</strong> {emailTo}</div>
              <div style={{color:'#645b56',fontSize:11}}>Check this address against the order before sharing private order details. Don’t send payment card details.</div>
              {emailTo!==selected.emailAddress && <p role="alert">This chat’s email changed or is ambiguous. Close this draft and check the conversation.</p>}
              <textarea rows={3} aria-label="Email message" maxLength={700} value={emailDraft} onChange={e=>{setEmailDraft(e.target.value);emailId.current=null;setEmailFeedback(null);}} disabled={busy} style={{...b,minWidth:0}}/>
              <div style={{display:'flex',flexWrap:'wrap',gap:6}}>
                <button type="submit" disabled={busy || emailTo!==selected.emailAddress || !emailDraft.trim()} style={primary}>Send email</button>
                <button type="button" disabled={busy} onClick={closeEmail} style={b}>Cancel email</button>
              </div>
            </form> : selected.emailAddress && <button type="button" disabled={busy} onClick={()=>{setEmailTo(selected.emailAddress);setEmailFeedback(null);}} style={{...b,marginTop:9}}>Email reply</button>}
          </>}
        </div>
      </div>
    </>}
    <style jsx>{`
      .live-shop-chat-columns {display:grid; grid-template-columns:minmax(180px, 1fr) minmax(0, 2fr); gap:12px;}
      @media (max-width:760px){.live-shop-chat-columns {grid-template-columns:minmax(0, 1fr);}}
    `}</style>
  </section>;
}
