import type {Actor,Env} from './types.js';
import {fail,stmt} from './shared.js';
import {json,requireModule} from './workspace-common.js';
import {canAudit} from './security-audit.js';
import {catalog,panels} from './audit-catalog.js';

function instant(v:string){
 if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(v)||!Number.isFinite(Date.parse(v)))fail(400,'請使用 UTC 時間');
 return new Date(v).toISOString();
}
const filters={actor:'actor_id',resource:'resource_id',customer:'customer_id',action:'action',result:'result',source:'source',category:'category'};
const visible='event_id,actor_type,actor_id,actor_role_snapshot,category,action,resource_type,resource_id,customer_id,occurred_at_utc,result,reason_code,source,scope,operation,count';
export async function auditRoute(req:Request,env:Env,a:Actor){
 if(!env.auditTrail?.enabled)fail(404,'尚未啟用');
 if(!canAudit(a))fail(403,'限主管及管理員核查');
 await requireModule(env,a,'crm');
 const admin=a.role==='operator_owner',op=a.operator_id;
 const url=new URL(req.url),path=url.pathname.slice('/api/audit/'.length),p=url.searchParams;
 if(path==='export')fail(403,'尚未核准稽核匯出');
 if(req.method!=='GET')fail(405,'操作稽核僅供查閱');
 if(path==='coverage'){
  if(!admin)fail(403,'限管理員');
  if(p.size)fail(400,'無效參數');
  const status=await stmt(env,`SELECT c.expected,c.checked_at,c.verified,
   (SELECT count(*) FROM crm_audit_outbox WHERE operator_id=?) pending,
   (SELECT count(*) FROM crm_audit_events WHERE operator_id=? AND result='failed' AND reason_code='audit_unavailable') recovered
   FROM crm_audit_settings s LEFT JOIN crm_audit_checks c USING(operator_id) WHERE s.operator_id=? AND s.enabled=1`,op,op,op).first();
  const observed=await stmt(env,'SELECT source,category,action,count(*) n FROM crm_audit_events WHERE operator_id=? AND occurred_at_utc>=? GROUP BY source,category,action',op,new Date(Date.now()-86400000).toISOString()).all();
  return json({status,observed:observed.results,catalog,panel_actions:Object.keys(panels),sources:['web','panel','worker'],
   export_enabled:false,legacy_complete:false,coverage:'authenticated_api',policy:'fail_closed'});
 }
 const scope=['operator_id=?'],args:unknown[]=[op];
 if(!admin){
  // Require BOTH the original team and an active membership. Transfers never
  // carry historic records into a new team. Omit hashes and private references.
  scope.push(`team_id=? AND actor_type='staff' AND EXISTS(
   SELECT 1 FROM crm_current_jobs j JOIN staff_users u ON u.id=j.user_id AND u.operator_id=j.operator_id AND u.active=1
   WHERE j.operator_id=e.operator_id AND j.team_id=e.team_id AND j.user_id=e.actor_id AND j.job IN ('lead','sales'))
   AND EXISTS(SELECT 1 FROM crm_current_jobs lead WHERE lead.operator_id=e.operator_id AND lead.user_id=? AND lead.job='lead' AND lead.team_id=e.team_id)`);
  args.push(a.policy!.team,a.id);
 }
 const detail=path.match(/^events\/([a-f0-9-]{36})$/);
 if(detail){
  if(p.size)fail(400,'無效參數');
  const extra=admin?',session_id_hash,query_hash,run_id,retry':'';
  const row=await stmt(env,`SELECT ${visible},request_id,conditions,diff,schema_version${extra}
    FROM crm_audit_events e WHERE ${scope.join(' AND ')} AND event_id=?`,...args,detail[1]).first();
  if(!row)fail(404,'無此稽核事件');
  return json({...row,diff:row.diff?JSON.parse(String(row.diff)):null});
 }
 if(path!=='events')fail(404,'無此操作');
 for(const [key,value] of p){
  if(p.getAll(key).length!==1||!value||value.length>110)fail(400,'請檢查查詢欄位');
  if(Object.hasOwn(filters,key)){
   if(!/^[\w-]{1,100}$/.test(value))fail(400,'無效篩選值');
   scope.push(filters[key as keyof typeof filters]+'=?');args.push(value);
  }else if(key==='from'||key==='to'){
   scope.push('occurred_at_utc'+(key==='from'?'>=':'<')+'?');args.push(instant(value));
  }else if(key!=='cursor'&&key!=='limit')fail(400,'不支援的查詢條件');
 }
 if(p.has('from')&&p.has('to')&&instant(p.get('from')!)>=instant(p.get('to')!))fail(400,'結束時間須晚於開始時間');
 const limit=Number(p.get('limit')??30);
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)fail(400,'每頁 1 到 100 筆');
 const counts=stmt(env,`SELECT count(DISTINCT request_id) n FROM crm_audit_events e WHERE ${scope.join(' AND ')} AND result='denied'`,...args);
 if(p.has('cursor')){
  const [at,id,...rest]=p.get('cursor')!.split('|');
  if(!/^[a-f0-9-]{36}$/.test(id)||rest.length)fail(400,'分頁格式錯誤');
  scope.push('(occurred_at_utc,event_id)<(?,?)');args.push(instant(at),id);
 }
 const [rows,total]=await env.DB.batch([stmt(env,`SELECT ${visible} FROM crm_audit_events e WHERE ${scope.join(' AND ')}
  ORDER BY occurred_at_utc DESC,event_id DESC LIMIT ?`,...args,limit+1),counts]);
 const items=rows.results.slice(0,limit),last=items.at(-1);
 return json({items,denied:total.results[0].n,cursor:rows.results.length>limit&&last?last.occurred_at_utc+'|'+last.event_id:null});
}
