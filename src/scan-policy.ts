import type {Actor,Env} from './types.js';
import {stmt,now,fail,audit} from './shared.js';
import {json} from './workspace-common.js';

export const topics=['借址與工商登記','據點與預約','租金與方案','合約與簽約','遷址與變更','發票與付款','續約與解約','信件與轉寄'];
export async function coverage(env:Env,op:string){
 const rows=await stmt(env,'SELECT category,COUNT(DISTINCT canonical_id) n FROM dialogue_flow_index WHERE operator_id=? GROUP BY category',op).all<{category:string,n:number}>();
 return topics.map(category=>({category,n:rows.results.find(r=>r.category===category)?.n||0}));
}
export async function scanState(env:Env,op:string,key:string){
 const row=await stmt(env,`SELECT
 (SELECT cursor_hash FROM dialogue_scan_rooms WHERE operator_id=? AND room_key=?) cursor,
 (SELECT saturated_at FROM dialogue_scan_limits WHERE operator_id=?) cutoff`,op,key,op).first<{cursor:string|null,cutoff:string|null}>();
 return row!;
}
export async function checkpoint(env:Env,a:Actor,key:string,data:unknown){
 const op=a.operator_id;
 if(!Array.isArray(data)||data.length!==3)fail(400,'缺少掃描進度');
 const [cursor,added,evaluated]=data;
 if(typeof cursor!=='string'||!/^[a-f0-9]{64}$/.test(cursor)||!Number.isSafeInteger(added)||added<0||!Number.isSafeInteger(evaluated)||evaluated<added)fail(400,'無效的掃描進度');
 const when=now();
 // One sample per room. Retries only move the cursor. Empty and skipped-only rooms are not evidence.
 await stmt(env,`INSERT INTO dialogue_scan_rooms(operator_id,room_key,cursor_hash,added,sampled,updated_at)
 VALUES(?,?,?,?,?,?) ON CONFLICT(operator_id,room_key) DO UPDATE SET cursor_hash=excluded.cursor_hash,updated_at=excluded.updated_at`,
 op,key,cursor,added,evaluated>0?1:0,when).run();
 const state=await scanState(env,op,key);
 if(state.cutoff)return json({...state,ok:true});
 const count=await stmt(env,'SELECT COUNT(*) n FROM dialogue_scan_rooms WHERE operator_id=? AND sampled=1',op).first<{n:number}>();
 const samples=count!.n;
 if(samples<300||samples%100)return json({ok:true,samples});
 const batches=await stmt(env,`SELECT SUM(added) n FROM (
 SELECT added,(ROW_NUMBER() OVER(ORDER BY seq DESC)-1)/100 AS part FROM
 (SELECT seq,added FROM dialogue_scan_rooms WHERE operator_id=? AND sampled=1 ORDER BY seq DESC LIMIT 300)) GROUP BY part`,op).all<{n:number}>();
 const groups=await coverage(env,op);
 if(batches.results.length===3&&batches.results.every(r=>r.n<2)&&groups.every(g=>g.n>=5)){
  await env.DB.batch([stmt(env,'INSERT OR IGNORE INTO dialogue_scan_limits VALUES(?,?)',op,when),
   audit(env,a,null,null,'dialogue_saturated',{samples},true)]);
  return json({ok:true,samples,cutoff:when});
 }
 return json({ok:true,samples});
}
