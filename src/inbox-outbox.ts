import type {Env,Actor} from './types.js';
import {stmt,uid,now,fail} from './shared.js';
import {background,serviceMark} from './security-audit.js';
import {decryptStoredSecret,lineSecret} from './line-credentials.js';
import {channelScope,canonicalOwner} from './inbox-scope.js';
type Row=Record<string,any>;
export const sendSwitch=(env:Env)=>['staging','production'].includes(env.APP_ENV||'')&&env.LINE_SEND_ENABLED==='on';

export async function inboxToken(env:Env,t:Row){
 if(t.source==='operator')return (await lineSecret(env,t.connection_id)).channelAccessToken;
 const row=await stmt(env,"SELECT encrypted_messaging FROM platform_line_account WHERE id=1 AND basic_id='@tw_boss' AND messaging_channel_id=? AND messaging_provider_id=? AND destination=?",t.channel_id,t.provider_id,t.destination).first<Row>();
 return row&&(await decryptStoredSecret(env,'__platform_messaging__','messaging:'+t.channel_id,row.encrypted_messaging)).channelAccessToken;
}
// Shared LINE transport. A retry key has a bounded usable lifetime. Receipt is
// provider acceptance only; timeout or unavailable storage cannot prove delivery.
export async function pushText(env:Env,token:string,recipient:string,body:string,retryKey:string){
 return (env.HTTP||fetch)('https://api.line.me/v2/bot/message/push',{method:'POST',headers:{
  'Content-Type':'application/json',Authorization:'Bearer '+token,'X-Line-Retry-Key':retryKey
 },body:JSON.stringify({to:recipient,messages:[{type:'text',text:body}]}),signal:AbortSignal.timeout(10000),redirect:'error'});
}
export async function dispatchInbox(env:Env,operator?:string){
 env=background(env);
 if(!sendSwitch(env))return {processed:0,disabled:true};
 const run=uid(),time=Date.now();
 const due=(await stmt(env,`SELECT q.* FROM crm_inbox_outbox q JOIN crm_inbox_settings i USING(operator_id)
 WHERE i.enabled=1 AND i.sends_enabled=1 AND ((q.state IN ('queued','retry','unknown') AND q.next_attempt_at<=?) OR (q.state='sending' AND q.lease_until<?))
 ${operator?'AND q.operator_id=?':''} ORDER BY q.created_at LIMIT 20`,time,time,...(operator?[operator]:[])).all<Row>()).results;
 let processed=0;
 for(const q of due){
  const lease=uid();
  const result=await stmt(env,`UPDATE crm_inbox_outbox SET state='sending',lease_token=?,lease_until=? WHERE id=? AND operator_id=?
   AND ((state IN ('queued','retry','unknown') AND next_attempt_at<=?) OR (state='sending' AND lease_until<?))`,lease,time+60000,q.id,q.operator_id,time,time).run();
  if(!result.meta.changes)continue;
  async function finish(state:string,reason:string,next=0,requestId:string|null=null){
   const accepted=state==='accepted'?Date.now():null;
   await env.DB.batch([
    stmt(env,`UPDATE crm_inbox_threads SET last_reply_at=max(coalesce(last_reply_at,0),?),
     status=CASE WHEN last_customer_at=? AND last_customer_id=? AND status='open' THEN 'waiting' ELSE status END
     WHERE id=? AND ? IS NOT NULL AND EXISTS(SELECT 1 FROM crm_inbox_outbox WHERE id=? AND lease_token=?)`,accepted,q.customer_at,q.customer_event,q.thread_id,accepted,q.id,lease),
    stmt(env,'UPDATE crm_inbox_outbox SET state=?,last_error=?,next_attempt_at=?,provider_request_id=?,accepted_at=?,lease_token=NULL,lease_until=NULL WHERE id=? AND lease_token=?',state,reason,next,requestId,accepted,q.id,lease),
    serviceMark(env,q.operator_id,'worker_delivery',run,state,state==='accepted'?'success':'failed',q.attempts,q.id)
   ]);
  }
  if(q.attempts>=5||q.first_attempt_at&&time-q.first_attempt_at>=23*3600000){await finish('needs_review','retry_window_or_attempt_limit');continue;}
  const allowed=()=>stmt(env,`SELECT t.* FROM crm_inbox_threads t JOIN crm_inbox_settings i USING(operator_id)
   JOIN crm_v2_settings v USING(operator_id) JOIN crm_audit_settings s USING(operator_id)
   JOIN workspace_modules w ON w.operator_id=t.operator_id AND w.module='crm'
   JOIN staff_users u ON u.operator_id=t.operator_id AND u.id=t.owner_id AND u.active=1
   LEFT JOIN crm_current_jobs g ON g.operator_id=u.operator_id AND g.user_id=u.id
   WHERE t.id=? AND t.operator_id=? AND t.owner_id=? AND t.lock_version=? AND t.user_id=?
   AND i.enabled=1 AND i.sends_enabled=1 AND v.enabled=1 AND s.enabled=1 AND w.enabled=1
   AND (u.role='operator_owner' OR u.role='operator_sales' AND coalesce(g.job,'sales') IN ('sales','lead'))
   AND (${canonicalOwner} IS NULL OR ${canonicalOwner}=t.owner_id) AND ${channelScope}
   AND EXISTS(SELECT 1 FROM crm_inbox_outbox WHERE id=? AND lease_token=?)`,
   q.thread_id,q.operator_id,q.actor_id,q.lock_version,q.recipient,q.id,lease).first<Row>();
  const t=await allowed();
  if(!t){await finish('blocked','authorization_or_recipient_changed');continue;}
  const token=await inboxToken(env,t);
  if(!token||!await allowed()){await finish('blocked','configuration_or_authorization_changed');continue;}
  // Fence the attempt and audit before invoking the provider.
  await env.DB.batch([
   stmt(env,'UPDATE crm_inbox_outbox SET attempts=attempts+1,first_attempt_at=coalesce(first_attempt_at,?) WHERE id=? AND lease_token=?',time,q.id,lease),
   serviceMark(env,q.operator_id,'worker_delivery',run,'dispatching','pending',q.attempts,q.id)
  ]);
  if(!await allowed()){await finish('blocked','authorization_changed');continue;}
  let response:Response;
  const next=time+Math.min(3600000,30000*2**q.attempts);
  try{response=await pushText(env,token,q.recipient,q.body,q.retry_key);}
  catch{await finish('unknown','network_result_unknown',next);processed++;continue;}
  try{
   const requestId=response.headers.get('x-line-request-id');
   if(response.ok||response.status===409&&response.headers.get('x-line-accepted-request-id'))await finish('accepted','provider_accepted',0,requestId);
   else if(response.status===429||response.status>=500)await finish('retry','provider_'+response.status,next,requestId);
   else await finish('failed','provider_'+response.status,0,requestId);
  }finally{await response.body?.cancel().catch(()=>{});}
  processed++;
 }
 return {processed,disabled:false};
}
export async function legacyInboxGuard(env:Env,a:Actor,conversation:string){
 // Keep legacy reads. Once the shared inbox manages this exact recipient,
 // prevent a second CRM sender for the same official channel.
 if(await stmt(env,`SELECT 1 FROM crm_inbox_settings i JOIN crm_inbox_threads t USING(operator_id)
 JOIN line_contacts c ON c.operator_id=t.operator_id AND c.connection_id=t.connection_id AND c.user_id=t.user_id
 WHERE i.operator_id=? AND i.enabled=1 AND t.source='operator' AND c.conversation_id=? AND t.channel_id=(SELECT channel_id FROM line_connections WHERE id=c.connection_id)`,a.operator_id,conversation).first())
  fail(409,'此對話已納入 LINE 共用客服中心，請在共用客服中心接手回覆');
}
