import type {Actor,Env} from './types.js';
import {stmt,fail} from './shared.js';
import {json} from './workspace-common.js';
import {serviceRoles} from './crm-service-roles.js';
import {firstContact} from './customer-journey.js';

// The CRM member is the identity. A Chat Manager room is linked to Messaging
// API events only via the existing verified panel_line_sources mapping.
export async function linePipeline(env:Env,a:Actor,url:URL){
 if(a.role!=='operator_owner'||a.operator_id!=='tsp-primary-operator')fail(403,'僅台灣創業園業者管理員可查閱全部 LINE 客戶歷程');
 const q=(url.searchParams.get('q')||'').slice(0,100).trim(),stage=url.searchParams.get('stage')||'all';
 const stages=['joined','inquiry','documents','quote','verify','paused','case'];
 if(stage!=='all'&&!stages.includes(stage))fail(400,'無效歷程階段');
 const offset=Number(url.searchParams.get('offset')||0);
 if(!Number.isSafeInteger(offset)||offset<0||offset>10000000)fail(400,'無效頁碼');
 const base=`WITH verified AS MATERIALIZED (${firstContact}), dialogue AS MATERIALIZED (
  SELECT operator_id,room_key,count(*) cases,
   max(answer LIKE '%已成交%' OR answer LIKE '%完成簽約%' OR answer LIKE '%已完成付款%' OR answer LIKE '%已收到款項%' OR question LIKE '%已匯款%') sale_hint,
   max(answer LIKE '%已提供報價%' OR answer LIKE '%已發送報價%' OR answer LIKE '%已寄出報價%') quote_hint,
   max(question LIKE '%已提供文件%' OR question LIKE '%已上傳文件%' OR answer LIKE '%已收到文件%' OR answer LIKE '%已收到資料%') document_hint
  FROM dialogue_cases WHERE operator_id=? GROUP BY operator_id,room_key
 ), rooms AS MATERIALIZED (
  SELECT l.person_id,l.operator_id,l.room_key,s.api_user_id,
   (SELECT count(*) FROM dialogue_replies r WHERE r.operator_id=l.operator_id AND r.room_key=l.room_key) replies,
   d.cases IS NOT NULL has_dialogue,coalesce(d.sale_hint,0) sale_hint,coalesce(d.quote_hint,0) quote_hint,coalesce(d.document_hint,0) document_hint,
   EXISTS(SELECT 1 FROM private_document_pages d WHERE d.operator_id=l.operator_id AND d.room_key=l.room_key AND d.state='ready') document_seen,
   EXISTS(SELECT 1 FROM platform_line_events e WHERE e.channel_id=s.channel_id AND e.user_id=s.api_user_id AND e.source_type='user' AND e.kind='message' AND json_extract(e.message_detail,'$.type') IN ('image','file') AND NOT EXISTS(SELECT 1 FROM platform_line_unsends z WHERE z.channel_id=e.channel_id AND z.provider_message_id=e.provider_message_id)) attachment_seen
  FROM panel_links l JOIN crm_panel_uids u USING(operator_id,room_key)
  LEFT JOIN panel_line_sources s ON s.operator_id=l.operator_id AND s.room_key=l.room_key AND s.channel_id='2008257977'
  LEFT JOIN dialogue d ON d.operator_id=l.operator_id AND d.room_key=l.room_key
  WHERE l.operator_id=? AND u.oa='U49da51a4939ff030504d002cd688dd0b'
 ), per_person AS (
  SELECT r.person_id,r.operator_id,min(v.joined) joined,min(v.first_in) first_in,max(v.last_in) last_in,
   coalesce(sum(v.messages),0) messages,sum(r.replies) replies,max(r.has_dialogue) has_dialogue,max(r.document_seen) document_seen,max(r.attachment_seen) attachment_seen,
   max(r.sale_hint) historic_sale_hint,max(r.quote_hint) historic_quote_hint,max(r.document_hint) historic_document_hint
  FROM rooms r LEFT JOIN verified v ON v.user_id=r.api_user_id GROUP BY r.person_id,r.operator_id
 ), signals AS MATERIALIZED (
  SELECT v.operator_id,v.person_id,group_concat(DISTINCT CASE WHEN v.kind='need' THEN v.value END) needs,
   group_concat(DISTINCT CASE WHEN v.kind='followup' AND v.value<>'歷程已回補' THEN v.value END) progress,
   group_concat(DISTINCT CASE WHEN v.kind='company' THEN v.value END) company_hint,max(v.kind NOT IN ('risk','followup')) has_contact_signal
  FROM crm_line_signals v JOIN rooms x ON x.operator_id=v.operator_id AND x.person_id=v.person_id AND x.room_key=v.room_key
  GROUP BY v.operator_id,v.person_id
 ), evidence AS MATERIALIZED (
  SELECT p.id,p.name,p.company_name,p.updated_at,u.name owner,p.assigned_id,p.business_id,p.version,
   r.joined,r.first_in,r.last_in,r.messages,r.replies,r.has_dialogue,r.document_seen,r.attachment_seen,r.historic_sale_hint,r.historic_quote_hint,r.historic_document_hint,
   v.needs,v.progress,v.company_hint,v.has_contact_signal,
   (SELECT o.stage FROM opportunities o WHERE o.operator_id=p.operator_id AND (EXISTS(SELECT 1 FROM crm_case_requests c WHERE c.operator_id=p.operator_id AND c.person_id=p.id AND c.opportunity_id=o.id) OR (p.business_id IS NOT NULL AND o.business_id=p.business_id AND p.contact_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM contacts other WHERE other.operator_id=p.operator_id AND other.business_id=p.business_id AND other.id<>p.contact_id))) ORDER BY o.updated_at DESC,o.id DESC LIMIT 1) actual_stage
  FROM per_person r JOIN crm_people p ON p.operator_id=r.operator_id AND p.id=r.person_id AND p.status='active'
  LEFT JOIN staff_users u ON u.operator_id=p.operator_id AND u.id=p.assigned_id
  LEFT JOIN signals v ON v.operator_id=p.operator_id AND v.person_id=p.id
 ), rows AS (
  SELECT *,CASE WHEN actual_stage IS NOT NULL THEN 'case'
   WHEN instr(coalesce(progress,''),'待核對成交')>0 OR historic_sale_hint=1 THEN 'verify'
   WHEN instr(coalesce(progress,''),'暫緩決定')>0 OR instr(coalesce(progress,''),'拒絕聯絡')>0 THEN 'paused'
   WHEN instr(coalesce(progress,''),'已報價')>0 OR historic_quote_hint=1 THEN 'quote'
   WHEN document_seen=1 OR attachment_seen=1 OR historic_document_hint=1 OR instr(coalesce(progress,''),'客戶已傳附件')>0 OR instr(coalesce(progress,''),'客戶已提供文件')>0 THEN 'documents'
   WHEN messages>0 OR replies>0 OR has_dialogue=1 OR has_contact_signal=1 OR instr(coalesce(progress,''),'已有客戶來訊')>0 THEN 'inquiry'
   ELSE 'joined' END stage FROM evidence
 ) `;
 const args=[a.operator_id,a.operator_id];
 const where=" WHERE (instr(lower(name),lower(?)) OR instr(lower(company_name),lower(?)) OR instr(lower(coalesce(company_hint,'')),lower(?)) OR instr(lower(coalesce(needs,'')),lower(?)))";
 const selection=stage==='all'?'':' AND stage=?';
 const [counts,items,pending]=await env.DB.batch([
  stmt(env,base+'SELECT stage,count(*) n FROM rows'+where+' GROUP BY stage',...args,q,q,q,q),
  stmt(env,base+'SELECT * FROM rows'+where+selection+' ORDER BY updated_at DESC,id LIMIT 50 OFFSET ?',...args,q,q,q,q,...(stage==='all'?[]:[stage]),offset),
  stmt(env,base+'SELECT count(*) n FROM verified v WHERE NOT EXISTS(SELECT 1 FROM rooms r WHERE r.api_user_id=v.user_id)',...args)
 ]);
 const totals=Object.fromEntries(stages.map(s=>[s,Number(counts.results.find(x=>x.stage===s)?.n||0)]));
 return json({counts:totals,total:Object.values(totals).reduce((n,v)=>n+v,0),items:await serviceRoles(env,a.operator_id,items.results),offset,pending:Number(pending.results[0]?.n||0)});
}
