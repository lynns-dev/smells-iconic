import {getVisitorId} from '../lib/session';
import {IDLE_LIMIT_MS} from '../lib/presence';
import React from 'react';
import {useRouter} from 'next/router';
import {shopChat} from '../lib/liveShopChatConfig';
const endpoint='/api/live-shop-chat';
const maxLen=700;
const neutral='#251d1a';
const pill={border:'1px solid #d7ccc7',background:'#fff',borderRadius:99,padding:'8px 12px',color:neutral,font:'inherit',cursor:'pointer'};
const button={...pill,border:0,background:shopChat.color,color:'#fff',fontWeight:600};

export function LiveShopChatMessages({messages=[], own}) {
  return <div style={{display:'grid',gap:10}}>
    {messages.map(m=>{
      const mine=m.role===own;
      const label={assistant:'Shop Bestie',team:'Shop team',visitor:'Shopper',email:'Email reply',notice:''}[m.role];
      return <div key={m.id} style={{background:mine?'#f0e9e4':m.role==='notice'?'transparent':'#f7f4f1',padding:m.role==='notice'?'3px 0':'9px 11px',borderRadius:12,marginLeft:mine?'18%':0,marginRight:mine?0:'8%',whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>
        {label && <div style={{fontWeight:700,fontSize:11,marginBottom:4}}>{label}</div>}
        <div style={{fontSize:13,lineHeight:1.42}}>{m.text}</div>
        {Array.isArray(m.links) && m.links.length>0 && <div style={{display:'flex',flexWrap:'wrap',gap:'5px 9px',marginTop:7}}>{m.links.map(l=><a key={l.href} href={l.href} style={{color:shopChat.color,textDecoration:'underline',fontSize:12}}>{l.label}</a>)}</div>}
      </div>;
    })}
  </div>;
}
export default function LiveShopChat() {
  const {pathname,asPath}=useRouter();
  const visiblePath=asPath?.split(/[?#]/,1)[0];
  const allowed=!/^\/(?:admin|api|success|birthday)(?:\/|$|[^/]*)/.test(pathname) && pathname!=='/404' && pathname!=='/500';
  const [enabled,setEnabled]=React.useState(false),[open,setOpen]=React.useState(false),[ready,setReady]=React.useState(false);
  const [room,setRoom]=React.useState(null),[draft,setDraft]=React.useState(''),[error,setError]=React.useState('');
  const [busy,setBusy]=React.useState(false),[dismissed,setDismissed]=React.useState(false);
  const engagedRef=React.useRef(false), lastAction=React.useRef(Date.now()), running=React.useRef(null), openRef=React.useRef(false);
  const region=React.useRef(null), launcher=React.useRef(null), focusRef=React.useRef(null), isHere=React.useRef(false);
  const previous=React.useRef(null);
  const idForDraft=React.useRef(null);
  React.useEffect(()=>{isHere.current=true;return()=>{isHere.current=false;};}, []);
  React.useEffect(()=>{
    if(!allowed)return;
    let stopped=false;
    const refresh=async()=>{
      try {
        const response=await fetch(endpoint,{cache:'no-store'});
        const data=await response.json();
        if(!stopped)setEnabled(data.enabled===true);
      } catch {}
    };
    refresh();
    return()=>{stopped=true;};
  },[allowed,pathname]);

  const send=React.useCallback((action, payload={})=>{
    if(!enabled || !allowed)return Promise.resolve(null);
    const go=async()=>{
      const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        action,path:window.location.pathname,visit:getVisitorId(),engaged:engagedRef.current && Date.now()-lastAction.current<90000,opened:openRef.current,...payload,
      })});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw Error(data.error || 'Chat is temporarily unavailable.');
      if(!isHere.current)return data;
      if(!data.enabled){setEnabled(false);setReady(false);return null;}
      if(data.room)setRoom(data.room);
      setReady(true);
      return data;
    };
    const next=(running.current || Promise.resolve()).catch(()=>{}).then(go);
    running.current=next;
    next.finally(()=>{if(running.current===next)running.current=null;}).catch(()=>{});
    return next;
  },[enabled,allowed]);

  React.useEffect(()=>{
    if(!enabled || !allowed)return;
    const touched=(event)=>{if(event?.isTrusted)engagedRef.current=true;lastAction.current=Date.now();};
    const ping=()=>{
      if(document.visibilityState!=='visible' || running.current)return;
      if(openRef.current || Date.now()-lastAction.current<IDLE_LIMIT_MS)send('ping').catch(()=>{});
    };
    touched(); ping();
    const ticker=setInterval(ping,openRef.current ? 4500 : 10500);
    for(const e of ['pointerdown','keydown','scroll'])window.addEventListener(e,touched,{passive:true});
    document.addEventListener('visibilitychange',ping);
    return()=>{
      clearInterval(ticker);
      for(const e of ['pointerdown','keydown','scroll'])window.removeEventListener(e,touched);
      document.removeEventListener('visibilitychange',ping);
    };
  },[enabled,allowed,pathname,visiblePath,open,send]);

  React.useEffect(()=>{
    const latest=room?.messages?.at(-1);
    if(latest && latest.id!==previous.current){
      if(latest.role==='team')setDismissed(false);
      previous.current=latest.id;
      if(open && region.current)region.current.scrollTop=region.current.scrollHeight;
    }
  },[room,open]);

  if(!allowed || !enabled)return null;
  const toggle=(show)=>{
    openRef.current=show;setOpen(show);setError('');
    if(show){setDismissed(true);send('ping').catch(e=>setError(e.message));setTimeout(()=>focusRef.current?.focus(),20);}
    else {setTimeout(()=>launcher.current?.focus(),20);}
  };
  const say=async(text)=>{
    const content=text.trim();
    if(!ready || busy || !content)return;
    setBusy(true);setError('');
    idForDraft.current ||= crypto.randomUUID();
    try{
      if(await send('say',{text:content,messageId:idForDraft.current})){setDraft('');idForDraft.current=null;}
    }catch(e){setError(e.message);}finally{setBusy(false);}
  };
  const ask=async()=>{
    setBusy(true);setError('');
    try{await send('ask');}catch(e){setError(e.message);}finally{setBusy(false);}
  };

  const hasVisitor=room?.messages?.some(m=>m.role==='visitor');
  const latest=room?.messages?.at(-1);
  const nudge=!open && !dismissed && !!latest && (latest.role==='team' || (!pathname.startsWith('/checkout') && !hasVisitor && latest.role==='assistant'));
  return <div style={{position:'fixed',left:'max(12px, env(safe-area-inset-left))',bottom:'max(12px, env(safe-area-inset-bottom))',zIndex:70,color:neutral,fontFamily:'system-ui,sans-serif',fontSize:13}}>
    {nudge && <div style={{maxWidth:'min(260px,calc(100vw - 28px))',background:'#fff',border:'1px solid #e7dfda',borderRadius:13,padding:'9px 11px',marginBottom:7,boxShadow:'0 4px 18px #23100018',display:'flex',gap:6}}>
      <button type="button" onClick={()=>toggle(true)} style={{flex:1,textAlign:'left',background:'none',border:0,color:neutral,padding:2,font:'inherit',cursor:'pointer'}}>{latest.role==='team'?'New message from the shop team':latest.text}</button>
      <button type="button" onClick={()=>setDismissed(true)} aria-label="Dismiss chat greeting" style={{...pill,padding:'0 6px',height:24}}>×</button>
    </div>}
    {!open && <button ref={launcher} type="button" aria-expanded={false} aria-controls="shop-chat-panel" style={{...button,boxShadow:'0 4px 18px #23100035'}} onClick={()=>toggle(true)} aria-label="Open Shop Bestie chat">Shop Bestie</button>}
    {open && <section id="shop-chat-panel" role="dialog" aria-label={shopChat.brand+' Shop Bestie'} onKeyDown={e=>{if(e.key==='Escape')toggle(false);}} style={{width:'min(338px,calc(100vw - 24px))',height:'min(470px,calc(100dvh - 34px))',display:'flex',flexDirection:'column',background:'#fff',border:'1px solid #e7dfda',borderRadius:17,overflow:'hidden',boxShadow:'0 7px 35px #23100033'}}>
      <header style={{background:shopChat.color,color:'#fff',padding:'10px 13px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
        <div><strong>{shopChat.brand}</strong><div style={{fontSize:11}}>{room?.mode==='team'?'Shop team':room?.mode==='waiting'?'Waiting for the shop team':'Virtual helper'}</div></div>
        <button type="button" style={{...pill,padding:'5px 9px'}} onClick={()=>toggle(false)} aria-label="Close Shop Bestie chat">×</button>
      </header>
      <div role="log" aria-live="polite" ref={region} style={{padding:11,overflowY:'auto',flex:'1 1 auto'}}>
        <LiveShopChatMessages messages={room?.messages} own="visitor"/>
      </div>
      {!hasVisitor && room?.mode==='auto' && <div style={{display:'flex',flexWrap:'wrap',gap:4,padding:'4px 9px'}}>
        {shopChat.starters.map(t=><button style={{...pill,padding:'4px 7px',fontSize:11}} disabled={!ready || busy} type="button" key={t} onClick={()=>say(t)}>{t}</button>)}
      </div>}
      {error && <div role="alert" style={{color:'#8a3329',padding:'4px 10px'}}>{error}</div>}
      <form onSubmit={e=>{e.preventDefault();say(draft);}} style={{display:'flex',gap:6,padding:'7px 9px 4px'}}>
        <input ref={focusRef} aria-label="Your message" style={{minWidth:0,flex:1,border:'1px solid #bcafaa',borderRadius:9,padding:'7px 9px',fontSize:16}} value={draft} placeholder="Ask a question" maxLength={maxLen} onChange={e=>{setDraft(e.target.value);idForDraft.current=null;}}/>
        <button type="submit" style={button} disabled={!ready || busy || !draft.trim()}>Send</button>
      </form>
      <div style={{display:'flex',alignItems:'center',gap:6,justifyContent:'space-between',padding:'2px 9px 8px'}}>
        <small style={{fontSize:10,color:'#685a54'}}>For order help, share your order number and checkout email. Don’t share card details or passwords. Chats expire after 48 hours of inactivity.</small>
        {room?.mode==='auto' && <button type="button" onClick={ask} disabled={!ready || busy} style={{...pill,padding:'4px 7px',fontSize:10,whiteSpace:'nowrap'}}>Talk to a person</button>}
      </div>
    </section>}
  </div>;
}
