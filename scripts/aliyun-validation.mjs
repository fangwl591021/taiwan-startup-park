import {database,seed} from './database.mjs';
import worker from '../dist/worker.js';
import {model} from '../dist/aliyun.js';

// Always a fresh in-memory store. Invocations run the deployed handlers, with no customer data.
export async function validateIntegration(key,http=fetch){
 const db=database();
 const env={DB:db,APP_ENV:'local',DEMO_MODE:'on',LINE_SEND_ENABLED:'off',QWEN_OPERATOR_ID:'op-a',DASHSCOPE_API_KEY:key,HTTP:http};
 const origin='http://127.0.0.1';
 const headers={origin,'content-type':'application/json','x-requested-with':'tsp'};
 async function post(route,body={}){
  const response=await worker.fetch(new Request(origin+'/api'+route,{method:'POST',headers,body:JSON.stringify(body)}),env);
  if(!response.ok)throw Error('Validation failed at '+route.split('/')[1]+', HTTP '+response.status);
  if(response.headers.has('set-cookie'))headers.cookie=response.headers.get('set-cookie').split(';')[0];
  return response.json();
 }
 try{
  seed(db);
  await post('/demo/login',{user_id:'owner-a'});
  const {id}=await post('/visitors',{opportunity_id:'o1',industry:'電子商務',region:'台中市',desired:'西屯區',channel:'社群',purpose:'成立工作室',timing:'一週內',detail:'希望比較年繳方案，需要哪些文件？'});
  const single=await post('/visitors/'+id+'/analysis');
  if(single.model!==model||!single.action||!single.summary||!single.missing)throw Error('Incomplete survey analysis');
  const summary=await post('/visitors/analysis');
  if(summary.model!==model||!summary.action||!summary.summary||!summary.missing)throw Error('Incomplete report');
  const send=(id,body)=>post('/conversations/c-'+id+'/messages',{body,idempotency_key:crypto.randomUUID()});
  const normal=await send('o2','請透過公司的官方客服聯繫，我們會提供正式合約。');
  const suspect=await send('o1','請加我私人 LINE，改到我的私人帳號聯絡。');
  // Remove only the local rule hit, so the model must independently identify the right message.
  db.sqlite.prepare("DELETE FROM review_flags WHERE detected_by='規則'").run();
  const review=await post('/review/analysis');
  const hits=db.sqlite.prepare('SELECT message_id,category FROM review_flags WHERE detected_by=?').all(model);
  if(review.checked!==2||review.added!==1||hits.length!==1||hits[0].message_id!==suspect.id||hits[0].message_id===normal.id||hits[0].category!=='private')throw Error('Review accuracy check failed');
  const calls=db.sqlite.prepare("SELECT feature,total_tokens FROM ai_call_ledger WHERE provider='aliyun' AND status='success' AND model=? ORDER BY feature").all(model);
  if(calls.map(r=>r.feature).join(',')!=='report,review,survey')throw Error('Incomplete usage records');
  return {model,calls,reviewMatched:true,officialExcluded:true};
 }finally{db.close();}
}
