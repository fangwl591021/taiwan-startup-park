import type {Actor,Env} from './types.js';
import {stmt,now,uid,audit,fail} from './shared.js';
import {json,text} from './workspace-common.js';
import {lineSecret} from './line-credentials.js';
type Row=Record<string,any>;
export async function campaigns(env:Env,a:Actor,d:Row,base:string,args:unknown[]){
 const op=a.operator_id,oa=d.oa;
 const config=await stmt(env,'SELECT id FROM line_connections WHERE operator_id=? AND destination=? AND enabled=1',op,oa).all<{id:string}>();
 const token=config.results.length===1&&env.LINE_SEND_ENABLED==='on'&&['production','staging'].includes(env.APP_ENV||'')?(await lineSecret(env,config.results[0].id)).channelAccessToken:null;
 if(d.action==='campaigns'){
  const items=await stmt(env,'SELECT id,title,body,state,json_array_length(recipients) n,updated_at FROM crm_campaigns WHERE operator_id=? AND oa=? ORDER BY updated_at DESC LIMIT 30',op,oa).all();
  return json({items:items.results,enabled:!!token});
 }
 const data=d.entries;
 if(!data||typeof data!=='object')fail(400,'缺少受眾條件');
 const eligible=` FROM clients WHERE allowed=1 AND blocked=0 `;
 if(d.action==='audience'){
  const tags=data.tags;
  if(!Array.isArray(tags)||tags.length>24||tags.some(t=>typeof t!=='string'||!t||t.length>60))fail(400,'標籤格式錯誤');
  const offset=Number(data.offset||0);
  if(!Number.isSafeInteger(offset)||offset<0)fail(400,'頁碼錯誤');
  const options=await stmt(env,base+' SELECT DISTINCT j.value tag FROM clients c,json_each(c.labels) j ORDER BY tag',...args).all();
  const filter=tags.length?' AND (SELECT COUNT(DISTINCT x.value) FROM json_each(clients.labels) x WHERE x.value IN (SELECT value FROM json_each(?)))>=?':'';
  const params=tags.length?[...args,JSON.stringify(tags),data.mode==='all'?tags.length:1]:args;
  const counts=await stmt(env,base+'SELECT COUNT(*) total,COALESCE(SUM(allowed=1 AND blocked=0),0) eligible FROM clients WHERE 1=1'+filter,...params).first();
  const items=await stmt(env,base+'SELECT name,line_uid,labels,blocked,allowed FROM clients WHERE 1=1'+filter+' ORDER BY blocked,allowed DESC,line_uid LIMIT 50 OFFSET ?',...params,offset).all();
  await audit(env,a,null,null,'crm_audience_preview',{offset,count:items.results.length}).run();
  return json({options:options.results,items:items.results,...counts});
 }
 const save=d.action==='campaignSave';
 const id=save?uid():text(data.id,'草稿',64);
 const row=save?null:await stmt(env,'SELECT * FROM crm_campaigns WHERE operator_id=? AND oa=? AND id=?',op,oa,id).first<Row>();
 if(!save&&!row)fail(404,'找不到草稿');
 const recipients=save?data.recipients:JSON.parse(row!.recipients);
 if(!Array.isArray(recipients)||!recipients.length||recipients.length>200||new Set(recipients).size!==recipients.length||recipients.some(v=>typeof v!=='string'||!/^U[a-f0-9]{32}$/.test(v)))fail(400,'請選取 1 至 200 位不重複的客戶');
 const ids=JSON.stringify(recipients);
 const allowed=await stmt(env,base+'SELECT name,line_uid'+eligible+' AND line_uid IN (SELECT value FROM json_each(?))',...args,ids).all();
 if(allowed.results.length!==recipients.length)fail(409,'名單或聯絡意願已變動，請重新建立草稿');
 if(d.action==='campaignReview')return json({items:allowed.results});
 const at=now();
 if(save){
  const title=text(data.title,'活動名稱',80),message=text(data.message,'推播內容',1000);
  await env.DB.batch([stmt(env,"INSERT INTO crm_campaigns VALUES(?,?,?,?,?,?,?,'draft',?,?)",id,op,oa,a.id,title,message,ids,at,at),audit(env,a,null,null,'campaign_draft',{id,n:recipients.length})]);
  return json({ok:true,id});
 }
 const approve=d.action==='campaignApprove';
 if(!approve&&(d.action!=='campaignSend'||!token||data.confirm!==id))fail(403,'LINE 外送未開放或尚未確認');
 const lock=await stmt(env,'UPDATE crm_campaigns SET state=?,updated_at=? WHERE id=? AND operator_id=? AND state=?',approve?'approved':'sending',at,id,op,approve?'draft':'approved').run();
 if(!lock.meta.changes)fail(409,'狀態已變更，請重新整理');
 if(approve){
  await audit(env,a,null,null,'campaign_approved',{id}).run();
  return json({ok:true});
 }
 let state='unknown';
 try{
  const res=await (env.HTTP||fetch)('https://api.line.me/v2/bot/message/multicast',{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','X-Line-Retry-Key':id},body:JSON.stringify({to:recipients,messages:[{type:'text',text:row!.body}]})});
  state=res.ok?'accepted':res.status<500?'failed':'unknown';
 }catch{}
 await env.DB.batch([stmt(env,'UPDATE crm_campaigns SET state=?,updated_at=? WHERE operator_id=? AND id=?',state,now(),op,id),audit(env,a,null,null,'campaign_result',{id,state,n:recipients.length})]);
 return json({ok:true,state});
}
