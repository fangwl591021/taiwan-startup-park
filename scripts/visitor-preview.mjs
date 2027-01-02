// Only for an explicitly requested in-memory preview. No real provider is available in this fixture.
import worker from '../dist/worker.js';
export async function preview(db){
 if(db.sqlite.prepare("PRAGMA database_list").all().some(d=>d.file))throw Error('Preview needs an empty in-memory seed');
 const origin='http://127.0.0.1',headers={origin,'Content-Type':'application/json','X-Requested-With':'tsp'};
 const env={DB:db,APP_ENV:'local',DEMO_MODE:'on',LINE_SEND_ENABLED:'off'};
 async function post(path,data,method='POST'){
  const res=await worker.fetch(new Request(origin+'/api'+path,{method,headers,body:JSON.stringify(data)}),env);
  if(!res.ok)throw Error('Preview setup failed at '+path);
  if(res.headers.has('set-cookie'))headers.cookie=res.headers.get('set-cookie').split(';')[0];
  return res.json();
 }
 await post('/demo/login',{user_id:'owner-a'});
 const samples=[
  ['o1','設計','台北市','中山區','社群','新設公司','一週內','想確認登記需要哪些文件。'],
  ['o2','品牌顧問','新北市','板橋區','廣告','公司遷址','一個月內','先比較鄰近捷運的據點。'],
  ['o3','電子商務','台中市','西屯區','轉介','成立工作室','一週內','希望提供年繳方案。'],
  ['o4','資訊服務','台北市','中山區','廣告','新設公司','三個月內','需要登記與續約說明。']
 ];
 for(const [opportunity_id,industry,region,desired,channel,purpose,timing,detail] of samples){
  const {id}=await post('/visitors',{opportunity_id,industry,region,desired,channel,purpose,timing,detail});
  if(opportunity_id!=='o1')await post('/visitors/'+id,{version:1,channel,region,desired,industry,contacted:true,quoted:opportunity_id!=='o2',reason:'虛構來客進度示範'},'PATCH');
 }
 await post('/visitors/spend',{day:new Date(Date.now()+28800000).toISOString().slice(0,10),channel:'廣告',amount:1600});
 await post('/conversations/c-o1/messages',{body:'【虛構測試】加我私人 LINE，私下談折扣。',idempotency_key:'preview-'+crypto.randomUUID()});
 await post('/review/scan',{});
 await post('/logout',{});
}
