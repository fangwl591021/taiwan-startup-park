import test from 'node:test';
import assert from 'node:assert/strict';
import {database,seed} from '../scripts/database.mjs';
import worker from '../dist/worker.js';
const origin='http://127.0.0.1:8787',base='/crm/management';
async function fixture(t){
 const db=database();seed(db);const s=db.sqlite;t.after(()=>db.close());
 s.exec(`INSERT INTO crm_v2_settings(operator_id,enabled) VALUES('op-a',1),('op-b',1);
 INSERT INTO crm_audit_settings(operator_id,enabled) VALUES('op-a',1),('op-b',1);
 INSERT INTO crm_insight_settings(operator_id,enabled) VALUES('op-a',1),('op-b',1);
 INSERT INTO crm_teams VALUES('op-a','red','甲組','owner-a','2026-01-01'),('op-a','blue','乙組','owner-a','2026-01-01');
 INSERT INTO crm_staff_role_grants VALUES('op-a','sales-a1',1,'sales','red','owner-a','2026-01-01');
 INSERT INTO crm_staff_role_grants VALUES('op-a','sales-a2',1,'lead','red','owner-a','2026-01-01');
 INSERT INTO crm_staff_role_grants VALUES('op-a','sales-a3',1,'sales','blue','owner-a','2026-01-01');`);
 const env={DB:db,APP_ENV:'local',DEMO_MODE:'on',LINE_SEND_ENABLED:'off',HTTP:()=>assert.fail('external')},cookies={};
 const raw=(who,path,data)=>worker.fetch(new Request(origin+'/api'+path,{method:data?'POST':'GET',headers:{origin,'X-Requested-With':'tsp','content-type':'application/json',cookie:cookies[who]||''},body:JSON.stringify(data)}),env);
 async function call(who,path,data,status=200){const r=await raw(who,path,data),j=await r.json();assert.equal(r.status,status,JSON.stringify(j));return j;}
 for(const who of ['owner-a','owner-b','sales-a1','sales-a2','sales-a3','finance-a']){const r=await raw(who,'/demo/login',{user_id:who});assert.equal(r.status,200);cookies[who]=r.headers.get('set-cookie').split(';')[0];}
 return {s,env,call};
}
const query='?start=2026-10-01&end=2026-10-31';
test('P6.1 scoped cohort, accounting agreement and unknown sources',async t=>{
 const {s,call}=await fixture(t);
 const a=await call('owner-a',base+query),b=await call('owner-b',base+query),sales=await call('sales-a1',base+query),lead=await call('sales-a2',base+query);
 assert.equal(a.cohort.total,4);assert.equal(a.cohort.won,1);assert.equal(a.cohort.rate,.25);
 assert.equal(b.cohort.total,1);assert.equal(sales.cohort.total,1);assert.equal(lead.cohort.total,3);
 assert.equal(a.inbox,null);assert.equal(a.risk,null);assert.equal(a.followups.completion_rate,null);
 const net=s.prepare("SELECT coalesce(sum(CASE WHEN direction='receipt' THEN amount ELSE -amount END),0) n FROM ledger_entries WHERE operator_id='op-a'").get().n;
 assert.equal(a.finance.net_received,net);
 const drill=await call('sales-a1',base+'/drill?kind=cases&start=2026-10-01&end=2026-10-31');assert.deepEqual(drill.items.map(x=>x.id),['o1']);
 await call('finance-a',base+query,undefined,403);await call('owner-a',base+'?start=2026-02-30&end=2026-12-31',undefined,400);
});
test('P6.2 Taipei day and confirmed contiguous renewal',async t=>{
 const {s,call}=await fixture(t);
 s.exec("UPDATE opportunities SET created_at='2026-09-30T16:00:00.000Z' WHERE id='o1'; UPDATE opportunities SET created_at='2026-09-30T15:59:59.999Z' WHERE id='o2'");
 const first=await call('owner-a',base+'?start=2026-10-01&end=2026-10-01');
 assert.equal(first.cohort.total,1);
 const r=await call('owner-a',base+'?start=2027-09-01&end=2027-09-30');
 assert.equal(r.renewals.due,1);assert.equal(r.renewals.renewed,0);
 s.exec(`INSERT INTO address_contracts(id,operator_id,business_id,location_id,starts_on,ends_on,amount,status,reference,actor_id,request_key,request_hash,created_at,updated_at,renewal_of)
 VALUES('renewal','op-a','b4','loc-a','2027-10-01','2028-09-30',36000,'active','fictional','owner-a','r','r','2027-01-01','2027-01-01','contract-demo')`);
 assert.equal((await call('owner-a',base+'?start=2027-09-01&end=2027-09-30')).renewals.rate,1);
});
test('P6.3 AI disabled, synthetic provider aggregate-only, review and error fallback',async t=>{
 const {s,env,call}=await fixture(t),d={start:'2026-10-01',end:'2026-10-31'};
 await call('owner-a',base+'/analyze',d,403);
 s.exec("UPDATE crm_insight_settings SET ai_enabled=1 WHERE operator_id='op-a'");
 env.DASHSCOPE_API_KEY='fictional';env.QWEN_OPERATOR_ID='op-a';let calls=0;
 env.HTTP=async(url,init)=>{calls++;const data=JSON.parse(init.body);const evidence=JSON.parse(data.messages[1].content);
  assert.ok(evidence.cohort);assert.doesNotMatch(JSON.stringify(evidence),/contact-b1|sales-a1|@|公司/);
  return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({summary:'樣本摘要',action:'人工跟進',missing:'尚未取得歷史資料'})}}],usage:{prompt_tokens:30,completion_tokens:15,total_tokens:45}}),{headers:{'Content-Type':'application/json'}});
 };
 const out=await call('owner-a',base+'/analyze',d);assert.equal(out.status,'pending');assert.equal(calls,1);
 await call('sales-a1',base+'/drafts/'+out.id+'/review',{decision:'approved'},409);
 await call('owner-a',base+'/drafts/'+out.id+'/review',{decision:'approved'});
 assert.equal(s.prepare('SELECT count(*) n FROM crm_insight_drafts WHERE status=\'approved\'').get().n,1);
 env.HTTP=async()=>new Response(null,{status:429});await call('owner-a',base+'/analyze',d,502);
 assert.equal((await call('owner-a',base+query)).cohort.total,4);
});
