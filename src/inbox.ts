import type {Actor,Env,Statement} from './types.js';
import {stmt,fail,uid,now,digest,audit} from './shared.js';
import {body,text,version,json} from './workspace-common.js';
import {inboxEnabled,inboxJob,scope,actorGuard,actorArgs,linkedPerson,linkedCase,canonicalOwner,channelScope} from './inbox-scope.js';
import {inboxToken,sendSwitch} from './inbox-outbox.js';
import {intakeStatements,platformOperator,platformChannel} from './inbox-intake.js';
type Row=Record<string,any>;
const dbTime=()=>Date.now(),lockMs=90000;
const views=['all','unassigned','mine','team','unread','open','waiting','overdue','resolved'];
const unread=`NOT EXISTS(SELECT 1 FROM crm_thread_reads r WHERE r.operator_id=t.operator_id AND r.thread_id=t.id
 AND r.staff_id=? AND (r.read_at,r.read_id)>=(t.last_customer_at,t.last_customer_id))`;
const statusFilter:Record<string,string>={unassigned:'t.owner_id IS NULL',mine:'t.owner_id=?',team:'t.team_id=?',open:"t.status='open'",
 waiting:"t.status='waiting'",overdue:"t.status='open' AND t.sla_due<=?",resolved:"t.status='resolved'",unread,all:'1'};
const select=`t.id,t.source,t.status,t.owner_id,t.team_id,t.version,t.lock_owner,t.lock_until,t.lock_version,t.last_customer_at,t.last_customer_id,
 t.last_reply_at,t.sla_due,t.tags,t.followup_at,t.created_at,
 (SELECT name FROM staff_users WHERE operator_id=t.operator_id AND id=t.owner_id) owner_name,
 (SELECT name FROM staff_users WHERE operator_id=t.operator_id AND id=t.lock_owner) lock_name,
 (${linkedPerson}) person_id,(${linkedCase}) case_id,(${canonicalOwner}) canonical_owner,
 (SELECT name FROM crm_people WHERE operator_id=t.operator_id AND id=(${linkedPerson})) person_name`;
async function thread(env:Env,a:Actor,id:string){
 const s=scope(a);
 const row=await stmt(env,`SELECT t.*,${select} FROM crm_inbox_threads t WHERE t.id=? AND ${s.sql} AND ${actorGuard}`,id,...s.args,...actorArgs(a)).first<Row>();
 if(!row)fail(404,'找不到可操作的對話');
 env.auditTrail?.person(row.person_id);
 return row;
}
async function list(env:Env,a:Actor,url:URL){
 const p=url.searchParams,view=p.get('view')||'all',s=scope(a);
 if(!views.includes(view))fail(400,'無效的清單');
 const limit=Number(p.get('limit')||30);
 if(!Number.isSafeInteger(limit)||limit<1||limit>50)fail(400,'每頁最多 50 間');
 const params:unknown[]=[a.id,...s.args],filters=[s.sql,statusFilter[view]];
 if(view==='mine'||view==='unread')params.push(a.id);
 if(view==='team')params.push(a.policy?.team??'none');
 if(view==='overdue')params.push(dbTime());
 if(p.has('cursor')){
  const [at,id,...rest]=p.get('cursor')!.split('|');
  if(!Number.isSafeInteger(Number(at))||!/^[a-f0-9-]{36}$/.test(id||'')||rest.length)fail(400,'分頁格式錯誤');
  filters.push('(t.last_customer_at,t.id)<(?,?)');params.push(Number(at),id);
 }
 const rows=(await stmt(env,`SELECT ${select},${unread} unread FROM crm_inbox_threads t
 WHERE ${filters.join(' AND ')} AND ${actorGuard} ORDER BY t.last_customer_at DESC,t.id DESC LIMIT ?`,...params,...actorArgs(a),limit+1).all<Row>()).results;
 const items=rows.slice(0,limit),last=items.at(-1);
 // Reception can see the queue and identity hints without revealing CRM contact fields.
 return json({items:items.map(x=>({...x,person_name:inboxJob(a)==='desk'&&x.person_name?String(x.person_name).slice(0,1)+'＊＊':x.person_name})),
  cursor:rows.length>limit&&last?last.last_customer_at+'|'+last.id:null});
}
function incoming(t:Row){
 if(t.source==='operator')return {
  sql:`SELECT e.event_id id,e.event_at at,'in' direction,CASE WHEN u.provider_message_id IS NULL THEN e.body END body,
   CASE WHEN u.provider_message_id IS NOT NULL THEN 'removed' ELSE 'received' END state,'webhook' source,NULL actor_id,NULL actor_name,
   e.provider_message_id mid,NULL detail FROM line_events e LEFT JOIN line_unsends u
   ON u.connection_id=e.connection_id AND u.provider_message_id=e.provider_message_id
   WHERE e.operator_id=? AND e.connection_id=? AND e.user_id=? AND e.kind='message'`,
  args:[t.operator_id,t.connection_id,t.user_id]};
 return {sql:`SELECT e.event_id id,e.event_at at,'in' direction,CASE WHEN u.provider_message_id IS NULL THEN e.body END body,
  CASE WHEN u.provider_message_id IS NOT NULL THEN 'removed' ELSE 'received' END state,'webhook' source,NULL actor_id,NULL actor_name,
  e.provider_message_id mid,CASE WHEN u.provider_message_id IS NULL THEN e.message_detail END detail
  FROM platform_line_events e LEFT JOIN platform_line_unsends u ON u.channel_id=e.channel_id AND u.provider_message_id=e.provider_message_id
  WHERE e.channel_id=? AND e.user_id=? AND e.source_type='user' AND e.kind='message'`,args:[t.channel_id,t.user_id]};
}
async function messages(env:Env,a:Actor,t:Row,url:URL){
 if(inboxJob(a)==='desk')fail(403,'總機可分派，聊天室內容限接手人員與主管');
 const source=incoming(t),cursor=url.searchParams.get('cursor'),args=[...source.args,t.id,t.operator_id,t.operator_id,t.case_id??''];
 let where='';
 if(cursor){
  const [at,id,...rest]=cursor.split('|');
  if(!Number.isSafeInteger(Number(at))||!id||id.length>150||rest.length)fail(400,'分頁格式錯誤');
  where='WHERE (at,id)<(?,?)';args.push(Number(at),id);
 }
 const rows=(await stmt(env,`SELECT * FROM (${source.sql}
 UNION ALL SELECT q.id,CAST(strftime('%s',q.created_at) AS INTEGER)*1000,'out',q.body,q.state,'human',q.actor_id,u.name,NULL,NULL
 FROM crm_inbox_outbox q JOIN staff_users u ON u.operator_id=q.operator_id AND u.id=q.actor_id WHERE q.thread_id=? AND q.operator_id=?
 UNION ALL SELECT m.id,CAST(strftime('%s',m.created_at) AS INTEGER)*1000,m.direction,m.body,m.status,m.source,m.actor_id,u.name,NULL,NULL
 FROM messages m JOIN conversations c ON c.operator_id=m.operator_id AND c.id=m.conversation_id
 LEFT JOIN staff_users u ON u.operator_id=m.operator_id AND u.id=m.actor_id
 WHERE m.operator_id=? AND c.opportunity_id=? AND m.direction='out') ${where} ORDER BY at DESC,id DESC LIMIT 51`,...args).all<Row>()).results;
 await thread(env,a,t.id);
 const notes=(await stmt(env,'SELECT n.id,n.body,n.created_at,u.name actor_name FROM crm_thread_notes n JOIN staff_users u ON u.operator_id=n.operator_id AND u.id=n.actor_id WHERE n.thread_id=? AND n.operator_id=? ORDER BY n.created_at DESC LIMIT 100',t.id,a.operator_id).all()).results;
 const handovers=(await stmt(env,'SELECT id,from_id,to_id,requested_by,status,reason,thread_version FROM crm_thread_assignments WHERE thread_id=? AND operator_id=? ORDER BY created_at DESC LIMIT 20',t.id,a.operator_id).all()).results;
 const items=rows.slice(0,50),last=items.at(-1);
 const settings=await stmt(env,'SELECT sends_enabled FROM crm_inbox_settings WHERE operator_id=?',a.operator_id).first<Row>();
 await thread(env,a,t.id);
 const templates=(await stmt(env,"SELECT id,name,content FROM workspace_templates WHERE (operator_id=? OR operator_id IS NULL) AND kind='message' AND status='ready' ORDER BY name LIMIT 50",a.operator_id).all()).results;
 await thread(env,a,t.id);
 return json({items,notes,handovers,templates,cursor:rows.length>50&&last?last.at+'|'+last.id:null,
  send_enabled:!!settings?.sends_enabled&&sendSwitch(env),coverage:'signed_webhook_and_existing_crm',native_sender:'unknown',ai_auto:false});
}
async function agents(env:Env,a:Actor){
 if(!['owner','desk','lead'].includes(inboxJob(a)||''))return json([]);
 const job=inboxJob(a);
 const rows=await stmt(env,`SELECT u.id,u.name,g.team_id FROM staff_users u LEFT JOIN crm_current_jobs g ON g.operator_id=u.operator_id AND g.user_id=u.id
 WHERE u.operator_id=? AND u.active=1 AND (u.role='operator_owner' OR u.role='operator_sales' AND coalesce(g.job,'sales') IN ('sales','lead'))
 ${job==='lead'?'AND g.team_id=?':''} ORDER BY u.name LIMIT 200`,a.operator_id,...(job==='lead'?[a.policy!.team]:[])).all();
 return json(rows.results);
}
async function target(env:Env,a:Actor,t:Row,id:unknown,requestOnly=false){
 const who=text(id,'人員',100);
 const row=await stmt(env,`SELECT u.id,g.team_id FROM staff_users u LEFT JOIN crm_current_jobs g ON g.operator_id=u.operator_id AND g.user_id=u.id
 WHERE u.operator_id=? AND u.id=? AND u.active=1 AND (u.role='operator_owner' OR u.role='operator_sales' AND coalesce(g.job,'sales') IN ('sales','lead'))`,a.operator_id,who).first<Row>();
 if(!row||inboxJob(a)==='lead'&&row.team_id!==a.policy!.team)fail(403,'人員超出授權範圍');
 if(!requestOnly&&t.canonical_owner&&t.canonical_owner!==row.id)fail(409,'既有客戶或案件主責請先依職務與歸屬流程核准交接');
 return row;
}
async function attachment(env:Env,a:Actor,t:Row,id:string){
 if(inboxJob(a)==='desk'||!/^\d{10,24}$/.test(id))fail(403,'無附件存取權');
 const source=incoming(t);
 const lookup=()=>stmt(env,'SELECT * FROM ('+source.sql+") WHERE mid=? AND state='received' AND body IS NULL",...source.args,id).first<Row>();
 const found=await lookup();if(!found)fail(404,'附件不存在或已收回');
 if(found.detail&& !['image','video','audio','file'].includes(JSON.parse(found.detail).type))fail(404,'此訊息沒有可下載附件');
 const token=await inboxToken(env,t);
 if(!token)fail(503,'LINE 附件讀取尚未設定');
 let r:Response;
 try{r=await (env.HTTP||fetch)('https://api-data.line.me/v2/bot/message/'+id+'/content',{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(30000)});}
 catch{return new Response(null,{status:410});}
 if(!r.ok||!r.body){await r.body?.cancel();return new Response(null,{status:410});}
 const parts:Uint8Array[]=[];let size=0;const reader=r.body.getReader();
 try{while(true){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>16*1024*1024){await reader.cancel();return new Response(null,{status:413});}parts.push(next.value);}}
 catch{return new Response(null,{status:410});}
 await thread(env,a,t.id);
 if(!await lookup())return new Response(null,{status:410});
 const content=new Uint8Array(size);let pos=0;for(const part of parts){content.set(part,pos);pos+=part.length;}
 return new Response(content,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':'attachment','Cache-Control':'private, no-store'}});
}
async function mutate(req:Request,env:Env,a:Actor,t:Row,action:string){
 const d=await body(req,['request_key','version','lock_version','owner_id','reason','body','read_at','read_id','assignment_id','decision','tags','followup_at','message_id']);
 const key=text(d.request_key,'請求編號',100);
 const fingerprint=await digest(JSON.stringify([t.id,action,Object.entries(d).sort()]));
 const previous=await stmt(env,'SELECT * FROM crm_inbox_receipts WHERE operator_id=? AND actor_id=? AND request_key=?',a.operator_id,a.id,key).first<Row>();
 if(previous){if(previous.fingerprint!==fingerprint)fail(409,'請求編號已使用');return json({ok:true,id:previous.result_id,idempotent:true});}
 const v=version(d.version),job=inboxJob(a),editor=t.owner_id===a.id&&job!=='desk';
 if(v!==t.version)fail(409,'對話已更新，請重新整理');
 const s=scope(a),time=dbTime(),id=uid(),op=a.operator_id,commands:Statement[]=[];
 const guard=`t.id=? AND t.version=? AND ${s.sql} AND ${actorGuard}`;
 const params=[t.id,v,...s.args,...actorArgs(a)];
 const update=(set:string,args:unknown[],extra='1',other:unknown[]=[])=>stmt(env,`UPDATE crm_inbox_threads AS t SET ${set},version=version+1 WHERE ${guard} AND ${extra}`,...args,...params,...other);
 const receipt=stmt(env,`INSERT INTO crm_inbox_receipts SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM crm_inbox_threads t WHERE ${guard})`,op,a.id,key,t.id,fingerprint,id,...params);
 // One receipt + guarded mutation + required activity event in a single D1 transaction.
 commands.push(receipt,stmt(env,"INSERT INTO crm_inbox_receipts SELECT NULL,NULL,NULL,NULL,NULL,NULL WHERE changes()<1"));
 const requireChange=()=>commands.push(stmt(env,"INSERT INTO crm_inbox_receipts SELECT NULL,NULL,NULL,NULL,NULL,NULL WHERE changes()<1"));
 const lock=()=>{if(!editor||t.lock_owner!==a.id||t.lock_until<=time||d.lock_version!==t.lock_version)fail(409,'請先接手此聊天室或重新接手');};
 let resultId=id;
 if(action==='assign'){
  if(!['owner','desk','lead'].includes(job||'')||t.owner_id&&job==='desk')fail(403,'無分派權限');
  const next=await target(env,a,t,d.owner_id);
  if(t.owner_id)fail(409,'請使用交接申請及主管核准');
  commands.push(update('owner_id=?,team_id=?,lock_owner=NULL,lock_until=0,lock_version=lock_version+1',[next.id,next.team_id]));requireChange();
  commands.push(stmt(env,"INSERT INTO crm_thread_assignments VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",id,op,t.id,null,next.id,a.id,a.id,text(d.reason,'分派原因',200),now(),now(),'approved',v));
 }else if(action==='handover'){
  const next=await target(env,a,t,d.owner_id,true);
  if((!editor&&job!=='owner'&&job!=='lead')||next.id===t.owner_id||!t.owner_id)fail(403,'請現任承辦者或授權主管申請交接');
  commands.push(stmt(env,"INSERT INTO crm_thread_assignments VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",id,op,t.id,t.owner_id,next.id,a.id,null,text(d.reason,'交接原因',200),now(),null,'pending',v));
 }else if(action==='decision'){
  if(!['owner','lead'].includes(job||''))fail(403,'限主管核准');
  const request=await stmt(env,"SELECT * FROM crm_thread_assignments WHERE id=? AND thread_id=? AND operator_id=? AND status='pending'",text(d.assignment_id,'交接',100),t.id,op).first<Row>();
  if(!request||request.requested_by===a.id||request.from_id!==t.owner_id)fail(409,'交接已異動或不可自審');
  if(!['approved','rejected'].includes(String(d.decision)))fail(400,'請指定核准結果');
  if(d.decision==='approved'){
   const next=await target(env,a,t,request.to_id);
   commands.push(update('owner_id=?,team_id=?,lock_owner=NULL,lock_until=0,lock_version=lock_version+1',[next.id,next.team_id],
    "NOT EXISTS(SELECT 1 FROM crm_inbox_outbox WHERE thread_id=t.id AND state='sending' AND lease_until>?)",[time]));requireChange();
  }
  commands.push(stmt(env,"UPDATE crm_thread_assignments SET status=?,decided_by=?,decided_at=? WHERE id=? AND operator_id=? AND status='pending'",d.decision,a.id,now(),request.id,op));requireChange();
 }else if(action==='claim'){
  if(!editor)fail(403,'限目前承辦者接手');
  commands.push(update('lock_owner=?,lock_until=?,lock_version=CASE WHEN lock_owner=? AND lock_until>? THEN lock_version ELSE lock_version+1 END',[a.id,time+lockMs,a.id,time],
   '(lock_owner IS NULL OR lock_owner=? OR lock_until<=?)',[a.id,time]));requireChange();
 }else if(action==='release'){
  lock();commands.push(update('lock_owner=NULL,lock_until=0',[]));requireChange();
 }else if(action==='mark-read'){
  if(job==='desk')fail(403,'總機無全文權限');
  if(d.read_at!==t.last_customer_at||d.read_id!==t.last_customer_id)fail(409,'來訊已更新');
  commands.push(stmt(env,`INSERT INTO crm_thread_reads VALUES(?,?,?,?,?) ON CONFLICT(operator_id,thread_id,staff_id) DO UPDATE SET read_at=excluded.read_at,read_id=excluded.read_id
   WHERE (excluded.read_at,excluded.read_id)>(crm_thread_reads.read_at,crm_thread_reads.read_id)`,op,t.id,a.id,t.last_customer_at,t.last_customer_id));
 }else if(action==='reply'){
  lock();if(t.status==='resolved')fail(409,'已結案，請先重開');
  const message=text(d.body,'人工回覆',2000);
  const setting=await stmt(env,'SELECT sends_enabled FROM crm_inbox_settings WHERE operator_id=?',op).first<Row>();
  if(!setting?.sends_enabled||!sendSwitch(env)||!await inboxToken(env,t))fail(503,'LINE 外送尚未啟用');
  commands.push(update('lock_until=?',[time+lockMs],
   "lock_version=? AND lock_owner=? AND lock_until>? AND NOT EXISTS(SELECT 1 FROM crm_inbox_outbox WHERE thread_id=t.id AND customer_at=t.last_customer_at AND customer_event=t.last_customer_id AND state<>'blocked') AND NOT EXISTS(SELECT 1 FROM line_outbox q JOIN line_contacts c ON c.operator_id=q.operator_id AND c.connection_id=q.connection_id AND c.user_id=q.recipient WHERE t.source='operator' AND c.operator_id=t.operator_id AND c.connection_id=t.connection_id AND c.user_id=t.user_id AND q.state IN ('queued','sending','unknown','retry'))",[t.lock_version,a.id,time]));requireChange();
  commands.push(stmt(env,`INSERT INTO crm_inbox_outbox(id,operator_id,thread_id,actor_id,body,recipient,retry_key,created_at,lock_version,customer_at,customer_event)
   VALUES(?,?,?,?,?,?,?,?,?,?,?)`,id,op,t.id,a.id,message,t.user_id,uid(),now(),t.lock_version,t.last_customer_at,t.last_customer_id));
 }else if(action==='retry'){
  lock();const messageId=text(d.message_id,'訊息',100);
  commands.push(stmt(env,`UPDATE crm_inbox_outbox SET state='queued',next_attempt_at=0 WHERE id=? AND thread_id=? AND operator_id=? AND actor_id=?
   AND lock_version=? AND state IN ('failed','unknown','retry') AND attempts<5 AND (first_attempt_at IS NULL OR first_attempt_at>?)`,messageId,t.id,op,a.id,t.lock_version,time-23*3600000));requireChange();
 }else if(action==='notes'){
  if(!editor&&job!=='owner'&&job!=='lead')fail(403,'無內部備註權限');
  commands.push(stmt(env,'INSERT INTO crm_thread_notes VALUES(?,?,?,?,?,?)',id,op,t.id,a.id,text(d.body,'內部備註',1000),now()));
 }else if(['resolve','reopen','waiting','followup'].includes(action)){
  lock();
  if(action==='followup'){
   const tags=d.tags;
   if(!Array.isArray(tags)||tags.length>12||tags.some(x=>typeof x!=='string'||x.length>40))fail(400,'標籤格式錯誤');
   const next=text(d.followup_at,'跟進時間',40,true);
   if(next&&!Number.isFinite(Date.parse(next)))fail(400,'跟進時間格式錯誤');
   commands.push(update('tags=?,followup_at=?',[JSON.stringify([...new Set(tags)]),next?new Date(next).toISOString():null]));
  }else commands.push(update('status=?',[action==='resolve'?'resolved':action==='reopen'?'open':'waiting']));
  requireChange();
 }else fail(404,'無此操作');
 env.auditTrail?.version(v);
 commands.push(audit(env,a,null,null,'inbox_'+action,{resource_id:t.id,person_id:t.person_id},false));
 try{await env.DB.batch(commands);}
 catch(e){if(/crm_inbox_receipts|UNIQUE constraint failed: crm_thread_assignments/.test(String(e)))fail(409,'對話或請求已更新，請重新整理');throw e;}
 return json({ok:true,id:resultId});
}
export async function inboxRoute(req:Request,env:Env,a:Actor){
 if(!await inboxEnabled(env,a))fail(403,'共用客服中心尚未啟用或無權限');
 const url=new URL(req.url),p=url.pathname.slice('/api/crm/inbox/'.length),method=req.method;
 if(p==='threads'&&method==='GET')return list(env,a,url);
 if(p==='agents'&&method==='GET')return agents(env,a);
 if(p==='backfill'&&method==='POST'){
  if(inboxJob(a)!=='owner')fail(403,'僅管理員可補齊已驗簽歷史');
  const d=await body(req,['cursor']);
  const cursor=d.cursor;
  if(cursor!==undefined&&(typeof cursor!=='string'||cursor.length>300))fail(400,'分頁格式錯誤');
  const items=(await stmt(env,`SELECT * FROM (
   SELECT 'operator' source,c.id connection_id,c.channel_id,c.provider_id,c.destination,e.event_id,e.event_at,e.user_id,e.provider_message_id
   FROM line_events e JOIN line_connections c ON c.operator_id=e.operator_id AND c.id=e.connection_id AND c.enabled=1
   WHERE c.operator_id=? AND e.kind='message' AND e.user_id<>'' AND e.provider_message_id IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM line_unsends u WHERE u.connection_id=e.connection_id AND u.provider_message_id=e.provider_message_id)
   UNION ALL SELECT 'platform','platform',c.messaging_channel_id,c.messaging_provider_id,c.destination,e.event_id,e.event_at,e.user_id,e.provider_message_id
   FROM platform_line_events e JOIN platform_line_account c ON c.id=e.account_id AND c.messaging_channel_id=e.channel_id
   WHERE ?='${platformOperator}' AND c.messaging_channel_id='${platformChannel}' AND c.basic_id='@tw_boss' AND c.last_webhook_at<>''
   AND e.kind='message' AND e.source_type='user' AND e.provider_message_id IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM platform_line_unsends u WHERE u.channel_id=e.channel_id AND u.provider_message_id=e.provider_message_id))
   WHERE (source||'|'||channel_id||'|'||event_id)>? ORDER BY source||'|'||channel_id||'|'||event_id LIMIT 41`,a.operator_id,a.operator_id,cursor||'').all<Row>()).results;
  const commands:Statement[]=[];
  for(const row of items.slice(0,40)){
   const event={type:'message',webhookEventId:row.event_id,timestamp:row.event_at,source:{type:'user',userId:row.user_id},message:{id:row.provider_message_id}};
   const guard=row.source==='operator'
    ?"EXISTS(SELECT 1 FROM line_connections WHERE id=? AND operator_id=? AND channel_id=? AND provider_id=? AND destination=? AND enabled=1)"
    :"EXISTS(SELECT 1 FROM platform_line_account WHERE id=1 AND messaging_channel_id=? AND messaging_provider_id=? AND destination=? AND basic_id='@tw_boss')";
   const args=row.source==='operator'?[row.connection_id,a.operator_id,row.channel_id,row.provider_id,row.destination]:[row.channel_id,row.provider_id,row.destination];
   commands.push(...await intakeStatements(env,{source:row.source,operator_id:a.operator_id,connection_id:row.connection_id,channel_id:row.channel_id,provider_id:row.provider_id,destination:row.destination},[event],guard+' AND '+actorGuard,[...args,...actorArgs(a)]));
  }
  commands.push(audit(env,a,null,null,'inbox_backfill',{count:Math.min(items.length,40)}));
  await env.DB.batch(commands);const last=items[39];
  return json({checked:Math.min(items.length,40),cursor:items.length>40?last.source+'|'+last.channel_id+'|'+last.event_id:null});
 }
 if(p==='sla'&&method==='GET'){
  const s=scope(a);const result=await stmt(env,`SELECT count(*) n FROM crm_inbox_threads t WHERE ${s.sql} AND ${actorGuard} AND t.status='open' AND t.sla_due<=?`,...s.args,...actorArgs(a),dbTime()).first<Row>();
  return json({overdue:result?.n??0});
 }
 const match=p.match(/^threads\/([a-f0-9-]{36})\/([a-z-]+)(?:\/(\d{10,24}))?$/);
 if(!match)fail(404,'無此客服功能');
 const t=await thread(env,a,match[1]),action=match[2];
 if(method==='GET'&&action==='detail')return json({id:t.id,version:t.version,status:t.status,owner_id:t.owner_id,lock_owner:t.lock_owner,lock_until:t.lock_until,lock_version:t.lock_version,last_customer_at:t.last_customer_at,last_customer_id:t.last_customer_id,tags:t.tags,followup_at:t.followup_at});
 if(method==='GET'&&action==='messages')return messages(env,a,t,url);
 if(method==='GET'&&action==='attachment'&&match[3])return attachment(env,a,t,match[3]);
 if(method==='POST'&&!match[3])return mutate(req,env,a,t,action);
 fail(405,'不支援的操作');
}
