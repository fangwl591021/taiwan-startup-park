import type {Actor,Env,Statement} from './types.js';
import {stmt,uid,now,digest,audit,fail} from './shared.js';
import {body,text,version,json} from './workspace-common.js';
import {personScope} from './crm-policy.js';
import {candidateKinds} from './review.js';
import {background,serviceMark} from './security-audit.js';
type Row=Record<string,any>;
const mask=(value:unknown)=>String(value||'').slice(0,1)+'＊＊';
export async function governanceEnabled(env:Env,a:Actor){
 if(!['owner','lead','sales','service'].includes(a.policy?.job||''))return false;
 return !!await stmt(env,`SELECT 1 FROM crm_security_rules r JOIN crm_v2_settings v USING(operator_id) JOIN crm_audit_settings s USING(operator_id)
 JOIN workspace_modules w ON w.operator_id=r.operator_id AND w.module='crm'
 WHERE r.operator_id=? AND r.enabled=1 AND v.enabled=1 AND s.enabled=1 AND w.enabled=1`,a.operator_id).first();
}
function alertScope(a:Actor){
 if(a.policy?.job==='owner')return {sql:'e.operator_id=?',args:[a.operator_id]};
 if(a.policy?.job==='lead')return {sql:`e.operator_id=? AND e.team_id=? AND EXISTS(SELECT 1 FROM crm_current_jobs g JOIN staff_users u ON u.operator_id=g.operator_id AND u.id=g.user_id AND u.active=1
 WHERE g.operator_id=e.operator_id AND g.user_id=e.actor_id AND g.team_id=e.team_id AND g.job IN ('sales','lead'))`,args:[a.operator_id,a.policy.team]};
 return {sql:'0',args:[]};
}
export async function scanAccess(env:Env,op:string,time=Date.now()){
 env=background(env);
 const config=await stmt(env,`SELECT r.* FROM crm_security_rules r JOIN crm_v2_settings v USING(operator_id) JOIN crm_audit_settings s USING(operator_id)
 WHERE r.operator_id=? AND r.enabled=1 AND v.enabled=1 AND s.enabled=1`,op).first<Row>();
 if(!config)return {created:0};
 const from=new Date(Math.floor(time/600000)*600000-600000).toISOString(),to=new Date(Math.floor(time/600000)*600000).toISOString();
 const rows=(await stmt(env,`SELECT actor_id,team_id,
 max(count(DISTINCT CASE WHEN category='READ' AND action IN ('list_view','detail_view','customer_search','line_thread_read','pii_reveal') AND result='success' THEN customer_id END),coalesce(sum(CASE WHEN category='READ' AND action IN ('list_view','customer_search') AND result='success' THEN min(coalesce(count,0),100) ELSE 0 END),0)) customers,
 count(DISTINCT CASE WHEN result='denied' THEN request_id END) denied,
 count(DISTINCT CASE WHEN action='download' AND result='success' THEN request_id END) downloads,
 count(DISTINCT CASE WHEN action='assignment_approved' AND result='success' THEN request_id END) transfers,
 count(DISTINCT CASE WHEN category='READ' AND result='success' AND (strftime('%w',occurred_at_utc,'+8 hours') IN ('0','6') OR CAST(strftime('%H',occurred_at_utc,'+8 hours') AS INTEGER)<9 OR CAST(strftime('%H',occurred_at_utc,'+8 hours') AS INTEGER)>=18) THEN request_id END) off_hours
 FROM crm_audit_events WHERE operator_id=? AND actor_type='staff' AND occurred_at_utc>=? AND occurred_at_utc<? GROUP BY actor_id,team_id`,op,from,to).all<Row>()).results;
 let count=0;const run=uid();
 for(const r of rows)for(const [kind,quantity,threshold] of [['many_customers',r.customers,config.read_threshold],['denials',r.denied,config.denied_threshold],['downloads',r.downloads,config.download_threshold],['off_hours',r.off_hours,config.off_hours_threshold],['transfers',r.transfers,config.transfer_threshold]] as [string,number,number][]){
  if(quantity<threshold)continue;
  const ref=await digest([op,r.actor_id,r.team_id,kind,from].join('|'));
  const result=await env.DB.batch([stmt(env,`INSERT OR IGNORE INTO crm_security_alerts(id,operator_id,actor_id,team_id,kind,window_start,window_end,source_ref,quantity,created_at)
   VALUES(?,?,?,?,?,?,?,?,?,?)`,uid(),op,r.actor_id,r.team_id,kind,from,to,ref,quantity,now()),serviceMark(env,op,'review_scan',run,'access_candidate')]);
  if(result[0].meta.changes)count++;
 }
 const outgoing=(await stmt(env,`SELECT q.id,q.actor_id,q.body,g.team_id,q.created_at FROM crm_inbox_outbox q LEFT JOIN crm_current_jobs g ON g.operator_id=q.operator_id AND g.user_id=q.actor_id WHERE q.operator_id=? AND q.state='accepted' AND q.created_at>=? AND q.created_at<? LIMIT 200`,op,from,to).all<Row>()).results;
 for(const message of outgoing){
  for(const kind of await candidateKinds(env,op,message.body)){
   const result=await env.DB.batch([stmt(env,`INSERT OR IGNORE INTO crm_security_alerts(id,operator_id,actor_id,team_id,kind,window_start,window_end,source_ref,quantity,created_at) VALUES(?,?,?,?,?,?,?,?,1,?)`,uid(),op,message.actor_id,message.team_id,'reply_'+kind,from,to,message.id,now()),serviceMark(env,op,'review_scan',run,'human_reply_candidate')]);
   if(result[0].meta.changes)count++;
  }
 }
 return {created:count,from,to};
}
export async function scheduleSecurity(env:Env){
 const rows=(await stmt(env,'SELECT operator_id FROM crm_security_rules WHERE enabled=1 ORDER BY operator_id LIMIT 20').all<Row>()).results;
 for(const r of rows)await scanAccess(env,r.operator_id);
}
function csvCell(value:unknown){
 let s=String(value??'').normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g,' ');
 if(/^\s*[=+\-@]/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
export function exportCsv(rows:Row[],id:string){
 const header=['批次 ID','客戶 ID','姓名（遮罩）','公司（遮罩）','狀態'];
 return '\uFEFF'+[header,...rows.map(r=>[id,r.id,mask(r.name),mask(r.company_name),r.status])].map(c=>c.map(csvCell).join(',')).join('\r\n');
}
async function exportRows(env:Env,a:Actor,ids:string[]){
 const s=personScope(a);
 return (await stmt(env,`SELECT p.id,p.name,p.company_name,p.status FROM crm_people p WHERE ${s.sql} AND p.status='active' AND p.id IN (${ids.map(()=>'?').join(',')}) ORDER BY p.id`,...s.args,...ids).all<Row>()).results;
}
async function exportRoute(req:Request,env:Env,a:Actor,path:string){
 const op=a.operator_id,job=a.policy!.job;
 if(job!=='owner'&&job!=='lead')fail(403,'一般員工不可匯出');
 const rules=await stmt(env,'SELECT export_enabled FROM crm_security_rules WHERE operator_id=?',op).first<Row>();
 if(!rules?.export_enabled)fail(403,'匯出尚未核准開放');
 if(path===''&&req.method==='GET'){
  const scope=job==='owner'?'':' AND requested_by=?';
  return json({items:(await stmt(env,'SELECT id,requested_by,approved_by,reason,status,version,expires_at,record_count,created_at FROM crm_export_requests WHERE operator_id=?'+scope+' ORDER BY created_at DESC LIMIT 50',op,...(job==='owner'?[]:[a.id])).all()).results});
 }
 if(path===''&&req.method==='POST'){
  const d=await body(req,['request_key','customer_ids','reason']),key=text(d.request_key,'請求識別碼',100);
  if(!Array.isArray(d.customer_ids)||d.customer_ids.length<1||d.customer_ids.length>100||d.customer_ids.some(x=>typeof x!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(x)))fail(400,'匯出需指定 1 至 100 位客戶');
  const ids=[...new Set<string>(d.customer_ids)].sort(),rows=await exportRows(env,a,ids);
  if(rows.length!==ids.length)fail(403,'含無權利客戶');
  const reason=text(d.reason,'匯出用途',200),fingerprint=await digest(JSON.stringify([ids,reason]));
  const old=await stmt(env,'SELECT * FROM crm_security_receipts WHERE operator_id=? AND actor_id=? AND request_key=?',op,a.id,key).first<Row>();
  if(old){if(old.fingerprint!==fingerprint)fail(409,'請求不一致');return json({id:old.result_id,idempotent:true});}
  const recent=await stmt(env,"SELECT count(*) n FROM crm_export_requests WHERE operator_id=? AND requested_by=? AND created_at>=? AND status NOT IN ('denied','revoked')",op,a.id,new Date(Date.now()-3600000).toISOString()).first<Row>();
  if((recent?.n||0)>=5)fail(429,'每小時最多五筆匯出申請');
  const id=uid();await env.DB.batch([stmt(env,'INSERT INTO crm_security_receipts VALUES(?,?,?,?,?)',op,a.id,key,fingerprint,id),
   stmt(env,"INSERT INTO crm_export_requests(id,operator_id,requested_by,scope_ids,reason,created_at,status) VALUES(?,?,?,?,?,?,'pending')",id,op,a.id,JSON.stringify(ids),reason,now()),
   audit(env,a,null,null,'security_export_requested',{id,count:ids.length})]);return json({id});
 }
 const m=path.match(/^\/([a-f0-9-]{36})\/(decision|generate|download|revoke)$/);if(!m)fail(404,'無匯出操作');
 const [,id,action]=m,r=await stmt(env,'SELECT * FROM crm_export_requests WHERE operator_id=? AND id=?',op,id).first<Row>();
 if(!r||job!=='owner'&&r.requested_by!==a.id)fail(404,'找不到匯出申請');
 if(req.method!=='POST')fail(405,'匯出需使用驗證請求');
 if(action==='decision'){
  if(job!=='owner'||r.requested_by===a.id||r.status!=='pending')fail(403,'限獨立管理員審批');
  const d=await body(req,['version','decision']);if(version(d.version)!==r.version||!['approved','denied'].includes(String(d.decision)))fail(409,'申請已異動');
  const result=await env.DB.batch([stmt(env,"UPDATE crm_export_requests SET approved_by=?,status=?,version=version+1,expires_at=? WHERE operator_id=? AND id=? AND version=? AND status='pending'",a.id,d.decision,new Date(Date.now()+600000).toISOString(),op,id,r.version),
   audit(env,a,null,null,d.decision==='approved'?'security_export_approved':'security_export_denied',{id},true)]);
  if(!result[0].meta.changes)fail(409,'申請已異動');return json({ok:true});
 }
 if(action==='revoke'){
  if(job!=='owner'&&r.requested_by!==a.id)fail(403,'無撤銷權限');
  const d=await body(req,['version']);const out=await env.DB.batch([stmt(env,"UPDATE crm_export_requests SET status='revoked',version=version+1 WHERE id=? AND operator_id=? AND version=? AND status NOT IN ('downloaded','revoked')",id,op,version(d.version)),audit(env,a,null,null,'security_export_revoked',{id},true)]);
  if(!out[0].meta.changes)fail(409,'申請已異動');return json({ok:true});
 }
 const d=await body(req,['version']);
 if(r.requested_by!==a.id||!r.approved_by||r.approved_by===a.id||!r.expires_at||r.expires_at<=now()||version(d.version)!==r.version)fail(403,'核准已失效或無下載權限');
 const active=await stmt(env,"SELECT 1 FROM staff_users WHERE operator_id=? AND id=? AND role='operator_owner' AND active=1",op,r.approved_by).first();if(!active)fail(403,'核准人權限已變更');
 if(!await governanceEnabled(env,a))fail(403,'授權已撤銷');
 const live=await stmt(env,'SELECT 1 FROM crm_v2_settings v JOIN staff_users u ON u.operator_id=v.operator_id AND u.active=1 WHERE v.operator_id=? AND v.revision=? AND u.id=? AND u.role=?',op,a.policy!.revision,a.id,a.role).first();if(!live)fail(403,'授權已撤銷');
 const rows=await exportRows(env,a,JSON.parse(r.scope_ids));if(rows.length!==JSON.parse(r.scope_ids).length)fail(403,'客戶範圍已異動');
 const csv=exportCsv(rows,id),hash=await digest(csv);
 if(action==='generate'){
  if(r.status!=='approved')fail(409,'須先核准');
  const result=await env.DB.batch([stmt(env,"UPDATE crm_export_requests SET status='generated',version=version+1,content_hash=?,record_count=? WHERE operator_id=? AND id=? AND version=? AND status='approved'",hash,rows.length,op,id,r.version),
   stmt(env,'INSERT INTO crm_export_artifacts SELECT ?,?,?,?,?,NULL WHERE changes()>0',op,id,hash,rows.length,now()),audit(env,a,null,null,'security_export_generated',{id,count:rows.length},true)]);
  if(!result[0].meta.changes)fail(409,'申請已異動');return json({ok:true,record_count:rows.length});
 }
 if(r.status!=='generated'||hash!==r.content_hash)fail(409,'資料已異動，請重新申請');
 const result=await env.DB.batch([stmt(env,`UPDATE crm_export_requests SET status='downloaded',version=version+1 WHERE operator_id=? AND id=? AND version=? AND status='generated' AND expires_at>?
 AND EXISTS(SELECT 1 FROM crm_security_rules WHERE operator_id=? AND enabled=1 AND export_enabled=1)
 AND EXISTS(SELECT 1 FROM crm_v2_settings v JOIN staff_users u ON u.operator_id=v.operator_id AND u.id=? AND u.active=1 AND u.role=? WHERE v.operator_id=? AND v.enabled=1 AND v.revision=?)`,op,id,r.version,now(),op,a.id,a.role,op,a.policy!.revision),
  stmt(env,'UPDATE crm_export_artifacts SET used_at=? WHERE operator_id=? AND request_id=? AND used_at IS NULL AND changes()>0',now(),op,id),
  audit(env,a,null,null,'security_export_downloaded',{id,count:rows.length},true)]);
 if(!result[0].meta.changes)fail(409,'下載已使用或失效');
 return new Response(csv,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="crm-'+id+'.csv"','Cache-Control':'no-store'}});
}
export async function securityRoute(req:Request,env:Env,a:Actor){
 if(!await governanceEnabled(env,a))fail(403,'資料治理尚未啟用');
 const path=new URL(req.url).pathname.slice('/api/crm/security'.length),op=a.operator_id,job=a.policy!.job;
 if(path.startsWith('/exports'))return exportRoute(req,env,a,path.slice('/exports'.length));
 if(path==='/alerts'&&req.method==='GET'){
  if(!['owner','lead'].includes(job))fail(403,'限主管核查');
  const s=alertScope(a);return json({items:(await stmt(env,`SELECT e.* FROM crm_security_alerts e WHERE ${s.sql} ORDER BY e.created_at DESC LIMIT 100`,...s.args).all()).results});
 }
 if(path==='/scan'&&req.method==='POST'){if(job!=='owner')fail(403,'限管理員');await body(req,[]);return json(await scanAccess(env,op));}
 const evidence=path.match(/^\/alerts\/([a-f0-9-]{36})\/evidence$/);
 if(evidence&&req.method==='GET'){
  if(!['owner','lead'].includes(job))fail(403,'限主管核查');const s=alertScope(a);
  const item=await stmt(env,`SELECT e.* FROM crm_security_alerts e WHERE e.id=? AND ${s.sql}`,evidence[1],...s.args).first<Row>();if(!item)fail(404,'無核查資料');
  if(item.kind.startsWith('reply_')){
   const m=await stmt(env,'SELECT id,thread_id,actor_id,state,created_at FROM crm_inbox_outbox WHERE operator_id=? AND id=? AND actor_id=?',op,item.source_ref,item.actor_id).first<Row>();return json({alert:item.id,message:m,source:'verified_crm_human'});
  }
  const rows=await stmt(env,`SELECT event_id,action,result,occurred_at_utc,source,request_id FROM crm_audit_events WHERE operator_id=? AND actor_id=? AND team_id IS ? AND occurred_at_utc>=? AND occurred_at_utc<? ORDER BY occurred_at_utc,event_id LIMIT 100`,op,item.actor_id,item.team_id,item.window_start,item.window_end).all();return json({alert:item.id,items:rows.results});
 }
 const review=path.match(/^\/alerts\/([a-f0-9-]{36})\/review$/);
 if(review&&req.method==='POST'){
  if(!['owner','lead'].includes(job))fail(403,'限主管核查');
  const d=await body(req,['status','reason','version']),s=alertScope(a),v=version(d.version),status=text(d.status,'核查結果',20);
  if(!['tracking','confirmed','false_positive','closed'].includes(status))fail(400,'核查狀態錯誤');
  const result=await env.DB.batch([stmt(env,`UPDATE crm_security_alerts AS e SET status=?,version=version+1 WHERE id=? AND version=? AND ${s.sql}`,status,review[1],v,...s.args),
   stmt(env,'INSERT INTO crm_security_reviews SELECT ?,?,?,?,?,?,? WHERE changes()>0',uid(),op,review[1],a.id,status,text(d.reason,'核查依據',300),now()),audit(env,a,null,null,'security_alert_reviewed',{id:review[1]},true)]);
  if(!result[0].meta.changes)fail(409,'警示已異動或無權核查');return json({ok:true});
 }
 if(path==='/retention'&&req.method==='POST'){
  const d=await body(req,['person_id','reason']),id=text(d.person_id,'客戶',100),s=personScope(a);
  if(!await stmt(env,`SELECT 1 FROM crm_people p WHERE p.id=? AND ${s.sql}`,id,...s.args).first())fail(404,'找不到授權客戶');
  const r=uid();await env.DB.batch([stmt(env,"INSERT INTO crm_retention_requests(id,operator_id,person_id,requested_by,reason,status,created_at) VALUES(?,?,?,?,?,'pending',?)",r,op,id,a.id,text(d.reason,'處置理由',300),now()),audit(env,a,null,null,'security_retention_requested',{id:r,person_id:id})]);return json({id:r});
 }
 if(path==='/retention'&&req.method==='GET'){
  if(job!=='owner')fail(403,'限管理員');return json({items:(await stmt(env,'SELECT * FROM crm_retention_requests WHERE operator_id=? ORDER BY created_at DESC LIMIT 100',op).all()).results});
 }
 const retention=path.match(/^\/retention\/([a-f0-9-]{36})$/);
 if(retention&&req.method==='POST'){
  if(job!=='owner')fail(403,'限管理員');const d=await body(req,['decision']);if(!['approved','denied'].includes(String(d.decision)))fail(400,'核查狀態錯誤');
  const result=await env.DB.batch([stmt(env,"UPDATE crm_retention_requests SET status=?,decided_by=? WHERE operator_id=? AND id=? AND status='pending' AND requested_by<>?",d.decision,a.id,op,retention[1],a.id),audit(env,a,null,null,'security_retention_decided',{id:retention[1]},true)]);
  if(!result[0].meta.changes)fail(409,'申請已異動或不可自審');return json({ok:true,execution:'manual_policy_required'});
 }
 if(path==='/handover'&&req.method==='POST'){
  if(job!=='owner')fail(403,'限管理員');const d=await body(req,['user_id']),id=text(d.user_id,'員工',100);
  if(id===a.id||!await stmt(env,"SELECT 1 FROM staff_users WHERE operator_id=? AND id=? AND active=0",op,id).first())fail(409,'請先停用員工');
  const summary=await stmt(env,`SELECT (SELECT count(*) FROM crm_people WHERE operator_id=? AND assigned_id=?) customers,
   (SELECT count(*) FROM opportunities WHERE operator_id=? AND owner_id=? AND stage NOT IN ('won','lost')) cases,
   (SELECT count(*) FROM crm_inbox_threads WHERE operator_id=? AND owner_id=? AND status<>'resolved') threads,
   (SELECT count(*) FROM crm_renewal_tasks WHERE operator_id=? AND owner_id=? AND stage NOT IN ('completed','cancelled','declined')) renewals`,op,id,op,id,op,id,op,id).first<Row>();
  const task=uid();await env.DB.batch([stmt(env,"INSERT INTO crm_staff_handover_tasks(id,operator_id,user_id,created_by,created_at,summary) VALUES(?,?,?,?,?,?)",task,op,id,a.id,now(),JSON.stringify(summary)),audit(env,a,null,null,'security_staff_handover',{id:task,user_id:id})]);return json({id:task,summary});
 }
 fail(404,'無此治理操作');
}
