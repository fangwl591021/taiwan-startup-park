import test from 'node:test';
import assert from 'node:assert/strict';
import {database,seed} from '../scripts/database.mjs';
import worker from '../dist/worker.js';
import {scanAccess,exportCsv} from '../dist/data-governance.js';
const origin='http://127.0.0.1:8787',base='/crm/security';
async function fixture(t){
 const db=database();seed(db);const s=db.sqlite;t.after(()=>db.close());
 s.exec(`INSERT INTO crm_v2_settings(operator_id,enabled) VALUES('op-a',1),('op-b',1);
 INSERT INTO crm_audit_settings(operator_id,enabled) VALUES('op-a',1),('op-b',1);
 INSERT INTO crm_security_rules(operator_id,enabled,export_enabled,denied_threshold) VALUES('op-a',1,1,2);
 INSERT INTO staff_users VALUES('second-owner','op-a','核准員','operator_owner',1);
 INSERT INTO crm_teams VALUES('op-a','red','一組','owner-a','2026-01-01');
 INSERT INTO crm_staff_role_grants VALUES('op-a','sales-a1',1,'sales','red','owner-a','2026-01-01');
 INSERT INTO crm_staff_role_grants VALUES('op-a','sales-a2',1,'lead','red','owner-a','2026-01-01');`);
 const env={DB:db,APP_ENV:'local',DEMO_MODE:'on',LINE_SEND_ENABLED:'off',HTTP:()=>assert.fail('outbound')},cookies={};
 const raw=(who,path,data)=>worker.fetch(new Request(origin+'/api'+path,{method:data?'POST':'GET',headers:{origin,'X-Requested-With':'tsp','content-type':'application/json',cookie:cookies[who]||''},body:JSON.stringify(data)}),env);
 async function call(who,path,data,status=200){const r=await raw(who,path,data),j=await r.json();assert.equal(r.status,status,JSON.stringify(j));return j;}
 for(const who of ['owner-a','second-owner','owner-b','sales-a1','sales-a2']){const r=await raw(who,'/demo/login',{user_id:who});assert.equal(r.status,200);cookies[who]=r.headers.get('set-cookie').split(';')[0];}
 return {s,env,raw,call};
}
test('P5.1 export request, independent approval, scope, once download, formula and privacy',async t=>{
 const {s,call,raw}=await fixture(t),person='crm-contact-contact-b1';
 const d={request_key:crypto.randomUUID(),customer_ids:[person],reason:'fixture'};
 await call('sales-a1',base+'/exports',d,403);
 const r=await call('owner-a',base+'/exports',d);
 assert.equal((await call('owner-a',base+'/exports',d)).id,r.id);
 await call('owner-a',base+'/exports/'+r.id+'/decision',{version:1,decision:'approved'},403);
 await call('owner-b',base+'/exports/'+r.id+'/decision',{version:1,decision:'approved'},403);
 await call('second-owner',base+'/exports/'+r.id+'/decision',{version:1,decision:'approved'});
 await call('owner-a',base+'/exports/'+r.id+'/generate',{version:2});
 const res=await raw('owner-a',base+'/exports/'+r.id+'/download',{version:3});assert.equal(res.status,200);const csv=await res.text();
 assert.ok(csv.includes(person));assert.ok(csv.includes('**'));assert.doesNotMatch(csv,/090\d|@example/);
 await call('owner-a',base+'/exports/'+r.id+'/download',{version:3},403);
 assert.equal(s.prepare("SELECT count(*) n FROM crm_audit_events WHERE action='download' AND result='success'").get().n>=1,true);
 assert.match(exportCsv([{id:'=1+1',name:'+formula',company_name:'@test',status:'active'}],'batch'),/'=1\+1/);
 const second=await call('owner-a',base+'/exports',{...d,request_key:crypto.randomUUID()});
 await call('second-owner',base+'/exports/'+second.id+'/decision',{version:1,decision:'approved'});
 await call('owner-a',base+'/exports/'+second.id+'/generate',{version:2});
 s.prepare("UPDATE crm_export_requests SET expires_at='2000-01-01T00:00:00Z' WHERE id=?").run(second.id);
 await call('owner-a',base+'/exports/'+second.id+'/download',{version:3},403);
 const third=await call('owner-a',base+'/exports',{...d,request_key:crypto.randomUUID()});
 await call('second-owner',base+'/exports/'+third.id+'/decision',{version:1,decision:'approved'});
 await call('owner-a',base+'/exports/'+third.id+'/generate',{version:2});
 const parallel=await Promise.all([raw('owner-a',base+'/exports/'+third.id+'/download',{version:3}),raw('owner-a',base+'/exports/'+third.id+'/download',{version:3})]);
 assert.equal(parallel.filter(x=>x.status===200).length,1);
});
test('P5.2 deduped denial candidate with scoped supervisor review and retention',async t=>{
 const {s,env,call}=await fixture(t);
 const at=Date.parse('2027-01-01T03:00:00Z'),from='2027-01-01T02:55:00.000Z';
 for(let i=0;i<2;i++){
  const id=crypto.randomUUID();
  s.prepare("INSERT INTO crm_audit_events(event_id,operator_id,actor_type,actor_id,actor_role_snapshot,team_id,category,action,resource_type,request_id,occurred_at_utc,result,reason_code,source,scope,operation) VALUES(?,'op-a','staff','sales-a1','sales','red','ACCESS','permission_denied','customer',?,?,'denied','http_403','web','team','GET')").run(id,id,from);
 }
 assert.equal((await scanAccess(env,'op-a',at)).created,1);assert.equal((await scanAccess(env,'op-a',at)).created,0);
 const items=await call('sales-a2',base+'/alerts');assert.equal(items.items.length,1);
 await call('sales-a1',base+'/alerts',undefined,403);
 await call('sales-a2',base+'/alerts/'+items.items[0].id+'/review',{version:1,status:'false_positive',reason:'測試排除'});
 assert.equal(s.prepare('SELECT count(*) n FROM crm_security_reviews').get().n,1);
 const r=await call('owner-a',base+'/retention',{person_id:'crm-contact-contact-b1',reason:'虛構處置'});
 await call('second-owner',base+'/retention/'+r.id,{decision:'approved'});
 assert.equal(s.prepare("SELECT status FROM crm_people WHERE id='crm-contact-contact-b1'").get().status,'active');
 s.exec("UPDATE staff_users SET active=0 WHERE id='sales-a1'");
 const task=await call('owner-a',base+'/handover',{user_id:'sales-a1'});assert.ok(task.summary.cases>=1);
});
