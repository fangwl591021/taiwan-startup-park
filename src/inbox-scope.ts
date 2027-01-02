import type {Actor,Env} from './types.js';
import {stmt} from './shared.js';
import {platformOperator,platformChannel} from './inbox-intake.js';

export const inboxJob=(a:Actor)=>a.policy?.job;
export async function inboxEnabled(env:Env,a:Actor){
 if(!['owner','desk','sales','lead'].includes(inboxJob(a)||''))return false;
 return !!await stmt(env,`SELECT 1 FROM crm_inbox_settings i JOIN crm_v2_settings v USING(operator_id)
 JOIN crm_audit_settings s USING(operator_id) JOIN workspace_modules w ON w.operator_id=i.operator_id AND w.module='crm'
 WHERE i.operator_id=? AND i.enabled=1 AND v.enabled=1 AND s.enabled=1 AND w.enabled=1`,a.operator_id).first();
}
// Verify the exact current OA configuration independently of the UI request.
export const channelScope=`((t.source='operator' AND EXISTS(SELECT 1 FROM line_connections c WHERE c.id=t.connection_id
 AND c.operator_id=t.operator_id AND c.channel_id=t.channel_id AND c.provider_id=t.provider_id AND c.destination=t.destination AND c.enabled=1))
 OR (t.source='platform' AND t.operator_id='${platformOperator}' AND t.channel_id='${platformChannel}' AND EXISTS(
 SELECT 1 FROM platform_line_account c WHERE c.basic_id='@tw_boss' AND c.messaging_channel_id=t.channel_id
 AND c.messaging_provider_id=t.provider_id AND c.destination=t.destination AND c.last_webhook_at<>'')))`;
// A known CRM association is authoritative. Unknown LINE identities remain distinct.
// An existing opportunity retains its canonical owner. Inbox transfer cannot grant rights to its records.
export const linkedPerson=`CASE WHEN t.source='operator' THEN (SELECT l.person_id FROM crm_line_links l JOIN line_contacts c
 ON c.operator_id=l.operator_id AND c.id=l.line_contact_id WHERE c.operator_id=t.operator_id AND c.connection_id=t.connection_id AND c.user_id=t.user_id)
 ELSE (SELECT l.person_id FROM panel_line_sources s JOIN panel_links l USING(operator_id,room_key)
 WHERE s.operator_id=t.operator_id AND s.channel_id=t.channel_id AND s.api_user_id=t.user_id) END`;
export const linkedCase=`(SELECT v.opportunity_id FROM line_contacts c JOIN conversations v ON v.operator_id=c.operator_id AND v.id=c.conversation_id
 WHERE t.source='operator' AND c.operator_id=t.operator_id AND c.connection_id=t.connection_id AND c.user_id=t.user_id)`;
export const canonicalOwner=`coalesce((SELECT owner_id FROM opportunities WHERE operator_id=t.operator_id AND id=${linkedCase}),
 (SELECT assigned_id FROM crm_people WHERE operator_id=t.operator_id AND id=(${linkedPerson})))`;
export function scope(a:Actor){
 const base='t.operator_id=? AND '+channelScope;
 const job=inboxJob(a);
 if(job==='owner')return {sql:base,args:[a.operator_id]};
 const canonical=`(${canonicalOwner} IS NULL OR ${canonicalOwner}=t.owner_id)`;
 const team="EXISTS(SELECT 1 FROM crm_current_jobs g JOIN staff_users u ON u.id=g.user_id AND u.operator_id=g.operator_id AND u.active=1 WHERE g.operator_id=t.operator_id AND g.user_id=t.owner_id AND g.team_id=? AND g.job IN ('sales','lead'))";
 if(job==='desk')return {sql:base+' AND t.owner_id IS NULL AND '+canonical,args:[a.operator_id]};
 if(job==='lead')return {sql:base+' AND '+canonical+' AND (t.owner_id IS NULL OR '+team+')',args:[a.operator_id,a.policy!.team]};
 if(job==='sales')return {sql:base+' AND '+canonical+' AND t.owner_id=?',args:[a.operator_id,a.id]};
 return {sql:'0',args:[]};
}
// In-flight mutation fence uses revision and active employment. A job or customer
// ownership change invalidates the original authorization before a write commits.
export const actorGuard=`EXISTS(SELECT 1 FROM crm_inbox_settings i JOIN crm_v2_settings v USING(operator_id)
 JOIN crm_audit_settings s USING(operator_id) JOIN workspace_modules w ON w.operator_id=i.operator_id AND w.module='crm'
 JOIN staff_users u ON u.operator_id=i.operator_id AND u.id=? AND u.active=1 AND u.role=?
 WHERE i.operator_id=? AND i.enabled=1 AND v.enabled=1 AND v.revision=? AND s.enabled=1 AND w.enabled=1)`;
export const actorArgs=(a:Actor)=>[a.id,a.role,a.operator_id,a.policy!.revision];
