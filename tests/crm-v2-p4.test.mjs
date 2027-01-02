import test from 'node:test';
import assert from 'node:assert/strict';
import {database,seed} from '../scripts/database.mjs';
import worker from '../dist/worker.js';
import {planRenewals,runRenewalTasks} from '../dist/renewals.js';
const base='/crm/renewals',origin='http://127.0.0.1:8787';
async function fixture(t){
 const db=database();seed(db);const s=db.sqlite;t.after(()=>db.close());
 s.exec("INSERT INTO crm_v2_settings(operator_id,enabled) VALUES('op-a',1),('op-b',1); INSERT INTO crm_audit_settings(operator_id,enabled) VALUES('op-a',1),('op-b',1); INSERT INTO crm_renewal_settings(operator_id,enabled,internal_tasks) VALUES('op-a',1,1),('op-b',1,1)");
 const env={DB:db,APP_ENV:'local',DEMO_MODE:'on',LINE_SEND_ENABLED:'off',HTTP:()=>assert.fail('external send')};
 const cookies={};
 async function raw(who,path,data){return worker.fetch(new Request(origin+'/api'+path,{method:data?'POST':'GET',headers:{origin,'content-type':'application/json','X-Requested-With':'tsp',cookie:cookies[who]||''},body:JSON.stringify(data)}),env);}
 async function call(who,path,data,status=200){const r=await raw(who,path,data),j=await r.json();assert.equal(r.status,status,JSON.stringify(j));return j;}
 for(const who of ['owner-a','owner-b','sales-a1','sales-a2','sales-a3','finance-a']){const r=await raw(who,'/demo/login',{user_id:who});assert.equal(r.status,200);cookies[who]=r.headers.get('set-cookie').split(';')[0];}
 return {env,s,call,raw};
}
test('P4.1 renewal preview, dates, rerun, preserved original contract and early renewal',async t=>{
 const f=await fixture(t),{s,env,call}=f;
 const original=s.prepare("SELECT * FROM address_contracts WHERE id='contract-demo'").get();
 const at=Date.parse('2027-08-01T00:01:00+08:00');
 assert.deepEqual((await planRenewals(env,'op-a',false,at)).planned,1);
 assert.equal(s.prepare('SELECT count(*) n FROM crm_renewal_tasks').get().n,0);
 assert.equal((await planRenewals(env,'op-a',true,at)).created,1);
 assert.equal((await planRenewals(env,'op-a',true,at)).created,0);
 const all=await planRenewals(env,'op-a',true,Date.parse('2027-09-30T00:01:00+08:00'));
 assert.equal(all.created,3);assert.equal(s.prepare('SELECT count(*) n FROM crm_renewal_tasks').get().n,4);
 const task=s.prepare('SELECT id FROM crm_renewal_tasks LIMIT 1').get().id;
 const draft=await call('sales-a3',base+'/'+task+'/notification',{operation:'draft',scheduled_at:'2027-01-01T00:00:00.000Z'});
 await call('owner-a',base+'/'+task+'/notification',{operation:'approve',version:1});
 await runRenewalTasks(env);await runRenewalTasks(env);
 assert.equal(s.prepare('SELECT count(*) n FROM crm_notification_attempts WHERE job_id=?').get(draft.id).n,1);
 assert.deepEqual(s.prepare("SELECT * FROM address_contracts WHERE id='contract-demo'").get(),original);
 assert.equal((await call('owner-a',base)).items[0].signature_state,'unknown');
 await call('owner-b',base+'/contract-demo/detail',undefined,404);
 await call('finance-a',base,undefined,403);
 s.exec("UPDATE address_contracts SET status='ended' WHERE id='contract-demo'");await planRenewals(env,'op-a',true,at);
 assert.equal(s.prepare("SELECT count(*) n FROM crm_renewal_tasks WHERE stage='cancelled'").get().n,4);
});
test('P4.2 quote version and human approval, no automatic contract changes',async t=>{
 const {s,call}=await fixture(t),path=base+'/contract-demo';
 const original=s.prepare("SELECT * FROM address_contracts WHERE id='contract-demo'").get(),d={request_key:crypto.randomUUID(),amount:39900,service:'虛構年度續約'};
 const q=await call('owner-a',path+'/quote',d);
 assert.equal((await call('owner-a',path+'/quote',d)).id,q.id);
 await call('owner-a',path+'/quote-update/'+q.id,{version:1,status:'draft',amount:39000,service:'新版'});
 await call('owner-a',path+'/quote-update/'+q.id,{version:2,status:'submitted'});
 await call('owner-a',path+'/quote-update/'+q.id,{version:3,status:'approved'},403);
 assert.equal(s.prepare('SELECT count(*) n FROM crm_quote_versions').get().n,2);
 assert.deepEqual(s.prepare("SELECT * FROM address_contracts WHERE id='contract-demo'").get(),original);
});
test('P4.3 private document default closed, byte hash, approved-only and tamper rejection',async t=>{
 const {s,env,raw,call}=await fixture(t),path=base+'/contract-demo';
 const bytes=Buffer.from('%PDF-1.4\nfictional test bytes'),payload={kind:'signature_proof',mime:'application/pdf',base64:bytes.toString('base64')};
 await call('owner-a',path+'/document',payload,503);
 const objects=new Map();
 env.CONTRACT_FILES={async put(k,b){objects.set(k,Buffer.from(b));},async get(k){const b=objects.get(k);return b?{async arrayBuffer(){return Uint8Array.from(b).buffer;}}:null;},async delete(k){objects.delete(k);}};
 const d=await call('sales-a3',path+'/document',payload);
 await call('owner-a',path+'/document/'+d.id,undefined,404);
 await call('sales-a3',path+'/document-decision/'+d.id,{version:1,decision:'approve',scan_confirmed:true,reference:'虛構核查'},403);
 await call('owner-a',path+'/document-decision/'+d.id,{version:1,decision:'approve',scan_confirmed:true,reference:'虛構核查'});
 await call('owner-a',path+'/signature/'+d.id,{version:1,reference:'人工簽署確認'});
 assert.equal((await call('owner-a',base)).items[0].signature_state,'recorded');
 await call('owner-b',path+'/document/'+d.id,undefined,404);
 const r=await raw('owner-a',path+'/document/'+d.id);assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes);
 const object=[...objects.keys()][0];objects.set(object,Buffer.from('%PDF-1.4 mutated'));
 await call('owner-a',path+'/document/'+d.id,undefined,409);
 assert.equal(s.prepare("SELECT count(*) n FROM crm_audit_events WHERE action='download' AND result='success'").get().n,1);
});
