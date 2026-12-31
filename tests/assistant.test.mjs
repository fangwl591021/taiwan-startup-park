import test from 'node:test';
import assert from 'node:assert/strict';
import {database,seed} from '../scripts/database.mjs';
import worker from '../dist/worker.js';
async function fixture(t){
 const db=database();seed(db);t.after(()=>db.close());
 const env={DB:db,APP_ENV:'local',DEMO_MODE:'on'};
 const headers={origin:'http://localhost','content-type':'application/json','x-requested-with':'tsp'};
 const call=(cookie='')=>async(path,method='GET',data,status=200)=>{
  const res=await worker.fetch(new Request('http://localhost/api'+path,{method,headers:{...headers,cookie},body:JSON.stringify(data)}),env);
  const result=await res.json();assert.equal(res.status,status,path+' '+JSON.stringify(result).slice(0,200));return result;
 };
 const login=async id=>{
  const res=await worker.fetch(new Request('http://localhost/api/demo/login',{method:'POST',headers,body:JSON.stringify({user_id:id})}),env);
  return call(res.headers.get('set-cookie').split(';')[0]);
 };
 const [owner,sales,other,b,service]=await Promise.all(['owner-a','sales-a1','sales-a2','owner-b','service-a'].map(login));
 return {env,db:db.sqlite,owner,sales,other,b,service,guest:call()};
}

test('assistant enforces assignment, tenant and active identity and records minimal lookup events', async t=>{
 const {db,owner,sales,other,b,guest}=await fixture(t);
 const {id}=await sales('/crm/people','POST',{name:'側欄測試',phone:'0912345678',email:'test@example.com',company_name:'雲莓'},201);
 const find=(user,actor,operator='op-a',status=200)=>user('/crm/assistant/search','POST',{actor,operator,q:'雲莓'},status);
 const open=(user,actor,operator='op-a',status=200)=>user('/crm/assistant/open','POST',{actor,operator,id},status);
 const r=await find(sales,'sales-a1');
 assert.equal(r.items.length,1);assert.equal(r.items[0].tail,'678');
 assert.deepEqual(Object.keys(r.items[0]).sort(),['assigned','company','id','name','tail']);
 assert.equal((await open(owner,'owner-a')).id,id);
 assert.equal((await find(other,'sales-a2')).items.length,0);
 assert.equal((await find(b,'owner-b','op-b')).items.length,0);
 await open(other,'sales-a2','op-a',404);await open(b,'owner-b','op-b',404);
 await find(guest,'owner-a','op-a',401);await find(other,'sales-a1','op-a',403);
 await open(owner,'owner-a','op-b',403);
 const events=db.prepare("SELECT action,detail,actor_id FROM activity_events WHERE action LIKE 'assistant_%' AND operator_id='op-a'").all();
 assert.equal(events.length,3);assert.ok(events.some(e=>e.actor_id==='owner-a'&&e.action==='assistant_open'));
 assert.doesNotMatch(JSON.stringify(events),/雲莓|0912345678|example.com/);
 db.prepare("UPDATE workspace_modules SET enabled=0 WHERE operator_id='op-a' AND module='crm'").run();
 await find(owner,'owner-a','op-a',403);
});
