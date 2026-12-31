import type {Actor,Env} from './types.js';
import {qwen} from './aliyun.js';
import {clean} from './reply-hint.js';
import {stmt,digest,now,fail,audit} from './shared.js';
import {json} from './workspace-common.js';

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
 const lock=await stmt(env,"INSERT OR IGNORE INTO dialogue_learning VALUES(?,?,'pending',?)",op,id,now()).run();
 if(!lock.meta.changes){
  const row=await stmt(env,'SELECT l.state,c.question,c.answer,c.approved_by IS NOT NULL AS approved FROM dialogue_learning l LEFT JOIN dialogue_cases c ON c.operator_id=l.operator_id AND c.id=l.case_id WHERE l.operator_id=? AND l.case_id=?',op,id).first();
  return json(row);
 }
 try{
  const r=await qwen(env,a,'dialogue_learning',
   '將以下客戶與人工客服多輪對話整理成可複用的借址客服流程候選案例，不要代客回覆。只輸出 JSON {"useful":true,"need":"客戶需求","steps":["依序概括已發生的追問、補件和處理動作"],"check":"未完成事項與需人工核實之處"}。只有寒暄、致謝、推銷或無實質處理時輸出 {"useful":false}。禁止寫入姓名、公司名、地址、聯絡資訊、證號、帳戶、文件內容或識別資訊。不得捏造步驟或把承諾當作完成。法律、價格、時效及可疑做法列為待核實，不作標準答案。需求限60字，步驟1到5項各40字內，核實事項限60字。',{messages});
  if(r.useful!==true||typeof r.need!=='string'||typeof r.check!=='string'||!Array.isArray(r.steps)||!r.steps.length||r.steps.length>5||
    [r.need,...r.steps,r.check].some(x=>typeof x!=='string'||!x.trim()||x.length>100||sensitive.test(x)||clean(x)!==x.normalize('NFKC'))){
   await stmt(env,"UPDATE dialogue_learning SET state='skip' WHERE operator_id=? AND case_id=?",op,id).run();
   return json({state:'skip'});
  }
  const question='【流程案例】'+r.need.trim();
  const answer=r.steps.map((s,i)=>(i+1)+'. '+s.trim()).join('\n')+'\n待核對：'+r.check.trim();
  const speaker=typeof last.speaker==='string'&&last.speaker.length<=56?await stmt(env,'SELECT label FROM oa_roster WHERE operator_id=? AND label=?',op,last.speaker).first<{label:string}>():null;
  const when=typeof last.time==='string'&&/^[0-9T:.+ Z-]{0,36}$/.test(last.time)?last.time:'';
  await env.DB.batch([stmt(env,'INSERT INTO dialogue_cases VALUES(?,?,?,?,?,?,?,?,?,NULL)',id,op,room,question,answer,speaker?.label||'署名未確認',when,a.id,now()),
   stmt(env,"UPDATE dialogue_learning SET state='ready' WHERE operator_id=? AND case_id=?",op,id),audit(env,a,null,null,'dialogue_learning',{id})]);
  return json({state:'ready',question,answer,approved:false});
 }catch{
  await stmt(env,"UPDATE dialogue_learning SET state='failed' WHERE operator_id=? AND case_id=?",op,id).run();
  return json({state:'failed'});
 }
}
