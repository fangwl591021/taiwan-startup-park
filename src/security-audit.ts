import type {Actor,Database,Env,Result,Statement} from './types.js';
import {cookieToken,digest,fail,now,uid} from './shared.js';
import {category,describe,operations,panels,safeId} from './audit-catalog.js';

type Row=Record<string,any>;
type Outcome='success'|'denied'|'failed'|'conflict'|'replay'|'pending';
type Meta={raw:Statement;table:string;legacy?:{action:string;id:string|null;customer:string|null;ref:string}};
const metadata=new WeakMap<Statement,Meta>();
const facts=new WeakMap<Response,{count:number|null;replay:boolean;unavailable:boolean;contracts?:number;billing?:number}>();
export function jsonResponse(data:any,status=200,headers:Record<string,string>={}){
 const response=Response.json(data,{status,headers});
 const rows=Array.isArray(data)?data:[data?.items,data?.cases,data?.messages,data?.rows].find(Array.isArray);
 facts.set(response,{count:rows?.length??null,replay:data?.idempotent===true||data?.already_won===true,
  unavailable:data?.unavailable===true,contracts:data?.contracts?.length,billing:data?.invoices?.length});
 return response;
}
const columns='event_id operator_id actor_type actor_id actor_role_snapshot team_id category action resource_type resource_id customer_id request_id session_id_hash occurred_at_utc result reason_code source scope operation conditions query_hash count diff run_id retry'.split(' ');
function insert(db:Database,row:Row,guard=''){
 return db.prepare('INSERT INTO crm_audit_events('+columns.join(',')+') SELECT '+columns.map(()=>'?').join(',')+guard)
  .bind(...columns.map(k=>row[k]??null));
}
function alarm(request:string){console.error('CRM_AUDIT_WRITE_FAILED',request);}
async function failed(db:Database,row:Row){
 alarm(row.request_id);
 // Preserve the failed attempt only, never enqueue a rolled-back change as success.
 const recovery={...row,result:'failed',reason_code:'audit_unavailable',diff:null,resource_id:null,customer_id:null,count:null};
 try{
  await db.prepare('INSERT OR IGNORE INTO crm_audit_outbox(event_id,operator_id,payload,failed_at) VALUES(?,?,?,?)')
   .bind(row.event_id,row.operator_id,JSON.stringify(recovery),now()).run();
 }catch{console.error('CRM_AUDIT_OUTBOX_UNAVAILABLE',row.request_id);}
}
const unavailable=()=>fail(503,'操作稽核暫時無法寫入，請聯絡管理員');
const filters='q tag status stage actor resource action from to result source customer category owner owner_id business_id assigned_id operator_id industry region desired channel campaign module type period days tab campaign_id assigned region_id channel_id'.split(' ');
const settings=(db:Database,op:string)=>db.prepare('SELECT search_salt FROM crm_audit_settings WHERE operator_id=? AND enabled=1').bind(op).first<{search_salt:string}>();
export function canAudit(a:Actor){
 return a.role==='operator_owner'||a.role==='operator_sales'&&a.policy?.job==='lead'&&!!a.policy.team;
}

export class RequestAudit {
 readonly db:Database;
 readonly request=uid();
 private actor?:Actor;
 private op:string|null=null;
 private session:string|null=null;
 private salt='';
 private url:URL;
 private source='web';
 private operation:string;
 private target:ReturnType<typeof describe>;
 private customer:string|null=null;
 private conditions:string|null=null;
 private hash:string|null=null;
 private committed=false;
 private fault=false;
 private service:string|null=null;
 private run:string|null=null;
 private backfill?:{state:string;checked:number};
 private diff:Row={};
 enabled=false;
 constructor(private env:Env,private req:Request){
  this.db=env.DB;
  this.url=new URL(req.url);
  this.target=describe(this.url,req.method);
  this.operation=['GET','POST','PATCH','DELETE','PUT'].includes(req.method)?req.method:'other';
  if(this.target.type==='panel'){
   this.source='panel';
   if(this.url.pathname==='/api/staff-panel'&&!req.headers.has('x-tsp-panel'))this.target.action='login_success';
  }
 }
 async identify(a:Actor,newToken?:string){
  this.actor=a;
  await this.enable(a.operator_id);
  if(!this.enabled)return;
  const staff=this.req.headers.get('cookie')?.split(';').map(v=>v.trim()).find(v=>v.startsWith('__Host-tsp_staff='))?.slice(17);
  const panel=this.url.pathname==='/api/staff-panel';
  const token=newToken??(panel?this.req.headers.get('x-tsp-panel'):staff||cookieToken(this.req));
  if(token)this.session=await digest(this.salt+'|session|'+(panel?'panel:':'')+token);
  if(this.target.type==='customer')this.customer=this.target.resource;
  await this.search(filters.flatMap(key=>this.url.searchParams.has(key)?[[key,this.url.searchParams.get(key)!]]:[]));
 }
 async system(op:string,action:string){
  this.source='worker';this.service=action;
  this.target={type:'job',resource:null,action};
  await this.enable(op);
 }
 private async enable(op:string){
  this.op=op;
  let config;
  try{config=await settings(this.db,op);}catch{alarm(this.request);return unavailable();}
  if(!config)return;
  this.enabled=true;this.salt=config.search_salt;
  this.env.DB={prepare:sql=>this.db.prepare(sql),batch:statements=>this.batch(statements)};
 }
 async search(parts:string[][]){
  if(!this.enabled||!parts.length)return;
  this.conditions=parts.map(([k])=>k).join(',');
  this.hash=await digest(this.salt+'|filter|'+JSON.stringify(parts.map(([k,v])=>[k,v.trim().normalize('NFKC').toLowerCase()])));
 }
 async panel(d:Row){
  if(!this.enabled)return;
  const name=typeof d.action==='string'&&Object.hasOwn(panels,d.action)?d.action:'unknown';
  this.operation=name;
  this.target.action=panels[name]??'detail_view';
  if(name==='dailyWork')this.target.action=['take','save-step'].includes(d.entries?.mode)?'update':['today','pending','returning','unscheduled'].includes(d.entries?.mode)?'list_view':'detail_view';
  if(name==='crmSyncStatus'&&Number.isSafeInteger(d.entries?.run)){
   this.run=await digest(this.salt+'|backfill|'+this.actor!.id+'|'+d.entries.run);
   // The panel validates state and counts before writing its status row.
   this.backfill={state:d.entries.state,checked:d.entries.checked??0};
  }
  if(name==='search'||name==='crmList'&&d.query){
   this.target.action='customer_search';
   if(typeof d.query==='string')await this.search([['q',d.query]]);
  }
  if(['lineContent','linePreview','documents','vision'].includes(name))this.target.type='attachment';
  if(typeof d.room==='string'&&d.room){
   const attachment=['lineContent','linePreview'].includes(name)&&typeof d.entries==='string'?d.entries:'';
   this.target.resource=await digest(this.salt+'|room|'+d.room+'|'+attachment);
  }
 }
 person(id:unknown){this.customer=safeId(id);if(this.customer&&['lookup','open','crmFollowup','crmClassify','signals'].includes(this.operation))this.target.resource=this.customer;}
 profile(p:Row,values:Row){
  this.version(p.version);
  if(values.status!==undefined&&p.status!==values.status)this.target.action=values.status==='archived'?'archive':'restore';
  this.diff.changed=['name','company_name','phone','email','note','tags','status'].filter(k=>k in values&&p[k]!==values[k]);
 }
 version(v:unknown){if(typeof v==='number'&&Number.isSafeInteger(v))this.diff={before:v,after:v+1};}
 private event(action:string,result:Outcome,reason:string,extra:Row={}):Row{
  const a=this.actor,role=a?.policy?.job??a?.role;
  const anonymous=!a&&!this.service||this.target.action==='login_success'&&result!=='success';
  const team=a?.policy?.team;
  return {event_id:uid(),operator_id:this.op,request_id:this.request,occurred_at_utc:now(),category:category(action),action,
   actor_type:anonymous?'anonymous':this.service?'service':'staff',actor_id:anonymous?null:this.service??a?.id,
   actor_role_snapshot:anonymous?null:role,team_id:anonymous?null:team,session_id_hash:anonymous?null:this.session,source:this.source,
   scope:anonymous?'none':this.service?'job':role==='owner'||role==='operator_owner'?'operator':team?'team':'restricted',
   operation:this.operation,resource_type:this.target.type,result,reason_code:reason,run_id:this.service?this.request:this.run,retry:this.service?0:null,
   ...extra};
 }
 // The wrapper is private to this request. D1 receives only native statements.
 wrap(raw:Statement,sql:string,args:unknown[]):Statement{
  const table=sql.trim().match(/^(?:INSERT(?: OR \w+)? INTO|UPDATE(?: OR \w+)?|DELETE FROM)\s+(\w+)/i)?.[1];
  if(!table||table==='employee_login_limits'||table==='employee_sessions'&&sql.includes('expires_at<=')||table==='ai_call_ledger')return raw;
  const m:Meta={raw,table};
  if(table==='activity_events'){
   if(sql.includes("'crm_followup'"))m.legacy={action:'crm_followup',ref:String(args[0]),id:this.customer,customer:this.customer};
   else {
    const action=String(args[5]);
    if(!/^[a-z_]{2,64}$/.test(action)||/(_view|_read|_list|_search|_preview|_insights|_overview)$/.test(action)||['assistant_open','crm_policy_denied','panel_read'].includes(action))return raw;
    const d=JSON.parse(String(args[6])) as Row;
    const customer=safeId(d.person_id??(d.kind==='customers'?d.id:null));
    m.legacy={action,ref:String(args[0]),customer,id:safeId(d.id??d.resource_id??d.person_id??d.user_id??d.message_id??d.contact_id??d.connection_id??d.workspace_id??args[3]??args[2])};
   }
  }
  const wrapper:Statement={
   run:async()=>(await this.batch([wrapper]))[0],
   first:()=>raw.first(),all:()=>raw.all(),bind:(...v)=>this.wrap(raw.bind(...v),sql,v)
  };
  metadata.set(wrapper,m);
  return wrapper;
 }
 private async batch(statements:Statement[]):Promise<Result[]>{
  const meta=statements.map(s=>metadata.get(s));
  const primary=meta.findIndex(m=>m?.legacy);
  // Use the guarded history row as the commit point for risk reviews, including empty scans.
  const history=meta.findIndex(m=>['risk_reviews','monitor_group_reviews','review_history'].includes(m?.table??''));
  const anchor=primary>=0?primary:history>=0?history:meta.findIndex(Boolean);
  if(anchor<0)return this.db.batch(statements);
  const batch:Statement[]=[],positions:number[]=[],events=new Map<number,Row>();
  const {resource,action:routeAction,type}=this.target;
  const legacy=meta[anchor]!.legacy;
  const name=legacy?.action;
  let action=name&&Object.hasOwn(operations,name)?operations[name]:routeAction;
  if(routeAction==='archive'||routeAction==='restore')action=routeAction;
  if(name?.endsWith('_created')&&!Object.hasOwn(operations,name))action='create';
  // Incidental link synchronization never stands in for the actual read.
  if(category(action)==='READ'&&action!=='pii_reveal')action='update';
  if(name==='crm_sync_status')action='update';
  if(meta[anchor]?.table==='crm_line_signals')action='update';
  const customer=legacy?.customer??this.customer??(type==='customer'?legacy?.id:null);
  const diff={...this.diff};
  if(legacy)diff.activity_ref=legacy.ref;
  if(action==='credential_reset')diff.credential_changed=true;
  if(action==='pii_reveal'){delete diff.after;delete diff.before;}
  const extra={customer_id:customer,resource_id:legacy?.id??resource,operation:name??this.operation,
    diff:Object.keys(diff).length?JSON.stringify(diff):null};
  const required:string[]=[];
  const append=(row:Row,requireWithActivity=false)=>{
   if(requireWithActivity)required.push(row.event_id);
   events.set(batch.length,row);
   // Immediately after an existing guarded write. Preserve changes()>0 for its
   // successor, including P1's single-row CAS guard and the contact mirror.
   batch.push(insert(this.db,row,' WHERE changes()>0'));
  };
  statements.forEach((s,i)=>{
   positions.push(batch.length);
   const m=meta[i];
   batch.push(m?.raw??s);
   if(i===anchor||m?.table==='crm_line_signals'||m?.table==='review_flags'&&primary<0&&history<0){
    append(this.event(action,'success','committed',extra),i===primary);
    if(name==='crm_sync_status'&&this.backfill){
     // Separate the authenticated reporter from the extension's reported job state.
     const {state,checked}=this.backfill;
     const result=state==='completed'?'success':state==='partial'?'failed':state==='stopped'?'failed':'pending';
     append(this.event('backfill',result,'panel_reported_'+state,{
      actor_type:'service',actor_id:'panel_sync',actor_role_snapshot:null,team_id:null,scope:'job',session_id_hash:null,
      resource_type:'job',operation:'crmSyncStatus',count:checked,retry:0
     }),true);
    }
    if(name==='crm_job_changed'){
     append(this.event('role_changed','success','committed',extra),true);
     append(this.event('session_revoked','success','grant_invalidation',extra),true);
    }
   }
   if(['sessions','employee_sessions'].includes(m?.table??'')&&['employee_password_set','staff_status'].includes(name??'')){
    append(this.event('session_revoked','success','revoked',extra));
   }
  });
  // crm_followup alone uses a stable activity ID and INSERT OR IGNORE on replay.
  if(legacy&&legacy.action!=='crm_followup'&&required.length){
   // A trigger that silently ignores an insert must also abort the mutation.
   // Check the unique activity ID from this request, so a skipped CAS remains a no-op.
   // Raise an SQL error inside D1's transaction, exactly as in P1's receipt guard.
   batch.push(this.db.prepare(`SELECT CASE WHEN EXISTS(
    SELECT 1 FROM activity_events WHERE operator_id=? AND id=?)
    AND (SELECT count(*) FROM crm_audit_events WHERE event_id IN (${required.map(()=>'?').join(',')}))<>?
    THEN json('audit missing') ELSE 1 END`).bind(this.op,legacy.ref,...required,required.length));
  }
  try{
   const results=await this.db.batch(batch);
   if([...events.keys()].some(i=>results[i].meta.changes>0))this.committed=true;
   return positions.map(i=>results[i]);
  }catch(e){
   // Expected domain conflicts are reported by the existing handler, not
   // transformed into a new write or retried as a different mutation.
   if(!/crm_inbox_receipts|crm_v2_receipts|UNIQUE constraint failed: (?!crm_audit)|overlap|overpayment|invalid_refund|receivable_closed|receivable_balance|subscription_unpaid|foreign key constraint|CHECK constraint failed: (?!crm_audit)/i.test(String(e))){
    this.fault=true;
    await failed(this.db,events.values().next().value!);
    return unavailable();
   }
   throw e;
  }
 }
 private async record(events:Row[]){
  try{
   const results=await this.db.batch(events.map(row=>insert(this.db,row)));
   if(results.some(r=>r.meta.changes<1))throw Error('audit missing');
  }catch{
   for(const row of events)await failed(this.db,row);
   return unavailable();
  }
 }
 async finish(res:Response){
  if(this.fault)return unavailable();
  if(!this.enabled){
   if(this.op||res.ok||![401,403,429].includes(res.status)&&this.target.action!=='login_success')return;
   // Anonymous perimeter events have no operator. Never infer one from a username.
   if(!await this.db.prepare('SELECT 1 FROM crm_audit_settings WHERE enabled=1 AND anonymous_access=1 LIMIT 1').first())return;
  }
  const fact=facts.get(res);
  const status=fact?.unavailable?410:res.status;
  const {action,resource,type}=this.target;
  if(status>=400){
   const isDenied=[401,403,404].includes(status);
   const result=status===409?'conflict':isDenied?'denied':'failed';
   const reason='http_'+status;
   const list=[this.event(action==='login_success'?'login_failure':action,result,reason)];
   if(isDenied&&action!=='login_success')list.push(this.event('permission_denied','denied',reason));
   if(action==='export_request'||action==='audit_export')list.push(this.event(isDenied?'export_denied':'export_failed',result,reason));
   return this.record(list);
  }
  const read=category(action)==='READ'&&action!=='pii_reveal';
  if(this.committed&&!read)return;
  const replay=type!=='platform-runtime'&&(fact?.replay||!read&&category(action)==='WRITE'&&!this.committed);
  const result=replay?'replay':'success';
  const extra={resource_id:resource,customer_id:this.customer,conditions:this.conditions,query_hash:this.hash,count:fact?.count};
  const list=[this.event(action,result,replay?'no_change':'api_returned',extra)];
  if(fact?.contracts!=null){
   if(action==='contract_view')list[0].count=fact.contracts;
   else list.push(this.event('contract_view','success','api_returned',{...extra,count:fact.contracts}));
  }
  if(fact?.billing!=null)list.push(this.event('billing_view','success','api_returned',{...extra,count:fact.billing}));
  if(type==='platform-runtime'&&!read)list[0].reason_code='external_response';
  await this.record(list);
 }
}
export function requestEnv(req:Request,env:Env){
 const scoped={...env};
 scoped.auditTrail=new RequestAudit(scoped,req);
 return scoped;
}
export async function complete(env:Env,res:Response){
 try{await env.auditTrail?.finish(res);return res;}
 catch{alarm(env.auditTrail?.request??'unknown');return Response.json({error:'操作稽核異常，請聯絡管理員'},{status:503,headers:{'Cache-Control':'no-store'}});}
}
// A service marker is appended to the SAME batch as its fenced result.
// No retry here can redispatch a LINE message.
export function serviceMark(env:Env,op:string,action:string,run:string,reason:string,result:Outcome='success',retry=0,resource:string|null=null,conditional=true){
 const db=env.auditTrail?.db??env.DB;
 const row={event_id:uid(),operator_id:op,request_id:run,run_id:run,occurred_at_utc:now(),category:'SYSTEM',action,
  actor_type:'service',actor_id:action,source:'worker',scope:'job',operation:'worker',resource_type:'job',resource_id:safeId(resource),result,reason_code:reason,retry};
 const guard=' WHERE '+(conditional?'changes()>0 AND ':'')+'EXISTS(SELECT 1 FROM crm_audit_settings WHERE operator_id=? AND enabled=1)';
 return db.prepare('INSERT INTO crm_audit_events('+columns.join(',')+') SELECT '+columns.map(()=>'?').join(',')+guard)
  .bind(...columns.map(k=>(row as Row)[k]??null),op);
}
export function background(env:Env):Env{return {...env,DB:env.auditTrail?.db??env.DB,auditTrail:undefined};}
export async function reconcile(env:Env){
 const db=env.DB;
 const pending=await db.prepare('SELECT event_id,payload FROM crm_audit_outbox ORDER BY attempts,failed_at,event_id LIMIT 25').all<{event_id:string;payload:string}>();
 for(const r of pending.results){
  try{
   const row=JSON.parse(r.payload);
   if(row.event_id!==r.event_id||row.result!=='failed'||row.reason_code!=='audit_unavailable')throw Error('outbox mismatch');
   await db.batch([insert(db,row),db.prepare('DELETE FROM crm_audit_outbox WHERE event_id=? AND changes()=1').bind(r.event_id)]);
  }catch{
   alarm(r.event_id);
   await db.prepare('UPDATE crm_audit_outbox SET attempts=attempts+1 WHERE event_id=?').bind(r.event_id).run();
  }
 }
 const checks=await db.prepare(`SELECT s.operator_id op FROM crm_audit_settings s LEFT JOIN crm_audit_checks c USING(operator_id)
 WHERE s.enabled=1 AND (c.checked_at IS NULL OR c.checked_at<?) ORDER BY c.checked_at,s.operator_id LIMIT 10`)
  .bind(new Date(Date.now()-86400000).toISOString()).all<{op:string}>();
 for(const {op} of checks.results){
  const id=uid();
  const [,v]=await db.batch([db.prepare(`INSERT INTO crm_audit_checks(operator_id,expected) VALUES(?,0) ON CONFLICT DO NOTHING`).bind(op),
   db.prepare(`UPDATE crm_audit_checks SET checked_at=?,verified=(expected=(SELECT count(*) FROM crm_audit_events WHERE operator_id=?)
   AND (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN ('cae_no_change','cae_no_erase','cae_no_replace','cae_count'))=4)
   WHERE operator_id=? RETURNING verified`).bind(now(),op,op)]);
  const ok=v.results[0]?.verified===1;
  if(!ok)console.error('CRM_AUDIT_INTEGRITY_FAILED',id);
  await serviceMark(env,op,'integrity_check',id,ok?'count_verified':'integrity_mismatch',ok?'success':'failed',0,null,false).run();
 }
}
