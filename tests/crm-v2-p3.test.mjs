import test from 'node:test';
import assert from 'node:assert/strict';
import {database,seed} from '../scripts/database.mjs';
import worker from '../dist/worker.js';
import {dispatchInbox} from '../dist/inbox-outbox.js';
import {deadline} from '../dist/inbox-time.js';
import {staffOrigin} from '../dist/employee.js';
import {digest} from '../dist/shared.js';
import {encryptLineSecret} from '../dist/line-credentials.js';

const origin='http://127.0.0.1:8787',base='/crm/inbox/',secret='fictional-secret',user='U'+'a'.repeat(32);
const requestKey=()=>crypto.randomUUID();
async function fixture(t){
 const db=database(),s=db.sqlite;seed(db);t.after(()=>db.close());
 s.exec(`INSERT INTO staff_users VALUES('desk','op-a','總機','operator_sales',1),('lead','op-a','主管','operator_sales',1);
 INSERT INTO crm_v2_settings(operator_id,enabled) VALUES('op-a',1),('op-b',1);
 INSERT INTO crm_audit_settings(operator_id,enabled) VALUES('op-a',1),('op-b',1);
 INSERT INTO crm_inbox_settings(operator_id,enabled,sends_enabled) VALUES('op-a',1,1),('op-b',1,1);
 INSERT INTO crm_teams VALUES('op-a','red','業務組','owner-a','2026-01-01');
 INSERT INTO line_connections(id,operator_id,provider_id,channel_id,destination,enabled) VALUES
 ('la','op-a','pa','ca','da',1),('lb','op-b','pb','cb','db',1);`);
 for(const [u,j] of [['desk','desk'],['lead','lead'],['sales-a1','sales'],['sales-a2','sales']])
  s.prepare("INSERT INTO crm_staff_role_grants VALUES('op-a',?,1,?,?,'owner-a','2026-01-01')").run(u,j,j==='desk'?null:'red');
 const env={DB:db,APP_ENV:'local',DEMO_MODE:'on',LINE_SEND_ENABLED:'off',LINE_CHANNELS_JSON:JSON.stringify({la:{channelSecret:secret,channelAccessToken:'fictional'},lb:{channelSecret:secret,channelAccessToken:'fictional'}}),HTTP:()=>assert.fail('unexpected external traffic')};
 const cookies={};
 async function raw(who,path,data,method=data?'POST':'GET'){
  return worker.fetch(new Request(origin+'/api'+path,{method,headers:{origin,'X-Requested-With':'tsp','content-type':'application/json',cookie:cookies[who]||''},body:JSON.stringify(data)}),env);
 }
 async function call(who,path,data,status=200,method){
  const res=await raw(who,path,data,method),value=await res.json();
  assert.equal(res.status,status,who+' '+path+' '+JSON.stringify(value));return value;
 }
 for(const who of ['owner-a','owner-b','desk','lead','sales-a1','sales-a2','finance-a']){
  const res=await raw(who,'/demo/login',{user_id:who});assert.equal(res.status,200);
  cookies[who]=res.headers.get('set-cookie').split(';')[0];
 }
 async function hook(events,{channel='la',signature=true,key=secret,destination=channel==='la'?'da':'db',runtime=env}={}){
  const raw=JSON.stringify({destination,events}),h=await crypto.subtle.sign('HMAC',await crypto.subtle.importKey('raw',new TextEncoder().encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']),new TextEncoder().encode(raw));
  return worker.fetch(new Request(origin+'/api/line/webhook/'+channel,{method:'POST',headers:{'x-line-signature':signature?Buffer.from(h).toString('base64'):'bad'},body:raw}),runtime);
 }
 const event=(n=1,at=Date.now(),uid=user)=>({type:'message',webhookEventId:'ev'+n,timestamp:at,source:{type:'user',userId:uid},message:{id:'1234567890123'+n,type:'text',text:'虛構借址諮詢 '+n}});
 const list=(who,view='all')=>call(who,base+'threads?view='+view);
 const get=(who,id)=>call(who,base+'threads/'+id+'/detail');
 const act=async(who,id,action,fields={},status=200)=>{
  const d=await get(who,id);
  return call(who,base+'threads/'+id+'/'+action,{request_key:requestKey(),version:d.version,lock_version:d.lock_version,...fields},status);
 };
 const setup=async()=>{
  assert.equal((await hook([event()])).status,200);
  const id=(await list('desk')).items[0].id;
  await act('desk',id,'assign',{owner_id:'sales-a1',reason:'接待測試'});
  await act('sales-a1',id,'claim');return id;
 };
 return {s,db,env,raw,call,hook,event,list,get,act,setup};
}
test('P3.1 signed intake, separate channels, desk and finance access, idempotent replay and no fabricated case',async t=>{
 const f=await fixture(t),{s,hook,event,list,call}=f;
 const cases=s.prepare('SELECT count(*) n FROM opportunities').get().n;
 assert.equal((await hook([event()],{signature:false})).status,401);
 assert.equal((await hook([event()])).status,200);
 assert.equal((await hook([event()])).status,200);
 assert.equal((await hook([event()],{channel:'lb'})).status,200);
 assert.equal((await list('owner-a')).items.length,1);assert.equal((await list('owner-b')).items.length,1);
 assert.equal((await list('sales-a1')).items.length,0);
 const id=(await list('desk')).items[0].id;
 await call('desk',base+'threads/'+id+'/messages',undefined,403);
 await call('finance-a',base+'threads',undefined,403);
 await call('owner-b',base+'threads/'+id+'/messages',undefined,404);
 assert.equal(s.prepare('SELECT count(*) n FROM opportunities').get().n,cases);
 assert.equal(s.prepare('SELECT count(*) n FROM crm_inbox_threads').get().n,2);
 assert.equal(s.prepare('SELECT count(*) n FROM crm_sla_tasks').get().n,2);
 s.exec("UPDATE crm_inbox_settings SET enabled=0 WHERE operator_id='op-a'");
 assert.equal((await hook([event(2,Date.now(),'U'+'c'.repeat(32))])).status,200);
 s.exec("UPDATE crm_inbox_settings SET enabled=1 WHERE operator_id='op-a'");
 const result=await call('owner-a',base+'backfill',{});assert.equal(result.checked,2);
 await call('owner-a',base+'backfill',{});assert.equal((await list('owner-a')).items.length,2);
});
test('P3.2 one concurrent assignment and reply, per-staff reads, internal notes and handover',async t=>{
 const f=await fixture(t),{s,hook,event,list,call,get,act,raw,env}=f;
 assert.equal((await hook([event()])).status,200);
 const id=(await list('desk')).items[0].id,version=(await get('desk',id)).version;
 const assign=owner_id=>raw('desk',base+'threads/'+id+'/assign',{request_key:requestKey(),version,owner_id,reason:'派案'});
 const responses=await Promise.all([assign('sales-a1'),assign('sales-a2')]);assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
 const owner=(await get('owner-a',id)).owner_id,other=owner==='sales-a1'?'sales-a2':'sales-a1';
 await act(owner,id,'claim');let d=await get(owner,id);
 await act(owner,id,'mark-read',{read_at:d.last_customer_at,read_id:d.last_customer_id});
 assert.equal((await list(owner,'unread')).items.length,0);assert.equal((await list('lead','unread')).items.length,1);
 await act(owner,id,'notes',{body:'內部測試備註'});
 await call(other,base+'threads/'+id+'/messages',undefined,404);
 await act(owner,id,'reply',{body:'不發送'},503);

 const handover=await act(owner,id,'handover',{owner_id:other,reason:'休假'});
 await act('lead',id,'decision',{assignment_id:handover.id,decision:'approved'});
 await call(owner,base+'threads/'+id+'/messages',undefined,404);
 const info=await call(other,base+'threads/'+id+'/messages');assert.equal(info.notes[0].body,'內部測試備註');assert.equal(info.items[0].body,'虛構借址諮詢 1');
 assert.equal(s.prepare('SELECT count(*) n FROM crm_inbox_outbox').get().n,0);
 assert.ok(s.prepare("SELECT count(*) n FROM crm_audit_events WHERE action='assignment_approved' AND result='success'").get().n);
});
test('P3.3 LINE unsend, stale lock, newer event reopens, media unavailable and scope',async t=>{
 const f=await fixture(t),{s,env,call,hook,event,get,act,setup}=f,id=await setup();
 await act('sales-a1',id,'resolve');
 const v=await get('sales-a1',id);
 assert.equal((await hook([event(2,v.last_customer_at+1000)])).status,200);
 assert.equal((await get('sales-a1',id)).status,'open');
 const e=event(3,v.last_customer_at+2000);e.message.type='image';delete e.message.text;
 assert.equal((await hook([e])).status,200);
 env.HTTP=async()=>new Response(null,{status:404});
 const res=await f.raw('sales-a1',base+'threads/'+id+'/attachment/'+e.message.id);assert.equal(res.status,410);
 const unsend={type:'unsend',webhookEventId:'unsend',timestamp:Date.now()+10,source:e.source,unsend:{messageId:e.message.id}};
 assert.equal((await hook([unsend,e])).status,200);
 const messages=await call('sales-a1',base+'threads/'+id+'/messages');
 assert.equal(messages.items.find(x=>x.mid===e.message.id).state,'removed');
 assert.equal((await f.raw('sales-a1',base+'threads/'+id+'/attachment/'+e.message.id)).status,404);
 s.prepare('UPDATE crm_inbox_threads SET lock_until=0 WHERE id=?').run(id);
 await act('sales-a1',id,'resolve',{},409);
});
test('P3.4 Taipei business SLA across weekend and midnight',()=>{
 const h={business_days:'1,2,3,4,5',open_minute:540,close_minute:1080,sla_minutes:60};
 assert.equal(new Date(deadline(Date.parse('2027-01-01T17:30:00+08:00'),h)).toISOString(),'2027-01-04T01:30:00.000Z');
 assert.equal(new Date(deadline(Date.parse('2027-01-01T23:59:00+08:00'),h)).toISOString(),'2027-01-04T02:00:00.000Z');
});
test('P3.5 outbox retry same key, unknown, rate-limit, 5xx, acceptance and downgrade',async t=>{
 const f=await fixture(t),{env,s,setup,get}=f,id=await setup(),d=await get('sales-a1',id);
 const add=(id2,key)=>s.prepare("INSERT INTO crm_inbox_outbox(id,operator_id,thread_id,actor_id,body,recipient,retry_key,created_at,lock_version,customer_at,customer_event) VALUES(?,'op-a',?,'sales-a1','虛構人工回覆',?,?,?,?,?,?)").run(id2,id,user,key,new Date().toISOString(),d.lock_version,d.last_customer_at,d.last_customer_id);
 const key=requestKey(),message=requestKey();add(message,key);
 const requests=[];let n=0;env.APP_ENV='production';env.LINE_SEND_ENABLED='on';
 env.HTTP=async(url,init)=>{requests.push({key:init.headers['X-Line-Retry-Key'],payload:JSON.parse(init.body)});n++;if(n===1)throw Error('timeout');return n===2?new Response(null,{status:429}):n===3?new Response(null,{status:503}):new Response(null,{status:409,headers:{'x-line-accepted-request-id':'fake'}});};
 for(const expected of ['unknown','retry','retry','accepted']){
  s.prepare('UPDATE crm_inbox_outbox SET next_attempt_at=0 WHERE id=?').run(message);
  await dispatchInbox(env);assert.equal(s.prepare('SELECT state FROM crm_inbox_outbox WHERE id=?').get(message).state,expected);
 }
 assert.ok(requests.every(x=>x.key===key&&x.payload.to===user));assert.equal(requests.length,4);
 const next=requestKey();add(next,requestKey());s.exec("UPDATE staff_users SET active=0 WHERE id='sales-a1'");
 await dispatchInbox(env);assert.equal(s.prepare('SELECT state FROM crm_inbox_outbox WHERE id=?').get(next).state,'blocked');assert.equal(requests.length,4);
});
test('P3.6 verified staff gateway concurrent reply and platform OA isolation',async t=>{
 const f=await fixture(t),{s,env,hook,event,get,setup}=f,id=await setup(),d=await get('sales-a1',id);
 const token=crypto.randomUUID()+crypto.randomUUID(),hash=await digest(token);
 s.prepare("INSERT INTO employee_credentials(user_id,username,salt,verifier,revision,changed_at) VALUES('sales-a1','fictional','salt','verifier','rev','2027-01-01')").run();
 s.prepare("INSERT INTO employee_sessions(token_hash,user_id,revision,expires_at) VALUES(?,'sales-a1','rev','2099-01-01')").run(hash);
 const staffEnv={...env,APP_ENV:'production',APP_ORIGIN:'https://taiwan-startup-park.fangwl591021.workers.dev',DEMO_MODE:'off',LINE_SEND_ENABLED:'on',passwordHash:()=>'',passwordCheck:()=>false};
 let sent=0;staffEnv.HTTP=async()=>{sent++;return new Response(null,{status:200});};
 const payload={request_key:requestKey(),version:d.version,lock_version:d.lock_version,body:'人工測試'};
 const reply=data=>worker.fetch(new Request(staffOrigin+'/api'+base+'threads/'+id+'/reply',{method:'POST',headers:{origin:staffOrigin,'X-Requested-With':'tsp','content-type':'application/json',cookie:'__Host-tsp_staff='+token},body:JSON.stringify(data)}),staffEnv);
 const competing={...payload,request_key:requestKey()};
 const two=await Promise.all([reply(payload),reply(competing)]);
 assert.deepEqual(two.map(r=>r.status).sort(),[200,409]);
 assert.equal(s.prepare('SELECT count(*) n FROM crm_inbox_outbox').get().n,1);
 assert.equal((await reply(two[0].status===200?payload:competing)).status,200);
 assert.equal(sent,0);await dispatchInbox(staffEnv);assert.equal(sent,1);await dispatchInbox(staffEnv);assert.equal(sent,1);
 const platform='tsp-primary-operator',channel='2008257977',uid='U'+'b'.repeat(32),destination='U'+'c'.repeat(32);
 s.prepare('INSERT INTO operators VALUES(?,?)').run(platform,'虛構主 OA');
 for(const sql of ["INSERT INTO crm_v2_settings(operator_id,enabled) VALUES(?,1)","INSERT INTO crm_audit_settings(operator_id,enabled) VALUES(?,1)","INSERT INTO crm_inbox_settings(operator_id,enabled) VALUES(?,1)"])s.prepare(sql).run(platform);
 staffEnv.LINE_CREDENTIALS_KEY=Buffer.alloc(32,7).toString('base64');
 const cipher=await encryptLineSecret(staffEnv,'__platform_messaging__','messaging:'+channel,{channelSecret:secret,channelAccessToken:'fictional'});
 s.prepare("UPDATE platform_line_account SET basic_id='@tw_boss',messaging_channel_id=?,messaging_provider_id='fixture-provider',encrypted_messaging=?").run(channel,cipher);
 const webhook=s.prepare('SELECT webhook_key FROM platform_line_account').get().webhook_key;
 assert.equal((await hook([event(10,Date.now(),uid)],{channel:webhook,destination,runtime:staffEnv})).status,200);
 const row=s.prepare("SELECT * FROM crm_inbox_threads WHERE source='platform'").get();
 assert.equal(row.operator_id,platform);assert.equal(row.provider_id,'fixture-provider');assert.equal(row.user_id,uid);
 assert.equal((await f.list('owner-a')).items.length,1);
});

test('daily home masks the pool, serializes competing claims, persists note and Taipei follow-up once',async t=>{
 const {s,hook,event,call,raw}=await fixture(t);
 await hook([event()]);
 const path=base+'daily',queue=async(who,mode='pending')=>(await call(who,path,{mode})).items;
 const first=(await queue('sales-a1'))[0];
 assert.ok(first.masked&&first.take);
 assert.equal((await call('sales-a1',path,{mode:'detail',id:first.id})).question,'');
 assert.deepEqual(await queue('owner-b'),[]);
 const take=who=>raw(who,path,{mode:'take',id:first.id,fields:{version:first.version,request_key:requestKey()}});
 const results=await Promise.all(['sales-a1','sales-a2'].map(take));
 assert.equal(results.filter(r=>r.status===200).length,1);
 const winner=results[0].status===200?'sales-a1':'sales-a2',other=winner==='sales-a1'?'sales-a2':'sales-a1';
 assert.deepEqual(await queue(other),[]);
 const d=await call(winner,path,{mode:'detail',id:first.id});
 assert.match(d.question,/借址/);assert.ok(d.item.responsible);
 const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 const save={mode:'save-step',id:first.id,fields:{version:d.item.version,body:'已核對需求',next_action:'確認報價',followup_at:day,request_key:requestKey()}};
 await call(winner,path,save);await call(winner,path,save);
 const next=await queue(winner,'today');assert.equal(next.length,1);assert.equal(next[0].next_action,'確認報價');
 assert.equal((await call(winner,path,{mode:'detail',id:first.id})).notes.length,1);
 assert.equal(s.prepare('SELECT count(*) n FROM crm_inbox_outbox').get().n,0);
 await call(other,path,save,404);
 await call('finance-a',path,{mode:'pending'},403);
});

test('daily home includes an existing CRM case due today without a LINE thread',async t=>{
 const {s,call}=await fixture(t);
 const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 const c=s.prepare("SELECT id,owner_id FROM opportunities WHERE operator_id='op-a' AND owner_id='sales-a1' LIMIT 1").get();
 s.prepare("UPDATE opportunities SET followup_at=?,next_action='聯絡承辦人',stage='contact' WHERE id=?").run(day+'T09:30:00+08:00',c.id);
 const path=base+'daily',id='case:'+c.id;
 const list=await call('sales-a1',path,{mode:'today'});
 assert.ok(list.items.some(r=>r.id===id));
 await call('sales-a2',path,{mode:'detail',id},404);
 const {item}=await call('sales-a1',path,{mode:'detail',id});
 assert.equal(item.next_action,'聯絡承辦人');
 const save={id,mode:'save-step',fields:{version:item.version,body:'已電話跟進',next_action:'等待補件',followup_at:'',request_key:requestKey()}};
 await call('sales-a1',path,save);await call('sales-a1',path,save);
 assert.equal((await call('sales-a1',path,{id,mode:'detail'})).notes.length,1);
 assert.ok(!(await call('sales-a1',path,{mode:'today'})).items.some(r=>r.id===id));
});

test('daily separates prior service from first inquiries and reopens only on a later inbound',async t=>{
 const {s,call,hook,event}=await fixture(t);
 await hook([event()]);
 const thread=s.prepare("SELECT id,last_customer_at FROM crm_inbox_threads WHERE operator_id='op-a'").get();
 const queue=async mode=>(await call('owner-a',base+'daily',{mode})).items.map(i=>i.id);
 assert.ok((await queue('pending')).includes(thread.id));
 s.prepare('UPDATE crm_inbox_threads SET last_reply_at=? WHERE id=?').run(thread.last_customer_at-1000,thread.id);
 assert.ok(!(await queue('pending')).includes(thread.id));
 assert.ok((await queue('returning')).includes(thread.id));
 assert.equal((await call('owner-b',base+'daily',{mode:'returning'})).items.length,0);
 s.prepare('UPDATE crm_inbox_threads SET last_reply_at=? WHERE id=?').run(thread.last_customer_at+1000,thread.id);
 assert.ok(!(await queue('pending')).includes(thread.id));
 assert.ok(!(await queue('returning')).includes(thread.id));
});

test('follow-up clues are one row per person with and without a linked thread, scoped and scheduled once',async t=>{
 const {s,call,hook,event}=await fixture(t);
 const path=base+'daily',uid='U'+'a'.repeat(32),today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 const queue=async(who,mode)=>(await call(who,path,{mode})).items;
 for(const [k,suffix] of [['one','a'],['two','b'],['stop','c']]){
  s.prepare("INSERT INTO crm_people(id,operator_id,name,source,created_at,updated_at) VALUES(?,'op-a',?,'line','2027-01-01','2027-01-01')").run(k,k);
  s.prepare("INSERT INTO panel_links VALUES('op-a',?,?,'owner-a','2027-01-01')").run(k,k);
  s.prepare("INSERT INTO crm_panel_uids VALUES('op-a',?,'U49da51a4939ff030504d002cd688dd0b',?)").run(k,'U'+suffix.repeat(32));
  for(const reason of (k==='stop'?['客戶已傳附件','拒絕聯絡']:['待核對成交','客戶已傳附件']))
   s.prepare("INSERT INTO crm_line_signals VALUES('op-a',?,?,'followup',?,'hash','','2027-01-01')").run(k,k,reason);
 }
 await hook([event(1,Date.now(),uid)]);
 s.prepare("INSERT OR IGNORE INTO line_contacts(id,operator_id,connection_id,user_id,created_at) VALUES('test-contact','op-a','la',?,'2027-01-01')").run(uid);
 s.prepare("UPDATE crm_line_links SET person_id='one' WHERE operator_id='op-a' AND line_contact_id=(SELECT id FROM line_contacts WHERE operator_id='op-a' AND user_id=?)").run(uid);
 const q=await queue('sales-a1','unscheduled');assert.equal(q.length,2);
 assert.ok(q.every(r=>r.take&&r.masked&&r.reasons.length===2&&r.next_action.includes('核對')));
 assert.deepEqual(await queue('owner-b','unscheduled'),[]);
 const person=q.find(r=>r.id==='person:two'),thread=q.find(r=>!r.id.startsWith('person:'));
 assert.ok(thread);assert.ok(person);
 for(const row of [person,thread]){
  const claim={mode:'take',id:row.id,fields:{version:row.version,request_key:requestKey()}};
  await call('sales-a1',path,claim);await call('sales-a1',path,claim);
  assert.ok(!(await queue('sales-a2','unscheduled')).some(r=>r.id===row.id));
  const {item}=await call('sales-a1',path,{mode:'detail',id:row.id});
  const save={mode:'save-step',id:row.id,fields:{request_key:requestKey(),version:item.version,case_version:item.case_version,next_action:'核對成交',followup_at:today,body:'安排跟進'}};
  await call('sales-a1',path,save);await call('sales-a1',path,save);
  assert.equal((await queue('sales-a1','today')).filter(r=>r.id===row.id).length,1);
  assert.ok(!(await queue('owner-a','unscheduled')).some(r=>r.id===row.id));
  const current=await call('sales-a1',path,{mode:'detail',id:row.id});
  assert.equal(current.item.day,today);assert.equal(current.notes.length,1);
  await call('sales-a1',path,{...save,fields:{...save.fields,version:current.item.version,request_key:requestKey(),followup_at:'2099-01-01'}});
  assert.ok(!(await queue('sales-a1','today')).some(r=>r.id===row.id));
  assert.ok(!(await queue('sales-a1','unscheduled')).some(r=>r.id===row.id));
 }
 assert.equal(s.prepare('SELECT count(*) n FROM crm_inbox_outbox').get().n,0);
});
