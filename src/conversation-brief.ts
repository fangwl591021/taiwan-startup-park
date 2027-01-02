import {enabled,qwen} from './aliyun.js';
import {clean} from './reply-hint.js';
import {digest,fail,stmt} from './shared.js';
import type {Actor,Env} from './types.js';

const actions=['辦理換約','安排簽約','確認報價','備齊文件','確認收件','確認款項','安排看場','聯繫客戶','依對話辦理','等待客戶回覆','確認客戶意向','無待辦'];
type Turn={role:'agent'|'customer';text:string};
export function briefTurns(input:unknown):Turn[]{
 if(!Array.isArray(input)||!input.length||input.length>8)fail(400,'需要最近的對談');
 return input.map(m=>{
  if(!m||!['customer','agent'].includes(m.role)||typeof m.text!=='string'||!m.text.trim()||m.text.length>650)fail(400,'對談格式有誤');
  const text=m.text.split(/\r?\n/).map((line:string)=>clean(line.replace(/負責人(?=雙證件|身分證|身份證)/g,'辦理人').replace(/身分證(?=及健保卡|、健保卡|影本|正本)/g,'身分證件').replace(/身分證件/g,'身分憑證'))).filter(Boolean).join('\n').slice(0,650);
  return {role:m.role,text};
 });
}
export async function conversationBrief(env:Env,a:Actor,thread:string,input:unknown,check:()=>Promise<void>){
 const turns=briefTurns(input);
 await check();
 if(turns.every(t=>/^(?:可以|好[的喔]?|收到|了解|謝謝|ok)[。！!\s]*$/i.test(t.text.trim())))return {status:'待釐清',evidence:turns.slice(-1)};
 const fingerprint=await digest(JSON.stringify(turns));
 const stored=await stmt(env,'SELECT fingerprint,summary FROM crm_thread_conversation_briefs WHERE operator_id=? AND thread_id=?',a.operator_id,thread).first<{fingerprint:string;summary:string}>();
 const snippets=turns.flatMap(t=>t.text.split('\n').filter(Boolean).map(text=>({role:t.role,text})));
 const present=(s:{status:string;action:string;indices:number[]})=>({status:s.status,action:s.action,evidence:s.indices.map(i=>snippets[i])});
 if(stored?.fingerprint===fingerprint){await check();return present(JSON.parse(stored.summary));}
 if(!enabled(env,a))fail(503,'此工作區尚未啟用阿里雲分析');
 const observed=Date.now();
 const result=await qwen(env,a,'staff_hint',
  '這是內部跟進摘要。依對話先後、發言角色及明確引用，判讀最新有效約定。「可以」只有在前文能對應單一明確提案時才列確認。注意改期、取消及否定。只選原文，不推測日期。輸出 {"status":"已約定|待客戶確認|待客服處理|待釐清|已取消|已完成","action":"下一步行動","evidence":[段落索引]}。選出最近的下一步、時間、應備文件與確認依據，最多六段，索引從零開始。當訊息有引用時，以引用對象判讀。下一步行動嚴格擇一：'+actions.join('、')+'。資料不足請選確認客戶意向。',snippets);
 const states=['已約定','待客戶確認','待客服處理','待釐清','已取消','已完成'];
 if(typeof result.action!=='string'||!actions.includes(result.action)||typeof result.status!=='string'||!states.includes(result.status)||!Array.isArray(result.evidence)||!result.evidence.length||result.evidence.length>6||
    result.evidence.some((n:unknown)=>typeof n!=='number'||!Number.isInteger(n)||n<0||n>=snippets.length))fail(502,'分析缺少有效的對話依據');
 const indices=[...new Set(result.evidence as number[])].sort((x,y)=>x-y);
 const summary={status:result.status,action:result.action,indices};
 await check();
 await stmt(env,`INSERT INTO crm_thread_conversation_briefs(operator_id,thread_id,fingerprint,summary,observed_at) VALUES(?,?,?,?,?)
 ON CONFLICT(operator_id,thread_id) DO UPDATE SET fingerprint=excluded.fingerprint,summary=excluded.summary,observed_at=excluded.observed_at
 WHERE excluded.observed_at>=crm_thread_conversation_briefs.observed_at`,a.operator_id,thread,fingerprint,JSON.stringify(summary),observed).run();
 return present(summary);
}
