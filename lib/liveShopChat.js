import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { shopChat, answerFor } from './liveShopChatConfig';
const env = process.env.VERCEL_ENV === 'production' ? 'live' : 'test';
const stem = 'live-shop-chat:v1:' + shopChat.id + ':' + env + ':';
const ttl = 48 * 60 * 60;
const activeMs = 52 * 1000;
export const cookieName = process.env.VERCEL ? '__Host-shop_chat' : 'shop_chat_dev';
export const roomIdPattern = /^[a-f0-9]{64}$/;
export const idPattern = /^[a-zA-Z0-9_-]{14,80}$/;
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
export const minimalHeaders = (res) => {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
};
export function validOrigin(req) {
  try {
    const origin = req.headers.origin;
    const u = new URL(origin);
    return u.host === req.headers.host && u.protocol === (process.env.VERCEL ? 'https:' : 'http:') &&
      origin === u.origin && !['cross-site','same-site'].includes(req.headers['sec-fetch-site']);
  } catch { return false; }
}
export function getRoomId(req) {
  const token = req.cookies?.[cookieName];
  return tokenPattern.test(token || '') ? createHash('sha256').update(token).digest('hex') : null;
}
export function setRoomCookie(res) {
  const token = randomBytes(32).toString('base64url');
  res.setHeader('Set-Cookie', cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=172800' + (process.env.VERCEL ? '; Secure' : ''));
  return createHash('sha256').update(token).digest('hex');
}
export function cleanText(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0,700).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')
    .replace(/[\w.+-]+@[\w.-]+\.[\p{L}]{2,}/gu,'[email removed]')
    .replace(/(?:\+?\d[ .()-]*){10,19}/g,'[number removed]').trim();
}
export function presenceKey(value) {
  return typeof value==='string' && /^[A-Za-z0-9_.-]{6,80}$/.test(value)
    ? createHash('sha256').update(value).digest('hex') : '';
}
export function locationLabel(req) {
  const h=req.headers;
  const safeCity=value=>{
    if(typeof value!=='string' || value.length>150)return '';
    try {
      const s=decodeURIComponent(value).trim();
      return /^[\p{L}\p{M}\p{N} .,'’()\-]{1,65}$/u.test(s)?s:'';
    } catch {return '';}
  };
  const city=safeCity(h['x-vercel-ip-city']);
  const country=/^[A-Z]{2}$/.test(h['x-vercel-ip-country']||'') && h['x-vercel-ip-country']!=='XX'?h['x-vercel-ip-country']:'';
  const region=/^[A-Z]{2}$/.test(h['x-vercel-ip-country-region']||'')?h['x-vercel-ip-country-region']:'';
  return [city,city && country==='US' && region ? region : country].filter(Boolean).join(', ');
}
export function cleanPage(value) {
  if (typeof value !== 'string') return '/';
  const s = value.split(/[?#]/)[0].toLowerCase();
  if (s==='/checkout' || s.startsWith('/checkout-')) return '/checkout';
  if (['/','/shop','/cart'].includes(s)) return s;
  if (shopChat.recommendations.some(([, slug]) => s === '/product/' + slug)) return s;
  return '/';
}
async function kv(cmd) {
  const url = process.env.KV_REST_API_URL, token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) throw new Error('Chat storage is not configured.');
  const res = await fetch(url, {
    method:'POST', headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    cache:'no-store', body:JSON.stringify(cmd), signal:AbortSignal.timeout(2500),
  });
  const data = await res.json();
  if (!res.ok || data.error) throw new Error('Chat storage is unavailable.');
  return data.result;
}
export const configured = () => Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
export async function isEnabled() {
  const state=await kv(['GET',stem+'enabled']);
  return state == null ? env === 'live' : String(state) === '1';
}
export const enable = async value => kv(['SET',stem+'enabled',value ? '1':'0']);
const RATE = "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n";
export async function allowRequest(req,id) {
  const ip = req.headers['x-vercel-forwarded-for'];
  if (typeof ip === 'string' && ip.length <= 60) {
    const fingerprint = createHash('sha256').update(ip).update(stem).digest('hex');
    if (Number(await kv(['EVAL',RATE,'1',stem+'rate:net:'+fingerprint]))>180) return false;
  }
  if (!id) return true;
  return Number(await kv(['EVAL',RATE,'1',stem+'rate:room:'+id]))<=60;
}
export function msg(role,text,clientId,links=[]) {
  return { id:clientId || randomUUID(),role,text,at:Date.now(),links };
}
export function automaticReply(text) {
  const answer = answerFor(text);
  return answer ? msg('assistant',answer.text,null,answer.links) : null;
}

// Store and check the mode in the same operation as appending each message.
const MUTATE = `
local kind,id,now,ttl,page,engaged,opened,msg,reply,notice,mid,hello,presence,location=unpack(ARGV)
local state=KEYS[1]
local history=KEYS[2]
local dedup=KEYS[3]
local mode=redis.call('HGET',state,'mode')
if not mode then
  if kind~='ping' and kind~='visitor' and kind~='ask' then return {} end
  mode='auto'
  redis.call('HSET',state,'mode',mode,'createdAt',now,'updatedAt',now,'id',id)
end
local function add(entry)
  if entry and entry~='' then
    redis.call('RPUSH',history,entry)
    redis.call('LTRIM',history,-32,-1)
    redis.call('HSET',state,'updatedAt',now,'last',entry)
  end
end
local function switch(next)
  mode=next
  redis.call('HSET',state,'mode',mode)
end
local function handoff()
  if mode=='auto' then switch('waiting');add(notice) end
end
local fresh=(kind=='ping' or kind=='ask' or kind=='visitor')
if fresh then
  redis.call('HSET',state,'lastSeen',now,'page',page)
  if presence~='' then redis.call('HSET',state,'presence',presence) end
  if location~='' then redis.call('HSET',state,'location',location) end
end
if kind=='ping' then
  local elapsed=tonumber(now)-tonumber(redis.call('HGET',state,'createdAt'))
  if mode=='auto' and redis.call('LLEN',history)==0 and (opened=='1' or (engaged=='1' and elapsed>=32000)) then add(hello) end
elseif kind=='ask' then
  handoff()
elseif (kind=='visitor' or kind=='team') and redis.call('SADD',dedup,mid)==1 then
  if kind=='team' then switch('team') end
  add(msg)
  if kind=='visitor' and mode=='auto' then
    if reply~='' then add(reply) else handoff() end
  end
elseif kind=='take' then
  if mode~='team' then switch('team');add(notice) end
elseif kind=='resume' then
  if mode~='auto' then switch('auto');add(notice) end
end
redis.call('EXPIRE',state,ttl)
redis.call('EXPIRE',history,ttl)
redis.call('EXPIRE',dedup,ttl)
if fresh then
  redis.call('ZADD',KEYS[4],now,id)
  redis.call('ZREMRANGEBYSCORE',KEYS[4],'-inf',tonumber(now)-tonumber(ttl)*1000)
  redis.call('ZREMRANGEBYRANK',KEYS[4],0,-1001)
  redis.call('EXPIRE',KEYS[4],ttl)
end
return {redis.call('HGETALL',state),redis.call('LRANGE',history,0,-1)}
`;
const encode = value => value ? JSON.stringify(value) : '';
const keys = id => [stem+'room:'+id,stem+'messages:'+id,stem+'seen:'+id,stem+'rooms'];
const decode = (data,now=Date.now()) => {
  const flat=data?.[0] || [];
  if(!flat.length)return null;
  const h={};
  for(let i=0;i<flat.length;i+=2)h[flat[i]]=flat[i+1];
  return {
    id:h.id,mode:h.mode,page:h.page,presence:h.presence||'',location:h.location||'',createdAt:Number(h.createdAt),updatedAt:Number(h.updatedAt),
    lastSeen:Number(h.lastSeen),online:now-Number(h.lastSeen)<activeMs,
    messages:(data[1]||[]).map(JSON.parse),last:h.last?JSON.parse(h.last):null,count:Number(data[2]||0),
  };
};
export async function mutate(id,op) {
  const result=await kv(['EVAL',MUTATE,'4',...keys(id),op.kind,id,String(Date.now()),String(ttl),op.page||'/',
    op.engaged?'1':'0',op.opened?'1':'0',encode(op.message),encode(op.reply),encode(op.notice||op.handoff||op.joined||op.resumed),
    op.message?.id||'',encode(op.hello),op.presence||'',op.location||'']);
  return decode(result);
}
export function stripId(room) {
  return room ? {mode:room.mode,messages:room.messages,updatedAt:room.updatedAt} : null;
}
// Use a flat Redis response to keep decoding consistent on managed REST
// adapters as well as the local bridge, including multiple active rooms.
const READ=`
local output={}
local function push(value) table.insert(output,tostring(value)) end
local function list(values)
  push(#values)
  for _,v in ipairs(values) do push(v) end
end
for _,id in ipairs(redis.call('ZREVRANGE',KEYS[1],0,99)) do
  local meta=redis.call('HGETALL',ARGV[1]..id)
  if #meta>0 then
    push('room')
    push(redis.call('LLEN',ARGV[2]..id))
    list(meta)
  end
end
if ARGV[3]~='' then
  push('selected')
  list(redis.call('HGETALL',ARGV[1]..ARGV[3]))
  list(redis.call('LRANGE',ARGV[2]..ARGV[3],0,-1))
end
return table.concat(output,string.char(31))
`;
export async function inbox(id) {
  const raw=await kv(['EVAL',READ,'1',stem+'rooms',stem+'room:',stem+'messages:',id||'']);
  const result=typeof raw==='string' && raw ? raw.split(String.fromCharCode(31)) : [];
  const rows=[];
  let pos=0, selected=null;
  const readList=()=>{
    const length=Number(result[pos++]);
    if(!Number.isSafeInteger(length)||length<0||pos+length>result.length)throw new Error('Invalid inbox data.');
    const values=result.slice(pos,pos+length);
    pos+=length;
    return values;
  };
  while(pos<result.length){
    const tag=result[pos++];
    if(tag==='room'){
      const count=Number(result[pos++]);
      rows.push(decode([readList(),[],count]));
    } else if(tag==='selected') {
      selected=decode([readList(),readList()]);
    } else throw new Error('Invalid inbox data.');
  }
  return {
    selected,
    visitors:rows.filter(r=>r && (r.online || r.count > 0))
      .sort((a,b)=>Number(b.mode==='waiting')-Number(a.mode==='waiting') || Number(b.online)-Number(a.online) || b.updatedAt-a.updatedAt)
      .map(({messages,...row})=>row),
  };
}
