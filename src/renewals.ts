import type {Actor,Env,Statement} from './types.js';
import {stmt,uid,now,fail,digest,audit} from './shared.js';
import {body,text,version,json} from './workspace-common.js';
import {teamScope} from './crm-policy.js';
import {serviceMark,background} from './security-audit.js';
import {taipeiDay} from './operations.js';
type Row=Record<string,any>;
const currentContract=`c.status='active' AND NOT EXISTS(SELECT 1 FROM address_contracts n WHERE n.operator_id=c.operator_id AND n.business_id=c.business_id AND n.location_id=c.location_id AND n.status='active' AND n.starts_on=date(c.ends_on,'+1 day') AND n.ends_on>c.ends_on)`;
const dayOffset=(day:string,n:number)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
export async function renewalEnabled(env:Env,a:Actor){
 if(!['owner','sales','lead'].includes(a.policy?.job||''))return false;
 return !!await stmt(env,`SELECT 1 FROM crm_renewal_settings r JOIN crm_v2_settings v USING(operator_id)
 JOIN crm_audit_settings s USING(operator_id) JOIN workspace_modules w ON w.operator_id=r.operator_id AND w.module='crm'
 WHERE r.operator_id=? AND r.enabled=1 AND v.enabled=1 AND s.enabled=1 AND w.enabled=1`,a.operator_id).first();
}
function businessScope(a:Actor){
 if(a.policy?.job==='owner')return {sql:'b.operator_id=?',args:[a.operator_id]};
 const s=teamScope(a,'o.owner_id');
 return {sql:`b.operator_id=? AND EXISTS(SELECT 1 FROM opportunities o WHERE o.operator_id=b.operator_id AND o.business_id=b.id AND ${s.sql})`,args:[a.operator_id,...s.args]};
}
const renewalOwner=`(SELECT CASE WHEN count(DISTINCT o.owner_id)=1 THEN min(o.owner_id) END FROM opportunities o
 JOIN staff_users u ON u.operator_id=o.operator_id AND u.id=o.owner_id AND u.active=1
 WHERE o.operator_id=c.operator_id AND o.business_id=c.business_id AND o.stage='won')`;
export async function planRenewals(env:Env,operator:string,apply=false,time=Date.now()){
 env=background(env);const today=taipeiDay(time);
 const config=await stmt(env,`SELECT r.* FROM crm_renewal_settings r JOIN crm_v2_settings v USING(operator_id) JOIN crm_audit_settings a USING(operator_id)
 JOIN workspace_modules w ON w.operator_id=r.operator_id AND w.module='crm'
 WHERE r.operator_id=? AND r.enabled=1 AND v.enabled=1 AND a.enabled=1 AND w.enabled=1`,operator).first<Row>();
 if(!config)return {today,planned:0,created:0,cancelled:0,enabled:false};
 const offsets:unknown=JSON.parse(config.offsets);
 if(!Array.isArray(offsets)||!offsets.length||offsets.length>8||offsets.some(x=>!Number.isSafeInteger(x)||x<0||x>365))fail(503,'續約提醒設定無效');
 const rows=(await stmt(env,`SELECT c.id,c.business_id,c.ends_on,${renewalOwner} owner_id
 FROM address_contracts c JOIN businesses b ON b.operator_id=c.operator_id AND b.id=c.business_id AND b.is_tenant=1
 WHERE c.operator_id=? AND ${currentContract} AND c.starts_on<=? AND c.ends_on<=?
 AND EXISTS(SELECT 1 FROM json_each(?) offset WHERE date(c.ends_on,'-'||offset.value||' days')<=?
 AND NOT EXISTS(SELECT 1 FROM crm_renewal_tasks t WHERE t.operator_id=c.operator_id AND t.contract_id=c.id AND t.ends_on=c.ends_on AND t.offset_days=offset.value))
 ORDER BY c.ends_on,c.id LIMIT 50`,operator,today,dayOffset(today,Math.max(...offsets)),JSON.stringify(offsets),today).all<Row>()).results;
 const commands:Statement[]=[],run=uid();let planned=0;
 for(const row of rows)for(const offset of new Set<number>(offsets)){
  const due=dayOffset(row.ends_on,-offset);if(due>today)continue;
  if(await stmt(env,'SELECT 1 FROM crm_renewal_tasks WHERE operator_id=? AND contract_id=? AND ends_on=? AND offset_days=?',operator,row.id,row.ends_on,offset).first())continue;
  planned++;
  if(apply&&config.internal_tasks){
   commands.push(stmt(env,`INSERT OR IGNORE INTO crm_renewal_tasks(id,operator_id,business_id,contract_id,ends_on,offset_days,due_on,owner_id,created_at,updated_at)
    SELECT ?,c.operator_id,c.business_id,c.id,c.ends_on,?,?,${renewalOwner},?,? FROM address_contracts c
    WHERE c.operator_id=? AND c.id=? AND c.ends_on=? AND ${currentContract}
    AND EXISTS(SELECT 1 FROM crm_renewal_settings WHERE operator_id=c.operator_id AND enabled=1 AND internal_tasks=1)`,uid(),offset,due,now(),now(),operator,row.id,row.ends_on));
   commands.push(serviceMark(env,operator,'notification_job',run,'renewal_task_created'));
  }
 }
 const invalid=`t.operator_id=? AND t.stage NOT IN ('cancelled','completed','declined') AND NOT EXISTS(SELECT 1 FROM address_contracts c WHERE c.operator_id=t.operator_id AND c.id=t.contract_id AND c.ends_on=t.ends_on AND ${currentContract})`;
 const cancels=(await stmt(env,'SELECT count(*) n FROM crm_renewal_tasks t WHERE '+invalid,operator).first<Row>())?.n||0;
 if(apply&&config.internal_tasks){
  commands.push(stmt(env,"UPDATE crm_renewal_tasks AS t SET stage='cancelled',version=version+1,updated_at=? WHERE "+invalid,now(),operator));
  commands.push(serviceMark(env,operator,'notification_job',run,'obsolete_tasks_cancelled'));
  commands.push(stmt(env,`UPDATE crm_notification_jobs SET state='cancelled',version=version+1 WHERE operator_id=? AND state IN ('draft','approved')
   AND EXISTS(SELECT 1 FROM crm_renewal_tasks t WHERE t.operator_id=crm_notification_jobs.operator_id AND t.id=task_id AND t.stage IN ('cancelled','completed','declined'))`,operator));
 }
 let created=0;
 if(commands.length){
  // Bound each batch, preserving each task with its adjacent service event.
  for(let i=0;i<commands.length-3;i+=2){const result=await env.DB.batch(commands.slice(i,i+2));created+=result[0].meta.changes>0?1:0;}
  await env.DB.batch(commands.slice(-3));
 }
 return {today,planned,created,cancelled:cancels,enabled:true,dry_run:!apply||!config.internal_tasks,external_send:false};
}
export async function runRenewalTasks(env:Env){
 const rows=(await stmt(env,`SELECT r.operator_id FROM crm_renewal_settings r JOIN crm_v2_settings v USING(operator_id) JOIN crm_audit_settings s USING(operator_id) JOIN workspace_modules w ON w.operator_id=r.operator_id AND w.module='crm' WHERE r.enabled=1 AND r.internal_tasks=1 AND v.enabled=1 AND s.enabled=1 AND w.enabled=1 ORDER BY r.operator_id LIMIT 20`).all<Row>()).results;
 for(const x of rows){
  await planRenewals(env,x.operator_id,true);
  const jobs=(await stmt(env,`SELECT j.id FROM crm_notification_jobs j JOIN crm_renewal_tasks t ON t.operator_id=j.operator_id AND t.id=j.task_id WHERE j.operator_id=? AND j.kind='internal_preview' AND j.state='approved' AND j.scheduled_at<=? AND t.stage NOT IN ('cancelled','completed','declined') LIMIT 40`,x.operator_id,now()).all<Row>()).results;
  const run=uid();
  for(const j of jobs)await env.DB.batch([stmt(env,"UPDATE crm_notification_jobs SET state='completed',version=version+1 WHERE id=? AND operator_id=? AND state='approved'",j.id,x.operator_id),stmt(env,"INSERT INTO crm_notification_attempts SELECT ?,?,?,?,'internal_only',? WHERE changes()>0",uid(),x.operator_id,j.id,run,now()),serviceMark(env,x.operator_id,'notification_job',run,'internal_preview_ready')]);
 }
}
async function contract(env:Env,a:Actor,id:string){
 if(!await renewalEnabled(env,a)||!await stmt(env,'SELECT 1 FROM crm_v2_settings s JOIN staff_users u ON u.operator_id=s.operator_id AND u.active=1 WHERE s.operator_id=? AND s.revision=? AND u.id=? AND u.role=?',a.operator_id,a.policy!.revision,a.id,a.role).first())fail(403,'續約授權已變更');
 const s=businessScope(a);
 const row=await stmt(env,`SELECT c.*,b.name business_name FROM address_contracts c JOIN businesses b ON b.operator_id=c.operator_id AND b.id=c.business_id
 WHERE c.id=? AND ${s.sql}`,id,...s.args).first<Row>();if(!row)fail(404,'找不到授權合約');return row;
}
async function task(env:Env,a:Actor,id:string){
 const s=businessScope(a);
 const row=await stmt(env,`SELECT t.*,c.status contract_status,b.name business_name FROM crm_renewal_tasks t JOIN address_contracts c ON c.operator_id=t.operator_id AND c.id=t.contract_id
 JOIN businesses b ON b.operator_id=t.operator_id AND b.id=t.business_id WHERE t.id=? AND ${s.sql}`,id,...s.args).first<Row>();
 if(!row)fail(404,'找不到續約任務');return row;
}
export async function renewalRoute(req:Request,env:Env,a:Actor){
 if(!await renewalEnabled(env,a))fail(403,'續約中心尚未啟用');
 const url=new URL(req.url),p=url.pathname.slice('/api/crm/renewals'.length),op=a.operator_id,job=a.policy!.job,s=businessScope(a);
 if((p===''||p==='/')&&req.method==='GET'){
  const rows=(await stmt(env,`SELECT c.id,c.ends_on,c.starts_on,c.status,c.amount,b.name business_name,c.business_id,
  CASE WHEN EXISTS(SELECT 1 FROM crm_signature_events e JOIN crm_contract_documents d ON d.id=e.document_id AND d.operator_id=e.operator_id AND d.version=e.document_version
  WHERE d.contract_id=c.id AND d.operator_id=c.operator_id AND d.status='approved' AND e.kind='manual_signature') THEN 'recorded' ELSE 'unknown' END signature_state,
  (SELECT coalesce(sum(CASE WHEN l.direction='receipt' THEN l.amount ELSE -l.amount END),0) FROM receivables r JOIN ledger_entries l ON l.operator_id=r.operator_id AND l.receivable_id=r.id
   WHERE r.operator_id=c.operator_id AND r.contract_id=c.id) received,
  (SELECT count(*) FROM crm_renewal_tasks t WHERE t.contract_id=c.id AND t.operator_id=c.operator_id AND t.stage NOT IN ('cancelled','completed','declined')) tasks
  FROM address_contracts c JOIN businesses b ON b.operator_id=c.operator_id AND b.id=c.business_id WHERE ${s.sql}
  ORDER BY c.ends_on,c.id LIMIT 100`,...s.args).all()).results;
  return json({items:rows,private_storage:!!env.CONTRACT_FILES,external_send:false});
 }
 if(p==='/preview'&&req.method==='POST'){if(job!=='owner')fail(403,'限管理員');await body(req,[]);return json(await planRenewals(env,op));}
 if(p==='/generate'&&req.method==='POST'){if(job!=='owner')fail(403,'限管理員');await body(req,[]);return json(await planRenewals(env,op,true));}
 if(p==='/tasks'&&req.method==='GET'){
  const rows=await stmt(env,`SELECT t.*,b.name business_name,c.status contract_status FROM crm_renewal_tasks t JOIN address_contracts c ON c.operator_id=t.operator_id AND c.id=t.contract_id
  JOIN businesses b ON b.operator_id=t.operator_id AND b.id=t.business_id WHERE ${s.sql} ORDER BY t.due_on,t.id LIMIT 100`,...s.args).all();return json({items:rows.results});
 }
 const match=p.match(/^\/([a-zA-Z0-9_-]+)\/(detail|task|quote|quote-update|document|document-decision|signature|notification)(?:\/([a-zA-Z0-9_-]+))?$/);
 if(!match)fail(404,'無續約功能');
 const [,id,action,sub]=match;
 if(action==='notification'&&req.method==='POST'){
  const t=await task(env,a,id),d=await body(req,['operation','version','scheduled_at']);
  if(!['draft','approve','cancel'].includes(String(d.operation)))fail(400,'通知操作錯誤');
  if(['completed','cancelled','declined'].includes(t.stage))fail(409,'任務已結束');
  if(job==='sales'&&t.owner_id!==a.id)fail(403,'限承辦人');
  const prior=await stmt(env,'SELECT * FROM crm_notification_jobs WHERE operator_id=? AND task_id=?',op,id).first<Row>();
  if(d.operation==='draft'){
   if(prior)return json({id:prior.id,idempotent:true});
   const date=text(d.scheduled_at,'提醒時間',40);if(!Number.isFinite(Date.parse(date)))fail(400,'日期不正確');
   const n=uid();await env.DB.batch([stmt(env,"INSERT OR IGNORE INTO crm_notification_jobs(id,operator_id,task_id,state,scheduled_at,created_by,created_at) VALUES(?,?,?,'draft',?,?,?)",n,op,id,new Date(date).toISOString(),a.id,now()),audit(env,a,t.business_id,null,'renewal_notification_preview',{id:n},true)]);
   return json({id:n,external_send:false});
  }
  if(!prior||prior.version!==version(d.version)||prior.state!=='draft')fail(409,'通知狀態已異動');
  if(d.operation==='approve'&&(!['owner','lead'].includes(job)||prior.created_by===a.id))fail(403,'須獨立主管核准');
  const result=await env.DB.batch([stmt(env,"UPDATE crm_notification_jobs SET state=?,approved_by=?,version=version+1 WHERE operator_id=? AND id=? AND version=? AND state='draft'",d.operation==='approve'?'approved':'cancelled',a.id,op,prior.id,prior.version),audit(env,a,t.business_id,null,'renewal_notification_status',{id:prior.id},true)]);
  if(!result[0].meta.changes)fail(409,'通知狀態已異動');return json({ok:true,external_send:false});
 }
 if(action==='task'&&req.method==='POST'){
  const t=await task(env,a,id),d=await body(req,['version','stage','reason','next_action_at','owner_id']);
  const v=version(d.version),stage=text(d.stage,'進度',20);
  if(!['pending','contacted','interested','quoted','signing','payment','deferred','declined'].includes(stage)||['completed','cancelled'].includes(t.stage))fail(409,'無效的續約狀態');
  const next=text(d.next_action_at??'','下次跟進',40,true);if(next&&!Number.isFinite(Date.parse(next)))fail(400,'日期不正確');
  if(job==='sales'&&t.owner_id!==a.id)fail(403,'僅承辦人可變更');
  let owner=t.owner_id;
  if(d.owner_id!==undefined){if(job!=='owner'&&job!=='lead')fail(403,'限主管分派');const target=text(d.owner_id,'員工',100);
   const staff=await stmt(env,`SELECT u.id,g.team_id FROM staff_users u LEFT JOIN crm_current_jobs g ON g.operator_id=u.operator_id AND g.user_id=u.id
    WHERE u.operator_id=? AND u.id=? AND u.active=1 AND (u.role='operator_owner' OR u.role='operator_sales' AND coalesce(g.job,'sales') IN ('sales','lead'))`,op,target).first<Row>();
   if(!staff||job==='lead'&&staff.team_id!==a.policy!.team)fail(403,'無可分派員工');owner=staff.id;
  }
  const result=await env.DB.batch([stmt(env,`UPDATE crm_renewal_tasks SET owner_id=?,stage=?,reason=?,next_action_at=?,version=version+1,updated_at=?
   WHERE id=? AND operator_id=? AND version=?`,owner,stage,text(d.reason??'','原因',300,true),next?new Date(next).toISOString():null,now(),id,op,v),
   audit(env,a,t.business_id,null,'renewal_task_updated',{id,contract_id:t.contract_id},true)]);
  if(!result[0].meta.changes)fail(409,'續約任務已更新');return json({ok:true});
 }
 const c=await contract(env,a,id);
 if(action==='detail'&&req.method==='GET'){
  const [quotes,documents,tasks]=await env.DB.batch([
   stmt(env,`SELECT q.*,v.amount,v.service FROM crm_quotes q JOIN crm_quote_versions v ON v.operator_id=q.operator_id AND v.quote_id=q.id AND v.version=(SELECT max(version) FROM crm_quote_versions WHERE quote_id=q.id) WHERE q.operator_id=? AND q.contract_id=? ORDER BY q.created_at DESC LIMIT 50`,op,id),
   stmt(env,`SELECT d.id,d.kind,d.status,d.version,d.created_by,v.sha256,v.mime,v.size FROM crm_contract_documents d JOIN crm_contract_document_versions v ON v.operator_id=d.operator_id AND v.document_id=d.id AND v.version=d.version WHERE d.operator_id=? AND d.contract_id=? ORDER BY d.created_at DESC LIMIT 50`,op,id),
   stmt(env,`SELECT t.*,(SELECT json_object('id',j.id,'state',j.state,'version',j.version,'scheduled_at',j.scheduled_at) FROM crm_notification_jobs j WHERE j.operator_id=t.operator_id AND j.task_id=t.id) notification FROM crm_renewal_tasks t WHERE t.operator_id=? AND t.contract_id=? ORDER BY t.due_on LIMIT 50`,op,id)
  ]);return json({contract:Object.fromEntries(Object.entries(c).filter(([k])=>!['request_key','request_hash'].includes(k))),quotes:quotes.results,documents:documents.results,tasks:tasks.results,private_storage:!!env.CONTRACT_FILES});
 }
 if(action==='document'&&req.method==='GET'&&sub){
  if(!env.CONTRACT_FILES)fail(503,'私有文件儲存尚未配置');
  const lookup=()=>stmt(env,`SELECT d.status,d.version,v.object_ref,v.sha256,v.size,v.mime FROM crm_contract_documents d JOIN crm_contract_document_versions v ON v.operator_id=d.operator_id AND v.document_id=d.id AND v.version=d.version WHERE d.operator_id=? AND d.contract_id=? AND d.id=? AND d.status='approved'`,op,id,sub).first<Row>();
  const doc=await lookup();if(!doc)fail(404,'文件不存在或尚未核准');
  const object=await env.CONTRACT_FILES.get(doc.object_ref);if(!object)fail(404,'文件不存在');
  const bytes=new Uint8Array(await object.arrayBuffer()),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('');
  await contract(env,a,id);const after=await lookup();if(!after||after.version!==doc.version||bytes.length!==doc.size||hash!==doc.sha256)fail(409,'文件版本或內容雜湊異常');
  return new Response(bytes,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':'attachment','Cache-Control':'no-store'}});
 }
 if(req.method!=='POST')fail(405,'不支援操作');
 if(action==='document'){
  if(!env.CONTRACT_FILES)fail(503,'私有文件儲存尚未配置');
  const d=await body(req,['kind','base64','mime','version'],2900000),kind=text(d.kind,'文件種類',20),mime=text(d.mime,'檔案格式',40);
  if(!['quote','contract','signature_proof'].includes(kind)||!['application/pdf','image/png','image/jpeg'].includes(mime))fail(400,'文件種類或格式不支援');
  const encoded=text(d.base64,'文件',2800000);let bytes:Uint8Array<ArrayBuffer>;try{bytes=Uint8Array.from(atob(encoded),x=>x.charCodeAt(0));}catch{return fail(400,'檔案編碼錯誤');}
  const magic=Array.from(bytes.slice(0,8));
  const valid=mime==='application/pdf'?new TextDecoder().decode(bytes.slice(0,5))==='%PDF-':mime==='image/png'?magic.join(',')==='137,80,78,71,13,10,26,10':magic[0]===255&&magic[1]===216&&magic[2]===255;
  if(!valid||!bytes.length||bytes.length>2*1024*1024)fail(400,'檔案標頭不符或超過 2 MB');
  const doc=sub?await stmt(env,'SELECT * FROM crm_contract_documents WHERE operator_id=? AND contract_id=? AND id=?',op,id,sub).first<Row>():null;
  if(sub&&(!doc||doc.kind!==kind||doc.version!==version(d.version)))fail(409,'文件已異動');
  const documentId=doc?.id||uid(),v=doc?doc.version+1:1,key='contracts/'+op+'/'+documentId+'/'+uid();
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('');
  await env.CONTRACT_FILES.put(key,bytes,{httpMetadata:{contentType:mime}});
  try{
   await contract(env,a,id);
   await env.DB.batch([doc?stmt(env,"UPDATE crm_contract_documents SET version=version+1,status='pending_review' WHERE operator_id=? AND id=? AND version=?",op,documentId,doc.version):
    stmt(env,"INSERT INTO crm_contract_documents(id,operator_id,business_id,contract_id,kind,status,created_by,created_at) VALUES(?,?,?,?,?,'pending_review',?,?)",documentId,op,c.business_id,id,kind,a.id,now()),
    stmt(env,'INSERT INTO crm_contract_document_versions SELECT ?,?,?,?,?,?,?,?,? WHERE changes()>0',op,documentId,v,key,hash,mime,bytes.length,a.id,now()),
    audit(env,a,c.business_id,null,'renewal_document_uploaded',{id:documentId},true)]);
   const stored=await stmt(env,'SELECT 1 FROM crm_contract_document_versions WHERE operator_id=? AND document_id=? AND object_ref=?',op,documentId,key).first();
   if(!stored)fail(409,'文件版本已變更');
  }catch(error){await env.CONTRACT_FILES.delete(key).catch(()=>{});throw error;}
  return json({id:documentId,version:v,status:'pending_review'});
 }
 if((action==='document-decision'||action==='signature')&&sub){
  if(!env.CONTRACT_FILES)fail(503,'私有文件儲存尚未配置');
  if(job!=='owner'&&job!=='lead')fail(403,'限主管核准');
  const d=await body(req,['version','decision','reference','scan_confirmed']),doc=await stmt(env,`SELECT d.*,v.uploader FROM crm_contract_documents d JOIN crm_contract_document_versions v ON v.operator_id=d.operator_id AND v.document_id=d.id AND v.version=d.version WHERE d.operator_id=? AND d.contract_id=? AND d.id=?`,op,id,sub).first<Row>();
  if(!doc||doc.version!==version(d.version))fail(409,'文件已異動');
  const reference=text(d.reference,'核查依據',300);
  if(action==='signature'){
   if(doc.kind!=='signature_proof'||doc.status!=='approved')fail(409,'須先核准人工簽署證明');
   if(await stmt(env,"SELECT 1 FROM crm_signature_events WHERE operator_id=? AND document_id=? AND document_version=? AND kind='manual_signature'",op,sub,doc.version).first())return json({ok:true,idempotent:true});
   await env.DB.batch([stmt(env,"INSERT INTO crm_signature_events VALUES(?,?,?,?,?,'manual_signature',?,?)",uid(),op,sub,doc.version,a.id,reference,now()),audit(env,a,c.business_id,null,'renewal_manual_signature',{id:sub})]);
  }else{
   if(doc.status!=='pending_review'||doc.uploader===a.id||!['approve','reject'].includes(String(d.decision))||d.decision==='approve'&&d.scan_confirmed!==true)fail(403,'需獨立核准及人工確認文件安全檢查');
   const result=await env.DB.batch([stmt(env,'UPDATE crm_contract_documents SET status=? WHERE operator_id=? AND id=? AND version=? AND status=\'pending_review\'',d.decision==='approve'?'approved':'rejected',op,sub,doc.version),
    stmt(env,'INSERT INTO crm_signature_events SELECT ?,?,?,?,?,?,?,? WHERE changes()>0',uid(),op,sub,doc.version,a.id,d.decision,reference,now()),audit(env,a,c.business_id,null,'renewal_document_review',{id:sub},true)]);
   if(!result[0].meta.changes)fail(409,'文件狀態已更新');
  }
  return json({ok:true});
 }
 if(action==='quote'){
  const d=await body(req,['request_key','amount','service']),key=text(d.request_key,'請求識別碼',100),fingerprint=await digest(JSON.stringify([id,d]));
  const old=await stmt(env,'SELECT * FROM crm_renewal_receipts WHERE operator_id=? AND actor_id=? AND request_key=?',op,a.id,key).first<Row>();
  if(old){if(old.fingerprint!==fingerprint)fail(409,'識別碼已使用');return json({id:old.result_id,idempotent:true});}
  const amount=d.amount;if(typeof amount!=='number'||!Number.isSafeInteger(amount)||amount<0||amount>1000000000)fail(400,'金額不正確');
  const q=uid();await env.DB.batch([
   stmt(env,'INSERT INTO crm_renewal_receipts VALUES(?,?,?,?,?)',op,a.id,key,fingerprint,q),
   stmt(env,"INSERT INTO crm_quotes(id,operator_id,business_id,contract_id,created_by,status,created_at) VALUES(?,?,?,?,?,'draft',?)",q,op,c.business_id,id,a.id,now()),
   stmt(env,'INSERT INTO crm_quote_versions VALUES(?,?,1,?,?,?,?)',op,q,amount,text(d.service,'服務',500),a.id,now()),
   audit(env,a,c.business_id,null,'renewal_quote_created',{id:q,contract_id:id})]);return json({id:q});
 }
 if(action==='quote-update'&&sub){
  const d=await body(req,['version','status','amount','service']);
  const q=await stmt(env,'SELECT * FROM crm_quotes WHERE operator_id=? AND contract_id=? AND id=?',op,id,sub).first<Row>();
  if(!q||q.version!==version(d.version))fail(409,'報價已異動');
  const transitions:Row={draft:['submitted','cancelled'],submitted:['approved','draft','cancelled'],approved:['confirmed','cancelled'],confirmed:[],cancelled:[]};
  const state=text(d.status,'狀態',20);
  if(state==='approved'&&(job!=='owner'&&job!=='lead'||q.created_by===a.id))fail(403,'報價須主管核准且不得自審');
  if(state==='draft'&&q.status==='draft'){
   const amount=d.amount;if(typeof amount!=='number'||!Number.isSafeInteger(amount)||amount<0||amount>1000000000)fail(400,'金額不正確');
   await env.DB.batch([stmt(env,"UPDATE crm_quotes SET version=version+1 WHERE operator_id=? AND id=? AND version=? AND status='draft'",op,sub,q.version),
    stmt(env,'INSERT INTO crm_quote_versions SELECT ?,?,?,?,?,?,? WHERE changes()>0',op,sub,q.version+1,amount,text(d.service,'服務',500),a.id,now()),
    audit(env,a,c.business_id,null,'renewal_quote_updated',{id:sub},true)]);
  }else{
   if(!transitions[q.status].includes(state))fail(409,'報價狀態無法變更');
   const result=await env.DB.batch([stmt(env,'UPDATE crm_quotes SET status=?,version=version+1 WHERE operator_id=? AND id=? AND version=?',state,op,sub,q.version),
    audit(env,a,c.business_id,null,'renewal_quote_status',{id:sub},true)]);if(!result[0].meta.changes)fail(409,'報價已更新');
  }
  return json({ok:true});
 }
 fail(404,'無此操作');
}
