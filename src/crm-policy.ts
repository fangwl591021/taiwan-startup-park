import type {Actor,Env} from './types.js';
import {fail,stmt} from './shared.js';

export const jobs={desk:'總機',sales:'業務',lead:'業務主管',service:'維運',finance:'財務',owner:'業者管理員',suspended:'暫停 CRM 存取'};
export type Job=keyof typeof jobs;
export type Policy={job:Job;team:string|null;revision:number;days:number|null};
const legacy:Partial<Record<Actor['role'],Job>>={
 operator_owner:'owner',operator_sales:'sales',operator_service:'service',operator_finance:'finance'
};

// Never infer a job from request fields, a LINE display name, or an enterprise membership.
export async function resolvePolicy(env:Env,a:Actor){
 const baseline=legacy[a.role];
 if(!baseline)return;
 const r=await stmt(env,`SELECT s.enabled,u.id verified,s.revision,s.reminder_days,g.job,g.team_id
 FROM crm_v2_settings s LEFT JOIN staff_users u ON u.operator_id=s.operator_id AND u.id=? AND u.active=1 AND u.role=?
 LEFT JOIN crm_current_jobs g ON g.operator_id=s.operator_id AND g.user_id=u.id
 WHERE s.operator_id=?`,a.id,a.role,a.operator_id).first<any>();
 if(!r)return;
 if(!r.verified||r.job==='suspended'||(!r.enabled&&r.job))fail(403,'職務授權已停止');
 if(!r.enabled)return;
 const job:Job=baseline==='sales'?(r.job??baseline):baseline;
 if(job==='suspended'||(job==='lead'&&!r.team_id))fail(403,'職務授權已停止');
 a.policy={job,team:r.team_id,revision:r.revision,days:r.reminder_days};
}
export const publicJob=(a:Actor)=>a.policy?{crm_job:a.policy.job}:{};
export function teamScope(a:Actor,column:string){
 return a.policy?.job==='lead'
  ?{sql:`EXISTS(SELECT 1 FROM crm_current_jobs tg WHERE tg.operator_id=? AND tg.user_id=${column} AND tg.team_id=? AND tg.job IN ('lead','sales'))`,args:[a.operator_id,a.policy.team]}
  :{sql:column+'=?',args:[a.id]};
}
export const pool="p.status='active' AND p.business_id IS NULL AND p.assigned_id IS NULL AND p.contact_id IS NULL";
// An explicit person assignment wins. Without one use a direct case/LINE link.
// The enterprise fallback applies only to a single case with no competing owner.
export function personScope(a:Actor){
 const op=a.operator_id,job=a.policy?.job;
 const none={sql:'0',args:[]};
 if(!job)return none;
 if(job==='owner')return {sql:'p.operator_id=?',args:[op]};
 if(job==='desk')return {sql:'p.operator_id=? AND '+pool,args:[op]};
 if(job==='service'||job==='finance')return {sql:`p.operator_id=? AND p.status='active' AND EXISTS(
  SELECT 1 FROM businesses sb WHERE sb.operator_id=p.operator_id AND sb.id=p.business_id AND sb.is_tenant=1 AND ${job==='service'?'sb.service_owner_id=?':'EXISTS(SELECT 1 FROM receivables f WHERE f.operator_id=sb.operator_id AND f.business_id=sb.id)'})`,args:job==='service'?[op,a.id]:[op]};
 if(job!=='sales'&&job!=='lead')return none;
 const own=teamScope(a,'p.assigned_id'),cs=teamScope(a,'co.owner_id');
 return {sql:`p.operator_id=? AND p.status='active' AND (
 ${job==='lead'?'('+pool+') OR ':''}${own.sql} OR
 (p.assigned_id IS NULL AND p.business_id IS NOT NULL AND EXISTS(
  SELECT 1 FROM opportunities co WHERE co.operator_id=p.operator_id AND co.business_id=p.business_id AND ${cs.sql}
  AND (EXISTS(SELECT 1 FROM crm_case_requests cr WHERE cr.operator_id=p.operator_id AND cr.person_id=p.id AND cr.opportunity_id=co.id)
  OR EXISTS(SELECT 1 FROM crm_line_links cl JOIN line_contacts lc ON lc.operator_id=cl.operator_id AND lc.id=cl.line_contact_id
    JOIN conversations cv ON cv.operator_id=lc.operator_id AND cv.id=lc.conversation_id
    WHERE cl.operator_id=p.operator_id AND cl.person_id=p.id AND cv.opportunity_id=co.id)
  OR (p.contact_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM opportunities other WHERE other.operator_id=p.operator_id AND other.business_id=p.business_id AND other.id<>co.id)
    AND NOT EXISTS(SELECT 1 FROM contacts other WHERE other.operator_id=p.operator_id AND other.business_id=p.business_id AND other.id<>p.contact_id)))
 )))`,args:[op,...own.args,...cs.args]};
}
export function profile(p:any,a:Actor){
 const job=a.policy!.job,brief=job==='desk'||(!p.business_id&&!p.assigned_id&&job==='lead');
 return {id:p.id,name:brief?String(p.name).slice(0,1)+'＊＊':p.name,company_name:brief?'':p.company_name,
  business_id:p.business_id,status:p.status,version:p.version,assigned_id:p.assigned_id,
  phone:p.phone?'••••'+(p.phone.length>2?p.phone.slice(-2):''):'',email:p.email?'••••@••••':'',
  tags:!brief&&['sales','lead','owner'].includes(job)?JSON.parse(p.tags||'[]'):[],created_at:p.created_at,updated_at:p.updated_at,
  assigned_name:p.assigned_name,masked:true};
}
export const unavailable=()=>fail(404,'找不到可操作的資料');
export function forbid(){return fail(403,'此職務無法執行此操作');}

// Additional restrictions on authenticated legacy entry points, never a second login.
export function legacyGate(a:Actor,path:string,method:string){
 const j=a.policy?.job;
 if(!j||j==='owner'||['/api/logout','/api/me','/api/workspace/modules','/api/staff'].includes(path))return;
 if(j==='desk')forbid();
 if(path==='/api/activity')forbid();
 if(j==='finance'&&(/^\/api\/(?:conversations|line|visitors|crm|review|dialogues)(?:\/|$)/.test(path)))forbid();
 if((j==='sales'||j==='lead')&&/^\/api\/businesses\/[^/]+\/(mail|mail-line|mail-preview|tickets)(?:\/|$)/.test(path))forbid();
 if(j==='service'&&/^\/api\/conversations(?:\/|$)/.test(path))forbid();
 if((j==='sales'||j==='lead')&&method!=='GET'&&/^\/api\/businesses\/[^/]+\/(?:contracts|subscriptions|invoices)(?:\/|$)/.test(path)){
  if(!(method==='POST'&&/^\/api\/businesses\/[^/]+\/contracts$/.test(path)))forbid();
 }
}
