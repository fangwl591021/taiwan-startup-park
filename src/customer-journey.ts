import type {Actor,Env} from './types.js';
import {stmt,fail,audit,digest} from './shared.js';
import {json} from './workspace-common.js';

// One verified source. Chat Manager room IDs are not Messaging API user IDs.
// Use the event log as the durable intake queue; a verified binding moves a
// lead into the named CRM view without creating a second CRM identity.
export const platformAccount=`a.id=1 AND a.messaging_channel_id='2008257977' AND a.basic_id='@tw_boss'
 AND length(a.destination)=33 AND a.last_webhook_at<>''`;
export const intake=` FROM platform_line_events e JOIN platform_line_account a
 ON a.id=e.account_id AND a.messaging_channel_id=e.channel_id
 WHERE ${platformAccount} AND e.source_type='user' AND e.event_at>0
 AND e.user_id<>a.destination AND e.user_id<>'U49da51a4939ff030504d002cd688dd0b' AND length(e.user_id)=33 AND substr(e.user_id,1,1)='U'
 AND substr(e.user_id,2) NOT GLOB '*[^0-9a-f]*'
 AND ((e.kind='follow' AND COALESCE(json_extract(e.message_detail,'$.isUnblocked'),0)=0) OR (e.kind='message' AND length(e.provider_message_id) BETWEEN 10 AND 24 AND e.provider_message_id NOT GLOB '*[^0-9]*'
 AND (SELECT COUNT(*) FROM platform_line_events v WHERE v.channel_id=e.channel_id
 AND v.provider_message_id=e.provider_message_id AND v.kind='message')=1
 AND NOT EXISTS(SELECT 1 FROM platform_line_unsends z WHERE z.channel_id=e.channel_id AND z.provider_message_id=e.provider_message_id)))`;
const contactMetrics=`
 MIN(CASE WHEN e.kind='follow' THEN e.event_at END) joined,
 MIN(CASE WHEN e.kind='message' THEN e.event_at END) first_in,
 MAX(CASE WHEN e.kind='message' THEN e.event_at END) last_in,
 COUNT(DISTINCT CASE WHEN e.kind='message' THEN e.provider_message_id END) messages,
 MAX(e.event_at) last_at ${intake}`;
export const firstContact=`SELECT e.user_id,${contactMetrics} GROUP BY e.user_id`;

const mapping=` FROM panel_line_sources s JOIN crm_panel_uids u USING(operator_id,room_key)
 JOIN panel_links l USING(operator_id,room_key)
 JOIN crm_people p ON p.operator_id=l.operator_id AND p.id=l.person_id AND p.status='active'
 LEFT JOIN staff_users f ON f.id=p.assigned_id AND f.operator_id=p.operator_id
 WHERE s.operator_id=? AND s.channel_id='2008257977' AND u.oa='U49da51a4939ff030504d002cd688dd0b'
 AND NOT EXISTS(SELECT 1 FROM line_connections n JOIN line_contacts c ON c.operator_id=n.operator_id AND c.connection_id=n.id
 JOIN crm_line_links cl ON cl.operator_id=c.operator_id AND cl.line_contact_id=c.id
 WHERE n.operator_id=s.operator_id AND n.enabled=1 AND n.destination=u.oa AND c.user_id=u.line_uid AND cl.person_id<>p.id)`;

// Lightweight polling never returns a directory or message bodies.
export async function activityStamp(env:Env,a:Actor){
 const v=await stmt(env,`SELECT
 (SELECT MAX(e.rowid) FROM platform_line_events e JOIN platform_line_account a
 ON a.id=e.account_id AND a.messaging_channel_id=e.channel_id WHERE ${platformAccount} AND e.source_type='user'
 AND e.kind IN ('follow','message','unsend')) event,
 (SELECT MAX(linked_at) FROM panel_line_sources WHERE operator_id=? AND channel_id='2008257977') linked,
 (SELECT MAX(rowid) FROM activity_events WHERE operator_id=? AND action IN
 ('crm_person_created','panel_link','panel_unlink','opportunity_won','contract_status_changed','subscription_status_changed','crm_followup')) changed`,a.operator_id,a.operator_id).first();
 return json({stamp:await digest(JSON.stringify(v))});
}

export async function leadList(env:Env,a:Actor,category:string,offset:number){
 const conditions:Record<string,string>={
  all:'1',waiting:'line_uid IS NULL',silent:'messages=0 AND joined IS NOT NULL',
  reply:'last_in IS NOT NULL AND (last_reply IS NULL OR last_reply<last_in)',
  followup:"stage IN ('contact','paused','onboarding')",billing:"stage='billing'",won:"stage='won'"
 };
 if(!Object.hasOwn(conditions,category))fail(400,'未知的跟進狀態');
 const op=a.operator_id;
 const base=`WITH contact AS (${firstContact}), known AS (
  SELECT s.api_user_id,u.line_uid,p.name,p.id pid,s.room_key,u.operator_id,f.name assigned ${mapping}
 ), leads AS (
  SELECT k.pid,k.name,k.line_uid,k.assigned,c.joined,c.first_in,c.last_in,c.messages,c.last_at,
   o.stage,o.next_action,o.followup_at,staff.name owner,
   (SELECT MAX(unixepoch(substr(r.label_time,1,11)||printf('%02d',CAST(substr(r.label_time,12) AS INTEGER))||substr(r.label_time,instr(r.label_time,':')),'-8 hours')*1000+59999)
    FROM dialogue_replies r WHERE r.operator_id=k.operator_id AND r.room_key=k.room_key
    AND r.label_time GLOB '????-??-?? *:*') last_reply,
   (SELECT value FROM crm_line_signals v WHERE v.operator_id=k.operator_id AND v.person_id=k.pid AND v.kind='source' ORDER BY v.created_at DESC LIMIT 1) origin,
   (SELECT group_concat(DISTINCT value) FROM crm_line_signals v WHERE v.operator_id=k.operator_id AND v.person_id=k.pid AND v.kind='need') needs
  FROM contact c LEFT JOIN known k ON k.api_user_id=c.user_id
  LEFT JOIN opportunities o ON o.operator_id=k.operator_id AND o.id=(SELECT r.opportunity_id FROM crm_case_requests r
   WHERE r.operator_id=k.operator_id AND r.person_id=k.pid ORDER BY r.created_at DESC,r.opportunity_id DESC LIMIT 1)
  LEFT JOIN staff_users staff ON staff.operator_id=o.operator_id AND staff.id=o.owner_id
  WHERE k.line_uid IS NOT NULL OR NOT EXISTS(SELECT 1 FROM panel_line_sources z WHERE z.channel_id='2008257977' AND z.api_user_id=c.user_id)
 ) `;
 const [counts,rows]=await env.DB.batch([
  stmt(env,base+'SELECT '+Object.entries(conditions).map(([k,cond])=>'COUNT(*) FILTER(WHERE '+cond+') AS "' +k+'"').join(',')+' FROM leads',op),
  stmt(env,base+'SELECT * FROM leads WHERE '+conditions[category]+' ORDER BY ('+conditions.reply+') DESC,last_at DESC,line_uid LIMIT 25 OFFSET ?',op,offset),
  audit(env,a,null,null,'crm_leads_view',{category,offset})
 ]);
 return json({counts:counts.results[0],items:rows.results});
}

export async function interactions(env:Env,a:Actor,pid:string,key:string){
 const link=await stmt(env,'SELECT s.api_user_id uid'+mapping+' AND s.room_key=? AND p.id=?',a.operator_id,key,pid).first<{uid:string}>();
 if(!link)return null;
 return stmt(env,`SELECT ${contactMetrics} AND e.user_id=? GROUP BY e.user_id`,link.uid).first();
}

// Count a service once, on its first documented activation. No drafts,
// trial-only subscriptions, quoted amounts or payment changes become sales.
export const activations=`SELECT e.operator_id,e.business_id,e.action,json_extract(e.detail,'$.id') item_id,
 MIN(e.created_at) activated_at FROM activity_events e
 WHERE e.operator_id=? AND e.action IN ('contract_status_changed','subscription_status_changed')
 AND json_valid(e.detail) AND json_extract(e.detail,'$.status')='active'
 GROUP BY e.operator_id,e.business_id,e.action,item_id`;
export const services=`SELECT c.operator_id,c.business_id,c.id,'contract_status_changed' action,
 '借址登記 · '||l.name name,c.starts_on,c.ends_on,c.amount,c.status,c.renewal_of IS NOT NULL renewal
 FROM address_contracts c JOIN locations l ON l.id=c.location_id AND l.operator_id=c.operator_id
 WHERE c.status IN ('active','ended')
 UNION ALL SELECT operator_id,business_id,id,'subscription_status_changed',plan_name,starts_on,ends_on,amount,status,
 renewal_of IS NOT NULL FROM subscriptions WHERE status IN ('active','paused','cancelled')`;
export async function purchases(env:Env,a:Actor,bid:string|null){
 if(!bid)return [];
 const money=a.role==='operator_owner'||a.role==='operator_sales';
 const result=await stmt(env,`WITH activated AS (${activations}), items AS (${services})
 SELECT i.name,i.starts_on,i.ends_on,i.renewal,i.status,x.activated_at${money?',i.amount':''}
 FROM items i LEFT JOIN activated x ON x.operator_id=i.operator_id AND x.business_id=i.business_id
 AND x.action=i.action AND x.item_id=i.id
 WHERE i.operator_id=? AND i.business_id=? AND (i.status='active' OR x.activated_at IS NOT NULL)
 ORDER BY i.starts_on DESC,i.id DESC`,a.operator_id,a.operator_id,bid).all();
 return result.results;
}

export const saleDate=`(SELECT MAX(e.created_at) FROM activity_events e WHERE e.operator_id=o.operator_id
 AND e.opportunity_id=o.id AND e.business_id=o.business_id AND e.action='opportunity_won')`;
