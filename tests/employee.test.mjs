import test from 'node:test';
import assert from 'node:assert/strict';
import {database} from '../scripts/database.mjs';
import worker from '../dist/worker.js';
import entry from '../platform/runtime/staff-entry.mjs';
import {setEmployee,staffOrigin} from '../dist/employee.js';
import {passwordHash,passwordCheck} from '../platform/runtime/password.mjs';
import {pbkdf2Sync} from 'node:crypto';
test('employee verifier matches six sequential Worker-compatible stages',()=>{
 const salt=crypto.randomUUID(),input=crypto.randomUUID();
 let key=input;
 for(let i=0;i<6;i++)key=pbkdf2Sync(key,salt,100000,32,'sha256');
 assert.equal(passwordHash(input,salt),key.toString('hex'));
 assert.equal(passwordCheck(input+'x',salt,key.toString('hex')),false);
});
test('staff site accepts the canonical demo URL after the HTML asset redirect',async()=>{
 for(const path of ['/chat-demo','/chat-demo.html','/chat-demo.js','/panel.css']){
  const response=await entry.fetch(new Request(staffOrigin+path),{WORKSPACE:{fetch:()=>new Response('asset')}});
  assert.equal(response.status,200);
 }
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
test('employee login is isolated, rate limited, audited and revoked on reset, logout and suspension',async t=>{
 const {db,call,req,env}=setup(t);
 assert.equal((await call('me')).status,401);
 assert.equal((await call('line/webhook/menu-upload/page')).status,404);
 assert.equal((await call('auth/access',{})).status,404);
 assert.equal((await call('auth/employee',data,'','https://invalid.example')).status,403);
 assert.equal((await call('staff/tsp-primary-owner/password',data)).status,401);
 await setEmployee(req(root,data),env,actor,actor.id);
 const stored=db.sqlite.prepare("SELECT * FROM employee_credentials").get();
 assert.ok(stored.verifier!==password&&stored.verifier.length===64);
 const login=async d=>{
  const res=await call('auth/employee',d);assert.equal(res.status,200);
  const cookie=res.headers.get('Set-Cookie');assert.match(cookie,/HttpOnly; Secure; SameSite=Strict/);return cookie.split(';')[0];
 };
 const session=await login(data);
 assert.equal((await (await call('me',undefined,session)).json()).id,actor.id);
 assert.equal((await worker.fetch(req(root+'/api/me',undefined,session),env)).status,503);
 assert.equal((await call('staff/tsp-primary-owner/password',data,session)).status,403);
 const me=await (await call('me',undefined,session)).json();
 assert.equal(me.manage_staff,true);
 assert.equal((await call('staff/clerk/password',{...data,current:password},session)).status,403);
 db.sqlite.exec('UPDATE platform_admin_grants SET active=0');
 assert.equal((await call('staff',{name:'cannot',role:'operator_sales'},session)).status,403);
 assert.equal((await call('staff/clerk/status',{active:true},session,staffOrigin,'PATCH')).status,403);
 assert.equal((await call('staff/clerk/password',data,session)).status,403);
 db.sqlite.exec('UPDATE platform_admin_grants SET active=1');
 const user={username:'team01',password:'f8K!q3Ts'};
 assert.equal((await call('staff/clerk/password',{...user,password:user.password.slice(1),current:password},session)).status,400);
 assert.equal((await call('staff/foreign/password',{...user,current:password},session)).status,404);
 assert.equal((await call('staff/clerk/password',{...user,current:'wrong'},session)).status,403);
 assert.equal((await call('staff/clerk/password',{...user,current:password},session)).status,200);
 assert.equal((await call('auth/employee',user)).status,401);
 const status=active=>call('staff/clerk/status',{active},session,staffOrigin,'PATCH');
 assert.equal((await status(true)).status,200);
 const clerk=await login(user);
 assert.equal((await call('staff/tsp-primary-owner/password',data,clerk)).status,403);
 await status(false);await status(true);
 assert.equal((await call('me',undefined,clerk)).status,401);
 const second=await login(user);
 assert.equal((await call('staff/clerk/password',{...user,current:password},session)).status,200);
 assert.equal((await call('me',undefined,second)).status,401);
 assert.equal((await call('staff/tsp-primary-owner/password',{...data,current:password,password:crypto.randomUUID()},session)).status,200);
 assert.equal((await call('me',undefined,session)).status,401);
 const next=await login(user);
 assert.equal((await call('logout',{},next)).status,200);
 assert.equal((await call('me',undefined,next)).status,401);
 assert.equal((await call('me',undefined,session)).status,401);
 for(let i=0;i<9;i++)assert.equal((await call('auth/employee',{username:'no-user',password})).status,i===8?429:401);
 const logs=db.sqlite.prepare('SELECT * FROM activity_events').all();
 assert.ok(logs.some(x=>x.action==='employee_sign_in'));assert(!JSON.stringify(logs).includes(password));
});

test('LINE panel scopes sessions, links, search and logout',async t=>{
 const {db,env,call,req}=setup(t);
 await setEmployee(req(root,data),env,actor,actor.id);
 const post=(body,token,origin='chrome-extension://'+'a'.repeat(32))=>entry.fetch(new Request(staffOrigin+'/api/staff-panel',{method:'POST',headers:{origin,'Content-Type':'application/json','X-Requested-With':'tsp-panel',...(token?{'X-TSP-Panel':token}:{})},body:JSON.stringify(body)}),{WORKSPACE:{fetch:r=>worker.fetch(r,env)}});
 assert.equal((await post(data,null,'https://chat.line.biz')).status,403);
 const {token}=await (await post(data)).json();assert.ok(token);
 db.sqlite.exec("INSERT INTO crm_people(id,operator_id,name,source,created_at,updated_at) VALUES('demo','tsp-primary-operator','測試公司','manual','2026','2026'),('outside','foreign','測試外部','manual','2026','2026')");
 const room='U'+'1'.repeat(32),oa='U49da51a4939ff030504d002cd688dd0b';
 const run=async(action,extra={})=>{const r=await post({oa,room,action,...extra},token);const d=await r.json();assert.equal(r.status,200,JSON.stringify(d));return d;};
 assert.equal((await run('lookup')).canLink,true);
 assert.equal((await run('search',{query:'測試'})).items.length,1);
 assert.equal((await run('link',{person:'demo'})).ok,true);
 assert.equal((await run('lookup')).person.name,'測試公司');
 assert.equal((await run('lookup',{room:'C'+room.slice(1)})).available,false);
 assert.ok((await post({action:'lookup',oa:room,room},token)).status>=400);
 assert.equal((await run('unlink',{person:'demo'})).ok,true);
 assert.equal((await run('lookup')).available,false);
 await run('logout');
 assert.equal((await post({action:'me'},token)).status,401);
});

test('floating assistant reuses a staff session and separates case review from privileges',async t=>{
 const {db,env,call,req}=setup(t);
 await setEmployee(req(root,data),env,actor,actor.id);
 const login=await call('auth/employee',data),cookie=login.headers.get('set-cookie').split(';')[0];
 const post=(extra={},c=cookie,origin='chrome-extension://'+'b'.repeat(32))=>entry.fetch(new Request(staffOrigin+'/api/staff-panel-session',{method:'POST',headers:{origin,cookie:c,'X-TSP-Document':extra.action==='vision'?'1':'0','Content-Type':'application/json','X-Requested-With':'tsp-panel'},body:JSON.stringify({oa:'U49da51a4939ff030504d002cd688dd0b',room:'C'+'1'.repeat(32),action:'lookup',...extra})}),{WORKSPACE:{fetch:r=>worker.fetch(r,env)}});
 assert.equal((await post({},'')).status,401);
 assert.equal((await post({},cookie,'https://chat.line.biz')).status,403);
 assert.equal((await post()).status,200);
 const room='U'+'a'.repeat(32);
 const fresh=await (await post({room})).json();
 assert.equal(fresh.canCreate,true);
 assert.equal(fresh.linked,false);
 assert.equal((await post({action:'create'})).status,403);
 const create={room,action:'create',displayName:'測試新客戶'};
 const attempts=await Promise.all([post(create),post(create)]);
 for(const r of attempts)assert.equal(r.status,200);
 const linked=await (await post({room})).json();
 assert.equal(linked.person.name,create.displayName);
 assert.equal((await (await post(create)).json()).existing,true);
 assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM crm_people').get().n,1);
 assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM crm_panel_uids').get().n,1);
 assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM line_contacts').get().n,0);
 const resultUID=await (await call('crm/people?q='+room,undefined,cookie)).json();
 assert.equal(resultUID.items.length,1);
 const detail=await (await call('crm/people/'+linked.person.id,undefined,cookie)).json();
 assert.equal(detail.panelUIDs[0].line_uid,room);
 assert.equal((await post({action:'unlink',room,person:linked.person.id})).status,200);
 assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM crm_panel_uids').get().n,0);
 assert.equal((await post({action:'link',room,person:linked.person.id})).status,200);
 assert.equal(db.sqlite.prepare('SELECT line_uid FROM crm_panel_uids').get().line_uid,room);
 const auto={action:'autoCreate',room,displayName:'不能覆寫'};
 assert.equal((await (await post(auto)).json()).existing,true);
 assert.equal((await (await post({room})).json()).person.name,create.displayName);
 for(const prefix of ['C','R'])assert.equal((await post({...auto,room:prefix+'f'.repeat(32)})).status,403);
 const newRoom='U'+'d'.repeat(32);
 const sameName={...auto,room:newRoom,displayName:create.displayName};
 const race=await Promise.all([post(sameName),post(sameName)]);
 assert.deepEqual((await Promise.all(race.map(r=>r.json()))).map(r=>r.existing).sort(),[false,true]);
 const autoPerson=(await (await post({room:newRoom})).json()).person;
 assert.notEqual(autoPerson.id,linked.person.id);
 assert.equal(autoPerson.assigned,null);
 assert.equal(autoPerson.name,create.displayName);
 const unnamed={...auto,room:'U'+'e'.repeat(32),displayName:''};
 assert.equal((await (await post(unnamed)).json()).needsName,true);
 await post({...unnamed,displayName:'後補姓名'});
 assert.equal((await (await post({room:unnamed.room})).json()).person.name,'後補姓名');
 assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM crm_people').get().n,3);
 assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM crm_panel_uids').get().n,3);
 const list=await (await post({action:'crmList'})).json();
 assert.equal((await (await post({action:'crmList',room:''})).json()).total,list.total);
 assert.equal((await post({action:'autoCreate',room:''})).status,403);
 assert.equal(list.total,3);
 const noLine=await (await post({action:'overview',room:''})).json();
 assert.equal(noLine.stages.total,3);
 assert.equal(noLine.days.length,60);
 assert.equal(noLine.connected,false);
 assert.ok(noLine.days.every(d=>d.joined===null));
 assert.equal(noLine.days.at(-1).registered,3);
 assert.equal((await post({action:'overview',oa:'U'+'0'.repeat(32)})).status,403);
 assert.equal((await post({action:'overview'},'')).status,401);
 const signals={action:'signals',room:newRoom,entries:[{kind:'need',value:'公司設立',id:'m1'},{kind:'phone',value:'0912345678',id:'m2'}]};
 assert.equal((await (await post(signals)).json()).added,2);
 assert.equal((await (await post(signals)).json()).added,0);
 assert.equal((await post({...signals,room:'C'+'1'.repeat(32)})).status,403);
 assert.equal((await (await post({action:'crmList',query:'0912345678'})).json()).total,1);
 await post({...signals,entries:[{kind:'risk',value:'客服疑似引導私聯',id:'r1'},{kind:'negative',value:'據點不符',id:'r2'}]});
 const metric={action:'crmSyncStatus',entries:{state:'running',run:123,phase:'contacts',found:5,checked:2,threads:2,messages:42,avatars:1,images:4,previews:3,groups:1,errors:2,unlocated:1,secret:'must-drop'}};
 assert.equal((await post(metric)).status,200);
 const summaryRow=JSON.parse(db.sqlite.prepare("SELECT detail FROM activity_events WHERE action='crm_sync_status'").get().detail);
 assert.equal(summaryRow.checked,2);
 assert.equal(summaryRow.unlocated,1);assert.equal(summaryRow.errors,2);
 assert.equal(summaryRow.phase,'contacts');
 assert.equal(summaryRow.avatars,1);
 assert.equal(summaryRow.images,4);assert.equal(summaryRow.previews,3);
 assert.equal(summaryRow.messages,42);
 assert.equal(summaryRow.threads,2);
 assert.equal(summaryRow.groups,1);
 assert.equal((await post({action:'library',room:''})).status,200);
 assert.equal((await post({...metric,entries:{state:'running',avatars:-1}})).status,400);assert.equal(summaryRow.secret,undefined);
 assert.equal((await post({...metric,entries:{state:'running',checked:'invalid'}})).status,400);
 const crmStats=await (await post({action:'insights'})).json();
 assert.equal(crmStats.risks[0].line_uid,newRoom);
 assert.ok(crmStats.summary.some(v=>v.stage==='未建案'));
 assert.equal(crmStats.factors.length,0);
 db.sqlite.exec("INSERT INTO businesses(id,operator_id,name,created_at) VALUES('analysis-b','tsp-primary-operator','測試','2026');INSERT INTO opportunities(id,operator_id,business_id,title,stage,owner_id,created_at,updated_at) VALUES('analysis-o','tsp-primary-operator','analysis-b','測試','lost','tsp-primary-owner','2026','2026')");
 db.sqlite.prepare("INSERT INTO crm_case_requests VALUES('tsp-primary-operator',?,'r','h','analysis-o','analysis-b','2026')").run(autoPerson.id);
 await post({...signals,entries:[{kind:'positive',value:'服務滿意',id:'r3'}]});
 const factors=async()=>(await (await post({action:'insights'})).json()).factors;
 assert.deepEqual(await factors(),[{stage:'未成交',value:'據點不符',n:1}]);
 db.sqlite.exec("UPDATE opportunities SET stage='won' WHERE id='analysis-o'");
 assert.deepEqual(await factors(),[{stage:'成交',value:'服務滿意',n:1}]);
 const audience={action:'audience',entries:{mode:'all',tags:['需求 · 公司設立']}};
 assert.equal((await (await post(audience)).json()).eligible,0);
 const classify={action:'crmClassify',room:newRoom,entries:{personId:autoPerson.id,version:autoPerson.version,tags:['潛在客戶'],allow:true,evidence:'測試同意'}};
 assert.equal((await post(classify)).status,200);
 audience.entries.tags.push('人工 · 潛在客戶');
 assert.equal((await (await post(audience)).json()).eligible,1);
 const campaign={action:'campaignSave',entries:{title:'測試',message:'僅供測試',recipients:[newRoom]}};
 const draft=await (await post(campaign)).json();
 assert.ok(draft.id);
 assert.equal((await post({action:'campaignApprove',entries:{id:draft.id}})).status,200);
 assert.equal((await post({action:'campaignSend',entries:{id:draft.id,confirm:draft.id}})).status,403);
 await post({...signals,entries:[{kind:'followup',value:'拒絕聯絡',id:'m3'}]});
 assert.equal((await (await post(audience)).json()).eligible,0);
 assert.equal((await post(campaign)).status,409);
 const item={action:'case',query:'登記流程',answer:'核對資料',speaker:'測試專員',time:'12:30'};
 assert.equal((await post({...item,query:'0933111222'})).status,400);
 for(let i=0;i<2;i++)assert.equal((await post(item)).status,200);
 const read=async()=> (await call('dialogues',undefined,cookie)).json();
 const {cases}=await read();
 assert.equal(cases.length,1);assert.equal(cases[0].approved_by,null);
 assert.equal((await call('dialogues',{id:cases[0].id,approved:true},cookie)).status,200);
 assert.equal((await read()).cases[0].approved_by,actor.id);
 assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM staff_users').get().n,3);
 db.sqlite.exec("INSERT INTO oa_roster VALUES('tsp-primary-operator','測試客服','restricted')");
 const history={action:'history',entries:[{id:'1',speaker:'測試客服',query:'流程',answer:'核對文件'},{id:'2',speaker:'冒名',query:'密碼',answer:'機密'}]};
 for(let i=0;i<2;i++)assert.equal((await (await post(history)).json()).skipped,1);
 const result=await (await post({action:'library'})).json();
 assert.equal(result.total,2);assert.equal(result.counts.length,2);
 assert.ok(result.counts.every(v=>v.n===1));
 assert.ok(result.counts.some(v=>v.speaker==='署名未確認'));
 assert.equal(result.cases.find(v=>v.question==='流程').approved,0);
 let calls=0;
 env.QWEN_OPERATOR_ID=actor.operator_id;env.DASHSCOPE_API_KEY='fixture';
 env.HTTP=async(url,init)=>{
  calls++;
  assert.match(url,/dashscope-intl/);
  assert.equal(JSON.parse(init.body).model,'qwen-vl-plus');
  return Response.json({choices:[{message:{content:JSON.stringify({'公司或商業名稱':'虛構公司','統一編號':'01234567','電話':'0911222333'})}}],usage:{prompt_tokens:30,completion_tokens:16,total_tokens:46}});
 };
 const page={room,action:'vision',page:1,message:'img1',image:'data:image/jpeg;base64,/9j/'+ 'A'.repeat(20000)};
 assert.equal((await post({...page,image:'https://invalid.example'})).status,400);
 assert.equal((await (await post(page)).json()).state,'ready');
 assert.equal((await (await post(page)).json()).cached,true);
 assert.equal(calls,1);
 assert.deepEqual((await (await post({action:'documents',room})).json()).items[0].fields,{'公司或商業名稱':'虛構公司','統一編號':'01234567'});
 assert.equal((await (await post({action:'documents'})).json()).items.length,0);
 assert.doesNotMatch(await (await post({action:'library'})).text(),/虛構公司|01234567/);
 const learn={action:'learn',room,entries:[
  {role:'customer',text:'借址登記申請流程？0912345678'},
  {role:'agent',text:'預計在哪個縣市辦理？'},
  {role:'customer',text:'台北市'},
  {role:'agent',text:'先核對台北的可用據點',speaker:'測試客服',id:'msg4'}
 ]};
 let analyses=0;
 env.HTTP=async(url,init)=>{
  analyses++;
  const payload=JSON.parse(init.body);
  assert.equal(JSON.parse(payload.messages[1].content).messages.length,4);
  assert.doesNotMatch(payload.messages[1].content,/0912345678|測試客服|msg4/);
  const summary={useful:true,need:'借址登記申請流程',steps:['確認登記縣市','核對可用據點'],check:'名額尚待確認'};
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(summary)}}]});
 };
 assert.equal((await post(learn,'')).status,401);
 assert.equal((await post({...learn,entries:[learn.entries[0],{...learn.entries[3],media:true}]})).status,400);
 const analysis=await (await post(learn)).json();
 assert.equal(analysis.state,'ready');
 assert.match(analysis.answer,/核對可用據點/);
 assert.equal((await (await post(learn)).json()).state,'ready');
 assert.equal(analyses,1);
 const flow=(await read()).cases.find(c=>c.id.startsWith('flow-'));
 assert.equal(flow.approved_by,null);
 const other={...learn,room:'U'+'d'.repeat(32)};
 assert.equal((await (await post(other)).json()).cached,true);
 assert.equal(analyses,1);
 const similar={...other,entries:[{role:'customer',text:'請問一下借址登記申請流程'},...learn.entries.slice(1,3),{...learn.entries[3],id:'msg5'}]};
 assert.equal((await (await post(similar)).json()).cached,true);
 assert.equal(analyses,2);
 const combined=(await read()).cases.find(c=>c.id===flow.id);
 assert.equal(combined.occurrences,3);
 assert.equal(combined.speaker,'客服（已遮蔽）');
 assert.equal(combined.category,'借址與工商登記');
 assert.deepEqual((await (await call('dialogues?flows=1',undefined,cookie)).json()).cases.map(c=>c.id),[flow.id]);
 let adopted=false;
 const hint={action:'hint',room,entries:[{role:'agent',text:'請問服務需求？'},{role:'customer',text:'借址登記申請流程 0912345678'}]};
 assert.equal((await post({...hint,entries:[{role:'agent',text:'已回覆'}]})).status,400);
 env.HTTP=async(url,init)=>{
  const payload=JSON.parse(init.body);
  const info=JSON.parse(payload.messages[1].content);
  assert.equal(info.messages.length,2);
  assert.ok(info.official.length>0);
  assert.deepEqual(info.examples.map(x=>x.question),adopted?['【流程案例】借址登記申請流程','登記流程']:['登記流程']);
  assert.doesNotMatch(payload.messages[1].content,/0912345678|虛構公司|01234567/);
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({hint:'確認申請階段'})}}]});
 };
 assert.equal((await (await post(hint)).json()).hint,'確認申請階段');
 for(const approved of [true,false]){
  assert.equal((await call('dialogues',{id:flow.id,approved},cookie)).status,200);
  adopted=approved;
  assert.equal((await (await post(hint)).json()).hint,'確認申請階段');
 }
 const mark={action:'checkpoint',room,entries:['a'.repeat(64),0,1]};
 assert.equal((await post({...mark,entries:['raw',0,0]})).status,400);
 const saveMark=async()=>await (await post(mark)).json();
 assert.equal((await saveMark()).samples,1);
 assert.equal((await saveMark()).samples,1);
 assert.equal((await (await post({action:'library',room})).json()).policy.cursor,mark.entries[0]);
 const op=actor.operator_id;
 const fill=n=>{
  const st=db.sqlite.prepare('INSERT INTO dialogue_scan_rooms(operator_id,room_key,cursor_hash,added,sampled,updated_at) VALUES(?,?,?,?,1,?)');
  for(let i=0;i<n;i++)st.run(op,crypto.randomUUID(),'b'.repeat(64),0,new Date().toISOString());
 };
 fill(299);
 assert.equal((await saveMark()).cutoff,undefined); // sparse categories
 const {topics}=await import('../dist/scan-policy.js');
 for(const topic of topics)for(let i=0;i<5;i++){
  const key=crypto.randomUUID();
  db.sqlite.prepare('INSERT INTO dialogue_flow_index VALUES(?,?,?,?,?)').run(op,key,key,key,topic);
 }
 db.sqlite.exec('UPDATE dialogue_scan_rooms SET added=2 WHERE seq=202');
 assert.equal((await saveMark()).cutoff,undefined); // exactly 2% not below threshold
 db.sqlite.exec('UPDATE dialogue_scan_rooms SET added=1 WHERE seq=202');
 const limit=await saveMark();
 assert.ok(limit.cutoff);
 assert.equal((await saveMark()).cutoff,limit.cutoff);
 const past={...learn,entries:[learn.entries[0],{...learn.entries[3],time:'2020-12-31 15:00',id:'old-new'}]};
 const beforeCalls=analyses;
 assert.equal((await (await post(past)).json()).historical,true);
 assert.equal(analyses,beforeCalls);
 assert.equal((await (await post(learn)).json()).cached,true);
 db.sqlite.exec('UPDATE platform_admin_grants SET active=0');
 assert.equal((await post(mark)).status,403);
 assert.equal((await post(metric)).status,403);
 assert.equal((await post({action:'overview',room:''})).status,403);
 assert.equal((await post(audience)).status,403);
 assert.equal((await post(signals)).status,403);
 assert.equal((await post(hint)).status,200);
 db.sqlite.exec("UPDATE staff_users SET role='operator_service' WHERE id='tsp-primary-owner'");
 assert.equal((await post(hint)).status,200);
 assert.equal((await post(hint,'')).status,401);
 db.sqlite.exec("UPDATE staff_users SET role='operator_owner' WHERE id='tsp-primary-owner'");
 assert.equal((await post(page)).status,403);
 assert.equal((await post({action:'documents',room})).status,403);
 assert.equal((await post({...create,room:'U'+'b'.repeat(32)})).status,403);
 assert.equal((await post({...auto,room:'U'+'b'.repeat(32)})).status,403);
 assert.equal((await post(history)).status,403);
 assert.equal((await post({action:'library'})).status,403);
 await call('logout',{},cookie);
 assert.equal((await post()).status,401);
});

test('問卷與對話標籤、成交線索、拒絕聯絡及風險排除',async()=>{
 const {runInNewContext}=await import('node:vm');
 const source=await (await import('node:fs/promises')).readFile('extension/signals.js','utf8');
 const rows=[
  ['auto','如何得知'],['customer','朋友介紹'],
  ['customer','公司名稱：青禾設計，營業區域：臺南，借址區域：台北，業種：設計，電話：0912-345-678'],
  ['agent','請勿加我私人LINE或轉到我的帳戶'],['agent','不要讓公司知道'],
  ['customer','不符合預算，不會太貴'],['customer','借址地點方便，時程不合'],
  ['customer','請不要再聯絡'],['customer','帳號：12345678',true]
 ];
 const messages=rows.map(([role,text,media],i)=>({role,text,media,id:'m'+i}));
 const fields=runInNewContext(source+';customerSignals(messages)',{messages});
 const values=fields.map(v=>v.kind+':'+v.value);
 for(const key of ['company:青禾設計','region:台南','desired:台北','industry:設計','phone:0912345678','source:轉介','risk:客服疑似繞過公司','followup:拒絕聯絡','positive:據點便利','negative:時程不符'])assert.ok(values.includes(key),key);
 assert.equal(values.filter(v=>/^(positive|negative|risk):/.test(v)).length,3);
});

test('LINE 客戶歷程保留未建案、附件和成交待核對，並隔離其他業者',async t=>{
 const {db,env,call,req}=setup(t);
 await setEmployee(req(root,data),env,actor,actor.id);
 const cookie=(await call('auth/employee',data)).headers.get('set-cookie').split(';')[0];
 const op=actor.operator_id,oa='U49da51a4939ff030504d002cd688dd0b';
 for(const [i,stage] of ['joined','inquiry','documents','verify'].entries()){
  const id='journey-'+i,room='U'+String(i+1).repeat(32),key='journey-key-'+i;
  db.sqlite.prepare("INSERT INTO crm_people(id,operator_id,name,source,created_at,updated_at) VALUES(?,?,?,'line_panel','2026','2026')").run(id,op,stage);
  db.sqlite.prepare('INSERT INTO panel_links VALUES(?,?,?,?,?)').run(op,key,id,actor.id,'2026');
  db.sqlite.prepare('INSERT INTO crm_panel_uids VALUES(?,?,?,?)').run(op,key,oa,room);
  if(i>0)db.sqlite.prepare('INSERT INTO crm_line_signals VALUES(?,?,?,?,?,?,?,?)').run(op,id,key,'followup',['','已有客戶來訊','客戶已傳附件','待核對成交'][i],'hash','2026','2026');
 }
 const result=await call('crm/line-pipeline',undefined,cookie);
 assert.equal(result.status,200);const out=await result.json();
 assert.equal(out.total,4);assert.equal(out.counts.joined,1);assert.equal(out.counts.inquiry,1);assert.equal(out.counts.documents,1);assert.equal(out.counts.verify,1);
 const verify=await (await call('crm/line-pipeline?stage=verify',undefined,cookie)).json();
 assert.equal(verify.items.length,1);assert.equal(verify.items[0].actual_stage,null);
 assert.equal(db.sqlite.prepare('SELECT count(*) n FROM opportunities').get().n,0);
 db.sqlite.prepare("INSERT INTO crm_v2_settings(operator_id,enabled,reminder_days) VALUES(?,1,7)").run(op);
 const assignment=await call('crm/v2/customers/journey-3/assign',{owner_id:actor.id,version:1,reason:'虛構案件測試',request_key:crypto.randomUUID()},cookie);
 assert.equal(assignment.status,200,await assignment.text());
 const profile=await (await call('crm/people/journey-3',undefined,cookie)).json();
 const created=await call('crm/people/journey-3/case',{title:'虛構借址',company_name:'虛構公司',owner_id:actor.id,amount:0,next_action:'核對',followup_at:'',version:profile.version,request_key:crypto.randomUUID()},cookie);
 assert.equal(created.status,201,await created.text());
 const updated=await (await call('crm/line-pipeline?stage=case',undefined,cookie)).json();
 assert.equal(updated.items.length,1);assert.equal(updated.items[0].actual_stage,'contact');
 assert.equal(db.sqlite.prepare('SELECT count(*) n FROM crm_people WHERE id=?').get('journey-3').n,1);
 const {runInNewContext}=await import('node:vm');
 const source=await (await import('node:fs/promises')).readFile('extension/signals.js','utf8');
 const fields=runInNewContext(source+';customerSignals(messages)',{messages:[
  {role:'customer',id:'m1',text:'已匯款嗎？'},
  {role:'customer',id:'m2',media:{kind:'PDF'},text:'檔案'},
  {role:'agent',id:'m3',text:'已提供報價單'},
  {role:'customer',id:'m4',text:'已完成付款'}]});
 assert.equal(fields.find(v=>v.value==='待核對成交').id,'m4');
 assert.ok(fields.some(v=>v.value==='客戶已傳附件'));assert.ok(fields.some(v=>v.value==='已報價'));
});

test('overview uses first LINE follow, Taipei days, scoped CRM, close events, unique cases and no customer fields',async t=>{
 const {db,env,call,req}=setup(t);
 await setEmployee(req(root,data),env,actor,actor.id);
 const cookie=(await call('auth/employee',data)).headers.get('set-cookie').split(';')[0];
 const oa='U49da51a4939ff030504d002cd688dd0b',room='U'+'8'.repeat(32),op=actor.operator_id;
 const post=async()=>entry.fetch(new Request(staffOrigin+'/api/staff-panel-session',{method:'POST',
  headers:{origin:'chrome-extension://'+'b'.repeat(32),cookie,'Content-Type':'application/json','X-Requested-With':'tsp-panel'},
  body:JSON.stringify({oa,room,action:'overview'})}),{WORKSPACE:{fetch:r=>worker.fetch(r,env)}});
 const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
 const midnight=Date.parse(today+'T00:00:00+08:00');
 const before=new Date(midnight-1).toISOString(),after=new Date(midnight).toISOString();
 const insert=(sql,...args)=>db.sqlite.prepare(sql).run(...args);
 for(const [id,dest] of [['line',oa],['other','U'+'b'.repeat(32)]]){
  insert("INSERT INTO line_connections(id,operator_id,provider_id,channel_id,destination,enabled,last_webhook_at) VALUES(?,?,?,?,?,1,?)",id,op,'provider',id,dest,after);
  insert("INSERT INTO line_contacts(id,operator_id,connection_id,user_id,created_at) VALUES(?,?,?,?,?)",id,op,id,room,before);
  insert("INSERT INTO line_events(connection_id,event_id,operator_id,kind,user_id,event_at,received_at) VALUES(?,?,?,'follow',?,?,?)",id,'start',op,id==='line'?room:'U'+'c'.repeat(32),midnight-1,before);
 }
 insert("INSERT INTO line_events(connection_id,event_id,operator_id,kind,user_id,event_at,received_at) VALUES('line','again',?,'follow',?,?,?)",op,room,midnight,after);
 insert("INSERT INTO businesses(id,operator_id,name,created_at) VALUES('b',?,'公司',?)",op,before);
 for(const [id,stage] of [['w','won'],['l','lost'],['x','contact'],['other','won'],['reopened','billing']]){
  insert("INSERT INTO opportunities(id,operator_id,business_id,title,stage,owner_id,amount,created_at,updated_at) VALUES(?,?,'b','測試',?,?,24000,?,?)",id,op,stage,actor.id,before,after);
  insert("INSERT INTO crm_case_requests VALUES(?,?,?,'hash',?,'b',?)",op,id==='other'?'crm-line-other':'crm-line-line',id,id,before);
 }
 insert("INSERT INTO crm_case_requests VALUES(?,'crm-line-line','dup','hash','w','b',?)",op,before);
 for(const [id,action,time] of [['w','opportunity_won',before],['other','opportunity_won',before],['w','payment_changed',after],['l','assignment_changed',after],['reopened','opportunity_updated',after]]){
  insert("INSERT INTO activity_events VALUES(?,?,'b',?,?,?,?,?)",crypto.randomUUID(),op,id,actor.id,action,JSON.stringify({from_stage:'billing',to_stage:'lost'}),time);
 }
 for(const [kind,value] of [['phone','0912345678'],['source','廣告'],['need','借址登記']]){
  insert("INSERT INTO crm_line_signals VALUES(?,'crm-line-line','key',?,?,'hash','',?)",op,kind,value,before);
 }
 const response=await post();assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.stages.total,1);
 assert.equal(result.connected,true);
 assert.equal(result.days.at(-1).date,today);
 assert.equal(result.days.at(-1).joined,0);
 assert.equal(result.days.at(-2).joined,1);
 assert.equal(result.days.at(-3).joined,null);
 assert.equal(result.days.at(-2).registered,1);
 assert.equal(result.days.at(-2).opened,4);
 assert.equal(result.days.at(-2).won,1);
 assert.equal(result.days.at(-2).amount,24000);
 assert.equal(result.days.at(-1).amount,0);
 assert.equal(result.days.at(-1).lost,1);
 assert.equal(result.tags.length,2);
 assert.doesNotMatch(JSON.stringify(result),/0912345678|crm-line-|U[0-9a-f]{32}/);
});

test('CRM groups enforce admin scope, stay separate from individuals and deduplicate C and R IDs',async t=>{
 const {db,env,call,req}=setup(t);
 await setEmployee(req(root,data),env,actor,actor.id);
 const login=await call('auth/employee',data),cookie=login.headers.get('set-cookie').split(';')[0];
 const oa='U49da51a4939ff030504d002cd688dd0b',room='C'+'8'.repeat(32),multi='R'+room.slice(1),person='U'+room.slice(1);
 const post=async(action,entries,extra={})=>entry.fetch(new Request(staffOrigin+'/api/staff-panel-session',{method:'POST',
  headers:{origin:'chrome-extension://'+'b'.repeat(32),cookie,'Content-Type':'application/json','X-Requested-With':'tsp-panel'},
  body:JSON.stringify({oa,room,action,entries,...extra})}),{WORKSPACE:{fetch:r=>worker.fetch(r,env)}});
 const query=async extra=>{const r=await post('groupList',null,{room:'',...extra});assert.equal(r.status,200);return r.json();};
 const save=displayName=>post('rememberGroup',null,{displayName});
 assert.equal((await post('rememberGroup',null,{room:person})).status,400);
 assert.equal((await post('groupList',null,{oa:person})).status,403);
 assert.equal((await post('groupList',null,{query:person})).status,400);
 assert.equal((await post('create')).status,403);
 assert.equal((await post('autoCreate',null,{room:multi})).status,403);
 assert.equal((await post('create',null,{room:person,displayName:'同名公司'})).status,200);
 assert.equal((await save('同名公司')).status,200);
 assert.equal((await save('同名…')).status,200);
 db.sqlite.prepare("INSERT INTO panel_groups VALUES('foreign',?,?,'foreign')").run(oa,'C'+'f'.repeat(32));
 db.sqlite.prepare("INSERT INTO panel_groups VALUES('tsp-primary-operator',?,?,'other')").run(person,'C'+'b'.repeat(32));
 db.sqlite.prepare("UPDATE platform_line_account SET messaging_channel_id='2008257977',basic_id='@tw_boss',destination=?,last_webhook_at='now'").run('U'+'1'.repeat(32));
 const insert=db.sqlite.prepare("INSERT INTO platform_line_events(channel_id,event_id,kind,source_type,user_id,body,event_at,received_at,group_uid) VALUES(?,?,'message',?,?,'PRIVATE',?,'now',?)");
 for(const [i,id] of [room,room,multi,null,person,'C'+'b'.repeat(32)].entries())
  insert.run(i===5?'other':'2008257977','id'+i,i===2?'room':'group',person,i+1,id);
 assert.deepEqual(await query(),{items:[{uid:room,name:'同名公司',last_event:2},{uid:multi,name:'',last_event:3}],more:false});
 assert.deepEqual((await query({query:room})).items,[{uid:multi,name:'',last_event:3}]);
 assert.equal((await (await post('crmList',0)).json()).total,1);
 assert.equal((await (await post('leadList',0)).json()).items.length,0);
 assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM crm_people').get().n,1);
 db.sqlite.exec("UPDATE platform_line_account SET basic_id='other'");
 assert.deepEqual((await query()).items,[{uid:room,name:'同名公司',last_event:0}]);
 const add=db.sqlite.prepare("INSERT INTO panel_groups VALUES('tsp-primary-operator',?,?,'repeat')");
 for(let n=0;n<204;n++)add.run(oa,'R'+n.toString(16).padStart(32,'0'));
 const first=await query(),second=await query({query:first.items.at(-1).uid});
 assert.equal(first.items.length,200);assert.equal(first.more,true);assert.equal(second.more,false);
 assert.equal(new Set([...first.items,...second.items].map(g=>g.uid)).size,205);
 db.sqlite.exec("UPDATE workspace_modules SET enabled=0 WHERE module='monitor'");
 assert.equal((await post('groupList')).status,403);
 assert.equal((await save('blocked')).status,403);
 db.sqlite.exec("UPDATE workspace_modules SET enabled=1 WHERE module='monitor';UPDATE platform_admin_grants SET active=0");
 assert.equal((await post('groupList')).status,403);
 assert.equal((await save('blocked')).status,403);
});
test('verified platform LINE messages are admin-only, channel-pinned and matched solely by exact message IDs',async t=>{
 const {db,env,call,req}=setup(t);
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
 insert(1,'user','https://example.test/真實原文');insert(2,'user',null);insert(3,'group','錯誤群組');insert(4,'user','不同頻道','123');insert(5,'user','先前內容');
 db.sqlite.prepare('INSERT INTO platform_line_unsends VALUES(?,?)').run(channel,mid(5));
 const thread=(ids=[],extra={})=>post('lineThread',{ids},extra);
 const other='U'+'7'.repeat(32);
 insert(6,'user','另一位客戶');
 db.sqlite.prepare('UPDATE platform_line_events SET user_id=? WHERE provider_message_id=?').run(other,mid(6));
 assert.equal((await thread([],{room:'C'+room.slice(1)})).status,400);
 assert.equal((await thread(['bad'])).status,400);
 assert.equal((await thread([mid(1)],{oa:room})).status,403);
 assert.equal((await post('lineInbox',0,{room:''})).status,403);
 assert.equal((await (await thread([mid(1)])).json()).linked,false);
 assert.equal((await post('create',null,{displayName:'測試'})).status,200);
 assert.equal((await post('create',null,{room:other,displayName:'測試'})).status,200);
 assert.equal((await (await thread([mid(5)])).json()).linked,false);
 assert.equal((await (await thread([mid(1),mid(6)])).json()).conflict,true);
 const ack=await (await post('lineThread',{ids:[mid(1)],linkOnly:true})).json();
 assert.equal(ack.linked,true);assert.deepEqual(ack.items,[]);
 const res=await (await thread()).json();
 assert.equal(res.items.length,3);assert(!JSON.stringify(res).includes(user));
 const clients=await (await post('crmList',0)).json();
 assert.equal(clients.items.find(c=>c.line_uid===room).line_incoming,2);
 assert.equal(clients.items.find(c=>c.line_uid===other).line_incoming,0);
 const linked=await (await post('lookup')).json();
 const person=await (await call('crm/people/'+linked.person.id,undefined,cookie)).json();
 assert.equal(person.panelUIDs[0].line_incoming,2);
 assert.equal(res.items.find(r=>r.id===mid(1)).text,'https://example.test/真實原文');
 assert.deepEqual(res.items.find(r=>r.id===mid(5)),{id:mid(5),at:now,removed:true});
 assert.equal((await (await thread([mid(1)],{room:other})).json()).conflict,true);
 assert.equal((await (await thread([mid(6)])).json()).conflict,true);
 assert.equal((await (await thread([],{room:other})).json()).items.length,0);
 assert.equal((await post('lineContent',mid(2),{room:other})).status,404);
 let called=0;
 env.HTTP=async(url,options)=>{
  called++;assert.equal(url,'https://api-data.line.me/v2/bot/message/'+mid(2)+'/content/preview');
  assert.equal(options.headers.Authorization,'Bearer mock-access');
  assert.equal(options.redirect,'error');
  return new Response(new Uint8Array([9,8,7]),{headers:{'Content-Type':'image/jpeg'}});
 };
 for(const n of [4,5,1,6])assert.equal((await post('linePreview',mid(n))).status,404);
 const preview=await (await post('linePreview',mid(2))).json();
 assert.equal(preview.thumb,'data:image/jpeg;base64,CQgH');assert.equal(called,1);
 for(const [n,type,mime] of [[7,'image','image/png'],[8,'video','video/mp4'],[9,'audio','audio/mp4'],[10,'file','text/html']]){
  insert(n,'user',null);
  db.sqlite.prepare('UPDATE platform_line_events SET message_detail=? WHERE provider_message_id=?').run(JSON.stringify({type}),mid(n));
  env.HTTP=async(url,opts)=>{
   assert.equal(url,'https://api-data.line.me/v2/bot/message/'+mid(n)+'/content');
   assert.equal(opts.headers.Authorization,'Bearer mock-access');
   return new Response('test bytes',{headers:{'Content-Type':mime}});
  };
  const r=await post('lineContent',mid(n));
  assert.equal(r.status,200);assert.equal(r.headers.get('Content-Type'),type==='file'?'application/octet-stream':mime);
  assert.equal(await r.text(),'test bytes');
 }
 env.HTTP=async()=>new Response('expired',{status:410});
 assert.equal((await post('lineContent',mid(7))).status,410);
 env.HTTP=async()=>{
  db.sqlite.prepare('INSERT INTO platform_line_unsends VALUES(?,?)').run(channel,mid(2));
  return new Response('too late',{headers:{'Content-Type':'image/png'}});
 };
 assert.deepEqual(await (await post('linePreview',mid(2))).json(),{unavailable:true});
 for(let i=11;i<=50;i++)insert(i,'user','下一頁');
 const first=await (await thread()).json(),{at,id}=first.items.at(-1);
 assert(first.more);assert.equal(first.items.length,40);
 const second=await (await post('lineThread',{ids:[],before:{at,id}})).json();
 assert.equal(second.more,false);assert.equal(new Set([...first.items,...second.items].map(m=>m.id)).size,47);
 db.sqlite.exec("UPDATE platform_line_account SET messaging_channel_id='333'");
 assert.equal((await (await thread()).json()).items.length,0);
 db.sqlite.exec("UPDATE platform_line_account SET messaging_channel_id='2008257977'");
 db.sqlite.exec("DELETE FROM panel_links");
 assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM panel_line_sources').get().n,0);
 assert.equal((await post('lineContent',mid(7))).status,404);
 db.sqlite.exec('UPDATE platform_admin_grants SET active=0');
 assert.equal((await thread([mid(1)])).status,403);
 assert.equal((await post('linePreview',mid(2))).status,403);
 assert.equal((await post('lineContent',mid(2))).status,403);
 assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM line_outbox').get().n,0);
 assert.equal(db.sqlite.prepare("SELECT COUNT(*) n FROM activity_events WHERE detail LIKE '%example.test%'").get().n,0);
});

test('verified acquisition, replies, sales, purchases and person-only notes share a stable CRM identity',async t=>{
 const {db,env,call,req}=setup(t);
 await setEmployee(req(root,data),env,actor,actor.id);
 const cookie=(await call('auth/employee',data)).headers.get('set-cookie').split(';')[0];
 const oa='U49da51a4939ff030504d002cd688dd0b',room='U'+'a'.repeat(32),who='U'+'b'.repeat(32),op=actor.operator_id;
 const post=(action,extra={})=>entry.fetch(new Request(staffOrigin+'/api/staff-panel-session',{method:'POST',headers:{origin:'chrome-extension://'+'b'.repeat(32),cookie,'Content-Type':'application/json','X-Requested-With':'tsp-panel'},body:JSON.stringify({oa,room,action,...extra})}),{WORKSPACE:{fetch:r=>worker.fetch(r,env)}});
 const get=async(action,extra)=>{const res=await post(action,extra);const body=await res.json();assert.equal(res.status,200,action+JSON.stringify(body));return body;};
 const put=(sql,...args)=>db.sqlite.prepare(sql).run(...args);
 const now=Date.now(),iso=new Date(now).toISOString(),mid='123456789012345678';
 put("UPDATE platform_line_account SET messaging_channel_id='2008257977',basic_id='@tw_boss',destination=?,last_webhook_at=?", 'U'+'1'.repeat(32),iso);
 const before=await get('activityStamp',{room:''});
 const enter=(uid,kind,source='user',id=null,extra=null)=>put("INSERT INTO platform_line_events(channel_id,event_id,kind,source_type,user_id,provider_message_id,body,event_at,received_at,message_detail) VALUES('2008257977',?,?,?,?,?,?,?,?,?)",crypto.randomUUID(),kind,source,uid,id,'PRIVATE',now,iso,extra);
 enter(who,'follow');enter(who,'follow');enter(who,'message','user',mid);
 enter('U'+'c'.repeat(32),'follow','user',null,'{"isUnblocked":true}');
 enter('U'+'d'.repeat(32),'message','group','123456789012345670');
 enter('U'+'e'.repeat(32),'message','user','123456789012345671');
 put("INSERT INTO platform_line_unsends VALUES('2008257977','123456789012345671')");
 const started=await get('activityStamp');
 assert.notEqual(started.stamp,before.stamp);
 const queued=await get('leadList',{room:'',query:'waiting'});
 assert.equal(queued.counts.all,1);assert.equal(queued.counts.waiting,1);
 assert.equal(queued.items[0].messages,1);assert.equal(queued.items[0].joined,now);
 assert(!JSON.stringify(queued).includes(who));assert(!JSON.stringify(queued).includes('PRIVATE'));
 assert.deepEqual(await get('activityStamp'),started);
 assert.equal((await post('leadList',{query:'__proto__'})).status,400);
 await get('create',{displayName:'測試甲'});
 assert.equal((await get('lineThread',{entries:{ids:[mid]}})).linked,true);
 const {person}=await get('lookup');
 const raw='簽約客戶 甲測試 0912345678\n12個月 借址登記\n合計$22,925元（含租金$13,125元＋公司代辦$9,800元）\n郵件通知費1年525元（已含）';
 const snapshot={uid:room,tags:['代辦','方案甲'],owner:'OA專員乙',observedAt:Date.now()-10000,total:1,
  notes:[{source_id:'note-1',body:raw,author:'測試作者',written_at:'2026/12/31 9:20'}]};
 const sync=entries=>get('officialProfile',{entries});
 await sync(snapshot);await sync(snapshot);
 const privateProfile=async()=>(await get('lookup',{query:'service-history'})).person.official_profiles[0];
 let profile=await privateProfile();
 assert.deepEqual(profile.tags,['代辦','方案甲']);assert.equal(profile.owner,'OA專員乙');
 assert.equal(profile.notes.length,1);assert.equal(profile.notes[0].body,raw);
 assert.deepEqual(profile.notes[0].purchase.amounts.map(v=>[v.amount,v.included]),[[22925,false],[13125,false],[9800,false],[525,true]]);
 assert.equal(profile.notes[0].purchase.months,12);assert.equal(profile.notes[0].purchase.status,'已記載簽約');
 assert.notEqual((await get('lookup')).person.assigned,profile.owner);
 assert.deepEqual(profile.notes[0].purchase.services,['借址登記','公司代辦','郵件通知']);
 await sync({...snapshot,observedAt:snapshot.observedAt+1,notes:[{...snapshot.notes[0],body:'待簽約 · 辦公室租賃\n翻譯費 NT$ 200元'}]});
 assert.equal((await post('officialProfile',{entries:snapshot})).status,409);
 assert.equal((await post('officialProfile',{entries:{...snapshot,uid:who}})).status,400);
 assert.equal((await post('officialProfile',{room:'C'+'1'.repeat(32),entries:snapshot})).status,403);
 assert.equal((await post('officialProfile',{entries:{...snapshot,total:2}})).status,400);
 profile=await privateProfile();assert.equal(profile.notes.length,1);assert.equal(profile.notes[0].purchase.status,'待核對');assert.equal(profile.notes[0].purchase.amounts[0].amount,200);
 assert.equal(db.sqlite.prepare('SELECT count(*) n FROM dialogue_cases').get().n,0);
 assert.equal(db.sqlite.prepare("SELECT count(*) n FROM activity_events WHERE detail LIKE '%0912345678%'").get().n,0);
 const note={person:person.id,query:'下午確認報價',entries:crypto.randomUUID()};
 await get('crmFollowup',note);await get('crmFollowup',note);
 assert.equal((await post('crmFollowup',{...note,person:'else'})).status,403);
 assert.equal((await post('crmFollowup',{...note,query:'不同內容'})).status,409);
 put("INSERT INTO businesses(id,operator_id,name,created_at) VALUES('biz',?,'測試',?)",op,iso);
 put("UPDATE crm_people SET business_id='biz' WHERE id=?",person.id);
 put("INSERT INTO opportunities(id,operator_id,business_id,title,stage,owner_id,amount,created_at,updated_at) VALUES('win',?,'biz','借址','won',?,24000,?,?)",op,actor.id,iso,iso);
 put("INSERT INTO crm_case_requests VALUES(?,?,'once','hash','win','biz',?)",op,person.id,iso);
 put("INSERT INTO activity_events VALUES(?,?,'biz','win',?,'opportunity_won','{}',?)",crypto.randomUUID(),op,actor.id,iso);
 put("INSERT INTO locations VALUES('site',?,'測試據點','地址',1,?)",op,iso);
 for(const status of ['active','draft'])put("INSERT INTO address_contracts(id,operator_id,business_id,location_id,starts_on,ends_on,amount,status,actor_id,request_key,request_hash,created_at,updated_at) VALUES(?,?,'biz','site','2027-01-01','2027-12-31',24000,?,?,?,'hash',?,?)",status,op,status,actor.id,status,iso,iso);
 for(let i=0;i<2;i++)put("INSERT INTO activity_events VALUES(?,?,'biz',NULL,?,'contract_status_changed',?,?)",crypto.randomUUID(),op,actor.id,JSON.stringify({id:'active',status:'active'}),iso);
 const linked=await get('leadList',{query:'won'});
 const intake=await (await call('crm/intake?filter=won',undefined,cookie)).json();
 assert.equal(intake.items[0].pid,person.id);
 const log=await (await call('activity',undefined,cookie)).json();
 assert(!JSON.stringify(log).includes(note.query));
 assert.equal(linked.counts.waiting,0);assert.equal(linked.counts.all,1);assert.equal(linked.items[0].line_uid,room);
 const detail=await get('lookup');
 assert.equal(detail.activity.first_in,now);assert.equal(detail.notes.length,1);
 assert.equal(detail.cases[0].won_at,iso);assert.equal(detail.purchases.length,1);assert.equal(detail.purchases[0].activated_at,iso);
 const web=await (await call('crm/people/'+person.id,undefined,cookie)).json();
 assert.deepEqual(web.purchases,detail.purchases);assert.equal(web.panelUIDs[0].activity.messages,1);
 assert.equal(web.events.filter(e=>e.followup===note.query).length,1);
 const day=(await get('overview')).days.at(-1);
 assert.deepEqual([day.joined,day.first_in,day.won,day.purchased],[1,1,1,1]);
 db.sqlite.exec("UPDATE platform_admin_grants SET active=0");
 assert.equal((await call('crm/intake',undefined,cookie)).status,403);
 for(const action of ['leadList','activityStamp','crmFollowup'])assert.equal((await post(action,note)).status,403);
});
