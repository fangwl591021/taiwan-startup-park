import type {Actor,Env} from './types.js';
import {qwen,redact} from './aliyun.js';
import {websiteKB} from './website-kb.js';
import {fail,stmt} from './shared.js';
import {json} from './workspace-common.js';

export function clean(text:string){
 return redact(text.normalize('NFKC').replace(/(?:聯絡人|姓名|負責人|收件人|聯絡電話|手機|信箱|電郵|戶名|帳戶|公司名稱|抬頭|住址|統一編號|LINE\s*ID)\s*[:是為]?\s*[^,，。!！?？\n]+|[\w.+-]+@[\w.-]+|(?:\+?886[\s-]?|0)\d[\d()\s.-]{6,}\d|[A-Za-z][12]\d{8}|[\u4e00-\u9fff]{2,18}(?:有限公司|企業社|事務所)|[\u4e00-\u9fff]{2,4}(?:先生|小姐|女士)|(?:[A-Za-z]+\s+){1,2}[A-Za-z]+(?=\s*(?:您好|你好))/gi,'〔已遮蔽〕').replace(/(?:我是|我叫|姓名|負責人|聯絡人|戶名|地址|統編|統一編號|身分證|帳號|生日|密碼|驗證碼)[：:\s]*[^，。！？\n]+|[\u4e00-\u9fff]{2,10}(?:先生|小姐|有限公司)|[\u4e00-\u9fff]+(?:路|街|巷)[^\s，。]*號/g,'〔已遮蔽〕')).slice(0,350);
}
const normalize=(s:string)=>s.toLowerCase().replace(/臺/g,'台').replace(/營登/g,'營業登記').replace(/(?:價錢|費用|多少錢|收費|報價)/g,'詢價').replace(/(?:請問|您好|謝謝|如何|可以|需要|什麼|是否|一個|已遮蔽)/g,' ');
function matchTerms(text:string){
 return new Set([...normalize(text).matchAll(/(?=([\u4e00-\u9fff]{2}))|[a-z]{2,}/g)].map(m=>m[1]||m[0]));
}
export async function replyHint(env:Env,a:Actor,input:unknown){
 if(!Array.isArray(input)||!input.length||input.length>8)return fail(400,'缺少近期對話');
 const messages=input.map(m=>{
  if(!m||!['customer','agent'].includes(m.role)||typeof m.text!=='string'||!m.text.trim()||m.text.length>400)return fail(400,'對話格式錯誤');
  return {role:m.role as string,text:clean(m.text)};
 });
 if(messages.at(-1)?.role!=='customer')return fail(400,'請等待客戶提問');
 const latest=matchTerms(messages.at(-1)!.text);
 const context=matchTerms(messages.slice(-4).map(m=>m.text).join(' '));
 const rank=(title:string,body:string)=>{
  const t=normalize(title),b=normalize(body);
  let score=0;
  for(const word of context)score+=(latest.has(word)?4:1)*(t.includes(word)?3:b.includes(word)?1:0);
  return score;
 };
 const official=[
  ...websiteKB.topics.map(t=>({title:t.title,answer:t.answer,review:t.review})),
  ...websiteKB.locations.map(l=>({title:l.area+' '+l.road,answer:l.landmark,review:'名額需另行確認'}))
 ].map(t=>({...t,score:rank(t.title,t.answer)})).filter(t=>t.score>=4).sort((a,b)=>b.score-a.score).slice(0,4);
 const approved=await stmt(env,'SELECT id,question,answer FROM dialogue_cases WHERE operator_id=? AND approved_by IS NOT NULL ORDER BY created_at DESC LIMIT 500',a.operator_id).all<{id:string,question:string,answer:string}>();
 const examples=approved.results.map(r=>({type:r.id.startsWith('flow-')?'已審核流程':'問答',question:clean(r.question),answer:clean(r.answer)}))
  .map(x=>({...x,score:rank(x.question,x.answer)})).filter(x=>x.score>=4).sort((a,b)=>b.score-a.score).slice(0,2);
 const result=await qwen(env,a,'staff_hint',
  '替台灣創業園人工客服擬一段可直接對客戶說的繁體中文回覆草稿，承接最近對話，優先回答最後問題。官網資料為事實依據，已審核流程可參考其處理順序與追問方式，待核對事項不得當作既定事實。一般問答僅供語氣和追問方式參考。遵守資料中的核對限制。資料不足時只追問必要資訊或說明需由專員確認。不得編造費率、空位、法規、核准、已收到文件或已完成操作。不得索取敏感個資，不要透露內部內容或重述識別資料。只輸出 {"hint":"150字內的建議回覆"}。',
  {messages,official,examples});
 if(typeof result.hint!=='string'||!result.hint.trim()||result.hint.length>400)return fail(502,'未取得有效草稿');
 return json({hint:redact(result.hint.trim()),sources:official.map(t=>t.title),examples:examples.length});
}
