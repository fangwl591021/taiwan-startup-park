import type {Actor,Env} from './types.js';
import {stmt,audit} from './shared.js';
import {taipeiDay} from './operations.js';
import {platformAccount,firstContact,services,activations} from './customer-journey.js';
import {json} from './workspace-common.js';

// Only aggregate the fixed OA and the same unambiguous, active UID links used by CRM.
// Send two 30-day windows so changing the chart range needs no further queries.
export async function panelOverview(env:Env,a:Actor,oa:string,base:string,params:unknown[]){
 const op=a.operator_id,at=Date.now(),day=86400000;
 const days=Array.from({length:60},(_,i)=>({
  date:taipeiDay(at-(59-i)*day),joined:null as number|null,first_in:null as number|null,purchased:0,registered:0,opened:0,won:0,lost:0,amount:0
 }));
 const from=days[0].date,to=days[59].date;
 const cases=base+`, linked_cases AS (
  SELECT DISTINCT o.id,o.stage,o.amount,o.created_at FROM customers c
  JOIN crm_case_requests r ON r.person_id=c.pid AND r.operator_id=?
  JOIN opportunities o ON o.id=r.opportunity_id AND o.operator_id=r.operator_id
 ) `;
 const [account,events,bought,line,joins,newClients,activity,stages,signals]=await env.DB.batch([
  stmt(env,`SELECT 1 enabled,a.last_webhook_at,(SELECT date(MIN(e.event_at)/1000,'unixepoch','+8 hours')
   FROM platform_line_events e WHERE e.channel_id=a.messaging_channel_id AND e.account_id=a.id AND e.event_at>0) since
   FROM platform_line_account a WHERE ${platformAccount}`),
  stmt(env,`WITH contact AS (${firstContact}), daily AS (
   SELECT date(joined/1000,'unixepoch','+8 hours') d,'joined' k FROM contact WHERE joined IS NOT NULL
   UNION ALL SELECT date(first_in/1000,'unixepoch','+8 hours'),'first_in' FROM contact WHERE first_in IS NOT NULL
  ) SELECT d,k,COUNT(*) n FROM daily WHERE d BETWEEN ? AND ? GROUP BY d,k`,from,to),
  stmt(env,base+`, activated AS (${activations}), items AS (${services})
   SELECT date(x.activated_at,'+8 hours') d,COUNT(*) n FROM activated x JOIN items i
   ON i.operator_id=x.operator_id AND i.business_id=x.business_id AND x.item_id=i.id AND x.action=i.action
   WHERE EXISTS(SELECT 1 FROM customers c JOIN crm_people p ON p.id=c.pid
    WHERE p.business_id=x.business_id AND p.operator_id=x.operator_id)
    AND date(x.activated_at,'+8 hours') BETWEEN ? AND ? GROUP BY d`,...params,op,from,to),
  stmt(env,`SELECT n.enabled,n.last_webhook_at,
   (SELECT date(MIN(e.event_at)/1000,'unixepoch','+8 hours') FROM line_events e
    WHERE e.connection_id=n.id AND e.operator_id=n.operator_id AND e.event_at>0) since
   FROM line_connections n WHERE n.operator_id=? AND n.destination=?`,op,oa),
  stmt(env,`WITH first_follow AS (
    SELECT date(MIN(e.event_at)/1000,'unixepoch','+8 hours') d FROM line_events e
    JOIN line_connections n ON n.id=e.connection_id AND n.operator_id=e.operator_id
    WHERE n.operator_id=? AND n.destination=? AND e.kind='follow' AND e.event_at>0
     AND length(e.user_id)=33 AND substr(e.user_id,1,1)='U' AND e.user_id<>n.destination
     AND substr(e.user_id,2) NOT GLOB '*[^0-9a-f]*'
    GROUP BY e.user_id
   ) SELECT d,COUNT(*) n FROM first_follow WHERE d BETWEEN ? AND ? GROUP BY d`,op,oa,from,to),
  stmt(env,base+`SELECT date(created_at,'+8 hours') d,COUNT(DISTINCT pid) n FROM customers
   WHERE date(created_at,'+8 hours') BETWEEN ? AND ? GROUP BY d`,...params,from,to),
  // Payment edits and reassignments also change updated_at. Date each close by its
  // actual transition. A reopened loss no longer counts as a closed opportunity.
  stmt(env,cases+`, closed AS (
    SELECT o.id,o.stage,o.amount,date(MAX(e.created_at),'+8 hours') d
    FROM linked_cases o JOIN activity_events e ON e.operator_id=? AND e.opportunity_id=o.id
    WHERE (o.stage='won' AND e.action='opportunity_won')
     OR (o.stage='lost' AND e.action IN ('opportunity_updated','assignment_changed')
      AND CASE WHEN json_valid(e.detail) THEN json_extract(e.detail,'$.to_stage')='lost'
      AND json_extract(e.detail,'$.from_stage')<>'lost' END)
    GROUP BY o.id
   ), events AS (
    SELECT date(created_at,'+8 hours') d,'opened' kind,0 amount FROM linked_cases
    UNION ALL SELECT d,stage,amount FROM closed
   ) SELECT d,SUM(kind='opened') opened,SUM(kind='won') won,SUM(kind='lost') lost,
     SUM(CASE WHEN kind='won' THEN amount ELSE 0 END) amount
    FROM events WHERE d BETWEEN ? AND ? GROUP BY d`,...params,op,op,from,to),
  stmt(env,base+`, latest AS (
   SELECT c.line_uid,(SELECT o.stage FROM crm_case_requests r JOIN opportunities o
    ON o.id=r.opportunity_id AND o.operator_id=r.operator_id WHERE r.operator_id=? AND r.person_id=c.pid
    ORDER BY r.created_at DESC,r.opportunity_id DESC LIMIT 1) stage FROM customers c
   ) SELECT COUNT(*) total,COUNT(*) FILTER(WHERE stage IS NULL) idle,
    COUNT(*) FILTER(WHERE stage='won') won,COUNT(*) FILTER(WHERE stage='lost') lost,
    COUNT(*) FILTER(WHERE stage NOT IN ('lost','won')) open FROM latest`,...params,op),
  stmt(env,base+`, tags AS (
   SELECT c.line_uid,v.kind,v.value FROM customers c JOIN crm_line_signals v ON v.person_id=c.pid
   AND v.operator_id=? WHERE v.kind IN ('need','source')
   UNION SELECT c.line_uid,'source',vs.channel FROM customers c JOIN crm_case_requests r
    ON c.pid=r.person_id AND r.operator_id=? JOIN visitor_surveys vs
    ON vs.operator_id=r.operator_id AND vs.opportunity_id=r.opportunity_id
   ) SELECT kind,value,COUNT(DISTINCT line_uid) n FROM tags
   WHERE (kind='source' AND value IN ('廣告','社群','轉介','自然搜尋','其他'))
   OR (kind='need' AND value IN ('借址登記','公司設立','工商登記','記帳報稅','辦公空間','遷址變更','續約','解約','詢價','預約參觀','簽約','信件轉寄'))
   GROUP BY kind,value ORDER BY n DESC,value`,...params,op,op),
  audit(env,a,null,null,'panel_overview',{from,to})
 ]);
 const platform=account.results[0];
 const channel=platform||line.results[0];
 const since=channel?.since as string|undefined;
 const received=channel?.last_webhook_at as string|undefined;
 const last=received&&Number.isFinite(Date.parse(received))?taipeiDay(Date.parse(received)):null;
 const byDate=new Map(days.map(d=>[d.date,d]));
 for(const d of days){
  if(since&&last&&d.date>=since&&d.date<=last){d.joined=0;if(platform)d.first_in=0;}
 }
 for(const row of bought.results)byDate.get(String(row.d))!.purchased=Number(row.n);
 if(platform){
  for(const row of events.results)byDate.get(String(row.d))![row.k==='joined'?'joined':'first_in']=Number(row.n);
 }else for(const row of joins.results)byDate.get(String(row.d))!.joined=Number(row.n);
 for(const row of newClients.results)byDate.get(String(row.d))!.registered=Number(row.n);
 for(const row of activity.results){
  const d=byDate.get(String(row.d))!;
  for(const k of ['opened','won','lost','amount'] as const)d[k]=Number(row[k]);
 }
 return json({at,days,stages:stages.results[0],tags:signals.results,platform:!!platform,connected:!!channel?.enabled});
}
