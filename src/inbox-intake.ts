import type {Env,Statement} from './types.js';
import {stmt,uid,now} from './shared.js';
import {deadline,type InboxHours} from './inbox-time.js';
type Identity={source:'operator'|'platform';operator_id:string;connection_id:string;channel_id:string;provider_id:string;destination:string};
type Event={type:string;webhookEventId:string;timestamp:number;source?:{type?:string;userId?:string};message?:{id?:string;type?:string}};
export const platformOperator='tsp-primary-operator';
export const platformChannel='2008257977';
export async function intakeStatements(env:Env,identity:Identity,events:Event[],guard='1',guardArgs:unknown[]=[]):Promise<Statement[]>{
 const settings=await stmt(env,`SELECT s.* FROM crm_inbox_settings s JOIN crm_v2_settings v USING(operator_id)
 JOIN workspace_modules m ON m.operator_id=s.operator_id AND m.module='crm'
 WHERE s.operator_id=? AND s.enabled=1 AND v.enabled=1 AND m.enabled=1 AND EXISTS(SELECT 1 FROM crm_audit_settings a WHERE a.operator_id=s.operator_id AND a.enabled=1)`,identity.operator_id).first<InboxHours>();
 if(!settings)return [];
 const commands:Statement[]=[];
 for(const e of events){
  const user=e.source?.userId;
  if(e.timestamp>253402300799999||e.type!=='message'||e.source?.type!=='user'||!user||!/^U[0-9a-f]{32}$/.test(user)||!e.message?.id||user===identity.destination)continue;
  const {operator_id,source,connection_id,channel_id,provider_id,destination}=identity;
  const tuple=[operator_id,source,connection_id,channel_id,provider_id,destination,user];
  // All parameters come from the already verified webhook configuration and event.
  // Insert/update only if the event exists in the durable source, and never reopen on redelivery.
  const exists=source==='operator'
   ?"EXISTS(SELECT 1 FROM line_events WHERE operator_id=? AND connection_id=? AND event_id=? AND user_id=? AND kind='message')"
   :"EXISTS(SELECT 1 FROM platform_line_events WHERE channel_id=? AND event_id=? AND user_id=? AND source_type='user' AND kind='message')";
  const sourceArgs=source==='operator'?[operator_id,connection_id,e.webhookEventId,user]:[channel_id,e.webhookEventId,user];
  const tombstone=source==='operator'
   ?'NOT EXISTS(SELECT 1 FROM line_unsends WHERE connection_id=? AND provider_message_id=?)'
   :'NOT EXISTS(SELECT 1 FROM platform_line_unsends WHERE channel_id=? AND provider_message_id=?)';
  const due=deadline(e.timestamp,settings);
  commands.push(stmt(env,`INSERT INTO crm_inbox_threads(id,operator_id,source,connection_id,channel_id,provider_id,destination,user_id,last_customer_at,last_customer_id,sla_due,created_at)
   SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guard} AND ${exists} AND ${tombstone}
   AND EXISTS(SELECT 1 FROM crm_inbox_settings i JOIN crm_v2_settings v USING(operator_id) JOIN crm_audit_settings a USING(operator_id) JOIN workspace_modules w ON w.operator_id=i.operator_id AND w.module='crm' WHERE i.operator_id=? AND i.enabled=1 AND v.enabled=1 AND a.enabled=1 AND w.enabled=1)
   ON CONFLICT(operator_id,source,connection_id,channel_id,provider_id,destination,user_id) DO UPDATE SET
   status='open', version=version+1,last_customer_at=excluded.last_customer_at,last_customer_id=excluded.last_customer_id,
   sla_due=CASE WHEN crm_inbox_threads.status='open' THEN min(crm_inbox_threads.sla_due,excluded.sla_due) ELSE excluded.sla_due END
   WHERE (excluded.last_customer_at,excluded.last_customer_id)>(crm_inbox_threads.last_customer_at,crm_inbox_threads.last_customer_id)`,
   uid(),...tuple,e.timestamp,e.webhookEventId,due,now(),...guardArgs,...sourceArgs,source==='operator'?connection_id:channel_id,e.message.id,operator_id));
  commands.push(stmt(env,`INSERT OR IGNORE INTO crm_sla_tasks SELECT t.operator_id,t.id,t.last_customer_id,t.sla_due,? FROM crm_inbox_threads t
   WHERE t.operator_id=? AND t.source=? AND t.connection_id=? AND t.channel_id=? AND t.provider_id=? AND t.destination=? AND t.user_id=? AND t.last_customer_id=? AND changes()>0`,now(),...tuple,e.webhookEventId));
 }
 return commands;
}
