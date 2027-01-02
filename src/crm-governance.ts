import type {Actor,Env,Statement} from './types.js';
import {audit,stmt,now,digest,uid,fail,HttpError} from './shared.js';
import {requireModule,body,text,version,json} from './workspace-common.js';
import {canManageStaff,employeeEnabled,stepUp} from './employee.js';
import {jobs,pool,personScope,profile,teamScope,unavailable,forbid} from './crm-policy.js';
import {listPage} from './paging.js';
type Row=Record<string,any>;
const resources={
 customers:{col:'person_id',table:'crm_people',field:'assigned_id',title:'name'},
 cases:{col:'opportunity_id',table:'opportunities',field:'owner_id',title:'title'},
 tenants:{col:'tenant_id',table:'businesses',field:'service_owner_id',title:'name'}
};
type Kind=keyof typeof resources;
function kindOf(value:unknown):Kind{
 if(typeof value!=='string'||!Object.hasOwn(resources,value))fail(400,'資源類別錯誤');
 return value as Kind;
}
function key(v:unknown){
 const id=text(v,'識別碼',100);
 if(!/^[a-zA-Z0-9_-]+$/.test(id))fail(400,'識別碼格式不符');
 return id;
}
const serviceVersion="1+(SELECT COUNT(*) FROM crm_customer_assignments h WHERE h.operator_id=b.operator_id AND h.tenant_id=b.id)";
const memberSql=`SELECT u.id,u.name,u.role,u.active,g.team_id,coalesce(g.revision,0) revision,
 CASE u.role WHEN 'operator_sales' THEN coalesce(g.job,'sales') WHEN 'operator_owner' THEN 'owner'
 WHEN 'operator_service' THEN 'service' WHEN 'operator_finance' THEN 'finance' END job
 FROM staff_users u LEFT JOIN crm_current_jobs g ON g.operator_id=u.operator_id AND g.user_id=u.id
 WHERE u.operator_id=? AND u.role IN ('operator_sales','operator_service','operator_finance','operator_owner')`;
async function member(env:Env,op:string,id:string){
 return await stmt(env,memberSql+' AND u.id=?',op,id).first<Row>()??unavailable();
}
async function management(env:Env,a:Actor){
 if(a.policy?.job!=='owner'||(employeeEnabled(env)&&!await canManageStaff(env,a)))forbid();
}
async function customer(env:Env,a:Actor,id:string){
 const s=personScope(a);
 return await stmt(env,'SELECT p.* FROM crm_people p WHERE p.id=? AND '+s.sql,id,...s.args).first<Row>()??unavailable();
}
async function resource(env:Env,a:Actor,k:Kind,id:string):Promise<Row>{
 const j=a.policy!.job,op=a.operator_id;
 if(k==='customers'){
  const p=await customer(env,a,id);
  return {id,owner:p.assigned_id,version:p.version,active:p.status==='active',linked:!!(p.contact_id||p.business_id)};
 }
 if(k==='tenants'){
  if(j!=='service'&&j!=='owner')forbid();
  return await stmt(env,`SELECT b.id,b.service_owner_id owner,${serviceVersion} version FROM businesses b WHERE b.operator_id=? AND b.id=? AND b.is_tenant=1`+(j==='owner'?'':' AND b.service_owner_id=?'),op,id,...(j==='owner'?[]:[a.id])).first<Row>()??unavailable();
 }
 if(!['owner','lead','sales'].includes(j))forbid();
 const cs=teamScope(a,'o.owner_id');
 return await stmt(env,'SELECT o.id,o.owner_id owner,o.version FROM opportunities o WHERE o.operator_id=? AND o.id=?'+(j==='owner'?'':' AND '+cs.sql),op,id,...(j==='owner'?[]:cs.args)).first<Row>()??unavailable();
}
async function target(env:Env,a:Actor,k:Kind,to:string){
 const u=await member(env,a.operator_id,to);
 if(!u.active||!(k==='tenants'?['service','owner']:['sales','owner']).includes(u.job))unavailable();
 if(a.policy!.job==='lead'&&u.team_id!==a.policy!.team)unavailable();
}
// A failed CAS inserts a null key and aborts the D1 batch, including the receipt.
function mustChange(env:Env){
 return stmt(env,"INSERT INTO crm_v2_receipts SELECT NULL,'','','','','','' WHERE changes()<>1");
}
const fingerprint=(path:string,d:Row)=>digest(JSON.stringify([path,Object.entries(d).filter(([k])=>k!=='current').sort()]));
async function commit(env:Env,a:Actor,path:string,d:Row,resourceId:string,action:string,commands:Statement[],detail:Row={}){
 const op=a.operator_id;
  if(!['crm_transfer_requested','crm_contact_reveal','crm_emergency_reveal'].includes(action))env.auditTrail?.version(d.version);
 try{
  await env.DB.batch([
   stmt(env,`INSERT INTO crm_v2_receipts SELECT ?,?,?,?,?,?,? WHERE EXISTS(
    SELECT 1 FROM crm_v2_settings s JOIN staff_users u ON u.operator_id=s.operator_id AND u.id=? AND u.active=1 AND u.role=?
    JOIN workspace_modules w ON w.operator_id=s.operator_id AND w.module='crm' AND w.enabled=1
    WHERE s.operator_id=? AND s.enabled=1 AND s.revision=?)`,
    op,a.id,key(d.request_key),action,await fingerprint(path,d),resourceId,now(),a.id,a.role,op,a.policy!.revision),
   mustChange(env),...commands,audit(env,a,null,null,action,{resource_id:resourceId,...detail})
  ]);
 }catch(e){
  if(/UNIQUE constraint failed|NOT NULL constraint failed: crm_v2_receipts/.test(String(e)))fail(409,'資料已異動或已有待核准申請，請重新整理');
  throw e;
 }
 return json({ok:true,id:resourceId});
}
async function input(req:Request,env:Env,a:Actor,path:string,fields:string[]){
 const d:Row=await body(req,[...fields,'request_key']);
 const r=await stmt(env,'SELECT fingerprint,resource_id FROM crm_v2_receipts WHERE operator_id=? AND actor_id=? AND request_key=?',a.operator_id,a.id,key(d.request_key)).first<Row>();
 if(r){
  if(r.fingerprint!==await fingerprint(path,d))fail(409,'識別碼已用於其他操作');
  return {d,replay:json({ok:true,id:r.resource_id,idempotent:true})};
 }
 return {d,replay:null};
}
export function reassign(env:Env,a:Actor,k:Kind,id:string,prev:string|null,to:string,v:number,reason:string,guard="1"){
 const {field,table,col}=resources[k],op=a.operator_id,at=now();
 const check=k==='tenants'?'is_tenant=1 AND '+serviceVersion+'=?':'version=?'+(k==='customers'?" AND status='active'":'');
 return [
  stmt(env,`UPDATE ${table} AS b SET ${field}=?${k==='tenants'?'':',version=version+1,updated_at=?'} WHERE operator_id=? AND id=? AND ${field} IS ? AND ${check} AND (${guard})`,to,...(k==='tenants'?[]:[at]),op,id,prev,v),
  mustChange(env),
  stmt(env,`UPDATE crm_customer_assignments SET ended_at=? WHERE operator_id=? AND ${col}=? AND ended_at IS NULL`,at,op,id),
  stmt(env,`INSERT INTO crm_customer_assignments(operator_id,id,${col},previous_id,owner_id,reason,actor_id,started_at,version) VALUES(?,?,?,?,?,?,?,?,?)`,op,uid(),id,prev,to,reason,a.id,at,v+1)
 ];
}
const kindFor=(r:Row):Kind=>r.person_id?'customers':r.tenant_id?'tenants':'cases';
function mayDecide(a:Actor,r:Row){
 return a.id!==r.requested_by&&a.id!==r.owner_id&&a.id!==r.previous_id&&['lead','owner'].includes(a.policy!.job);
}
function accessibleRequests(a:Actor){
 const j=a.policy!.job;
 if(j==='owner')return {sql:'1',args:[]};
 if(j!=='lead')return {sql:'r.requested_by=?',args:[a.id]};
 const from=teamScope(a,'r.previous_id'),to=teamScope(a,'r.owner_id');
 return {sql:'(r.requested_by=? OR ('+from.sql+' AND '+to.sql+'))',args:[a.id,...from.args,...to.args]};
}
async function serve(req:Request,env:Env,a:Actor,path:string){
 const op=a.operator_id,{job,team}=a.policy!,method=req.method,url=new URL(req.url),get=method==='GET';
 const inputFor=(fields:string[])=>input(req,env,a,path,fields);
 const admin=job==='owner',desk=job==='desk',lead=job==='lead';
 url.searchParams.forEach((_,k)=>{if(!get||!['limit','cursor','q','person'].includes(k)||url.searchParams.getAll(k).length!==1)fail(400,'查詢條件錯誤');});
 if(path==='roles'&&get)return json({job,team,jobs,reminder_days:a.policy!.days,manage:admin&&(!employeeEnabled(env)||await canManageStaff(env,a))});
 if(path==='teams'&&get){
  const teams=admin?(await stmt(env,'SELECT id,name FROM crm_teams WHERE operator_id=? ORDER BY name',op).all()).results:[];
  const staff=(await stmt(env,memberSql+' ORDER BY u.name',op).all<Row>()).results;
  return json({teams,staff:staff.filter(r=>admin||r.id===a.id||r.active&&
    (job==='service'?r.job==='service':job!=='finance'&&r.job==='sales'&&(!lead||r.team_id===team)))
    .map(r=>admin?r:{id:r.id,name:r.name,job:r.job})});
 }
 if(path==='teams'&&method==='POST'){
  await management(env,a);
  const {d,replay}=await inputFor(['name']);if(replay)return replay;
  const id=uid();
  return commit(env,a,path,d,id,'crm_team_created',[stmt(env,'INSERT INTO crm_teams VALUES(?,?,?,?,?)',op,id,text(d.name,'團隊',60),a.id,now())]);
 }
 const grant=path.match(/^staff\/([\w-]+)\/grants$/);
 if(grant){
  await management(env,a);
  const u=await member(env,op,grant[1]);
  if(get)return json(u);
  if(method!=='PATCH'||u.id===a.id||u.role!=='operator_sales')forbid();
  const {d,replay}=await inputFor(['job','team_id','version']);if(replay)return replay;
  if(!['sales','lead','desk','suspended'].includes(d.job)||!Number.isSafeInteger(d.version)||d.version<0)fail(400,'職務或版本無效');
  const tid=d.team_id===null?null:key(d.team_id);
  if((d.job==='lead'&&!tid)||(tid&&!await stmt(env,'SELECT 1 FROM crm_teams WHERE operator_id=? AND id=?',op,tid).first()))unavailable();
  if(d.version!==u.revision)fail(409,'授權已異動');
  return commit(env,a,path,d,u.id,'crm_job_changed',[
   stmt(env,`INSERT INTO crm_staff_role_grants SELECT ?,?,?,?,?,?,? WHERE coalesce((SELECT max(revision) FROM crm_staff_role_grants WHERE operator_id=? AND user_id=?),0)=?`,op,u.id,d.version+1,d.job,tid,a.id,now(),op,u.id,d.version),mustChange(env)
  ],{job:d.job,team_id:tid,revision:d.version+1});
 }
 if(path==='customers'&&method==='POST'){
  if(!admin&&!desk)forbid();
  const {d,replay}=await inputFor(['name','company_name','phone','email']);if(replay)return replay;
  const id=uid(),at=now(),phone=text(d.phone??'','電話',50,true),email=text(d.email??'','Email',200,true);
  if(email&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))fail(400,'Email 格式不正確');
  return commit(env,a,path,d,id,'crm_pool_created',[stmt(env,`INSERT INTO crm_people(id,operator_id,name,company_name,phone,email,source,created_at,updated_at)
   VALUES(?,?,?,?,?,?,'manual_crm',?,?)`,id,op,text(d.name,'姓名',100),text(d.company_name??'','公司名稱',150,true),phone,email,at,at)]);
 }
 // Expose only a masked queue of unowned LINE leads to sales. Assignment is the
 // first operation that grants normal customer scope.
 const claimable=pool+" AND (EXISTS(SELECT 1 FROM panel_links l JOIN crm_panel_uids u USING(operator_id,room_key) WHERE l.operator_id=p.operator_id AND l.person_id=p.id AND u.oa='U49da51a4939ff030504d002cd688dd0b') OR EXISTS(SELECT 1 FROM crm_line_links l JOIN line_contacts c ON c.operator_id=l.operator_id AND c.id=l.line_contact_id JOIN line_connections n ON n.operator_id=c.operator_id AND n.id=c.connection_id WHERE l.operator_id=p.operator_id AND l.person_id=p.id AND n.enabled=1 AND n.destination='U49da51a4939ff030504d002cd688dd0b' AND length(c.user_id)=33 AND substr(c.user_id,1,1)='U'))";
 const focus=url.searchParams.get('person');
 if(focus)key(focus);
 if(path==='customers/claimable'&&get){
  if(job!=='sales')forbid();
  return json(await listPage(env,url,{select:"p.id,substr(p.name,1,1)||'＊＊' name,p.version,p.created_at",from:'crm_people p',
   where:'p.operator_id=? AND '+claimable+(focus?' AND p.id=?':''),args:[op,...(focus?[focus]:[])],time:'p.created_at',timeKey:'created_at',id:'p.id'}));
 }
 const claim=path.match(/^customers\/([\w-]+)\/claim$/);
 if(claim&&method==='POST'){
  if(job!=='sales')forbid();
  const {d,replay}=await inputFor(['version']);if(replay)return replay;
  const id=claim[1],v=version(d.version);
  const p=await stmt(env,'SELECT p.version FROM crm_people p WHERE p.id=? AND p.operator_id=? AND '+claimable,id,op).first<Row>()??unavailable();
  if(p.version!==v)fail(409,'資料已異動，請更新名單');
  await target(env,a,'customers',a.id);
  return commit(env,a,path,d,id,'crm_pool_assigned',reassign(env,a,'customers',id,null,a.id,v,'業務認領詢價跟進',claimable.replaceAll('p.', 'b.')),{kind:'customers',to:a.id});
 }
 if(get&&['customers/unassigned','customers','cases','tenants'].includes(path)){
  const unassigned=path==='customers/unassigned';
  if(unassigned&&!desk&&!admin&&!lead)forbid();
  const q=text(url.searchParams.get('q')??'','搜尋',100,true);
  if(path.startsWith('customers')){
   const s=personScope(a);
   const page=await listPage(env,url,{select:'p.id,p.name,p.company_name,p.status,p.business_id,p.version,p.assigned_id,p.phone,p.email,p.created_at,p.updated_at,u.name assigned_name',
    from:'crm_people p LEFT JOIN staff_users u ON u.operator_id=p.operator_id AND u.id=p.assigned_id',
    where:s.sql+(focus?' AND p.id=?':'')+(unassigned?' AND '+pool:" AND p.status='active'")+(desk?'':' AND (instr(p.name,?) OR instr(p.company_name,?))'),
    args:[...s.args,...(focus?[focus]:[]),...(desk?[]:[q,q])],time:'p.created_at',id:'p.id',timeKey:'created_at'});
   const days=a.policy!.days;
   return json({...page,items:page.items.map(r=>({...profile(r,a),reminder:!!days&&!!r.assigned_id&&Date.parse(String(r.updated_at))+days*86400000<Date.now()}))});
  }
  if(path==='cases'){
   if(!['sales','lead','owner'].includes(job))forbid();
   const s=teamScope(a,'o.owner_id');
   return json(await listPage(env,url,{select:'o.id,o.title name,o.version,o.owner_id assigned_id,u.name assigned_name,o.stage,o.created_at',
    from:'opportunities o JOIN staff_users u ON u.operator_id=o.operator_id AND u.id=o.owner_id',where:'o.operator_id=? AND instr(o.title,?)'+(admin?'':' AND '+s.sql),args:[op,q,...(admin?[]:s.args)],time:'o.created_at',timeKey:'created_at',id:'o.id'}));
  }
  if(!admin&&job!=='service')forbid();
  return json(await listPage(env,url,{select:'b.id,b.name,b.service_owner_id assigned_id,u.name assigned_name,b.created_at,'+serviceVersion+' version',
   from:'businesses b LEFT JOIN staff_users u ON u.operator_id=b.operator_id AND u.id=b.service_owner_id',where:'b.operator_id=? AND b.is_tenant=1 AND instr(b.name,?)'+(admin?'':' AND b.service_owner_id=?'),args:[op,q,...(admin?[]:[a.id])],time:'b.created_at',timeKey:'created_at',id:'b.id'}));
 }
 const item=path.match(/^(customers|cases|tenants)\/([\w-]+)(?:\/(assignment-history|assign|reveal))?$/);
 if(item){
  const k=kindOf(item[1]),id=item[2],action=item[3],{col}=resources[k];
  if(!action&&k==='customers'&&get)return json(profile(await customer(env,a,id),a));
  if(action==='assignment-history'&&get){
   if(desk||job==='finance')forbid();
   const current=await resource(env,a,k,id);
   const history=await listPage(env,url,{select:'h.id,h.version,h.started_at,h.ended_at,h.reason,prev.name previous_name,u.name owner_name,who.name actor_name',
    from:'crm_customer_assignments h JOIN staff_users u ON h.operator_id=u.operator_id AND h.owner_id=u.id JOIN staff_users who ON h.operator_id=who.operator_id AND who.id=h.actor_id LEFT JOIN staff_users prev ON h.operator_id=prev.operator_id AND prev.id=h.previous_id',
    where:'h.operator_id=? AND h.'+col+'=?',args:[op,id],time:'h.started_at',timeKey:'started_at',id:'h.id'});
   return json({...history,current:current.owner});
  }
  if(method!=='POST')unavailable();
  if(action==='reveal'&&k==='customers'){
   if(!['owner','lead','sales','service'].includes(job))forbid();
   const {d,replay}=await inputFor(['reason','version','current','emergency']);
   if(replay)fail(409,'查閱憑證只可使用一次');
   const emergency=d.emergency===true;
   if(d.emergency!==undefined&&typeof d.emergency!=='boolean')fail(400,'授權格式錯誤');
   if(emergency)await stepUp(req,env,a,d.current);
   else if(d.current!==undefined)forbid();
   const p=await customer(env,a,id);
   if(p.status!=='active'||(!admin&&!p.assigned_id&&!p.business_id))forbid();
   if(p.version!==version(d.version))fail(409,'請重新整理');
   const token=uid(),at=now(),end=new Date(Date.now()+(emergency?60000:120000)).toISOString();
   await commit(env,a,path,d,id,emergency?'crm_emergency_reveal':'crm_contact_reveal',[
    stmt(env,`INSERT INTO crm_v2_reveals SELECT ?,?,?,?,?,?,? FROM crm_people WHERE operator_id=? AND id=? AND version=? AND status='active'`,op,token,a.id,id,text(d.reason,'查閱用途',150),at,end,op,id,p.version),mustChange(env)
   ],{expires_at:end});
   return json({phone:p.phone,email:job==='service'?'':p.email,expires_at:end});
  }
  if(action==='assign'){
   if(!admin&&!(k==='customers'&&(desk||lead)))forbid();
   const {d,replay}=await inputFor(['owner_id','version','reason']);if(replay)return replay;
   const to=key(d.owner_id),v=version(d.version),reason=text(d.reason,'派案原因',150);
   const r=await resource(env,a,k,id);
   if(k==='cases'||r.owner||r.linked||r.active===false||r.version!==v)fail(409,'僅限未分派的新資料');
   await target(env,a,k,to);
   return commit(env,a,path,d,id,'crm_pool_assigned',reassign(env,a,k,id,null,to,v,reason),{kind:k,to});
  }
  unavailable();
 }
 if(path==='assignment-requests'&&method==='POST'){
  if(!['sales','lead','service','owner'].includes(job))forbid();
  const {d,replay}=await inputFor(['kind','id','owner_id','version','reason']);if(replay)return replay;
  const k=kindOf(d.kind),id=key(d.id),to=key(d.owner_id),v=version(d.version),reason=text(d.reason,'交接原因',150);
  if((job==='service'&&k!=='tenants')||to===a.id)forbid();
  const r=await resource(env,a,k,id);
  if(!admin&&!lead&&r.owner!==a.id)forbid();
  if(!r.owner||r.owner===to||r.active===false||v!==r.version)fail(409,'請核對歸屬與版本');
  await target(env,a,k,to);
  const rid=uid();
  return commit(env,a,path,d,rid,'crm_transfer_requested',[
   stmt(env,`INSERT INTO crm_assignment_requests(operator_id,id,${resources[k].col},previous_id,owner_id,reason,requested_by,requested_at,resource_version)
    VALUES(?,?,?,?,?,?,?,?,?)`,op,rid,id,r.owner,to,reason,a.id,now(),v)
  ],{kind:k,id});
 }
 const access=accessibleRequests(a);
 if(path==='assignment-requests'&&get){
  if(desk||job==='finance')forbid();
  const page=await listPage(env,url,{select:'r.*,old.name previous_name,new.name owner_name,who.name requester',
   from:'crm_assignment_requests r JOIN staff_users old ON old.operator_id=r.operator_id AND old.id=r.previous_id JOIN staff_users new ON new.operator_id=r.operator_id AND new.id=r.owner_id JOIN staff_users who ON who.operator_id=r.operator_id AND who.id=r.requested_by',
   where:"r.operator_id=? AND r.status='pending' AND "+access.sql,args:[op,...access.args],time:'r.requested_at',timeKey:'requested_at',id:'r.id'});
  return json({...page,items:page.items.map(r=>({id:r.id,kind:kindFor(r),resource:r[resources[kindFor(r)].col],previous_name:r.previous_name,owner_name:r.owner_name,requester:r.requester,reason:r.reason,created_at:r.requested_at,version:r.version,can_decide:mayDecide(a,r),can_cancel:a.id===r.requested_by}))});
 }
 const dec=path.match(/^assignment-requests\/([\w-]+)\/decision$/);
 if(dec&&method==='POST'){
  if(desk||job==='finance')forbid();
  const {d,replay}=await inputFor(['decision','version','reason']);if(replay)return replay;
  const r=await stmt(env,'SELECT r.* FROM crm_assignment_requests r WHERE r.operator_id=? AND r.id=? AND '+access.sql,op,dec[1],...access.args).first<Row>()??unavailable();
  const k=kindFor(r),id=r[resources[k].col],reason=text(d.reason,'決定原因',150);
  if(!['approved','rejected','cancelled'].includes(d.decision))fail(400,'決定格式不符');
  if(d.decision==='cancelled'?a.id!==r.requested_by:!mayDecide(a,r))forbid();
  const commands=[stmt(env,`UPDATE crm_assignment_requests SET status=?,version=version+1,decided_by=?,decided_at=?,decision_reason=?
   WHERE operator_id=? AND id=? AND status='pending' AND version=?`,d.decision,a.id,now(),reason,op,r.id,version(d.version)),mustChange(env)];
  if(d.decision==='approved'){
   const current=await resource(env,a,k,id);
   if(current.version!==r.resource_version||current.owner!==r.previous_id||current.active===false)fail(409,'歸屬資料已更新，請重新申請');
   await target(env,a,k,r.owner_id);
   commands.push(...reassign(env,a,k,id,r.previous_id,r.owner_id,r.resource_version,reason));
  }
  return commit(env,a,path,d,r.id,'crm_transfer_'+d.decision,commands,{kind:k,id});
 }
 return unavailable();
}
export async function governance(req:Request,env:Env,a:Actor,path:string){
 if(!a.policy)unavailable();
 await requireModule(env,a,'crm');
 try{return await serve(req,env,a,path);}
 catch(e){
  if(e instanceof HttpError)await audit(env,a,null,null,'crm_policy_denied',{status:e.status,method:req.method}).run();
  throw e;
 }
}
