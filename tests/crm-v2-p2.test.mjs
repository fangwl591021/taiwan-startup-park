import test from 'node:test';
import assert from 'node:assert/strict';
import {database,seed} from '../scripts/database.mjs';
import worker from '../dist/worker.js';
import entry from '../platform/runtime/staff-entry.mjs';
import {passwordHash,passwordCheck} from '../platform/runtime/password.mjs';
import {staffOrigin,setEmployee} from '../dist/employee.js';
const base='http://127.0.0.1:8787',v='/crm/v2/',id=()=>crypto.randomUUID();
const fresh=()=>({request_key:id()});
const phone='0900-000-000',email='demo@example.invalid';
async function fixture(t,enabled=true){
 const db=database(),s=db.sqlite;t.after(()=>db.close());seed(db);
 const env={APP_ENV:'local',DEMO_MODE:'on',DB:db,LINE_SEND_ENABLED:'off',HTTP:()=>assert.fail('no outbound')};
 s.exec(`INSERT INTO staff_users VALUES ('desk','op-a','總機','operator_sales',1),('lead','op-a','主管','operator_sales',1),('lead-2','op-a','主管二','operator_sales',1);
 INSERT INTO crm_v2_settings(operator_id,enabled,reminder_days) VALUES('op-a',${enabled?1:0},7),('op-b',1,7);
 INSERT INTO crm_teams VALUES('op-a','red','第一組','owner-a','2026-01-01'),('op-a','blue','第二組','owner-a','2026-01-01');
 INSERT INTO crm_people(id,operator_id,name,phone,email,source,created_at,updated_at) VALUES('new','op-a','林小姐','0900-000-000','demo@example.invalid','manual_crm','2026-01-01','2026-01-01');`);
 if(enabled)for(const [user,job,team] of [['desk','desk',null],['lead','lead','red'],['lead-2','lead','blue'],['sales-a1','sales','red'],['sales-a2','sales','red'],['sales-a3','sales','blue']])
  s.prepare("INSERT INTO crm_staff_role_grants VALUES('op-a',?,1,?,?,'owner-a','2026-01-01')").run(user,job,team);
 s.exec("INSERT INTO crm_audit_settings(operator_id,enabled,anonymous_access) VALUES('op-a',1,1),('op-b',1,0)");
 const cookies={};
 async function call(user,path,data,expected=200,method=data?'POST':'GET',origin=base){
  const res=await worker.fetch(new Request(base+'/api'+path,{method,headers:{origin,'X-Requested-With':'tsp','content-type':'application/json',cookie:cookies[user]||''},body:JSON.stringify(data)}),env);
  assert.equal(res.headers.get('cache-control'),'no-store');
  const out=await res.json();assert.equal(res.status,expected,user+' '+method+' '+path+' '+(out.error||''));
  return out;
 }
 for(const {id:user_id} of s.prepare('SELECT id FROM staff_users').all()){
  const res=await worker.fetch(new Request(base+'/api/demo/login',{method:'POST',headers:{origin:base,'X-Requested-With':'tsp','content-type':'application/json'},body:JSON.stringify({user_id})}),env);
  assert.equal(res.status,200);cookies[user_id]=res.headers.get('set-cookie').split(';')[0];
 }
 return {s,env,call,cookies,db};
}

const person='crm-contact-contact-b1';
function rows(s,action){return s.prepare('SELECT * FROM crm_audit_events WHERE action=? ORDER BY rowid').all(action);}
const last=(s,action)=>rows(s,action).at(-1);
const all=s=>s.prepare('SELECT * FROM crm_audit_events').all();
test('P2.1 actual web read, search, assistant, contracts, billing, conversation, privacy and perimeter',async t=>{
 const {s,call,cookies}=await fixture(t);
 await call('sales-a1','/crm/people');
 await call('sales-a1','/crm/people/'+person);
 const view=last(s,'detail_view');
 assert.equal(view.resource_id,person);assert.equal(view.actor_role_snapshot,'sales');assert.equal(view.team_id,'red');
 assert.equal(view.source,'web');assert.equal(view.session_id_hash,rows(s,'login_success').find(x=>x.actor_id==='sales-a1').session_id_hash);
 const query=await call('sales-a1','/crm/people?q='+encodeURIComponent('示範'));
 const search=last(s,'customer_search');assert.equal(search.count,query.items.length);assert.equal(search.conditions,'q');
 assert.equal(search.query_hash.length,64);
 await call('sales-a1','/crm/assistant/search',{q:'示範',operator:'op-a',actor:'sales-a1'});
 assert.equal(last(s,'customer_search').query_hash,search.query_hash);
 await call('sales-a1','/crm/assistant/open',{id:person,operator:'op-a',actor:'sales-a1'});
 assert.equal(last(s,'detail_view').customer_id,person);
 await call('sales-a1','/conversations/c-o1/messages');
 assert.equal(last(s,'line_thread_read').resource_id,'c-o1');
 await call('finance-a','/businesses/b4/operations');
 for(const [action,n] of [['billing_view',2],['contract_view',1]]){
  const e=last(s,action);assert.equal(e.count,n);assert.equal(e.resource_id,'b4');assert.equal(e.actor_id,'finance-a');
 }
 await call('sales-a1','/crm/people/SECRET-RESOURCE',undefined,404);
 assert.equal(last(s,'permission_denied').resource_id,null);
 await call('owner-a','/audit/export',{},403);
 assert.equal(last(s,'audit_export').result,'denied');assert.equal(last(s,'export_denied').actor_id,'owner-a');
 await call('owner-a','/logout',{});
 assert.equal(last(s,'logout').actor_id,'owner-a');
 await call('none','/demo/login',{user_id:'SECRET-LOGIN'},401);
 const failed=last(s,'login_failure');
 assert.equal(failed.actor_type,'anonymous');assert.equal(failed.actor_id,null);assert.equal(failed.operator_id,null);
 for(const r of all(s)){assert.match(r.occurred_at_utc,/Z$/);assert.ok(r.request_id);}
 for(const bad of [phone,email,'示範','SECRET-LOGIN','SECRET-RESOURCE',cookies['owner-a'].split('=')[1]])assert.ok(!JSON.stringify(all(s)).includes(bad));
});
test('P2.2 protected details, authorizations, CAS, no false success, replay and history',async t=>{
 const {s,call}=await fixture(t);
 const team={name:'隔離組',...fresh()};
 const {id}=await call('owner-a',v+'teams',team);
 assert.equal((await call('owner-a',v+'teams',team)).id,id);
 assert.equal(rows(s,'create').filter(r=>r.resource_id===id&&r.result==='success').length,1);
 assert.equal(last(s,'create').result,'replay');
 const patch=()=>call('sales-a1','/crm/people/'+person,{note:'SECRET-NOTE',version:1},200,'PATCH');
 await patch();
 const e=last(s,'update');
 assert.equal(e.actor_id,'sales-a1');assert.equal(e.customer_id,person);
 const diff=JSON.parse(e.diff);
 assert.deepEqual(diff.changed,['note']);assert.equal(diff.before,1);assert.equal(diff.after,2);
 assert.ok(s.prepare('SELECT 1 FROM activity_events WHERE id=?').get(diff.activity_ref));
 await call('sales-a1','/crm/people/'+person,{note:'SECRET-NOTE',version:1},409,'PATCH');
 assert.equal(last(s,'update').result,'conflict');
 const reveal={...fresh(),reason:'SECRET-REASON',version:2};
 assert.equal((await call('sales-a1',v+'customers/'+person+'/reveal',reveal)).phone,phone);
 await call('sales-a1',v+'customers/'+person+'/reveal',reveal,409);
 assert.equal(rows(s,'pii_reveal').filter(x=>x.result==='success').length,1);
 await call('owner-a',v+'staff/sales-a3/grants',{...fresh(),job:'desk',team_id:null,version:1},200,'PATCH');
 for(const name of ['staff_grant_changed','role_changed','session_revoked']){
  assert.equal(last(s,name).actor_id,'owner-a');assert.equal(last(s,name).resource_id,'sales-a3');
 }
 assert.ok(!JSON.stringify(all(s)).includes('SECRET-'));
});
test('P2.3 legacy CRM archive and restore, contact mirror, legacy timeline is not reconstructed',async t=>{
 const {s,call}=await fixture(t,false);
 const original=s.prepare("SELECT * FROM activity_events WHERE action='fixture_created'").all();
 const d={name:'PRIVATE-NAME',company_name:'',email,phone:'0900-000-333',note:'PRIVATE-NOTE',tags:[],status:'archived',version:1};
 await call('owner-a','/crm/people/'+person,d,200,'PATCH');
 assert.deepEqual(JSON.parse(last(s,'archive').diff).changed.sort(),['company_name','name','note','phone','status']);
 assert.equal(s.prepare("SELECT phone FROM contacts WHERE id='contact-b1'").get().phone,d.phone);
 await call('owner-a','/crm/people/'+person,{...d,status:'active',version:2},200,'PATCH');
 assert.equal(last(s,'restore').resource_id,person);
 const timeline=await call('owner-a','/activity');
 assert.ok(timeline.some(r=>r.id===original[0].id&&r.created_at===original[0].created_at&&r.actor_name));
 assert.deepEqual(s.prepare("SELECT * FROM activity_events WHERE action='fixture_created'").all(),original);
 assert.equal(rows(s,'fixture_created').length,0);
 assert.doesNotMatch(JSON.stringify(all(s)),/PRIVATE|0900-000/);
});
test('P2.4 owner isolation, current and historic team, append-only, filters, time range and stable cursor',async t=>{
 const {s,call}=await fixture(t);
 await call('sales-a1','/crm/people/'+person);
 const red=last(s,'detail_view');
 await call('sales-a3','/crm/people');
 const blue=last(s,'list_view');
 await call('owner-b','/crm/people');
 const foreign=last(s,'list_view');
 for(const who of ['sales-a1','finance-a','desk','service-a'])await call(who,'/audit/events',undefined,403);
 await call('lead','/audit/coverage',undefined,403);
 await call('lead','/audit/events/'+blue.event_id,undefined,404);
 const lead=await call('lead','/audit/events/'+red.event_id);
 assert.equal(lead.actor_id,'sales-a1');assert.ok(!('session_id_hash' in lead));
 await call('owner-a','/audit/events/'+foreign.event_id,undefined,404);
 await call('owner-a','/audit/events?operator_id=op-b',undefined,400);
 await call('owner-a','/audit/events?limit=501',undefined,400);
 await call('owner-a','/audit/events?cursor=bad',undefined,400);
 const events=await call('owner-a','/audit/events?actor=sales-a1&customer='+person+'&action=detail_view&source=web&result=success&from='+red.occurred_at_utc);
 assert.deepEqual(events.items.map(r=>r.event_id),[red.event_id]);
 const first=await call('owner-a','/audit/events?limit=3');assert.equal(first.denied,7); // multiple denial events in a request count once
 const next=await call('owner-a','/audit/events?limit=3&cursor='+encodeURIComponent(first.cursor));
 assert.equal(new Set([...first.items,...next.items].map(e=>e.event_id)).size,6);
 assert.equal(last(s,'audit_access').actor_id,'owner-a');
 for(const verb of ['PATCH','DELETE'])await call('owner-a','/audit/events/'+red.event_id,{},405,verb);
 for(const sql of ["UPDATE crm_audit_events SET actor_id='X'","DELETE FROM crm_audit_events","INSERT OR REPLACE INTO crm_audit_events SELECT * FROM crm_audit_events LIMIT 1"])assert.throws(()=>s.exec(sql),/audit/);
 s.exec("INSERT INTO crm_staff_role_grants VALUES('op-a','sales-a1',2,'sales','blue','owner-a','2026-02-01')");
 for(const who of ['lead','lead-2'])await call(who,'/audit/events/'+red.event_id,undefined,404);
});

test('P2.5 blocked read, rollback, alerts, durable repair, integrity and flag off',async t=>{
 const {s,call,env}=await fixture(t);
 const errors=[];t.mock.method(console,'error',(...args)=>errors.push(args));
 s.exec(`CREATE TABLE probe(active INTEGER); INSERT INTO probe VALUES(1);
 CREATE TRIGGER simulated BEFORE INSERT ON crm_audit_events WHEN (SELECT active FROM probe)=1 BEGIN SELECT RAISE(ABORT,'injected'); END;`);
 const hidden=await call('owner-a','/crm/people/'+person,undefined,503);
 assert.deepEqual(Object.keys(hidden),['error']);
 await call('owner-a',v+'customers/'+person+'/reveal',{...fresh(),reason:'PRIVATE-DATA',version:1},503);
 await call('owner-a',v+'staff/sales-a1/grants',{...fresh(),version:1,job:'desk',team_id:null},503,'PATCH');
 assert.equal(s.prepare('SELECT count(*) n FROM crm_v2_receipts').get().n,0);
 assert.equal(s.prepare('SELECT count(*) n FROM crm_v2_reveals').get().n,0);
 assert.equal(s.prepare("SELECT job FROM crm_current_jobs WHERE user_id='sales-a1'").get().job,'sales');
 const out=()=>s.prepare('SELECT * FROM crm_audit_outbox').all();
 assert.equal(out().length,3);assert.doesNotMatch(JSON.stringify(out()),/PRIVATE-DATA|0900-000/);
 assert.ok(errors.some(([msg])=>msg==='CRM_AUDIT_WRITE_FAILED'));
 s.exec('UPDATE probe SET active=0');
 await worker.scheduled({},env);await worker.scheduled({},env);
 assert.equal(out().length,0);
 assert.equal(all(s).filter(e=>e.reason_code==='audit_unavailable'&&e.result==='failed').length,3);
 const report=await call('owner-a','/audit/coverage');
 assert.equal(report.status.verified,1);assert.equal(report.status.recovered,3);
 assert.ok(report.observed.length);assert.equal(report.export_enabled,false);
 s.exec("UPDATE crm_audit_checks SET expected=expected+1,checked_at=NULL WHERE operator_id='op-a'");
 await worker.scheduled({},env);
 assert.equal((await call('owner-a','/audit/coverage')).status.verified,0);
 assert.ok(errors.some(([msg])=>msg==='CRM_AUDIT_INTEGRITY_FAILED'));
 s.exec("UPDATE crm_audit_settings SET enabled=0");const n=all(s).length;
 await call('owner-a','/audit/events',undefined,404);
 await call('owner-a','/crm/people');assert.equal(all(s).length,n);
});
test('P2 silent audit failure blocks role changes and PII even if a trigger ignores just one event',async t=>{
 const {s,call}=await fixture(t);
 t.mock.method(console,'error',()=>{});
 s.exec(`CREATE TRIGGER silent BEFORE INSERT ON crm_audit_events WHEN NEW.action IN ('pii_reveal','role_changed') BEGIN SELECT RAISE(IGNORE); END;`);
 await call('owner-a',v+'customers/'+person+'/reveal',{...fresh(),reason:'PRIVATE-DATA',version:1},503);
 await call('owner-a',v+'staff/sales-a1/grants',{...fresh(),version:1,job:'desk',team_id:null},503,'PATCH');
 assert.equal(s.prepare('SELECT count(*) n FROM crm_v2_reveals').get().n,0);
 assert.equal(s.prepare('SELECT count(*) n FROM crm_v2_receipts').get().n,0);
 assert.equal(s.prepare("SELECT job FROM crm_current_jobs WHERE user_id='sales-a1'").get().job,'sales');
 assert.equal(rows(s,'staff_grant_changed').length,0);
 assert.equal(s.prepare('SELECT count(*) n FROM crm_audit_outbox').get().n,2);
});
test('P2.6 concurrent requests, scoped correlation, index and pagination',async t=>{
 const {s,call}=await fixture(t);
 const start=performance.now();
 await Promise.all(Array.from({length:100},(_,i)=>call(i%2?'owner-b':'owner-a','/crm/people')));
 const reads=rows(s,'list_view');
 assert.equal(reads.length,100);
 assert.equal(new Set(reads.map(r=>r.request_id)).size,100);
 for(const r of reads)assert.equal(r.operator_id,r.actor_id==='owner-b'?'op-b':'op-a');
 const elapsed=Math.round(performance.now()-start);
 const plan=s.prepare('EXPLAIN QUERY PLAN SELECT event_id FROM crm_audit_events WHERE operator_id=? AND (occurred_at_utc,event_id)<(?,?) ORDER BY occurred_at_utc DESC,event_id DESC LIMIT 30').all('op-a','2028','-');
 assert.match(JSON.stringify(plan),/cae_time/);
 console.log('P2 local 100 concurrent CRM lists (ms)',elapsed);
});
const root='https://taiwan-startup-park.fangwl591021.workers.dev';
const actor={id:'tsp-primary-owner',operator_id:'tsp-primary-operator',role:'operator_owner',active:1};
const password=crypto.randomUUID(),data={username:'super',password};
function setup(t){
 const db=database();t.after(()=>db.close());
 const env={APP_ENV:'production',APP_ORIGIN:root,DEMO_MODE:'off',DB:db,passwordHash,passwordCheck};
 db.sqlite.exec("INSERT INTO operators VALUES('tsp-primary-operator','Test');INSERT INTO operators VALUES('foreign','Other');INSERT INTO staff_users VALUES('tsp-primary-owner','tsp-primary-operator','owner','operator_owner',1),('clerk','tsp-primary-operator','sales','operator_sales',0),('foreign','foreign','other','operator_sales',1)");
 db.sqlite.exec("INSERT INTO platform_admin_grants(user_id,reference,created_at) VALUES('tsp-primary-owner','fixture','2026-01-01')");
 const req=(url,body,cookie='',origin=staffOrigin,method=body?'POST':'GET')=>new Request(url,{method,headers:{origin,cookie,'X-Requested-With':'tsp','Content-Type':'application/json'},body:JSON.stringify(body)});
 const call=(path,body,cookie,origin,method)=>entry.fetch(req(staffOrigin+'/api/'+path,body,cookie,origin,method),{WORKSPACE:{fetch:r=>worker.fetch(r,env)}});
 return {db,env,call,req};

}

test('P2.7 staff gateway, signed-in extension, thread, preview and download, no leaked content',async t=>{
 const {db,env,call,req}=setup(t);
 db.sqlite.exec("INSERT INTO crm_audit_settings(operator_id,enabled,anonymous_access) VALUES('tsp-primary-operator',1,1)");
 await setEmployee(req(root,data),env,actor,actor.id);
 const login=await call('auth/employee',data),cookie=login.headers.get('set-cookie').split(';')[0];
 const oa='U49da51a4939ff030504d002cd688dd0b',room='U'+'8'.repeat(32);
 const post=async(action,entries,extra={})=>entry.fetch(new Request(staffOrigin+'/api/staff-panel-session',{method:'POST',
  headers:{origin:'chrome-extension://'+'b'.repeat(32),cookie,'Content-Type':'application/json','X-Requested-With':'tsp-panel'},
  body:JSON.stringify({oa,room,action,entries,...extra})}),{WORKSPACE:{fetch:r=>worker.fetch(r,env)}});
 const channel='2008257977',now=Date.now(),user='U'+'9'.repeat(32);
 const {encryptLineSecret}=await import('../dist/line-credentials.js');
 env.LINE_CREDENTIALS_KEY=Buffer.alloc(32,17).toString('base64');
 const cipher=await encryptLineSecret(env,'__platform_messaging__','messaging:'+channel,{channelSecret:'mock',channelAccessToken:'mock-access'});
 db.sqlite.prepare("UPDATE platform_line_account SET messaging_channel_id=?,basic_id='@tw_boss',destination=?,last_webhook_at=?,encrypted_messaging=?").run(channel,'U'+'2'.repeat(32),new Date(now).toISOString(),cipher);
 const mid=n=>'12345678901234567'+n;
 const insert=(n,source,body,ch=channel)=>db.sqlite.prepare("INSERT INTO platform_line_events(channel_id,event_id,kind,source_type,user_id,provider_message_id,body,event_at,received_at) VALUES(?,?,'message',?,?,?,?,?,?)").run(ch,'fixture'+n,source,user,mid(n),body,now,'now');

 insert(1,'user','PRIVATE-MESSAGE');insert(2,'user',null);
 const thread=ids=>post('lineThread',{ids});
 assert.equal((await post('create',null,{displayName:'測試'})).status,200);
 assert.equal((await (await thread([mid(1)])).json()).linked,true);
 const person=(await (await post('lookup')).json()).person;
 assert.ok(person.id);
 const s=db.sqlite;
 assert.equal(last(s,'detail_view').customer_id,person.id);
 for(const state of ['started','completed'])assert.equal((await post('crmSyncStatus',{state,run:109,checked:5})).status,200);
 const job=rows(s,'backfill');
 assert.equal(job.length,2);assert.equal(job[0].run_id,job[1].run_id);assert.equal(job[0].actor_type,'service');
 assert.equal(job[1].count,5);assert.equal(job[1].result,'success');assert.equal(job[0].result,'pending');
 assert.ok(all(s).some(e=>e.request_id===job[0].request_id&&e.actor_id===actor.id&&e.source==='panel'));
 const followup={person:person.id,query:'PRIVATE-FOLLOWUP'},key=crypto.randomUUID();
 for(let i=0;i<2;i++)assert.equal((await post('crmFollowup',key,followup)).status,200);
 const notes=rows(s,'update').filter(x=>['crm_followup','crmFollowup'].includes(x.operation));
 assert.deepEqual(notes.map(x=>x.result).sort(),['replay','success']);
 assert.equal((await post('crmFollowup',key,{...followup,query:'PRIVATE-CHANGED'})).status,409);
 env.HTTP=async()=>new Response(new Uint8Array([9,8,7]),{headers:{'Content-Type':'image/jpeg'}});
 assert.ok((await (await post('linePreview',mid(2))).json()).thumb);
 assert.equal((await post('lineContent',mid(2))).status,200);
 for(const action of ['line_thread_read','attachment_preview','download']){
  const e=last(s,action);assert.equal(e.source,'panel');assert.equal(e.actor_id,actor.id);assert.equal(e.result,'success');
  assert.equal(e.customer_id,person.id);assert.ok(e.resource_id);assert.notEqual(e.resource_id,room);
 }
 env.HTTP=async()=>new Response(null,{status:410});
 assert.equal((await (await post('linePreview',mid(2))).json()).unavailable,true);
 assert.equal(last(s,'attachment_preview').result,'failed');
 const newPassword=crypto.randomUUID();
 assert.equal((await call('staff/clerk/password',{username:'clerk',password:newPassword,current:password},cookie)).status,200);
 assert.equal(last(s,'credential_reset').resource_id,'clerk');
 assert.equal(JSON.parse(last(s,'credential_reset').diff).credential_changed,true);
 assert.ok(!JSON.stringify(all(s)).includes(newPassword));
 assert.equal((await call('auth/employee',{...data,password:'PRIVATE-WRONG'})).status,401);
 assert.equal(last(s,'login_failure').actor_type,'anonymous');
 for(const secret of [room,mid(2),user,password,'PRIVATE-','mock-access',cookie])assert.ok(!JSON.stringify(all(s)).includes(secret));
});
test('P2.8 real transfers, billing receipt replay, risk review, unauthorized export and role gate',async t=>{
 const {s,call}=await fixture(t);
 for(const decision of ['rejected','approved']){
  const req=await call('sales-a2',v+'assignment-requests',{...fresh(),kind:'cases',id:'o2',owner_id:'sales-a1',version:1,reason:'測試移交'});
  await call('lead',v+'assignment-requests/'+req.id+'/decision',{...fresh(),version:1,reason:'測試確認',decision});
  assert.equal(last(s,'assignment_requested').actor_id,'sales-a2');
  assert.equal(last(s,'assignment_'+decision).resource_id,'o2');
 }
 const path='/businesses/b4/invoices/bill-address/ledger';
 const data={...fresh(),direction:'receipt',amount:100,reference:'PRIVATE-RECEIPT',version:1};
 const receipt=await call('finance-a',path,data,201);
 await call('finance-a',path,data);
 assert.equal(rows(s,'create').filter(x=>x.resource_id===receipt.id&&x.result==='success').length,1);
 await call('finance-a',path);
 assert.equal(last(s,'billing_view').resource_id,'bill-address');
 s.exec(`INSERT INTO risk_rules VALUES('r','op-a','測試','[]',1,1,'2026');
 INSERT INTO risk_events(id,operator_id,rule_id,message_id,created_at) SELECT 'test','op-a','r',id,'2026' FROM messages WHERE operator_id='op-a' LIMIT 1`);
 await call('owner-a','/admin/risk/events/test',{status:'normal',reference:'PRIVATE-REVIEW',version:1},200,'PATCH');
 assert.equal(last(s,'risk_reviewed').resource_id,'test');
 await call('sales-a1','/crm/export',{},403);
 assert.equal(last(s,'export_request').result,'denied');
 assert.doesNotMatch(JSON.stringify(all(s)),/PRIVATE-/);
});
test('P2.9 fenced worker retry uses service actor, run and original key, no external send',async t=>{
 const {s,env}=await fixture(t);
 const {enqueueLine,dispatchOutbox}=await import('../dist/line.js');
 s.exec(`INSERT INTO line_connections(id,operator_id,provider_id,channel_id,destination,enabled) VALUES('test','op-a','test-provider','test-channel','fictional',1);
 INSERT INTO line_contacts VALUES('test-link','op-a','test','U-fictional','c-o1','2026-01-01');`);
 const keys=[];
 const simulated={...env,APP_ENV:'staging',LINE_SEND_ENABLED:'on',LINE_CHANNELS_JSON:JSON.stringify({test:{channelSecret:id(),channelAccessToken:id()}}),HTTP:async(_,init)=>{
  keys.push(init.headers['X-Line-Retry-Key']);return new Response(null,{status:keys.length===1?429:200});
 }};
 const actor=s.prepare("SELECT * FROM staff_users WHERE id='sales-a1'").get(),chat=s.prepare("SELECT * FROM conversations WHERE id='c-o1'").get();
 const sent=await enqueueLine(simulated,actor,chat,'PRIVATE-OUTGOING',id());
 await dispatchOutbox(simulated);
 s.exec("UPDATE line_outbox SET next_attempt_at=0");
 await dispatchOutbox(simulated);await dispatchOutbox(simulated);
 assert.equal(keys.length,2);assert.equal(keys[0],keys[1]);
 const attempts=rows(s,'worker_delivery');
 assert.deepEqual(attempts.map(e=>e.result),['pending','failed','pending','success']);
 assert.deepEqual(attempts.map(e=>e.retry),[0,0,1,1]);
 for(const e of attempts){
  assert.equal(e.source,'worker');assert.equal(e.actor_type,'service');assert.ok(e.run_id);
  assert.equal(e.resource_id,sent.id);assert.equal(e.operator_id,'op-a');
 }
 assert.doesNotMatch(JSON.stringify(attempts),/PRIVATE-OUTGOING|U-fictional/);
});
