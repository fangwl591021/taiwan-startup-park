import type {Actor,Env} from './types.js';
import {qwen} from './aliyun.js';
import {clean} from './reply-hint.js';
import {stmt,digest,now,fail,audit} from './shared.js';
import {json} from './workspace-common.js';

const categories:[string,RegExp][]=[
 ['續約與解約',/續約|續租|退租|解約|終止|到期/],['發票與付款',/付款|發票|匯款|收據|繳費/],
 ['租金與方案',/費用|詢價|報價|押金|租金|價格|方案/],['信件與轉寄',/收信|郵件|轉寄|信件/],
 ['合約與簽約',/簽約|合約|租約/],['遷址與變更',/變更|遷址|遷入|遷出/],
 ['據點與預約',/據點|預約|參觀|空位/],['借址與工商登記',/借址|登記|設立|營登|工商|預查/]
];
const norm=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/臺/g,'台').replace(/[\p{P}\s]/gu,'')
 .replace(/營登/g,'營業登記').replace(/(?:檢核|查核|核實)/g,'核對').replace(/^(?:你好|您好|請問)/,'');
const classify=(s:string)=>categories.find(([,re])=>re.test(s))?.[0]||'其他服務';
const sensitive=/密碼|驗證碼|統一編號|統編|負責人姓名|身分證|銀行帳號|登記地址|https?:|@|[A-Z][12]\d{8}|\d{6}|[\u4e00-\u9fff]+(?:路|街|巷).*號/i;
export async function learn(env:Env,a:Actor,room:string,input:unknown){
 if(!Array.isArray(input)||input.length<2||input.length>16)return fail(400,'缺少完整問答');
 const messages=input.map(m=>{
  if(!m||m.media||!['customer','agent'].includes(m.role)||typeof m.text!=='string'||m.text.length>400||!m.text.trim())return fail(400,'對話格式錯誤');
  return {role:m.role as string,text:clean(m.text)};
 });
 const last=input.at(-1);
 if(messages[0].role!=='customer'||last.role!=='agent'||typeof last.id!=='string'||!/^[\w-]{1,180}$/.test(last.id))return fail(400,'缺少客服回覆');
 if(messages.some(m=>sensitive.test(m.text)))return json({state:'skip'});
 const op=a.operator_id,id='flow-'+(await digest(room+'|'+last.id)).slice(0,59);
 const inputHash=await digest(JSON.stringify(messages.map(m=>[m.role,m.text.normalize('NFKC').trim()])));
 const existing=async()=>{
  const row=await stmt(env,`SELECT l.state,c.question,c.answer,c.approved_by IS NOT NULL AS approved,x.category
   FROM dialogue_learning l LEFT JOIN dialogue_flow_index x ON x.operator_id=l.operator_id AND x.source_id=l.case_id
   LEFT JOIN dialogue_cases c ON c.operator_id=l.operator_id AND c.id=COALESCE(x.canonical_id,l.case_id)
   WHERE l.operator_id=? AND l.case_id=?`,op,id).first();
  return json({...row,cached:true});
 };
 const limit=await stmt(env,'SELECT saturated_at FROM dialogue_scan_limits WHERE operator_id=?',op).first<{saturated_at:string}>();
 if(limit){
  const stamp=typeof last.time==='string'&&/^(\d{4}-\d\d-\d\d)[ T](\d{1,2}):(\d\d)/.exec(last.time);
  const time=stamp?Date.parse(stamp[1]+'T'+stamp[2].padStart(2,'0')+':'+stamp[3]+':00+08:00'):NaN;
  if(!Number.isFinite(time)||time<Date.parse(limit.saturated_at)){
   const prior=await stmt(env,'SELECT state FROM dialogue_learning WHERE operator_id=? AND case_id=?',op,id).first();
   return prior?existing():json({state:'skip',historical:true});
  }
 }
 const lock=await stmt(env,"INSERT OR IGNORE INTO dialogue_learning VALUES(?,?,'pending',?)",op,id,now()).run();
 if(!lock.meta.changes)return existing();
 try{
  const duplicate=await stmt(env,'SELECT canonical_id,category FROM dialogue_flow_index WHERE operator_id=? AND input_hash=? LIMIT 1',op,inputHash).first<{canonical_id:string,category:string}>();
  if(duplicate){
   await env.DB.batch([stmt(env,'INSERT INTO dialogue_flow_index VALUES(?,?,?,?,?)',op,id,inputHash,duplicate.canonical_id,duplicate.category),
    stmt(env,"UPDATE dialogue_learning SET state='ready' WHERE operator_id=? AND case_id=?",op,id)]);
   return existing();
  }
  const r=await qwen(env,a,'dialogue_learning',
   '前面的問答僅為脈絡，聚焦最後一輪客戶提問及其人工回覆。用一致的通用詞彙，將同一需求的多輪往來整理成可複用的借址客服流程候選案例，不要代客回覆。只輸出 JSON {"useful":true,"need":"客戶需求","steps":["依序概括已發生的追問、補件和處理動作"],"check":"未完成事項與需人工核實之處"}。只有寒暄、致謝、推銷或無實質處理時輸出 {"useful":false}。禁止寫入姓名、公司名、地址、聯絡資訊、證號、帳戶、文件內容或識別資訊。不得捏造步驟或把承諾當作完成。法律、價格、時效及可疑做法列為待核實，不作標準答案。需求限60字，步驟1到5項各40字內，核實事項限60字。',{messages});
  if(r.useful!==true||typeof r.need!=='string'||typeof r.check!=='string'||!Array.isArray(r.steps)||!r.steps.length||r.steps.length>5||
    [r.need,...r.steps,r.check].some(x=>typeof x!=='string'||!x.trim()||x.length>100||sensitive.test(x)||clean(x)!==x.normalize('NFKC'))){
   await stmt(env,"UPDATE dialogue_learning SET state='skip' WHERE operator_id=? AND case_id=?",op,id).run();
   return json({state:'skip'});
  }
  const question='【流程案例】'+r.need.trim();
  const answer=r.steps.map((s,i)=>(i+1)+'. '+s.trim()).join('\n')+'\n待核對：'+r.check.trim();
  // Named staff statistics remain in the separate, access-controlled reply log.
  const when=typeof last.time==='string'&&/^[0-9T:.+ Z-]{0,36}$/.test(last.time)?last.time:'';
  const category=classify(r.need);
  const canonical='flow-'+(await digest(JSON.stringify([op,category,norm(r.need),r.steps.map(norm),norm(r.check)]))).slice(0,59);
  const writes=await env.DB.batch([
   stmt(env,'INSERT OR IGNORE INTO dialogue_cases VALUES(?,?,?,?,?,?,?,?,?,NULL)',canonical,op,room,question,answer,'客服（已遮蔽）',when,a.id,now()),
   stmt(env,'INSERT INTO dialogue_flow_index VALUES(?,?,?,?,?)',op,id,inputHash,canonical,category),
   stmt(env,"UPDATE dialogue_learning SET state='ready' WHERE operator_id=? AND case_id=?",op,id),
   audit(env,a,null,null,'dialogue_learning',{id,category,canonical})]);
  if(!writes[0].meta.changes)return existing();
  return json({state:'ready',question,answer,category,approved:false});
 }catch{
  await stmt(env,"UPDATE dialogue_learning SET state='failed' WHERE operator_id=? AND case_id=?",op,id).run();
  return json({state:'failed'});
 }
}
