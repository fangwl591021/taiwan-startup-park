import {personScope,pool} from './crm-policy.js';
import {reassign} from './crm-governance.js';
import type {Actor,Env,Statement} from './types.js';
import {stmt,fail,uid,now,digest,audit} from './shared.js';
import {body,text,version,json} from './workspace-common.js';
import {inboxEnabled,inboxJob,scope,actorGuard,actorArgs,linkedPerson,linkedCase,canonicalOwner,channelScope} from './inbox-scope.js';
import {inboxToken,sendSwitch} from './inbox-outbox.js';
import {intakeStatements,platformOperator,platformChannel} from './inbox-intake.js';
type Row=Record<string,any>;
function followDay(raw:unknown){
  const day=text(raw??'','跟進日期',10,true);
  if(day&&(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day))fail(400,'日期無效');
 return day;
}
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
async function mutate(req:Request,env:Env,a:Actor,t:Row,action:string,daily=false){
 const d=await body(req,['request_key','version','lock_version','owner_id','reason','body','read_at','read_id','assignment_id','decision','case_version','next_action','tags','followup_at','message_id']);
 const key=text(d.request_key,'請求編號',100);
 const fingerprint=await digest(JSON.stringify([t.id,action,Object.entries(d).sort()]));
 const previous=await stmt(env,'SELECT * FROM crm_inbox_receipts WHERE operator_id=? AND actor_id=? AND request_key=?',a.operator_id,a.id,key).first<Row>();
 if(previous){if(previous.fingerprint!==fingerprint)fail(409,'請求編號已使用');return json({ok:true,id:previous.result_id,idempotent:true});}
 const v=version(d.version),job=inboxJob(a),editor=t.owner_id===a.id&&job!=='desk';
 if(v!==t.version)fail(409,'對話已更新，請重新整理');
 const s=daily?dailyScope(a):scope(a),time=dbTime(),id=uid(),op=a.operator_id,commands:Statement[]=[];
 const guard=`t.id=? AND t.version=? AND ${s.sql} AND ${actorGuard}`;
 const params=[t.id,v,...s.args,...actorArgs(a)];
 const update=(set:string,args:unknown[],extra='1',other:unknown[]=[])=>stmt(env,`UPDATE crm_inbox_threads AS t SET ${set},version=version+1 WHERE ${guard} AND ${extra}`,...args,...params,...other);
 const receipt=stmt(env,`INSERT INTO crm_inbox_receipts SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM crm_inbox_threads t WHERE ${guard})`,op,a.id,key,t.id,fingerprint,id,...params);
 // One receipt + guarded mutation + required activity event in a single D1 transaction.
 commands.push(receipt,stmt(env,"INSERT INTO crm_inbox_receipts SELECT NULL,NULL,NULL,NULL,NULL,NULL WHERE changes()<1"));
 const requireChange=()=>commands.push(stmt(env,"INSERT INTO crm_inbox_receipts SELECT NULL,NULL,NULL,NULL,NULL,NULL WHERE changes()<1"));
 const lock=()=>{if(!editor||t.lock_owner!==a.id||t.lock_until<=time||d.lock_version!==t.lock_version)fail(409,'請先接手此聊天室或重新接手');};
 let resultId=id;
 if(daily&&action==='take'){
  if(job!=='sales'||t.owner_id||t.canonical_owner&&t.canonical_owner!==a.id)fail(409,'此客戶已有人負責，請更新待辦');
  commands.push(update('owner_id=?,team_id=?',[a.id,a.policy?.team??null],'t.owner_id IS NULL'));requireChange();
  if(t.person_id&&!t.canonical_owner){
   const p=await stmt(env,'SELECT p.version FROM crm_people p WHERE p.operator_id=? AND p.id=? AND '+pool,op,t.person_id).first<Row>();
   if(!p)fail(409,'請由主管核對客戶歸屬');
   commands.push(...reassign(env,a,'customers',t.person_id,null,a.id,p.version,'客服首頁認領',pool.replaceAll('p.','b.')));
  }
  commands.push(stmt(env,"INSERT INTO crm_thread_assignments VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",id,op,t.id,null,a.id,a.id,a.id,'認領新客詢問',now(),now(),'approved',v));
 }else if(daily&&action==='save-step'){
  if(t.owner_id!==a.id&&t.canonical_owner!==a.id&&job!=='owner'&&job!=='lead')fail(403,'請先認領');
  if(job==='desk'||(t.lock_owner&&t.lock_owner!==a.id&&t.lock_until>time))fail(409,'請與目前處理人員確認後重試');
  const note=text(d.body,'跟進紀錄',1000),next=text(d.next_action??'','下一步',500,true);
  const day=followDay(d.followup_at);
  const when=day?day+'T12:00:00+08:00':null;
  commands.push(update('followup_at=?',[when]));requireChange();
  if(t.case_id){
   commands.push(stmt(env,'UPDATE opportunities SET followup_at=?,next_action=?,updated_at=?,version=version+1 WHERE operator_id=? AND id=? AND version=? AND owner_id=?',when||'',next,now(),op,t.case_id,version(d.case_version),t.canonical_owner));requireChange();
  }
  commands.push(stmt(env,'INSERT INTO crm_thread_next_steps VALUES(?,?,?) ON CONFLICT(operator_id,thread_id) DO UPDATE SET next_action=excluded.next_action',op,t.id,next),
   stmt(env,'INSERT INTO crm_thread_notes VALUES(?,?,?,?,?,?)',id,op,t.id,a.id,note,now()));
  if(t.person_id)commands.push(stmt(env,'DELETE FROM crm_person_followups WHERE operator_id=? AND person_id=?',op,t.person_id),stmt(env,"INSERT INTO activity_events(id,operator_id,actor_id,action,detail,created_at) VALUES(?,?,?,'crm_followup',?,?)",uid(),op,a.id,JSON.stringify({person_id:t.person_id,note,next_action:next,followup_at:when}),now()));
 }else if(action==='assign'){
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
 if(p==='daily'&&method==='POST')return dailyRoute(env,a,await body(req,['mode','id','page','fields']));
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

// Sales may see masked, unassigned intake rows before claiming them. Full messages
// and writes require a fresh check of both the thread and the linked CRM owner.
const dailyCase=`coalesce(${linkedCase},(SELECT r.opportunity_id FROM crm_case_requests r JOIN opportunities o ON o.id=r.opportunity_id AND o.operator_id=r.operator_id WHERE r.operator_id=t.operator_id AND r.person_id=(${linkedPerson}) AND o.stage NOT IN ('won','lost') ORDER BY r.created_at DESC,r.opportunity_id DESC LIMIT 1))`;
const dailyOwner=canonicalOwner.replace(linkedCase,dailyCase);
function dailyScope(a:Actor){
 const normal=scope(a);normal.sql=normal.sql.replaceAll(canonicalOwner,dailyOwner);
 if(inboxJob(a)!=='sales')return normal;
 return {sql:`(${normal.sql} OR (t.operator_id=? AND ${channelScope} AND t.owner_id IS NULL AND
  ((${dailyOwner})=? OR ((${dailyOwner}) IS NULL AND ((${linkedPerson}) IS NULL OR EXISTS(
   SELECT 1 FROM crm_people p WHERE p.operator_id=t.operator_id AND p.id=(${linkedPerson}) AND ${pool}))))))`,args:[...normal.args,a.operator_id,a.id]};
}
const stepJoin=` LEFT JOIN crm_thread_next_steps s ON s.thread_id=t.id AND s.operator_id=t.operator_id
 LEFT JOIN opportunities o ON o.id=(${dailyCase}) AND o.operator_id=t.operator_id`;
const dueDay="date(CASE WHEN o.id IS NOT NULL THEN o.followup_at WHEN s.thread_id IS NOT NULL THEN t.followup_at ELSE coalesce(nullif(t.followup_at,''),o.followup_at) END,'+8 hours')";
// Use only operator-scoped evidence for the same verified LINE room. A date without
// a clock proves prior service, but only a later day proves a subsequent reply.
const rosterReplies=` FROM dialogue_replies r JOIN panel_line_sources x USING(operator_id,room_key)
 WHERE t.source='platform' AND x.operator_id=t.operator_id AND x.channel_id=t.channel_id AND x.api_user_id=t.user_id
 AND trim(r.speaker) NOT IN ('','署名未確認')`;
const scannedReply=`(SELECT max(unixepoch(CASE
 WHEN r.label_time GLOB '????-??-?? *:*' THEN substr(r.label_time,1,11)||printf('%02d',CAST(substr(r.label_time,12) AS INTEGER))||substr(r.label_time,instr(r.label_time,':'))
 WHEN trim(r.label_time) GLOB '????-??-??' THEN trim(r.label_time)||' 00:00' END,'-8 hours')*1000) ${rosterReplies})`;
const staffSent=`(SELECT max(CAST(ROUND((julianday(m.updated_at)-2440587.5)*86400000) AS INTEGER))
 FROM messages m JOIN line_outbox b ON b.id=m.id AND b.operator_id=m.operator_id
 WHERE t.source='operator' AND m.operator_id=t.operator_id AND m.connection_id=t.connection_id AND b.connection_id=t.connection_id
 AND b.recipient=t.user_id AND b.state='accepted' AND m.status='accepted' AND m.direction='out' AND m.source IN ('human','ai_approved'))`;
const servedPreviously=`(t.last_reply_at IS NOT NULL OR ${staffSent} IS NOT NULL OR EXISTS(SELECT 1 ${rosterReplies}))`;
const pendingFilter=`t.status='open' AND t.last_customer_at>max(coalesce(t.last_reply_at,0),coalesce(${scannedReply},0),coalesce(${staffSent},0))
 AND o.id IS NULL AND NOT EXISTS(SELECT 1 FROM crm_people cp WHERE cp.id=(${linkedPerson}) AND cp.operator_id=t.operator_id AND cp.business_id IS NOT NULL)`;
const followupSteps:Record<string,string>={
 '待核對成交':'核對簽約或收款紀錄','要求回電':'確認回電需求及方便聯絡的時段',
 '客戶已傳附件':'檢查附件並確認是否需要補件','客戶已提供文件':'核對文件是否齊全',
 '已報價':'確認客戶收到報價及有無疑問','暫緩決定':'核對暫緩原因與合適的聯絡時間',
 '已有客戶來訊':'核對最近來訊及待處理事項'
};
const signalReasons=`SELECT v.operator_id,v.person_id,group_concat(DISTINCT v.value) reasons
 FROM crm_line_signals v JOIN panel_links l USING(operator_id,room_key,person_id)
 JOIN crm_panel_uids u USING(operator_id,room_key) WHERE v.operator_id=? AND u.oa='U49da51a4939ff030504d002cd688dd0b' AND v.kind='followup'
 AND v.value IN (${Object.keys(followupSteps).map(k=>"'"+k+"'").join(',')}) AND NOT EXISTS(
 SELECT 1 FROM crm_line_signals stop WHERE stop.operator_id=v.operator_id AND stop.person_id=v.person_id
 AND stop.kind='followup' AND stop.value='拒絕聯絡') GROUP BY v.operator_id,v.person_id`;
function suggestStep(reasons:string){
 const labels=reasons.split(',');
 return Object.keys(followupSteps).filter(k=>labels.includes(k)).map(k=>followupSteps[k])[0]||'核對客戶需求';
}
export async function dailyRoute(env:Env,a:Actor,d:Row){
 if(!await inboxEnabled(env,a)||!d||typeof d!=='object')fail(403,'請使用已開通共用客服中心的員工帳號');
 const job=inboxJob(a),access=dailyScope(a),base=` FROM crm_inbox_threads t ${stepJoin} WHERE ${access.sql} AND ${actorGuard}`;
 const params=[...access.args,...actorArgs(a)];
 const fields=`o.version case_version,${select.replaceAll(canonicalOwner,dailyOwner).replace('('+linkedCase+') case_id','('+dailyCase+') case_id')},coalesce((SELECT name FROM staff_users WHERE operator_id=t.operator_id AND id=(${dailyOwner})),(SELECT name FROM staff_users WHERE operator_id=t.operator_id AND id=t.owner_id)) responsible,
 ${dueDay} due_day,coalesce(o.next_action,s.next_action,'') next_action`;
 const item=(r:Row)=>{
  const masked=job==='desk'||job==='sales'&&!r.owner_id&&r.canonical_owner!==a.id||job==='lead'&&!r.owner_id&&!r.canonical_owner;
  return {id:r.id,name:masked&&r.person_name?String(r.person_name).slice(0,1)+'＊＊':r.person_name||'LINE 來客 · '+r.id.slice(-6),
   responsible:r.responsible||'',version:r.version,case_version:r.case_version,masked,take:job==='sales'&&!r.owner_id&&(!r.canonical_owner||r.canonical_owner===a.id),
   edit:job!=='desk'&&(r.owner_id===a.id||r.canonical_owner===a.id||job==='owner'||job==='lead'&&!masked),
   next_action:masked?'':r.next_action,day:r.due_day||'',at:r.last_customer_at};
 };
 if(d.mode==='current'){
  const current=await stmt(env,'SELECT t.id'+base+` AND EXISTS(SELECT 1 FROM panel_line_sources map
   JOIN crm_panel_uids u USING(operator_id,room_key) JOIN panel_links pl USING(operator_id,room_key)
   WHERE t.source='platform' AND map.operator_id=t.operator_id AND map.channel_id=t.channel_id AND map.api_user_id=t.user_id
   AND u.oa='U49da51a4939ff030504d002cd688dd0b' AND u.line_uid=? AND pl.person_id=(${linkedPerson})) LIMIT 2`,...params,d.room).all<Row>();
  return json({id:current.results.length===1?current.results[0].id:null});
 }
 const caseAccess=job==='owner'?'1':"o.owner_id=?";
 const caseArgs=job==='owner'?[]:[a.id];
 const separateCases=` FROM opportunities o JOIN businesses b ON b.id=o.business_id AND b.operator_id=o.operator_id
  JOIN staff_users u ON u.operator_id=o.operator_id AND u.id=o.owner_id WHERE o.operator_id=? AND ${caseAccess} AND ${actorGuard}
  AND NOT EXISTS(SELECT 1 FROM crm_inbox_threads t WHERE t.operator_id=o.operator_id AND ${channelScope} AND (${dailyCase})=o.id)`;
 const caseRow=(r:Row)=>({id:'case:'+r.id,name:r.name,responsible:r.responsible,version:r.version,case_version:r.version,masked:false,take:false,edit:true,next_action:r.next_action,day:r.day||'',at:0});
 const caseFields="o.id,b.name,u.name responsible,o.version,o.next_action,date(o.followup_at,'+8 hours') day";
 const personAccess=personScope(a);
 const allowed=job==='sales'?'('+personAccess.sql+' OR (p.operator_id=? AND '+pool+'))':personAccess.sql;
 const personArgs=[...personAccess.args,...(job==='sales'?[a.operator_id]:[])];
 // Pick one actionable thread or case per CRM identity. A dated record takes
 // priority even when it belongs to another employee and cannot be disclosed.
 const planCte=`WITH signals AS (${signalReasons}),
 thread_links AS MATERIALIZED (SELECT t.id,t.operator_id,(${linkedPerson}) pid,${dueDay} day,t.status,t.last_customer_at,
 CASE WHEN ${access.sql} THEN 1 ELSE 0 END visible FROM crm_inbox_threads t ${stepJoin}
 WHERE t.operator_id=? AND ${channelScope}),
 case_links AS (SELECT r.person_id pid,o.id,o.owner_id,date(o.followup_at,'+8 hours') day,o.updated_at,
 CASE WHEN ${caseAccess} THEN 1 ELSE 0 END visible FROM crm_case_requests r JOIN opportunities o
 ON o.operator_id=r.operator_id AND o.id=r.opportunity_id WHERE r.operator_id=? AND o.stage NOT IN ('won','lost')),
 targets AS (SELECT p.id pid,p.name,p.version,p.assigned_id,p.business_id,p.contact_id,u.name responsible,
 signals.reasons,plan.followup_day,plan.next_action,
 (SELECT tl.id FROM thread_links tl WHERE tl.pid=p.id AND tl.status<>'resolved'
 ORDER BY tl.last_customer_at DESC,tl.id LIMIT 1) thread_id,
 (SELECT cl.id FROM case_links cl WHERE cl.pid=p.id ORDER BY cl.updated_at DESC,cl.id LIMIT 1) case_id
 FROM signals JOIN crm_people p ON p.operator_id=signals.operator_id AND p.id=signals.person_id
 LEFT JOIN crm_person_followups plan ON plan.operator_id=p.operator_id AND plan.person_id=p.id
 LEFT JOIN staff_users u ON u.operator_id=p.operator_id AND u.id=p.assigned_id
 WHERE p.status='active' AND ${actorGuard}
 AND NOT EXISTS(SELECT 1 FROM thread_links tl WHERE tl.pid=p.id AND tl.status<>'resolved' AND tl.day IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM case_links cl WHERE cl.pid=p.id AND cl.day IS NOT NULL)
 AND ((${allowed}) OR EXISTS(SELECT 1 FROM thread_links tl WHERE tl.pid=p.id AND tl.visible=1)
 OR EXISTS(SELECT 1 FROM case_links cl WHERE cl.pid=p.id AND cl.visible=1)))`;
 const planArgs=[a.operator_id,...access.args,a.operator_id,...caseArgs,a.operator_id,...actorArgs(a),...personArgs];
 const visibleTarget=`(z.thread_id IS NULL OR EXISTS(SELECT 1 FROM thread_links tl WHERE tl.id=z.thread_id AND tl.visible=1))
 AND (z.case_id IS NULL OR z.thread_id IS NOT NULL OR EXISTS(SELECT 1 FROM case_links cl WHERE cl.id=z.case_id AND cl.visible=1))`;
 const personItem=(r:Row)=>{
  const masked=job==='desk'||!r.assigned_id&&job!=='owner';
  return {id:'person:'+r.pid,name:masked?String(r.name).slice(0,1)+'＊＊':r.name,version:r.version,
   masked,take:job==='sales'&&!r.assigned_id&&!r.business_id&&!r.contact_id,
   edit:!masked&&(r.assigned_id===a.id||job==='owner'||job==='lead'),responsible:r.responsible||'',
   reasons:r.reasons.split(','),next_action:r.next_action||suggestStep(r.reasons),day:r.followup_day||''};
 };
 const personOnly="((z.thread_id IS NULL AND z.case_id IS NULL) OR nullif(z.followup_day,'') IS NOT NULL)";
 if(d.mode==='unscheduled'){
  const page=d.page??0;if(!Number.isSafeInteger(page)||page<0||page>100000)fail(400,'頁碼錯誤');
  const rows=(await stmt(env,planCte+` SELECT z.*,count(*) OVER() total FROM targets z WHERE ${visibleTarget}
   AND nullif(z.followup_day,'') IS NULL ORDER BY z.name,z.pid LIMIT 21 OFFSET ?`,...planArgs,page*20).all<Row>()).results;
  const visible=rows.slice(0,20);
  const threadIds=visible.map(r=>r.thread_id).filter(Boolean),caseIds=visible.filter(r=>!r.thread_id&&r.case_id).map(r=>r.case_id);
  const marks=(ids:string[])=>ids.map(()=>'?').join(',');
  const threads=threadIds.length?(await stmt(env,'SELECT '+fields+base+' AND t.id IN ('+marks(threadIds)+')',...params,...threadIds).all<Row>()).results:[];
  const cases=caseIds.length?(await stmt(env,'SELECT '+caseFields+separateCases+' AND o.id IN ('+marks(caseIds)+')',a.operator_id,...caseArgs,...actorArgs(a),...caseIds).all<Row>()).results:[];
  const tasks=new Map<string,Row>([...threads.map(item),...cases.map(caseRow)].map(r=>[r.id,r]));
  const items=[];
  for(const r of visible){
   const task=r.thread_id?tasks.get(r.thread_id):r.case_id?tasks.get('case:'+r.case_id):personItem(r);
   if(task&&!task.day)items.push({...task,reasons:r.reasons.split(','),next_action:task.next_action||suggestStep(r.reasons)});
  }
  return json({items,total:rows[0]?.total||0,more:rows.length>20,manager:job==='owner'||job==='lead'});
 }
 if(typeof d.id==='string'&&/^person:[\w-]{1,120}$/.test(d.id)){
  const id=d.id.slice(7);
  const lookup=planCte+' SELECT z.* FROM targets z WHERE z.pid=? AND '+visibleTarget+' AND '+personOnly;
  const args=[...planArgs,id],r=await stmt(env,lookup,...args).first<Row>();
  if(!r)fail(409,'待辦或歸屬已異動，請更新');
  const summary=personItem(r);
  env.auditTrail?.person(id);
  if(d.mode==='detail'){
   const notes=summary.masked?[]:(await stmt(env,`SELECT e.created_at,u.name actor,json_extract(e.detail,'$.note') body FROM activity_events e JOIN staff_users u
    ON u.operator_id=e.operator_id AND u.id=e.actor_id WHERE e.operator_id=? AND e.action='crm_followup'
    AND json_extract(e.detail,'$.person_id')=? ORDER BY e.created_at DESC,e.id DESC LIMIT 30`,a.operator_id,id).all()).results;
   return json({item:summary,question:'',notes,tags:[],person_id:summary.masked?null:id});
  }
  const f=d.fields;if(!f||!['take','save-step'].includes(d.mode))fail(400,'無效操作');
  if(typeof f.request_key!=='string'||!/^[a-f0-9-]{36}$/.test(f.request_key))fail(400,'請求識別無效');
  const v=version(f.version),eid=await digest([a.operator_id,a.id,d.id,f.request_key].join('|'));
  const note=d.mode==='take'?'認領跟進線索':text(f.body,'跟進紀錄',1000);
  const day=d.mode==='take'?'':followDay(f.followup_at),next=d.mode==='take'?'':text(f.next_action,'下一步',500,true);
  const detail=JSON.stringify({person_id:id,note,followup_at:day,next_action:next,mode:d.mode});
  const prior=await stmt(env,'SELECT detail FROM activity_events WHERE operator_id=? AND id=?',a.operator_id,eid).first<Row>();
  if(prior){if(prior.detail!==detail)fail(409,'識別碼已使用');return json({ok:true});}
  if(d.mode==='take'?!summary.take:!summary.edit)fail(403,'請核對案件歸屬');
  const at=now(),commands=[stmt(env,`INSERT INTO activity_events(id,operator_id,actor_id,action,detail,created_at)
   SELECT ?,?,?,?, ?,? WHERE EXISTS(SELECT 1 FROM (${lookup}) authorized WHERE authorized.version=?)`,
   eid,a.operator_id,a.id,d.mode==='take'?'crm_pool_assigned':'crm_followup',detail,at,...args,v),
   stmt(env,"INSERT INTO crm_v2_receipts SELECT NULL,'','','','','','' WHERE changes()<>1")];
  if(d.mode==='take')commands.push(...reassign(env,a,'customers',id,null,a.id,v,note,pool.replaceAll('p.','b.')));
  else commands.push(stmt(env,'UPDATE crm_people SET version=version+1,updated_at=? WHERE operator_id=? AND id=? AND version=?',at,a.operator_id,id,v),
   stmt(env,`INSERT INTO crm_person_followups VALUES(?,?,?,?) ON CONFLICT(operator_id,person_id) DO UPDATE
    SET followup_day=excluded.followup_day,next_action=excluded.next_action`,a.operator_id,id,day,next));
  try{await env.DB.batch(commands);}catch(e){if(/crm_v2_receipts|UNIQUE constraint failed: activity_events/.test(String(e)))fail(409,'資料已異動，請更新');throw e;}
  return json({ok:true});
 }
 if(['pending','today','returning'].includes(d.mode)){
  const page=d.page??0;if(!Number.isSafeInteger(page)||page<0||page>100000)fail(400,'頁碼錯誤');
  const condition=d.mode==='today'?`t.status<>'resolved' AND ${dueDay}=date('now','+8 hours')`:
   pendingFilter+' AND '+(d.mode==='returning'?servedPreviously:'NOT '+servedPreviously);
  const limit=20,offset=page*limit;
  const rows=(await stmt(env,'SELECT '+fields+base+' AND '+condition+' ORDER BY t.last_customer_at DESC,t.id LIMIT ? OFFSET ?',...params,limit+1,offset).all<Row>()).results;
  const items:Row[]=rows.map(item);
  if(d.mode==='today'&&job!=='desk'&&items.length<=limit){
   const n=await stmt(env,'SELECT count(*) n'+base+' AND '+condition,...params).first<{n:number}>();
   const other=await stmt(env,'SELECT '+caseFields+separateCases+" AND o.stage NOT IN ('won','lost') AND date(o.followup_at,'+8 hours')=date('now','+8 hours') ORDER BY o.followup_at,o.id LIMIT ? OFFSET ?",a.operator_id,...caseArgs,...actorArgs(a),limit+1-items.length,Math.max(0,offset-(n?.n||0))).all<Row>();
   items.push(...other.results.map(caseRow));
   if(items.length<=limit){
    const count=await stmt(env,'SELECT count(*) n'+separateCases+" AND o.stage NOT IN ('won','lost') AND date(o.followup_at,'+8 hours')=date('now','+8 hours')",a.operator_id,...caseArgs,...actorArgs(a)).first<{n:number}>();
    const scheduled=await stmt(env,planCte+` SELECT z.* FROM targets z WHERE ${visibleTarget}
     AND z.followup_day=date('now','+8 hours') ORDER BY z.name,z.pid LIMIT ? OFFSET ?`,...planArgs,limit+1-items.length,Math.max(0,offset-(n?.n||0)-(count?.n||0))).all<Row>();
    for(const z of scheduled.results)items.push(personItem(z));
   }
  }
  return json({items:items.slice(0,limit),more:items.length>limit,manager:job==='owner'||job==='lead'});
 }
 if(typeof d.id==='string'&&/^case:[\w-]{1,100}$/.test(d.id)&&job!=='desk'){
  const id=d.id.slice(5);
  const args=[a.operator_id,...caseArgs,...actorArgs(a),id];
  const readCase=()=>stmt(env,'SELECT '+caseFields+separateCases+' AND o.id=?',...args).first<Row>();
  const c=await readCase();if(!c)fail(404,'找不到可跟進案件');
  if(d.mode==='detail'){
   const q=await stmt(env,"SELECT m.body FROM messages m JOIN conversations v ON v.id=m.conversation_id AND v.operator_id=m.operator_id WHERE v.operator_id=? AND v.opportunity_id=? AND m.direction='in' AND m.status<>'removed' ORDER BY m.created_at DESC,m.id DESC LIMIT 1",a.operator_id,id).first<Row>();
   const log=await stmt(env,"SELECT json_extract(e.detail,'$.note') body,e.created_at,u.name actor FROM activity_events e JOIN staff_users u ON u.id=e.actor_id AND u.operator_id=e.operator_id WHERE e.operator_id=? AND e.opportunity_id=? AND e.action='crm_followup' ORDER BY e.created_at DESC LIMIT 30",a.operator_id,id).all();
   if(!(await readCase()))fail(404,'案件歸屬已變更');
   return json({item:caseRow(c),question:q?.body||'尚無可核對的客戶來訊',tags:[],notes:log.results});
  }
  if(d.mode!=='save-step'||!d.fields)fail(400,'無效操作');
  const f=d.fields,v=version(f.version),note=text(f.body,'跟進紀錄',1000),next=text(f.next_action??'','下一步',500,true),day=followDay(f.followup_at);
  if(typeof f.request_key!=='string'||!/^[a-f0-9-]{36}$/.test(f.request_key))fail(400,'請求識別無效');
  const eid=await digest([a.operator_id,a.id,id,f.request_key].join('|')),details=JSON.stringify({note,next_action:next,followup_at:day});
  const replay=await stmt(env,'SELECT detail FROM activity_events WHERE operator_id=? AND id=?',a.operator_id,eid).first<Row>();
  if(replay){if(replay.detail!==details)fail(409,'請求識別已使用');return json({ok:true});}
  const at=now();
  const result=await env.DB.batch([
   stmt(env,'UPDATE opportunities SET next_action=?,followup_at=?,version=version+1,updated_at=? WHERE id IN(SELECT o.id'+separateCases+' AND o.id=? AND o.version=?)',next,day?day+'T12:00:00+08:00':'',at,...args,v),
   stmt(env,"INSERT INTO activity_events(id,operator_id,opportunity_id,actor_id,action,detail,created_at) SELECT ?,?,?,?,'crm_followup',?,? WHERE changes()=1",eid,a.operator_id,id,a.id,details,at)
  ]);
  if(!result[0].meta.changes)fail(409,'案件已變更，請更新');
  return json({ok:true});
 }
 if(typeof d.id!=='string'||!/^[-\w]{1,100}$/.test(d.id))fail(400,'請選擇對話');
 const read=()=>stmt(env,'SELECT t.*,'+fields+base+' AND t.id=?',...params,d.id).first<Row>();
 const t=await read();if(!t)fail(404,'找不到可操作的客戶，請更新名單');
 env.auditTrail?.person(t.person_id);
 const summary=item(t);
 if(d.mode==='detail'){
  if(summary.masked)return json({item:summary,notes:[],question:'',tags:[]});
  const src=incoming(t);
  const message=await stmt(env,'SELECT body,detail FROM ('+src.sql+") WHERE state<>'removed' ORDER BY at DESC,id DESC LIMIT 1",...src.args).first<Row>();
  const notes=(await stmt(env,'SELECT n.body,n.created_at,u.name actor FROM crm_thread_notes n JOIN staff_users u ON n.operator_id=u.operator_id AND n.actor_id=u.id WHERE n.operator_id=? AND n.thread_id=? ORDER BY n.created_at DESC,n.id DESC LIMIT 30',a.operator_id,t.id).all()).results;
  const panelRoom=t.person_id&&t.source==='platform'?await stmt(env,`SELECT u.line_uid FROM panel_line_sources x JOIN crm_panel_uids u USING(operator_id,room_key) JOIN panel_links p USING(operator_id,room_key)
   WHERE x.operator_id=? AND x.channel_id=? AND x.api_user_id=? AND p.person_id=? AND u.oa='U49da51a4939ff030504d002cd688dd0b' LIMIT 2`,a.operator_id,t.channel_id,t.user_id,t.person_id).all<Row>():null;
  const current=await read();if(!current||current.version!==t.version||item(current).masked)fail(409,'資料已異動，請重新開啟');
  const kind=message?.detail&&JSON.parse(message.detail).type;
  const label:Record<string,string>={image:'圖片',video:'影片',audio:'語音',sticker:'貼圖',file:'檔案'};
  return json({item:summary,question:message?.body||(message?'客戶傳送了'+(label[kind]||'附件'):'尚無可讀的客戶問題'),notes,tags:JSON.parse(t.tags||'[]'),room_uid:panelRoom?.results.length===1?panelRoom.results[0].line_uid:null,person_id:t.person_id,case_id:t.case_id});
 }
 if(!['take','save-step'].includes(d.mode)||!d.fields||typeof d.fields!=='object')fail(400,'無效操作');
 if(d.mode==='save-step'&&!summary.edit)fail(403,'請先認領或由主責人記錄');
 return mutate(new Request('https://local.invalid/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d.fields)}),env,a,t,d.mode,true);
}
