import {test} from 'node:test';
import assert from 'node:assert/strict';
import {websiteKB as kb} from '../dist/website-kb.js';
import {database,seed} from '../scripts/database.mjs';
import worker from '../dist/worker.js';
test('knowledge source coverage, locations and operator isolation',async t=>{
 assert.equal(kb.locations.length,112);
 assert.equal(new Set(kb.locations.map(x=>x.area.slice(0,3))).size,16);
 const seen=new Set(kb.topics.flatMap(r=>r.sources));
 kb.sources.forEach((s,i)=>assert.equal(seen.has(i),!s.missing));
 const DB=database();seed(DB);t.after(()=>DB.close());
 const env={DB,APP_ENV:'local',DEMO_MODE:'on'},site='http://localhost/api/';
 for(const user_id of ['owner-a','owner-b','sales-a1','finance-a','service-a']){
 const login=await worker.fetch(new Request(site+'demo/login',{method:'POST',headers:{origin:'http://localhost','content-type':'application/json','x-requested-with':'tsp'},body:JSON.stringify({user_id})}),env);
 const r=await worker.fetch(new Request(site+'website-knowledge',{headers:{cookie:login.headers.get('set-cookie').split(';')[0]}}),env);
 assert.equal(r.status,['owner-b','finance-a'].includes(user_id)?403:200);
 }
});