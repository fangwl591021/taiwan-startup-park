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
export async function panelLine(env:Env,a:Actor,action:string,room:string,entries:unknown){
 if(action==='linePreview'){
  if(!valid(entries))fail(400,'請指定 LINE 訊息');
  return preview(env,a,entries);
 }
 const inbox=action==='lineInbox';
 if(inbox){
  if(!Number.isSafeInteger(entries)||Number(entries)<0||Number(entries)>1000000)fail(400,'頁碼錯誤');
 }else if(!/^U[a-f0-9]{32}$/.test(room)||!Array.isArray(entries)||!entries.length||entries.length>40||!entries.every(valid))fail(400,'請指定個人對話訊息');
 const ids=inbox?[]:[...new Set(entries as string[])];
 const filter=inbox?'':" AND e.provider_message_id IN ("+ids.map(()=>'?').join(',')+")";
 const query=`SELECT e.provider_message_id id,e.body,e.message_detail,e.event_at at,
  ${removed} removed`+source+filter+
  (inbox?' ORDER BY e.event_at DESC,e.event_id DESC LIMIT 41 OFFSET ?':
   ' GROUP BY e.provider_message_id HAVING COUNT(*)=1');
 const result=await stmt(env,query,...(inbox?[entries]:ids)).all();
 const items=[];
 for(const r of result.results.slice(0,40)){
  const detail=r.message_detail?JSON.parse(String(r.message_detail)):null;
  items.push(r.removed?{id:r.id,at:r.at,removed:true}:{id:r.id,at:r.at,text:r.body,detail});
 }
 await audit(env,a,null,null,inbox?'line_inbox_read':'line_messages_matched',{count:items.length}).run();
 return json({items,more:inbox&&result.results.length>40});
}

// Only LINE-hosted raster previews. Never accept a URL or a token from a client.
// Older webhook records may contain a message ID but no recorded content type.
async function preview(env:Env,a:Actor,id:string){
 const lookup=()=>stmt(env,`SELECT a.messaging_channel_id channel,a.encrypted_messaging cipher,a.version`+source+
  ` AND e.provider_message_id=? AND NOT ${removed} AND e.body IS NULL AND
   (e.message_detail IS NULL OR json_extract(e.message_detail,'$.type') IN ('image','video')) LIMIT 2`,id)
  .all<{channel:string;cipher:string;version:number}>();
 const matches=(await lookup()).results;
 if(matches.length!==1)fail(404,'沒有可供查看的預覽');
 const binding=matches[0];
 const {channelAccessToken:token}=await decryptStoredSecret(env,'__platform_messaging__','messaging:'+binding.channel,binding.cipher);
 if(!token)fail(503,'平台未設定可讀取預覽的 LINE 權杖');
 await audit(env,a,null,null,'line_preview_read',{count:1}).run();
 try{
  const r=await (env.HTTP||fetch)('https://api-data.line.me/v2/bot/message/'+id+'/content/preview',{
   headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(5500)
  });
  const mime=r.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if(r.status!==200||!r.body||!mime||!/^image\/(png|jpeg|webp|gif)$/.test(mime))return json({unavailable:true});
  const reader=r.body.getReader();
  let bytes='';
  while(true){
   const {done,value}=await reader.read();if(done)break;
   if(bytes.length+value.length>500000){await reader.cancel();return json({unavailable:true});}
   for(let i=0;i<value.length;i+=8192)bytes+=String.fromCharCode(...value.subarray(i,i+8192));
  }
  const after=(await lookup()).results;
  if(!bytes||after.length!==1||after[0].version!==binding.version)return json({unavailable:true});
  return json({id,thumb:'data:'+mime+';base64,'+btoa(bytes)});
 }catch{return json({unavailable:true});}
}
