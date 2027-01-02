import {officialProfiles} from './official-profile.js';
import {serviceRoles,serviceHistory,serviceReview} from './crm-service-roles.js';
import {profile,personScope,forbid,teamScope} from './crm-policy.js';
import type {Actor,Env} from './types.js';
import {stmt,uid,now,fail,digest,audit} from './shared.js';
import {json,body,text,version,role,businessScope,requireModule} from './workspace-common.js';
import {canManageStaff} from './employee.js';
import {purchases,saleDate,interactions,leadList} from './customer-journey.js';
import {incomingCount} from './panel-line.js';
import {listPage} from './paging.js';
import {processInbox} from './line.js';
import {linePipeline} from './line-pipeline.js';
type Row=Record<string,any>;
export function scope(a:Actor){
 if(a.policy)return personScope(a);
 role(a,['operator_owner','operator_sales','operator_service']);
 if(a.role==='operator_owner')return {sql:'p.operator_id=?',args:[a.operator_id]};
 const b=businessScope(a);
 return {sql:`p.operator_id=? AND ((p.business_id IS NOT NULL AND EXISTS(SELECT 1 FROM businesses b WHERE b.id=p.business_id AND ${b.sql}))${a.role==='operator_sales'?' OR (p.business_id IS NULL AND p.assigned_id=?)':''})`,args:[a.operator_id,...b.args,...(a.role==='operator_sales'?[a.id]:[])]};
}
async function person(env:Env,a:Actor,id:string){const s=scope(a);const p=await stmt(env,'SELECT p.*,(SELECT name FROM staff_users WHERE operator_id=p.operator_id AND id=p.assigned_id) assigned_name FROM crm_people p WHERE p.id=? AND '+s.sql,id,...s.args).first<Row>();if(!p)fail(404,'找不到可存取的會員');return p!;}
function projection(p:Row){return {...p,tags:JSON.parse(p.tags||'[]')};}
async function detail(env:Env,a:Actor,p:Row){
 if(a.policy){
  const p1=profile(p,a);
  const cs=teamScope(a,'o.owner_id');
  const cases=p.business_id&&['sales','lead','owner'].includes(a.policy.job)?(await stmt(env,
   'SELECT o.id,o.title,o.owner_id,o.stage,o.followup_at,o.next_action,o.payment_status,o.updated_at,u.name owner_name FROM opportunities o JOIN staff_users u ON u.operator_id=o.operator_id AND u.id=o.owner_id WHERE o.operator_id=? AND o.business_id=?'+(a.role==='operator_owner'?'':' AND '+cs.sql)+' ORDER BY o.updated_at DESC LIMIT 50',
   a.operator_id,p.business_id,...(a.role==='operator_owner'?[]:cs.args)).all()).results:[];
  return {...p1,links:[],panelUIDs:[],events:[],purchases:[],cases,note:'',identity_note:'聯絡資料已遮罩。請至「職務與歸屬」按用途查閱或申請交接。'};
 }
 const links=(await stmt(env,`SELECT l.line_contact_id,c.connection_id,n.name AS oa_name,n.provider_id,n.channel_id,c.conversation_id,
  (SELECT MAX(e.event_at) FROM line_events e WHERE e.connection_id=c.connection_id AND e.user_id=c.user_id) AS last_event_at
  FROM crm_line_links l JOIN line_contacts c ON c.id=l.line_contact_id AND c.operator_id=l.operator_id
  JOIN line_connections n ON n.id=c.connection_id AND n.operator_id=c.operator_id WHERE l.operator_id=? AND l.person_id=?`,a.operator_id,p.id).all()).results;
 const caseWhere=a.role==='operator_sales'?' AND o.owner_id=?':'';
 const cases=p.business_id?(await stmt(env,`SELECT o.id,o.title,o.stage,o.owner_id,o.followup_at,o.next_action,o.payment_status,o.updated_at,u.name AS owner_name,
  CASE WHEN o.stage='won' THEN ${saleDate} END won_at${a.role==='operator_service'?'':',o.amount'}
  FROM opportunities o JOIN staff_users u ON u.id=o.owner_id WHERE o.operator_id=? AND o.business_id=?${caseWhere} ORDER BY o.updated_at DESC`,a.operator_id,p.business_id,...(a.role==='operator_sales'?[a.id]:[])).all()).results:[];
 const admin=p.status==='active'&&await canManageStaff(env,a);
 const events=(await stmt(env,`SELECT ev.id,ev.action,ev.created_at,u.name AS actor_name,
  CASE WHEN ev.action='crm_followup' AND json_extract(ev.detail,'$.person_id')=? THEN json_extract(ev.detail,'$.note') END followup FROM activity_events ev JOIN staff_users u ON u.id=ev.actor_id
  WHERE ev.operator_id=? AND (json_extract(ev.detail,'$.person_id')=?${p.business_id?' OR (ev.business_id=? AND ev.action<>\'crm_followup\' AND (ev.opportunity_id IS NULL OR ev.opportunity_id IN(SELECT id FROM opportunities WHERE operator_id=?'+(a.role==='operator_sales'?' AND owner_id=?':'')+')))':''}) ORDER BY ev.created_at DESC,ev.id DESC LIMIT 50`,admin?p.id:null,a.operator_id,p.id,...(p.business_id?[p.business_id,a.operator_id,...(a.role==='operator_sales'?[a.id]:[])]:[])).all()).results;
 const panelUIDs=(await stmt(env,`SELECT customer.line_uid${admin?','+incomingCount:''} FROM (
  SELECT i.line_uid,l.person_id pid FROM crm_panel_uids i JOIN panel_links l USING(operator_id,room_key)
  WHERE l.operator_id=? AND l.person_id=?) customer`,a.operator_id,p.id).all()).results;
 const bought=await purchases(env,a,p.business_id);
 if(admin)for(const item of panelUIDs)item.activity=await interactions(env,a,p.id,await digest('U49da51a4939ff030504d002cd688dd0b|'+item.line_uid));
 return {...projection(p),purchases:bought,panelUIDs,links,cases,events,identity_note:'LINE 身分以 OA／Provider 為範圍；不依姓名、電話或 Email 自動合併。'};
}
export async function crmRoute(req:Request,env:Env,a:Actor):Promise<Response|null>{
 const url=new URL(req.url),path=url.pathname;if(!path.startsWith('/api/crm'))return null;
 await requireModule(env,a,'crm');scope(a);
 if(path==='/api/crm/service-review'&&req.method==='GET'){
  if(a.role!=='operator_owner'||(a.policy&&a.policy.job!=='owner'))forbid();
  return json(await serviceReview(env,a.operator_id));
 }
 if(path==='/api/crm/line-pipeline'&&req.method==='GET')return linePipeline(env,a,url);
 if(req.method==='POST'&&(path==='/api/crm/assistant/search'||path==='/api/crm/assistant/open')){
  const search=path.endsWith('/search');
  const d=await body(req,[search?'q':'id','actor','operator']);
  if(d.actor!==a.id||d.operator!==a.operator_id)fail(403,'登入身分已變更');
  if(!search){
   const p=await person(env,a,text(d.id,'會員',100));
   if(p.status!=='active')fail(404,'會員已封存');
   env.auditTrail?.person(p.id);
   await audit(env,a,null,null,'assistant_open',{person_id:p.id}).run();
   return json({id:p.id});
  }
  const q=text(d.q,'關鍵字',80);
  await env.auditTrail?.search([['q',q]]);
  if(q.length<2)fail(400,'請輸入至少兩個字');
  const s=scope(a);
  if(a.policy){
   const rows=(await stmt(env,"SELECT p.id,p.name,p.company_name AS company,'' AS tail FROM crm_people p WHERE "+s.sql+" AND (p.assigned_id IS NOT NULL OR p.business_id IS NOT NULL OR ?=1) AND p.status='active' AND (instr(p.name,?) OR instr(p.company_name,?)) LIMIT 9",...s.args,a.policy.job==='lead'?0:1,q,q).all()).results;
   await audit(env,a,null,null,'assistant_search',{count:rows.length}).run();
   return json({items:rows.slice(0,8),more:rows.length>8});
  }
  const rows=(await stmt(env,"SELECT p.id,p.name,p.company_name AS company,CASE WHEN length(p.phone)>=7 THEN substr(p.phone,-3) ELSE '' END AS tail,u.name AS assigned FROM crm_people p LEFT JOIN staff_users u ON u.id=p.assigned_id AND u.operator_id=p.operator_id WHERE "+s.sql+" AND p.status='active' AND (instr(lower(p.name),lower(?))>0 OR instr(lower(p.company_name),lower(?))>0 OR instr(p.phone,?)>0) ORDER BY p.updated_at DESC,p.id LIMIT 9",...s.args,q,q,q).all()).results;
  const items=rows.slice(0,8);
  await audit(env,a,null,null,'assistant_search',{count:items.length,member_ids:items.map(p=>p.id)}).run();
  return json({items,more:rows.length>8});
 }
 if(path==='/api/crm/intake'&&req.method==='GET'){
  if(!await canManageStaff(env,a))fail(403,'僅總管理員可檢視 LINE 新客統計');
  const start=Number(url.searchParams.get('offset')||0);
  if(!Number.isSafeInteger(start)||start<0||start>10000000)fail(400,'頁碼錯誤');
  return leadList(env,a,url.searchParams.get('filter')||'all',start);
 }
 if(path==='/api/crm/people'&&req.method==='GET'){
  const s=scope(a),q=(url.searchParams.get('q')||'').slice(0,100),tag=(url.searchParams.get('tag')||'').slice(0,40),status=url.searchParams.get('status')||'active';
  if(!['active','archived','all'].includes(status))fail(400,'會員狀態格式不正確');
  if(a.policy){
   const result=await listPage(env,url,{select:'p.*,u.name assigned_name',from:'crm_people p LEFT JOIN staff_users u ON p.operator_id=u.operator_id AND u.id=p.assigned_id',
    where:s.sql+' AND (instr(p.name,?) OR instr(p.company_name,?))'+(status==='all'?'':' AND p.status=?')+(tag?" AND EXISTS(SELECT 1 FROM json_each(p.tags) t WHERE t.value=?)":''),
    args:[...s.args,q,q,...(status==='all'?[]:[status]),...(tag?[tag]:[])],time:'p.updated_at',id:'p.id',timeKey:'updated_at'});
   return json({...result,items:await serviceRoles(env,a.operator_id,result.items.map(p=>profile(p,a)))});
  }
  const where=s.sql+" AND (p.name LIKE ? OR p.company_name LIKE ? OR p.phone LIKE ? OR EXISTS(SELECT 1 FROM panel_links pl JOIN crm_panel_uids i ON pl.operator_id=i.operator_id AND pl.room_key=i.room_key WHERE pl.operator_id=p.operator_id AND pl.person_id=p.id AND i.line_uid=?))"+(status==='all'?'':' AND p.status=?')+(tag?" AND EXISTS(SELECT 1 FROM json_each(p.tags) t WHERE t.value=?)":'');
  const result=await listPage(env,url,{select:`p.*,b.is_tenant,b.name AS business_name,u.name AS assigned_name,(SELECT COUNT(*) FROM crm_line_links l WHERE l.operator_id=p.operator_id AND l.person_id=p.id) AS line_count`,from:'crm_people p LEFT JOIN businesses b ON b.id=p.business_id AND b.operator_id=p.operator_id LEFT JOIN staff_users u ON u.id=p.assigned_id',where,args:[...s.args,'%'+q+'%','%'+q+'%','%'+q+'%',q.trim(),...(status==='all'?[]:[status]),...(tag?[tag]:[])],time:'p.updated_at',id:'p.id',timeKey:'updated_at'});
  return json({...result,items:await serviceRoles(env,a.operator_id,result.items.map(projection))});
 }
 if(path==='/api/crm/people'&&req.method==='POST'){
  role(a,['operator_owner','operator_sales']);const d=await body(req,['name','company_name','phone','email','note']);
  const name=text(d.name,'姓名',100),company=text(d.company_name??'','公司名稱',150,true),phone=text(d.phone??'','電話',50,true),email=text(d.email??'','Email',200,true),note=text(d.note??'','備註',1000,true),id=uid(),at=now();
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'Email 格式不正確');
  await env.DB.batch([stmt(env,"INSERT INTO crm_people(id,operator_id,assigned_id,name,company_name,phone,email,note,source,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'manual_crm',?,?)",id,a.operator_id,a.id,name,company,phone,email,note,at,at),audit(env,a,null,null,'crm_person_created',{person_id:id,source:'manual_crm'})]);
  return json({id},201);
 }
 const match=path.match(/^\/api\/crm\/people\/([^/]+)(?:\/(case|assign))?$/);if(!match)fail(404,'找不到此 CRM 操作');
 const p=await person(env,a,match[1]),action=match[2];
 if(req.method==='GET'&&!action){
  const record=await detail(env,a,p);
  return json({...(await serviceRoles(env,a.operator_id,[record]))[0],service_history:await serviceHistory(env,a.operator_id,p.id),official_profiles:await canManageStaff(env,a)?await officialProfiles(env,a.operator_id,p.id):undefined});
 }
 if(a.policy&&req.method==='PATCH'&&action==='assign')forbid();
 if(a.policy&&req.method==='PATCH'&&!action){
  if(a.policy.job==='lead'&&!p.assigned_id&&!p.business_id)forbid();
  const service=a.policy.job==='service';
  const d=await body(req,service?['version','note']:['version','tags','note']);
  if(d.note===undefined&&d.tags===undefined)fail(400,'請提供服務備註或標籤');
  if(d.tags!==undefined&&(!Array.isArray(d.tags)||d.tags.length>12||d.tags.some(v=>typeof v!=='string'||!v.trim()||v.length>40)))fail(400,'無效標籤');
  const nextNote=d.note===undefined?p.note:[p.note,text(d.note,'備註',1000)].filter(Boolean).join('\n');
  if(d.note!==undefined&&nextNote.length>2000)fail(400,'累積備註已達上限，請保留原紀錄');
  env.auditTrail?.profile(p,{note:nextNote,tags:d.tags===undefined?p.tags:JSON.stringify([...new Set(d.tags as string[])])});
  const s=scope(a),r=await env.DB.batch([
   stmt(env,`UPDATE crm_people AS p SET note=?,tags=?,updated_at=?,version=version+1 WHERE p.id=? AND p.version=? AND p.status='active' AND ${s.sql}`,
    nextNote,d.tags===undefined?p.tags:JSON.stringify([...new Set(d.tags as string[])]),now(),p.id,version(d.version),...s.args),
   audit(env,a,null,null,'crm_profile_updated',{person_id:p.id,fields:Object.keys(d).filter(v=>v!=='version')},true)]);
  if(!r[0].meta.changes)fail(409,'資料已異動');
  return json({ok:true});
 }
 if(req.method==='PATCH'&&!action){
  const d=await body(req,['name','company_name','phone','email','note','tags','status','version']);
  const v=version(d.version),name=text(d.name,'姓名',100),company=text(d.company_name,'公司名稱',150,true),phone=text(d.phone,'電話',50,true),email=text(d.email,'Email',200,true),note=text(d.note,'備註',1000,true);
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'Email 格式不正確');
  if(!Array.isArray(d.tags)||d.tags.length>12||d.tags.some(t=>typeof t!=='string'||!t.trim()||t.length>40))fail(400,'最多 12 個標籤，每個不超過 40 字');
  const tags=JSON.stringify([...new Set(d.tags.map(t=>(t as string).trim()))]);if(!['active','archived'].includes(String(d.status)))fail(400,'會員狀態格式不正確');
  env.auditTrail?.profile(p,{name,company_name:company,phone,email,note,tags,status:d.status});
  const r=await env.DB.batch([
   stmt(env,'UPDATE crm_people SET name=?,company_name=?,phone=?,email=?,note=?,tags=?,status=?,version=version+1,updated_at=? WHERE operator_id=? AND id=? AND version=?',name,company,phone,email,note,tags,d.status,now(),a.operator_id,p.id,v),
   audit(env,a,p.business_id,null,'crm_profile_updated',{person_id:p.id,fields:['name','company_name','phone','email','note','tags','status']},true),
   stmt(env,'UPDATE contacts SET name=?,phone=?,email=? WHERE operator_id=? AND id=? AND changes()>0 AND EXISTS(SELECT 1 FROM crm_people WHERE operator_id=? AND id=? AND version=?)',name,phone,email,a.operator_id,p.contact_id,a.operator_id,p.id,v+1)
  ]);
  if(!r[0].meta.changes)fail(409,'會員已更新，請重新整理');return json({ok:true});
 }
 if(req.method==='PATCH'&&action==='assign'){
  role(a,['operator_owner']);if(p.business_id)fail(409,'已連結企業，請從成交案件或租戶管理指派承辦');
  const d=await body(req,['assigned_id','version']),id=text(d.assigned_id,'承辦人',100);
  if(!await stmt(env,"SELECT id FROM staff_users WHERE operator_id=? AND id=? AND active=1 AND role IN('operator_owner','operator_sales')",a.operator_id,id).first())fail(400,'承辦人不屬於本業者或已停權');
  const r=await env.DB.batch([stmt(env,'UPDATE crm_people SET assigned_id=?,version=version+1,updated_at=? WHERE operator_id=? AND id=? AND version=?',id,now(),a.operator_id,p.id,version(d.version)),audit(env,a,null,null,'crm_assignment_changed',{person_id:p.id,assigned_id:id},true)]);
  if(!r[0].meta.changes)fail(409,'會員已更新');return json({ok:true});
 }
 if(req.method==='POST'&&action==='case'){
  role(a,['operator_owner','operator_sales']);if(p.status!=='active')fail(409,'封存會員不能建立案件');
  const d=await body(req,['title','company_name','owner_id','amount','next_action','followup_at','version','request_key']);
  const v=version(d.version),title=text(d.title,'案件名稱',150),company=text(d.company_name,'企業名稱',150),key=text(d.request_key,'請求識別',100),next=text(d.next_action??'','下一步',500,true),follow=text(d.followup_at??'','跟進日期',40,true);
  if(follow&&!Number.isFinite(Date.parse(follow)))fail(400,'跟進日期不正確');
  if(!Number.isSafeInteger(d.amount)||Number(d.amount)<0||Number(d.amount)>1000000000)fail(400,'金額格式不正確');
  const owner=a.role==='operator_owner'?text(d.owner_id,'承辦人',100):a.id;
  if(a.role==='operator_sales'&&d.owner_id!==a.id)fail(403,'業務只能建立自己的案件');
  if(!await stmt(env,"SELECT id FROM staff_users WHERE operator_id=? AND id=? AND active=1 AND role IN('operator_owner','operator_sales')",a.operator_id,owner).first())fail(400,'案件負責人不可用');
  if(a.policy&&((p.assigned_id&&owner!==p.assigned_id)||(!p.assigned_id&&!p.business_id)||
   (a.role==='operator_sales'&&p.business_id&&!await stmt(env,'SELECT 1 FROM opportunities WHERE operator_id=? AND business_id=? AND owner_id=?',a.operator_id,p.business_id,a.id).first())||
   await stmt(env,"SELECT 1 FROM crm_current_jobs WHERE operator_id=? AND user_id=? AND job IN ('desk','suspended')",a.operator_id,owner).first()))forbid();
  const hash=await digest(JSON.stringify({title,company,owner,amount:d.amount,next,follow}));
  const existing=await stmt(env,'SELECT * FROM crm_case_requests WHERE operator_id=? AND person_id=? AND request_key=?',a.operator_id,p.id,key).first<Row>();
  if(existing){if(existing.request_hash!==hash)fail(409,'此請求識別已用於不同內容');return json({id:existing.opportunity_id,business_id:existing.business_id,idempotent:true});}
  const bid=p.business_id||uid(),oid=uid(),cid=p.contact_id||uid(),convId=uid(),at=now();
  const unbound=(await stmt(env,'SELECT c.id,c.connection_id,c.user_id FROM crm_line_links l JOIN line_contacts c ON c.id=l.line_contact_id AND c.operator_id=l.operator_id WHERE l.operator_id=? AND l.person_id=? AND c.conversation_id IS NULL',a.operator_id,p.id).all<Row>()).results;
  const guard='EXISTS(SELECT 1 FROM crm_case_requests WHERE operator_id=? AND person_id=? AND request_key=? AND opportunity_id=?)',args=[a.operator_id,p.id,key,oid];
  const commands=[stmt(env,'INSERT OR IGNORE INTO crm_case_requests(operator_id,person_id,request_key,request_hash,opportunity_id,business_id,created_at) SELECT ?,?,?,?,?,?,? FROM crm_people WHERE operator_id=? AND id=? AND version=? AND status=\'active\'',a.operator_id,p.id,key,hash,oid,bid,at,a.operator_id,p.id,v)];
  if(!p.business_id)commands.push(stmt(env,'INSERT INTO businesses(id,operator_id,name,created_at) SELECT ?,?,?,? WHERE '+guard,bid,a.operator_id,company,at,...args));
  if(!p.contact_id){commands.push(stmt(env,'INSERT INTO contacts(id,operator_id,business_id,name,phone,email) SELECT ?,?,?,?,?,? WHERE '+guard,cid,a.operator_id,bid,p.name,p.phone,p.email,...args));commands.push(stmt(env,'DELETE FROM crm_people WHERE id=? AND operator_id=? AND '+guard,'crm-contact-'+cid,a.operator_id,...args));}
  commands.push(stmt(env,"INSERT INTO opportunities(id,operator_id,business_id,title,owner_id,source,amount,next_action,followup_at,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE "+guard,oid,a.operator_id,bid,title,owner,p.source==='line_webhook'?'LINE OA 來客':'CRM 會員',d.amount,next,follow,at,at,...args),
   stmt(env,'INSERT INTO conversations(id,operator_id,business_id,opportunity_id,created_at) SELECT ?,?,?,?,? WHERE '+guard,convId,a.operator_id,bid,oid,at,...args),
   stmt(env,'UPDATE crm_people SET business_id=?,contact_id=?,company_name=?,version=version+1,updated_at=? WHERE operator_id=? AND id=? AND version=? AND '+guard,bid,cid,company,at,a.operator_id,p.id,v,...args),
   audit(env,a,bid,oid,'crm_case_created',{person_id:p.id,source:p.source},true));
  if(unbound.length===1){const l=unbound[0];commands.push(
   stmt(env,'UPDATE line_contacts SET conversation_id=? WHERE operator_id=? AND id=? AND conversation_id IS NULL AND '+guard,convId,a.operator_id,l.id,...args),
   audit(env,a,bid,oid,'line_contact_linked',{contact_id:l.id,person_id:p.id,source:'crm_case'},true),
   stmt(env,"UPDATE line_events SET state='pending' WHERE operator_id=? AND connection_id=? AND user_id=? AND state='unmatched' AND EXISTS(SELECT 1 FROM line_contacts WHERE operator_id=? AND id=? AND conversation_id=?)",a.operator_id,l.connection_id,l.user_id,a.operator_id,l.id,convId));}
  const r=await env.DB.batch(commands);if(!r[0].meta.changes){
   const raced=await stmt(env,'SELECT opportunity_id,business_id,request_hash FROM crm_case_requests WHERE operator_id=? AND person_id=? AND request_key=?',a.operator_id,p.id,key).first<Row>();
   if(raced?.request_hash===hash)return json({id:raced.opportunity_id,business_id:raced.business_id,idempotent:true});
   fail(409,'會員已更新，請重新整理');
  }
  if(unbound.length===1)await processInbox(env,a.operator_id);
  return json({id:oid,business_id:bid,idempotent:false},201);
 }
 return fail(404,'找不到此 CRM 操作');
}
