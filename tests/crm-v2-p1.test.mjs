import test from 'node:test';
import assert from 'node:assert/strict';
import {database,seed} from '../scripts/database.mjs';
import {enqueueLine,dispatchOutbox} from '../dist/line.js';
import worker from '../dist/worker.js';
import entry from '../platform/runtime/staff-entry.mjs';
import {passwordHash,passwordCheck} from '../platform/runtime/password.mjs';
import {staffOrigin,setEmployee} from '../dist/employee.js';
import {digest} from '../dist/shared.js';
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
const masked=data=>{const t=JSON.stringify(data);assert.ok(!t.includes(phone)&&!t.includes(email)&&!t.includes('PRIVATE-OTHER'));};
test('P1.1 six jobs, two teams and two operators, field projection, forged input and disabled flag',async t=>{
 const {s,call}=await fixture(t);
 for(const [who,job] of [['desk','desk'],['sales-a1','sales'],['service-a','service'],['finance-a','finance'],['lead','lead'],['owner-a','owner']]){
  assert.equal((await call(who,v+'roles')).job,job);
  masked(await call(who,v+'customers'));
  await call(who,v+'customers/crm-contact-contact-bb',undefined,404,'GET');
  await call(who,v+'roles?operator_id=op-b',undefined,400);
  if(who!=='owner-a')await call(who,v+'staff/sales-a1/grants',undefined,403);
 }
 for(const who of ['platform','business-admin'])await call(who,v+'roles',undefined,404);
 await call('owner-b',v+'customers/new',undefined,404);
 await call('owner-b',v+'staff/sales-a1/grants',undefined,404);
 await call('desk',v+'customers/new/assign',{...fresh(),role:'owner',operator_id:'op-a',actor_id:'owner-a'},400);
 await call('desk','/opportunities',undefined,403);
 await call('desk',v+'customers',{...fresh(),name:'訪客',phone},403,'POST','https://invalid.example');
 const first=await call('desk',v+'customers',{...fresh(),name:'訪客',phone});
 const second=await call('desk',v+'customers',{...fresh(),name:'訪客',phone});
 assert.notEqual(first.id,second.id);
 const p=await call('desk',v+'customers/unassigned');assert.equal(p.total,3);masked(p);
 assert.ok(!JSON.stringify(p).includes('林小姐'));
 await call('finance-a','/conversations',undefined,403);
 await call('finance-a','/crm/people',undefined,403);
 assert.equal((await call('finance-a','/businesses/b4/operations')).invoices.length,2);
 await call('service-a','/businesses/b1/operations',undefined,404);
 const ops=await call('service-a','/businesses/b4/operations');assert.equal(ops.invoices,null);assert.ok(ops.tickets.length);
 await call('service-a','/conversations/c-o4/messages',undefined,403);
 await call('service-a',v+'customers/crm-contact-contact-b1',undefined,404);
 assert.equal((await call('lead',v+'cases')).total,3);
 assert.equal((await call('lead-2',v+'cases')).total,1);
 await call('lead','/conversations/c-o2/messages');
 await call('lead','/conversations/c-o2/messages',{body:'越權送出',idempotency_key:id()},403);
 await call('lead-2','/conversations/c-o2/messages',undefined,404);
 assert.equal((await call('lead','/conversations?paged=1')).total,3);
 assert.equal((await call('lead-2','/conversations')).length,1);
 await call('lead',v+'cases/o4/assignment-history',undefined,404);
 await call('sales-a1',v+'customers/unassigned',undefined,403);
 await call('owner-a',v+'staff/sales-a1/grants',{...fresh(),job:'owner',version:1,team_id:'red'},400,'PATCH');
 await call('owner-a',v+'staff/sales-a1/grants',{...fresh(),job:'lead',version:1,team_id:'foreign'},404,'PATCH');
 assert.equal(s.prepare('SELECT COUNT(*) n FROM crm_staff_role_grants').get().n,6);
 s.exec("UPDATE crm_v2_settings SET enabled=0 WHERE operator_id='op-a'");
 for(const u of ['desk','lead','sales-a1'])await call(u,'/crm/people',undefined,403);
 const fallback=await fixture(t,false);
 await fallback.call('owner-a',v+'roles',undefined,404);
 assert.equal((await fallback.call('sales-a1','/crm/people/crm-contact-contact-b1')).phone,phone);
});

test('P1.4 team revision eagerly invalidates sessions, suspension, stale case, cancellation and service transfer',async t=>{
 const {s,call}=await fixture(t);
 const createTeam={name:'客服三組',...fresh()};
 const team=await call('owner-a',v+'teams',createTeam);
 assert.equal((await call('owner-a',v+'teams',createTeam)).id,team.id);
 const change={...fresh(),job:'desk',team_id:team.id,version:1};
 await call('owner-a',v+'staff/sales-a3/grants',change,200,'PATCH');
 assert.equal(s.prepare("SELECT role FROM staff_users WHERE id='sales-a3'").get().role,'operator_sales');
 await call('sales-a3',v+'roles',undefined,401);
 await call('owner-a',v+'staff/sales-a3/grants',{...change,...fresh()},409,'PATCH');
 const req=async(who,kind,resource,owner_id)=>v+'assignment-requests/'+(await call(who,v+'assignment-requests',{...fresh(),kind,id:resource,owner_id,version:1,reason:'交接'})).id+'/decision';
 const decision=(decision='approved')=>({...fresh(),reason:'已確認',version:1,decision});
 const stale=await req('sales-a1','cases','o1','sales-a2');
 await call('sales-a1','/opportunities/o1',{version:1,next_action:'跟進'},200,'PATCH');
 await call('lead',stale,decision(),409);
 await call('sales-a1',stale,decision('cancelled'));
 await call('lead',await req('sales-a2','cases','o2','sales-a1'),decision('rejected'));
 const msg=s.prepare("SELECT * FROM messages WHERE conversation_id='c-o2'").all();
 const handoff=await req('sales-a2','cases','o2','sales-a1');
 await call('lead',handoff,decision());
 await call('sales-a2','/conversations/c-o2/messages',undefined,404);
 await call('sales-a1','/conversations/c-o2/messages');
 assert.deepEqual(s.prepare("SELECT * FROM messages WHERE conversation_id='c-o2'").all(),msg);
 s.exec("INSERT INTO staff_users VALUES('sub','op-a','代理維運','operator_service',1)");
 const handover=await req('service-a','tenants','b4','sub');
 await call('owner-a',handover,decision());
 await call('service-a','/businesses/b4/operations',undefined,404);
 await call('owner-a','/staff/sales-a2/status',{active:false},200,'PATCH');
 await call('sales-a2',v+'customers',undefined,401);
 await call('desk',v+'customers/new/assign',{...fresh(),version:1,owner_id:'sales-a2',reason:'轉派'},404);
 assert.deepEqual(s.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('P1.5 synthetic employee login, real staff entry, old panel protocol, emergency verification and grant revocation',async t=>{
 const db=database();t.after(()=>db.close());const s=db.sqlite;
 const op='tsp-primary-operator',root='https://taiwan-startup-park.fangwl591021.workers.dev';
 const owner={id:'tsp-primary-owner',operator_id:op,role:'operator_owner',active:1};
 const env={APP_ENV:'production',APP_ORIGIN:root,DEMO_MODE:'off',DB:db,passwordHash,passwordCheck,HTTP:()=>assert.fail('no outbound')};
 s.exec(`INSERT INTO operators VALUES('tsp-primary-operator','虛構');
 INSERT INTO staff_users VALUES('tsp-primary-owner','tsp-primary-operator','管理','operator_owner',1),('clerk','tsp-primary-operator','業務','operator_sales',1);
 INSERT INTO platform_admin_grants(user_id,reference,created_at) VALUES('tsp-primary-owner','fixture','2026-01-01');
 INSERT INTO crm_v2_settings(operator_id,enabled) VALUES('tsp-primary-operator',1);
 INSERT INTO crm_people(id,operator_id,name,phone,email,source,created_at,updated_at) VALUES('private','tsp-primary-operator','林小姐','0900-000-000','demo@example.invalid','manual_crm','2026-01-01','2026-01-01');`);
 const post=(origin,path,data,cookie='',method='POST',panel=false)=>new Request(origin+'/api/'+path,{method,headers:{origin:panel?'chrome-extension://'+'b'.repeat(32):origin,cookie,'X-Requested-With':panel?'tsp-panel':'tsp','Content-Type':'application/json'},body:JSON.stringify(data)});
 const fetcher=req=>entry.fetch(req,{WORKSPACE:{fetch:r=>worker.fetch(r,env)}});
 const secrets={super:id(),clerk:id()},cookies={};
 for(const username of ['super','clerk']){
  const data={username,password:secrets[username]};
  await setEmployee(post(root,'staff',data),env,owner,username==='super'?owner.id:'clerk');
  const res=await fetcher(post(staffOrigin,'auth/employee',data));assert.equal(res.status,200);
  cookies[username]=res.headers.get('set-cookie').split(';')[0];
 }
 const oa='U49da51a4939ff030504d002cd688dd0b',room='U'+'1'.repeat(32);
 s.prepare('INSERT INTO panel_links VALUES(?,?,?,?,?)').run(op,await digest(oa+'|'+room),'private',owner.id,'2026-01-01');
 const panel=(data)=>fetcher(post(staffOrigin,'staff-panel-session',{oa,room,...data},cookies.clerk,'POST',true));
 assert.equal((await panel({action:'hint',entries:[]})).status,403);
 assert.equal((await panel({action:'lineContent'})).status,403);
 const lookup=await panel({action:'lookup'});assert.equal(lookup.status,200);assert.equal((await lookup.json()).available,false);
 assert.equal((await panel({action:'link',person:'private'})).status,403);
 assert.equal((await panel({action:'lookup',role:'owner'})).status,400);
 const emergency=current=>fetcher(post(staffOrigin,'crm/v2/customers/private/reveal',{...fresh(),version:1,emergency:true,reason:'緊急回電',current},cookies.super));
 assert.equal((await emergency(id())).status,403);
 const res=await emergency(secrets.super);assert.equal(res.status,200);
 assert.equal((await res.json()).phone,phone);
 assert.equal((await fetcher(post(staffOrigin,'crm/v2/staff/clerk/grants',{...fresh(),version:0,job:'desk',team_id:null},cookies.super,'PATCH'))).status,200);
 assert.equal((await panel({action:'lookup'})).status,401);
 assert.equal(s.prepare("SELECT count(*) n FROM employee_sessions WHERE user_id='clerk'").get().n,0);
 const logs=JSON.stringify(s.prepare("SELECT detail FROM activity_events").all());
 assert.ok(!logs.includes(secrets.super));masked(logs);
});
test('P1.2 compatible reads, explicit multi-case links, no sibling leak or unsupported owner/PII writes',async t=>{
 const {s,call}=await fixture(t);
 s.exec(`INSERT INTO opportunities(id,operator_id,business_id,title,owner_id,created_at,updated_at) VALUES('sibling','op-a','b1','PRIVATE-OTHER','sales-a2','2026-01-01','2026-01-01');
 INSERT INTO crm_case_requests VALUES('op-a','crm-contact-contact-b1','one','one','o1','b1','2026-01-01');
 INSERT INTO contacts VALUES('two','op-a','b1','PRIVATE-OTHER','0900-000-000','demo@example.invalid');
 INSERT INTO crm_case_requests VALUES('op-a','crm-contact-two','two','two','sibling','b1','2026-01-01');`);
 for(const path of ['/crm/people','/crm/people/crm-contact-contact-b1','/businesses/b1','/opportunities/o1','/dashboard',v+'customers',v+'cases'])
  masked(await call('sales-a1',path));
 await call('sales-a1','/crm/people/crm-contact-two',undefined,404);
 await call('sales-a1','/crm/assistant/open',{actor:'sales-a1',operator:'op-a',id:'crm-contact-two'},404);
 await call('sales-a1','/opportunities/sibling',undefined,404);
 await call('sales-a1','/crm/people/crm-contact-two',{note:'x',version:1},404,'PATCH');
 await call('sales-a1','/crm/people/crm-contact-contact-b1',{note:'已接洽',version:1},200,'PATCH');
 for(const data of [{status:'archived'},{phone},{assigned_id:'sales-a1'},{role:'operator_owner'}])
  await call('sales-a1','/crm/people/crm-contact-contact-b1',{...data,version:2},400,'PATCH');
 await call('sales-a1','/opportunities/o1',{version:1,owner_id:'sales-a2'},403,'PATCH');
 await call('owner-a','/businesses/b4/assignee',{service_owner_id:'sales-a1'},403,'PATCH');
 await call('owner-a','/crm/people/new/assign',{assigned_id:'sales-a1',version:1},403,'PATCH');
 assert.equal(s.prepare("SELECT phone FROM contacts WHERE id='contact-b1'").get().phone,phone);
 const reveal={...fresh(),reason:'確認資料',version:2};
 await call('sales-a2',v+'customers/crm-contact-contact-b1/reveal',reveal,404);
 const data=await call('sales-a1',v+'customers/crm-contact-contact-b1/reveal',reveal);
 assert.equal(data.phone,phone);assert.ok(Date.parse(data.expires_at)-Date.now()<=120000);
 await call('sales-a1',v+'customers/crm-contact-contact-b1/reveal',reveal,409);
 await call('owner-a',v+'customers/crm-contact-contact-b1/reveal',{...fresh(),emergency:true,version:2,reason:'緊急'},403);
 masked(s.prepare("SELECT detail FROM activity_events WHERE action LIKE 'crm_%'").all());
 s.exec("INSERT INTO crm_case_requests VALUES('op-a','crm-contact-contact-b1','three','three','sibling','b1','2026-01-02')");
 for(const [user,own] of [['sales-a1','o1'],['sales-a2','sibling']]){
  const same=await call(user,'/crm/people/crm-contact-contact-b1');
  assert.deepEqual(same.cases.map(o=>o.id),[own]);
  assert.equal(same.cases[0].title==='PRIVATE-OTHER',own==='sibling');
  masked({...same,cases:[]});
 }
});
test('P1.3 concurrent assignment CAS, transfer, no self approval, history, audit atomicity, replay',async t=>{
 const {s,call}=await fixture(t);
 const route=v+'customers/new/assign';
 const data=()=>({...fresh(),owner_id:'sales-a1',version:1,reason:'派案'});
 await call('sales-a1',route,data(),403);
 await call('lead-2',route,data(),404);
 await call('desk',route,{...data(),owner_id:'sales-b'},404);
 const reqs=[data(),data()];
 const results=await Promise.allSettled(reqs.map(x=>call('owner-a',route,x)));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.match(results.find(r=>r.status==='rejected').reason.message,/已異動|未分派/);
 assert.ok((await call('owner-a',route,reqs[results.findIndex(r=>r.status==='fulfilled')])).idempotent);
 assert.equal(s.prepare("SELECT COUNT(*) n FROM activity_events WHERE action='crm_pool_assigned'").get().n,1);
 const move={...fresh(),kind:'customers',id:'new',version:2,owner_id:'sales-a2',reason:'轉介'};
 const request=await call('sales-a1',v+'assignment-requests',move);
 const decide=v+'assignment-requests/'+request.id+'/decision',d={...fresh(),decision:'approved',reason:'確認',version:1};
 await call('sales-a1',decide,d,403);await call('lead-2',decide,d,404);
 assert.equal((await call('lead',v+'assignment-requests')).total,1);
 await call('lead',decide,d);assert.ok((await call('lead',decide,d)).idempotent);
 await call('lead',decide,{...d,...fresh()},409);
 await call('sales-a1',v+'customers/new',undefined,404);
 const h=await call('sales-a2',v+'customers/new/assignment-history');assert.equal(h.total,2);assert.equal(h.current,'sales-a2');
 assert.equal(s.prepare("SELECT COUNT(*) n FROM crm_customer_assignments WHERE person_id='new' AND ended_at IS NULL").get().n,1);
 assert.ok((await call('sales-a2',v+'customers/new')).phone.includes('•'));
 s.exec("CREATE TRIGGER audit_fault BEFORE INSERT ON activity_events WHEN NEW.action='crm_contact_reveal' BEGIN SELECT RAISE(ABORT,'fixture audit fault');END;");
 await call('sales-a2',v+'customers/new/reveal',{...fresh(),reason:'回電',version:3},500);
 assert.equal(s.prepare('SELECT count(*) n FROM crm_v2_reveals').get().n,0);
});

test('P1.6 downgrade blocks an already queued reply on next dispatch without external traffic',async t=>{
 const {s,env,call}=await fixture(t);
 s.exec(`INSERT INTO line_connections(id,operator_id,provider_id,channel_id,destination,enabled) VALUES('test','op-a','test-provider','test-channel','fictional',1);
 INSERT INTO line_contacts VALUES('test-link','op-a','test','U-fictional','c-o1','2026-01-01');`);
 let requests=0;
 const simulated={...env,APP_ENV:'staging',LINE_SEND_ENABLED:'on',LINE_CHANNELS_JSON:JSON.stringify({test:{channelSecret:id(),channelAccessToken:id()}}),HTTP:async()=>{requests++;return Response.json({});}};
 const actor=s.prepare("SELECT * FROM staff_users WHERE id='sales-a1'").get(),chat=s.prepare("SELECT * FROM conversations WHERE id='c-o1'").get();
 const m=await enqueueLine(simulated,actor,chat,'測試待送',id());
 await call('owner-a',v+'staff/sales-a1/grants',{...fresh(),job:'suspended',version:1,team_id:null},200,'PATCH');
 await dispatchOutbox(simulated);
 assert.equal(requests,0);
 assert.equal(s.prepare("SELECT state FROM line_outbox WHERE id=?").get(m.id).state,'blocked');
 await call('sales-a1','/me',undefined,401);
});
