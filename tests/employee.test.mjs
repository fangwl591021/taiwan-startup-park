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
 const post=(extra={},c=cookie,origin='chrome-extension://'+'b'.repeat(32))=>entry.fetch(new Request(staffOrigin+'/api/staff-panel-session',{method:'POST',headers:{origin,cookie:c,'Content-Type':'application/json','X-Requested-With':'tsp-panel'},body:JSON.stringify({oa:'U49da51a4939ff030504d002cd688dd0b',room:'C'+'1'.repeat(32),action:'lookup',...extra})}),{WORKSPACE:{fetch:r=>worker.fetch(r,env)}});
 assert.equal((await post({},'')).status,401);
 assert.equal((await post({},cookie,'https://chat.line.biz')).status,403);
 assert.equal((await post()).status,200);
 const item={action:'case',query:'登記流程',answer:'核對資料',speaker:'測試專員',time:'12:30'};
 assert.equal((await post({...item,query:'0933111222'})).status,400);
 for(let i=0;i<2;i++)assert.equal((await post(item)).status,200);
 const read=async()=> (await call('dialogues',undefined,cookie)).json();
 const {cases}=await read();
 assert.equal(cases.length,1);assert.equal(cases[0].approved_by,null);
 assert.equal((await call('dialogues',{id:cases[0].id,approved:true},cookie)).status,200);
 assert.equal((await read()).cases[0].approved_by,actor.id);
 assert.equal(db.sqlite.prepare('SELECT COUNT(*) n FROM staff_users').get().n,3);
 await call('logout',{},cookie);
 assert.equal((await post()).status,401);
});
