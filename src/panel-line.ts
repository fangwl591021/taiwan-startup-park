import type {Env,Actor} from './types.js';
import {stmt,fail,audit} from './shared.js';
import {json} from './workspace-common.js';
import {decryptStoredSecret} from './line-credentials.js';

// Chat Manager's URL and provider user IDs are different namespaces.
// Pin this read-only view to the verified platform channel. Never match by name,
// chat URL user ID, text, sequence or timestamp. No creating CRM identities here.
const source=` FROM platform_line_events e JOIN platform_line_account a
 ON a.id=e.account_id AND a.messaging_channel_id=e.channel_id
 WHERE a.id=1 AND a.basic_id='@tw_boss' AND a.messaging_channel_id='2008257977'
 AND length(a.destination)=33 AND a.last_webhook_at<>'' AND e.kind='message'
 AND e.source_type='user' AND e.provider_message_id IS NOT NULL`;
const removed=`EXISTS(SELECT 1 FROM platform_line_unsends u WHERE u.channel_id=e.channel_id
 AND u.provider_message_id=e.provider_message_id)`;
const valid=(id:unknown):id is string=>typeof id==='string'&&/^\d{10,24}$/.test(id);

const roomLink=` FROM crm_panel_uids u JOIN panel_links l USING(operator_id,room_key)
 JOIN crm_people p ON p.operator_id=l.operator_id AND p.id=l.person_id AND p.status='active'
 WHERE u.operator_id=? AND u.room_key=? AND u.line_uid=? AND u.oa='U49da51a4939ff030504d002cd688dd0b'`;
const scoped=` AND EXISTS(SELECT 1${roomLink} AND EXISTS(
 SELECT 1 FROM panel_line_sources s WHERE s.operator_id=u.operator_id AND s.room_key=u.room_key
 AND s.channel_id=e.channel_id AND s.api_user_id=e.user_id))`;
const unique=` AND (SELECT COUNT(*) FROM platform_line_events v WHERE v.channel_id=e.channel_id
 AND v.provider_message_id=e.provider_message_id AND v.kind='message')=1`;
// Use only a scoped count in CRM lists. No sender ID or body leaves in a list response.
export const incomingCount=`(SELECT COUNT(*)${source} AND NOT ${removed} ${unique}
 AND e.user_id=(SELECT s.api_user_id FROM panel_line_sources s JOIN crm_panel_uids u USING(operator_id,room_key)
 JOIN panel_links pl USING(operator_id,room_key)
 WHERE s.operator_id='tsp-primary-operator' AND s.channel_id='2008257977'
 AND u.oa='U49da51a4939ff030504d002cd688dd0b' AND u.line_uid=customer.line_uid AND pl.person_id=customer.pid)) line_incoming`;
type Scope=[string,string,string];
export async function panelLine(env:Env,a:Actor,action:string,key:string,room:string,entries:unknown){
 const args:Scope=[a.operator_id,key,room];
 if(action!=='lineThread'){
  if(!valid(entries))fail(400,'請指定 LINE 訊息');
  return content(env,a,args,entries,action==='linePreview');
 }
 const {ids,before,linkOnly}=Object(entries);
 if(!Array.isArray(ids)||ids.length>80||!ids.every(valid)||
    (before!=null&&(!valid(before.id)||!Number.isSafeInteger(before.at))))fail(400,'請指定個人對話訊息');
 const lookup=()=>stmt(env,`SELECT s.api_user_id uid FROM panel_line_sources s WHERE s.operator_id=? AND s.room_key=?
  AND s.channel_id='2008257977' AND EXISTS(SELECT 1${roomLink})`,a.operator_id,key,...args).first<{uid:string}>();
 let binding=await lookup();
 if(ids.length){
  const matches=await stmt(env,`SELECT e.user_id uid,e.provider_message_id mid${source}
   AND e.provider_message_id IN (${ids.map(()=>'?').join(',')}) AND NOT ${removed} ${unique}`,...ids)
   .all<{uid:string;mid:string}>();
  const first=matches.results[0];
  if(first){
   if(!/^U[a-f0-9]{32}$/.test(first.uid)||matches.results.some(x=>x.uid!==first.uid)||binding&&binding.uid!==first.uid)
    return json({room,conflict:true,items:[]});
   if(!binding){
    await env.DB.batch([stmt(env,`INSERT OR IGNORE INTO panel_line_sources
     SELECT u.operator_id,u.room_key,'2008257977',?,?${roomLink}
     AND EXISTS(SELECT 1${source} AND e.provider_message_id=? AND e.user_id=? AND NOT ${removed} ${unique})`,
     first.uid,new Date().toISOString(),...args,first.mid,first.uid),
     audit(env,a,null,null,'line_thread_linked',{room:key},true)]);
    binding=await lookup();
    if(!binding||binding.uid!==first.uid)return json({room,linked:false,items:[],conflict:!!binding||!!await stmt(env,'SELECT 1'+roomLink,...args).first()});
   }
  }
 }
 if(!binding||linkOnly===true)return json({room,linked:!!binding,items:[]});
 const rows=await stmt(env,`SELECT e.provider_message_id id,e.body,e.message_detail,e.event_at at,
  ${removed} removed ${source} AND e.user_id=? ${scoped} ${unique}
  ${before?'AND (e.event_at,e.provider_message_id)<(?,?)':''}
  ORDER BY e.event_at DESC,e.provider_message_id DESC LIMIT 41`,binding.uid,...args,...(before?[before.at,before.id]:[])).all();
 const items=rows.results.slice(0,40).map(r=>r.removed?{id:r.id,at:r.at,removed:true}:
  {id:r.id,at:r.at,text:r.body,detail:r.message_detail?JSON.parse(String(r.message_detail)):null});
 await audit(env,a,null,null,'line_thread_read',{room:key,count:items.length}).run();
 return json({room,linked:true,items,more:rows.results.length>40});
}

// Only fetch by message ID from LINE, never follow URLs contained in messages.
async function content(env:Env,a:Actor,args:Scope,id:string,preview:boolean){
 const lookup=()=>stmt(env,`SELECT a.messaging_channel_id channel,a.encrypted_messaging cipher,a.version,
  json_extract(e.message_detail,'$.type') kind,e.user_id uid${source}
  AND e.provider_message_id=? AND NOT ${removed} AND e.body IS NULL ${scoped} ${unique}`,id,...args)
  .first<{channel:string;cipher:string;version:number;kind:string|null;uid:string}>();
 const binding=await lookup();
 if(!binding||binding.kind&&!(preview?['image','video']:['image','video','audio','file']).includes(binding.kind))
  fail(404,'沒有可供查看的 LINE 附件');
 const {channelAccessToken:token}=await decryptStoredSecret(env,'__platform_messaging__','messaging:'+binding.channel,binding.cipher);
 if(!token)fail(503,'尚未設定 LINE 內容讀取權杖');
 await audit(env,a,null,null,preview?'line_preview_read':'line_content_read',{room:args[1]}).run();
 const unavailable=()=>preview?json({unavailable:true}):new Response(null,{status:410});
 try{
  const r=await (env.HTTP||fetch)('https://api-data.line.me/v2/bot/message/'+id+'/content'+(preview?'/preview':''),{
   headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(preview?6500:45000)
  });
  if(r.status!==200||!r.body)return unavailable();
  const mime=r.headers.get('content-type')?.split(';')[0].trim().toLowerCase()||'';
  const image=/^image\/(png|jpeg|webp|gif|avif)$/.test(mime);
  if(preview&&!image)return unavailable();
  const reader=r.body.getReader(),chunks:Uint8Array[]=[];
  let size=0;
  while(true){
   const {done,value}=await reader.read();if(done)break;
   size+=value.length;
   if(size>(preview?500000:32*1024*1024)){
    await reader.cancel();return preview?unavailable():new Response(null,{status:413});
   }
   chunks.push(value);
  }
  const after=await lookup();
  if(!size||!after||after.uid!==binding.uid||after.version!==binding.version)return unavailable();
  if(preview){
   let bytes='';
   for(const chunk of chunks)for(let i=0;i<chunk.length;i+=8192)bytes+=String.fromCharCode(...chunk.subarray(i,i+8192));
   return json({id,thumb:'data:'+mime+';base64,'+btoa(bytes)});
  }
  const safe=binding.kind!=='file'&&(image||/^(video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|aac|x-m4a|wav|webm))$/.test(mime));
  return new Response(new ReadableStream({start(controller){for(const chunk of chunks)controller.enqueue(chunk);controller.close();}}),
    {headers:{'Content-Type':safe?mime:'application/octet-stream','Cache-Control':'private, no-store',
      'Content-Disposition':'attachment','X-Content-Type-Options':'nosniff'}});
 }catch{return unavailable();}
}
