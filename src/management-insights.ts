import type {Actor,Env} from './types.js';
import {stmt,uid,now,digest,audit,fail} from './shared.js';
import {body,text,json} from './workspace-common.js';
import {teamScope,personScope} from './crm-policy.js';
import {scope as inboxScope} from './inbox-scope.js';
import {taipeiDay} from './operations.js';
import {enabled,qwen,advice,model} from './aliyun.js';
type Row=Record<string,any>;
const day=(v:string)=>/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const nextDay=(d:string)=>new Date(Date.parse(d+'T00:00:00Z')+86400000).toISOString().slice(0,10);
const startAt=(d:string)=>new Date(d+'T00:00:00+08:00').toISOString();
export async function insightsEnabled(env:Env,a:Actor){
 if(!['owner','lead','sales'].includes(a.policy?.job||''))return false;
 return !!await stmt(env,`SELECT 1 FROM crm_insight_settings i JOIN crm_v2_settings v USING(operator_id)
 JOIN crm_audit_settings s USING(operator_id) JOIN workspace_modules w ON w.operator_id=i.operator_id AND w.module='crm'
 WHERE i.operator_id=? AND i.enabled=1 AND v.enabled=1 AND s.enabled=1 AND w.enabled=1`,a.operator_id).first();
}
function range(start:string,end:string){
 if(!day(start)||!day(end)||end<start||Date.parse(end)-Date.parse(start)>366*86400000)fail(400,'請選擇 366 天內的有效區間');
 return {start,end,from:startAt(start),to:startAt(nextDay(end))};
}
export async function metrics(env:Env,a:Actor,start:string,end:string){
 const {from,to}=range(start,end),op=a.operator_id,job=a.policy!.job;
 const own=job==='owner'?{sql:'1',args:[]}:teamScope(a,'o.owner_id');
 const business=`b.operator_id=? AND ${job==='owner'?'1':'EXISTS(SELECT 1 FROM opportunities o WHERE o.operator_id=b.operator_id AND o.business_id=b.id AND '+own.sql+')'}`;
 const bArgs=[op,...own.args],iscope=inboxScope(a),ps=personScope(a);
 const inboxOn=!!await stmt(env,'SELECT 1 FROM crm_inbox_settings WHERE operator_id=? AND enabled=1',op).first();
 const securityOn=!!await stmt(env,'SELECT 1 FROM crm_security_rules WHERE operator_id=? AND enabled=1',op).first();
 const stages=(await stmt(env,`SELECT o.stage,count(*) n,coalesce(sum(o.amount),0) amount FROM opportunities o
 WHERE o.operator_id=? AND ${own.sql} AND o.created_at>=? AND o.created_at<? GROUP BY o.stage`,op,...own.args,from,to).all<Row>()).results;
 const cohort=stages.reduce((n,x)=>n+Number(x.n),0),won=stages.find(x=>x.stage==='won')?.n||0,lost=stages.find(x=>x.stage==='lost')?.n||0;
 const sources=(await stmt(env,`SELECT o.source,count(*) n FROM opportunities o WHERE o.operator_id=? AND ${own.sql} AND o.created_at>=? AND o.created_at<? GROUP BY o.source ORDER BY n DESC LIMIT 20`,op,...own.args,from,to).all<Row>()).results;
 const trend=(await stmt(env,`SELECT date(o.created_at,'+8 hours') day,count(*) created,sum(CASE WHEN stage='won' THEN 1 ELSE 0 END) won
 FROM opportunities o WHERE o.operator_id=? AND ${own.sql} AND o.created_at>=? AND o.created_at<? GROUP BY date(o.created_at,'+8 hours') ORDER BY day`,op,...own.args,from,to).all<Row>()).results;
 const newCustomers=(await stmt(env,`SELECT count(*) n FROM crm_people p WHERE ${ps.sql} AND p.created_at>=? AND p.created_at<? AND p.source<>'existing_contact'`,...ps.args,from,to).first<Row>())?.n||0;
 const customerTrend=(await stmt(env,`SELECT date(p.created_at,'+8 hours') day,count(*) n FROM crm_people p WHERE ${ps.sql} AND p.created_at>=? AND p.created_at<? AND p.source<>'existing_contact' GROUP BY date(p.created_at,'+8 hours') ORDER BY day`,...ps.args,from,to).all<Row>()).results;
 const firstSource=(await stmt(env,`SELECT p.source,count(*) n FROM crm_people p WHERE ${ps.sql} AND p.created_at>=? AND p.created_at<? AND p.source<>'existing_contact' GROUP BY p.source ORDER BY n DESC`,...ps.args,from,to).all()).results;
 const followups=(await stmt(env,`SELECT count(*) due,sum(CASE WHEN o.stage IN ('won','lost') THEN 1 ELSE 0 END) closed FROM opportunities o WHERE o.operator_id=? AND ${own.sql} AND o.followup_at>=? AND o.followup_at<?`,op,...own.args,start,nextDay(end)).first<Row>())!;
 const renewals=(await stmt(env,`SELECT count(*) due,coalesce(sum(CASE WHEN EXISTS(SELECT 1 FROM address_contracts n WHERE n.operator_id=c.operator_id AND n.business_id=c.business_id AND n.location_id=c.location_id AND n.status='active' AND n.starts_on=date(c.ends_on,'+1 day') AND n.ends_on>c.ends_on) THEN 1 ELSE 0 END),0) renewed
 FROM address_contracts c JOIN businesses b ON b.operator_id=c.operator_id AND b.id=c.business_id WHERE ${business} AND c.status='active' AND c.ends_on>=? AND c.ends_on<=?`,...bArgs,start,end).first<Row>())!;
 const finance=(await stmt(env,`SELECT coalesce(sum(r.amount),0) receivable,coalesce(sum(net),0) net_received,
 coalesce(sum(CASE WHEN r.due_on<? THEN max(r.amount-net,0) ELSE 0 END),0) overdue
 FROM (SELECT r.*,coalesce((SELECT sum(CASE WHEN l.direction='receipt' THEN l.amount ELSE -l.amount END) FROM ledger_entries l WHERE l.operator_id=r.operator_id AND l.receivable_id=r.id),0) net FROM receivables r WHERE r.status='open' AND r.kind='address') r
 JOIN businesses b ON b.operator_id=r.operator_id AND b.id=r.business_id WHERE ${business}`,taipeiDay(),...bArgs).first<Row>())!;
 const payments=(await stmt(env,`SELECT coalesce(sum(CASE WHEN l.direction='receipt' THEN l.amount ELSE 0 END),0) receipts,coalesce(sum(CASE WHEN l.direction='refund' THEN l.amount ELSE 0 END),0) refunds
 FROM ledger_entries l JOIN receivables r ON r.operator_id=l.operator_id AND r.id=l.receivable_id AND r.kind='address'
 JOIN businesses b ON b.operator_id=l.operator_id AND b.id=l.business_id WHERE ${business} AND l.created_at>=? AND l.created_at<?`,...bArgs,from,to).first<Row>())!;
 let joins:Row[]|null=null;
 if(job==='owner'){
  const links=(await stmt(env,"SELECT id FROM line_connections WHERE operator_id=? AND enabled=1 AND last_webhook_at IS NOT NULL",op).all<Row>()).results;
  const platform=op==='tsp-primary-operator'&&!!await stmt(env,"SELECT 1 FROM platform_line_account WHERE id=1 AND basic_id='@tw_boss' AND messaging_channel_id='2008257977' AND last_webhook_at<>''").first();
  if(links.length||platform){
   joins=(await stmt(env,`WITH firsts AS (
    SELECT e.connection_id channel,e.user_id,min(e.event_at) at FROM line_events e JOIN line_connections c ON c.operator_id=e.operator_id AND c.id=e.connection_id AND c.enabled=1 WHERE e.operator_id=? AND e.kind='follow' AND e.user_id<>'' GROUP BY e.connection_id,e.user_id
    UNION ALL SELECT 'platform',e.user_id,min(e.event_at) FROM platform_line_events e WHERE ?=1 AND e.channel_id='2008257977' AND e.kind='follow' AND e.source_type='user' AND e.user_id<>'' AND coalesce(json_extract(e.message_detail,'$.isUnblocked'),0)=0 GROUP BY e.user_id)
    SELECT date(at/1000,'unixepoch','+8 hours') day,count(*) n FROM firsts WHERE at>=? AND at<? GROUP BY day ORDER BY day`,op,platform?1:0,Date.parse(from),Date.parse(to)).all<Row>()).results;
  }
 }
 let inbox:Row|null=null;
 if(inboxOn){
  const current=await stmt(env,`SELECT count(*) total,coalesce(sum(t.owner_id IS NULL),0) unassigned,coalesce(sum(t.status='open'),0) pending,
  coalesce(sum(t.status='open' AND t.sla_due<=?),0) overdue FROM crm_inbox_threads t WHERE ${iscope.sql}`,Date.now(),...iscope.args).first<Row>();
  // Earliest verifiable intake per thread; only provider-accepted human messages
  // contribute to these response measurements. Unknown native history is excluded.
  const samples=(await stmt(env,`WITH pairs AS (
   SELECT t.id,CASE WHEN t.source='operator' THEN (SELECT min(e.event_at) FROM line_events e WHERE e.operator_id=t.operator_id AND e.connection_id=t.connection_id AND e.user_id=t.user_id AND e.kind='message') ELSE (SELECT min(e.event_at) FROM platform_line_events e WHERE e.channel_id=t.channel_id AND e.user_id=t.user_id AND e.kind='message' AND e.source_type='user') END intake,min(q.accepted_at) reply
   FROM crm_inbox_threads t JOIN crm_inbox_outbox q ON q.operator_id=t.operator_id AND q.thread_id=t.id AND q.state='accepted' AND q.accepted_at IS NOT NULL
   WHERE ${iscope.sql} AND t.created_at>=? AND t.created_at<? GROUP BY t.id
  ),ordered AS (SELECT (reply-intake)/1000.0 seconds,row_number() OVER(ORDER BY reply-intake) n,count(*) OVER() total FROM pairs WHERE reply>=intake)
  SELECT count(*) samples,avg(CASE WHEN n IN ((total+1)/2,(total+2)/2) THEN seconds END) median_seconds FROM ordered`,...iscope.args,from,to).first<Row>());
  // Earliest retained signed event can be later than the true first contact. Label coverage accordingly.
  const verifiedFirst=await stmt(env,`SELECT count(*) n FROM crm_inbox_threads t WHERE ${iscope.sql} AND t.created_at>=? AND t.created_at<?`,...iscope.args,from,to).first<Row>();
  inbox={...current,observed_new_threads:verifiedFirst?.n??0,response_samples:samples?.samples??0,median_observed_seconds:samples?.median_seconds??null,coverage:'verified_shared_inbox',snapshot:true};
 }
 let risk:Row[]|null=null;
 if(securityOn&&job!=='sales'){
  const filter=job==='owner'?'':' AND e.team_id=? AND EXISTS(SELECT 1 FROM crm_current_jobs g WHERE g.operator_id=e.operator_id AND g.user_id=e.actor_id AND g.team_id=e.team_id)';
  risk=(await stmt(env,'SELECT e.status,count(*) n FROM crm_security_alerts e WHERE e.operator_id=? AND e.created_at>=? AND e.created_at<?'+filter+' GROUP BY e.status',op,from,to,...(job==='owner'?[]:[a.policy!.team])).all<Row>()).results;
 }
 return {start,end,scope:job==='owner'?'operator':job==='lead'?'team':'own',cohort:{total:cohort,won,lost,open:cohort-won-lost,rate:cohort?won/cohort:null,won_amount:stages.find(x=>x.stage==='won')?.amount||0,stages,sources,trend},
  customers:{created:newCustomers,sources:firstSource,trend:customerTrend,verified_follow_days:joins},followups:{due:followups?.due||0,closed:followups?.closed||0,completion_rate:null},
  renewals:{...renewals,rate:renewals?.due?renewals.renewed/renewals.due:null},finance:{...finance,...payments},inbox,risk,ai_auto:false};
}
export async function managementRoute(req:Request,env:Env,a:Actor){
 if(!await insightsEnabled(env,a))fail(403,'經營分析尚未啟用');
 const url=new URL(req.url),path=url.pathname.slice('/api/crm/management'.length),op=a.operator_id,job=a.policy!.job;
 const cfg=await stmt(env,'SELECT ai_enabled FROM crm_insight_settings WHERE operator_id=?',op).first<Row>();
 if(path===''&&req.method==='GET'){
  const today=taipeiDay(),start=url.searchParams.get('start')||today.slice(0,7)+'-01',end=url.searchParams.get('end')||today;
  return json({...await metrics(env,a,start,end),ai_enabled:!!cfg?.ai_enabled&&enabled(env,a)});
 }
 if(path==='/drill'&&req.method==='GET'){
  const start=url.searchParams.get('start')||'',end=url.searchParams.get('end')||'',which=url.searchParams.get('kind'),r=range(start,end),own=job==='owner'?{sql:'1',args:[]}:teamScope(a,'o.owner_id');
  if(which==='cases'){
   const stage=url.searchParams.get('stage');if(stage&&!['contact','onboarding','billing','won','paused','lost'].includes(stage))fail(400,'無效案件階段');
   const rows=await stmt(env,`SELECT o.id,o.stage,o.amount,o.created_at FROM opportunities o WHERE o.operator_id=? AND ${own.sql} AND o.created_at>=? AND o.created_at<? ${stage?'AND o.stage=?':''} ORDER BY o.created_at DESC,o.id LIMIT 100`,op,...own.args,r.from,r.to,...(stage?[stage]:[])).all();return json({items:rows.results});
  }
  if(which==='renewals'){
   const rows=await stmt(env,`SELECT c.id,c.ends_on,c.status FROM address_contracts c JOIN businesses b ON b.operator_id=c.operator_id AND b.id=c.business_id WHERE b.operator_id=? AND c.status='active' AND c.ends_on>=? AND c.ends_on<=?
    ${job==='owner'?'':'AND EXISTS(SELECT 1 FROM opportunities o WHERE o.operator_id=b.operator_id AND o.business_id=b.id AND '+own.sql+')'} ORDER BY c.ends_on,c.id LIMIT 100`,op,start,end,...own.args).all();return json({items:rows.results});
  }
  fail(400,'無此鑽取');
 }
 if(path==='/drafts'&&req.method==='GET'){
  const rows=await stmt(env,'SELECT id,start_day,end_day,model,summary,action,missing,status,created_at FROM crm_insight_drafts WHERE operator_id=? AND actor_id=? AND scope=? AND team_id IS ? ORDER BY created_at DESC LIMIT 25',op,a.id,job,a.policy!.team).all();return json({items:rows.results});
 }
 if(path==='/analyze'&&req.method==='POST'){
  if(!cfg?.ai_enabled||!enabled(env,a))fail(403,'AI 分析尚未核准啟用');
  const d=await body(req,['start','end']),start=text(d.start,'開始日期',10),end=text(d.end,'結束日期',10),m=await metrics(env,a,start,end);
  // Aggregate numeric evidence only. No customer text, IDs, names, source labels,
  // or instructions drawn from LINE or documents reach the provider.
  const evidence={cohort:{total:m.cohort.total,won:m.cohort.won,lost:m.cohort.lost,open:m.cohort.open},new_customers:m.customers.created,
   renewals:m.renewals,finance:{receivable:m.finance.receivable,net_received:m.finance.net_received,overdue:m.finance.overdue},inbox:m.inbox};
  const result=await qwen(env,a,'report','依營運統計提出待人工確認的摘要、跟進建議及缺漏。僅輸出 summary、action、missing 三個字串。不得採取任何動作。',evidence);
  const draft=advice(result);if(!await insightsEnabled(env,a))fail(403,'分析授權已變更');
  const id=uid();await env.DB.batch([stmt(env,`INSERT INTO crm_insight_drafts(id,operator_id,actor_id,team_id,scope,start_day,end_day,model,metric_digest,summary,action,missing,created_at)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,id,op,a.id,a.policy!.team,job,start,end,model,await digest(JSON.stringify(evidence)),draft.summary,draft.action,draft.missing,now()),
   audit(env,a,null,null,'management_ai_draft',{id,model})]);return json({id,...draft,status:'pending'});
 }
 const decision=path.match(/^\/drafts\/([a-f0-9-]{36})\/review$/);
 if(decision&&req.method==='POST'){
  const d=await body(req,['decision']);if(!['approved','dismissed'].includes(String(d.decision)))fail(400,'核查狀態錯誤');
  const result=await env.DB.batch([stmt(env,"UPDATE crm_insight_drafts SET status=?,approved_by=?,reviewed_at=? WHERE operator_id=? AND id=? AND actor_id=? AND scope=? AND team_id IS ? AND status='pending'",d.decision,a.id,now(),op,decision[1],a.id,job,a.policy!.team),
   audit(env,a,null,null,'management_ai_review',{id:decision[1]},true)]);if(!result[0].meta.changes)fail(409,'草稿已異動或不在授權範圍');return json({ok:true});
 }
 fail(404,'無此分析操作');
}
