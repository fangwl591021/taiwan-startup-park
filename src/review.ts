import {serviceMark} from './security-audit.js';
import type {Actor,Env} from './types.js';
import {stmt,uid,now,fail} from './shared.js';
import {body,text,version,json,role,requireModule} from './workspace-common.js';
import {listPage} from './paging.js';
import {period} from './visitors.js';
import {enabled,qwen,redact,model} from './aliyun.js';

type Row=Record<string,unknown>;
type Settings={official:string;exclusions:string;stale_days:number;version:number};
const defaults:Settings={official:'',exclusions:'',stale_days:7,version:0};
const statuses=['pending','tracking','confirmed','false_positive','closed'];
const concerns={private:'可能引導至私人聯絡管道',payment:'可能要求非官方收款',bypass:'可能要求跳過公司流程'};
const config=async(env:Env,op:string)=>await stmt(env,'SELECT official,exclusions,stale_days,version FROM review_preferences WHERE operator_id=?',op).first<Settings>()||defaults;
const items=(s:string)=>s.split('\n').map(s=>s.trim().normalize('NFKC').toLowerCase()).filter(Boolean);
function clean(s:string,c:Settings){
 let msg=s.normalize('NFKC').toLowerCase().trim();
 if(items(c.exclusions).includes(msg))return '';
 for(const account of items(c.official))msg=msg.replaceAll(account,'[官方]');
 return msg.trim();
}
function match(s:string){
 const flags=new Set<keyof typeof concerns>();
 for(const sentence of s.split(/[。!！?？,，;；\n]|但是|不過/)){
  const t=sentence.replace(/\s+/g,'');
  if(/(?:切勿|不要(?!讓公司|走公司|走系統)|請勿|不可|不能|不會|勿加|拒絕|嚴禁|禁止|避免|小心詐騙)/.test(t))continue;
  const official=/官方|公司指定|客服專線|公司帳戶|公帳|公戶/.test(t);
  if(t.includes('[官方]')&&!/私人|個人|私下|私帳|加我(?!們)|繞過|跳過|不走|不用走|別走|刪掉/.test(t)&&!/(?:09\d{8}|https?:|@[\w.]+)/.test(t))continue;
  if(/(?:私下|私訊|私聊|私加|私人|個人|我自己|加我(?!們|官方)|找我(?!們)|用我|換個).{0,12}(?:群組|line|賴|微信|手機|電話|帳號|聯絡|談|聊|whatsapp|telegram|ig)|(?:我的|私下加|加我(?!們|官方)).{0,6}(?:09\d{8}|lineid)|加我好友/.test(t)
   ||(!official&&/(?:加|聯絡|打給|撥打|改用).{0,15}(?:line|賴|09[\d-]{8,10}|手機)|line\.me\//.test(t)))flags.add('private');
  if(/非公司指定帳戶|(?:轉帳|付款|匯款?|轉到|打款|轉給|付給).{0,12}(?:私人|個人|我(?:的|帳|戶|本人|就|這|$)|私帳)|(?:私人|個人|我的|私下).{0,8}(?:帳戶|收款|收錢|匯款|付款|轉帳)|私帳/.test(t))flags.add('payment');
  if(/(?:別|不用|不必|不要|不走|跳過|繞過|避開|免走|不經).{0,7}(?:公司|系統|平台|流程|合約|建檔|開單|留紀錄)|私下(?:簽約|成交|優惠|折扣|交易|處理)|刪掉(?:對話|紀錄)/.test(t))flags.add('bypass');
 }
 return [...flags];
}
export async function candidateKinds(env:Env,op:string,message:string){return match(clean(message,await config(env,op)));}
const prior=`(SELECT substr(previous.body,-240) FROM messages previous WHERE previous.operator_id=m.operator_id
 AND previous.conversation_id=m.conversation_id AND previous.rowid<m.rowid AND previous.status NOT IN ('removed','failed','blocked')
 ORDER BY previous.rowid DESC LIMIT 1)`;
const eligible=` FROM messages m JOIN conversations c ON c.operator_id=m.operator_id AND c.id=m.conversation_id
 WHERE m.operator_id=? AND m.direction='out' AND m.source='human' AND m.actor_id IS NOT NULL
 AND m.status IN ('simulated','accepted','queued','sending','unknown')`;
const write='INSERT INTO review_flags(id,operator_id,category,source_key,opportunity_id,actor_id,message_id,reason,detected_by,occurred_at,created_at) ';
function messages(env:Env,op:string,flags:Row[],kind:string){
 return stmt(env,write+`SELECT json_extract(j.value,'$.id'),m.operator_id,json_extract(j.value,'$.category'),m.id,
 c.opportunity_id,m.actor_id,m.id,json_extract(j.value,'$.reason'),?,m.created_at,?
 FROM json_each(?) j JOIN messages m ON m.id=json_extract(j.value,'$.mid') JOIN conversations c ON c.operator_id=m.operator_id AND c.id=m.conversation_id
 WHERE m.operator_id=? AND m.status NOT IN ('removed','failed','blocked')
 ON CONFLICT(operator_id,category,source_key) DO NOTHING`,kind,now(),JSON.stringify(flags),op);
}
function detect(rows:Row[],prefs:Settings){
 return rows.flatMap(m=>match(clean(String(m.body),prefs)).map(category=>({id:uid(),mid:m.id,category,reason:concerns[category]})));
}
// Keep detection independent of LINE delivery and never send messages to a model on the write path.
export async function checkReply(env:Env,op:string,id:unknown){
 const row=await stmt(env,'SELECT m.id,m.body'+eligible+` AND m.id=? AND EXISTS(SELECT 1 FROM workspace_modules WHERE operator_id=? AND module='monitor' AND enabled=1)`,op,id,op).first();
 if(!row)return;
 const flags=detect([row],await config(env,op));
 if(flags.length)await env.DB.batch([messages(env,op,flags,'規則'),serviceMark(env,op,'review_scan',uid(),'flagged')]);
}
async function scan(env:Env,a:Actor,prefs:Settings){
 const op=a.operator_id,at=now(),old=new Date(Date.now()-prefs.stale_days*86400000).toISOString();
 const week=new Date(Date.now()-7*86400000).toISOString();
 const {results}=await stmt(env,'SELECT m.id,m.body'+eligible+' ORDER BY m.created_at DESC,m.id DESC LIMIT 250',op).all();
 const flags=detect(results,prefs);
 const jobs=[...Array.from({length:Math.ceil(flags.length/100)},(_,i)=>messages(env,op,flags.slice(i*100,i*100+100),'規則'))];
 const insert=(spec:string,...args:unknown[])=>stmt(env,write+'SELECT lower(hex(randomblob(16))),'+spec+' ON CONFLICT(operator_id,category,source_key) DO NOTHING',...args);
 jobs.push(
  insert(`operator_id,'overdue',id||':'||followup_at,id,owner_id,NULL,'已超過約定跟進時間','流程',followup_at,?
   FROM opportunities WHERE operator_id=? AND stage NOT IN ('won','lost','paused') AND followup_at<>'' AND julianday(followup_at)<julianday(?)`,at,op,at),
  insert(`o.operator_id,'idle',o.id||':'||o.updated_at,o.id,o.owner_id,NULL,?,'流程',o.updated_at,?
   FROM opportunities o WHERE o.operator_id=? AND o.stage NOT IN ('won','lost','paused') AND o.updated_at<? AND o.followup_at=''
   AND NOT EXISTS(SELECT 1 FROM conversations c JOIN messages m ON m.operator_id=c.operator_id AND m.conversation_id=c.id WHERE c.operator_id=o.operator_id AND c.opportunity_id=o.id AND m.direction='out' AND m.status IN ('accepted','simulated') AND m.created_at>=?)`,
   prefs.stale_days+' 天以上未更新案件或回覆',at,op,old,old),
  insert(`e.operator_id,'transfer',e.id,e.opportunity_id,e.actor_id,NULL,'七天內至少轉交兩次','流程',e.created_at,?
   FROM activity_events e WHERE e.operator_id=? AND e.action='assignment_changed' AND e.created_at>=? AND EXISTS(
    SELECT 1 FROM activity_events f WHERE f.operator_id=e.operator_id AND f.opportunity_id=e.opportunity_id AND f.action=e.action AND f.created_at>=? AND f.rowid<e.rowid)`,at,op,week,week),
  insert(`h.operator_id,'source',h.id,v.opportunity_id,h.actor_id,NULL,'詢問來源從「'||h.old_channel||'」改為「'||h.new_channel||'」','流程',h.created_at,?
   FROM visitor_changes h JOIN visitor_surveys v ON v.operator_id=h.operator_id AND v.id=h.survey_id
   WHERE h.operator_id=? AND h.old_channel<>h.new_channel AND EXISTS(SELECT 1 FROM workspace_modules WHERE operator_id=h.operator_id AND module='crm' AND enabled=1)`,at,op),
  insert(`operator_id,'unbound',id,NULL,assigned_id,NULL,?,'流程',created_at,?
   FROM crm_people WHERE operator_id=? AND status='active' AND source='line_webhook' AND business_id IS NULL AND created_at<?
   AND EXISTS(SELECT 1 FROM workspace_modules WHERE operator_id=? AND module='crm' AND enabled=1)`,prefs.stale_days+' 天以上未關聯案件的 LINE 來客',at,op,old,op)
 );
 const batch=await env.DB.batch(jobs);
 return {checked:results.length,added:batch.reduce((n,r)=>n+r.meta.changes,0)};
}

async function aiScan(env:Env,a:Actor,prefs:Settings){
 if(!enabled(env,a))fail(503,'此工作區未設定阿里雲 AI');
 const op=a.operator_id;
 const {results}=await stmt(env,'SELECT m.id,m.body,'+prior+' AS context'+eligible+` AND NOT EXISTS(SELECT 1 FROM review_ai_checks r WHERE r.operator_id=m.operator_id AND r.message_id=m.id)
 ORDER BY m.created_at DESC,m.id DESC LIMIT 12`,op).all();
 if(!results.length)return {checked:0,added:0};
 const input=results.map((m,index)=>({index,context:redact(clean(String(m.context||''),prefs)),text:redact(clean(String(m.body),prefs))})).filter(i=>i.text);
 const flags:Row[]=[];
 if(input.length){
  const r=await qwen(env,a,'review','每項為獨立對話。只審閱 text 的業務回覆，context 僅供參考，不得把前文疑點歸給回覆者。找出疑似引導私人聯絡 private、私人收款 payment、繞過公司程序 bypass。正常官方管道、否定提醒、客戶引言及不確定者不標記。每則至多一項，僅回傳 {"flags":[{"index":0,"category":"private"}]}，無則回傳空陣列。',input);
  if(!Array.isArray(r.flags)||r.flags.length>input.length)fail(502,'分析格式有誤，未建立核查');
  const seen=new Set<number>();
  for(const f of r.flags){
   if(!f||!input.some(m=>m.index===f.index)||seen.has(f.index)||typeof f.category!=='string'||!Object.hasOwn(concerns,f.category))fail(502,'分析格式有誤，未建立核查');
   seen.add(f.index);
   flags.push({id:uid(),mid:results[f.index].id,category:f.category,reason:concerns[f.category as keyof typeof concerns]});
  }
 }
 const [saved]=await env.DB.batch([messages(env,op,flags,model),...results.map(m=>stmt(env,'INSERT OR IGNORE INTO review_ai_checks(operator_id,message_id,checked_at) VALUES(?,?,?)',op,m.id,now()))]);
 return {checked:input.length,skipped:results.length-input.length,added:saved.meta.changes};
}
const from=`review_flags f LEFT JOIN opportunities o ON o.operator_id=f.operator_id AND o.id=f.opportunity_id
 LEFT JOIN businesses b ON b.operator_id=o.operator_id AND b.id=o.business_id
 LEFT JOIN staff_users u ON u.operator_id=f.operator_id AND u.id=f.actor_id`;
const cols='f.id,f.status,f.version,f.actor_id,f.category,f.opportunity_id,f.reason,f.detected_by,f.occurred_at,f.created_at,b.name AS business_name,o.title,u.name AS actor_name';
export async function reviewRoute(req:Request,env:Env,a:Actor){
 const url=new URL(req.url),path=url.pathname,method=req.method,op=a.operator_id;
 if(!/^\/api\/review(?:\/|$)/.test(path))return;
 role(a,['operator_owner']);await requireModule(env,a,'monitor');
 if(path==='/api/review/config'&&method==='PATCH'){
  const d=await body(req,['version','official','exclusions','stale_days']);
  const official=text(d.official,'官方帳號',1000,true),exclusions=text(d.exclusions,'排除句',1500,true),days=version(d.stale_days);
  if(days>90||items(official).some(s=>s.length<5)||items(exclusions).some(s=>s.length<4))fail(400,'門檻最多 90 天，官方帳號至少 5 字，排除句至少 4 字');
  const result=d.version===0?
   await stmt(env,'INSERT OR IGNORE INTO review_preferences(operator_id,official,exclusions,stale_days,actor_id,updated_at) VALUES(?,?,?,?,?,?)',op,official,exclusions,days,a.id,now()).run():
   await stmt(env,'UPDATE review_preferences SET official=?,exclusions=?,stale_days=?,actor_id=?,updated_at=?,version=version+1 WHERE operator_id=? AND version=?',official,exclusions,days,a.id,now(),op,version(d.version)).run();
  if(!result.meta.changes)fail(409,'設定已更新，請重新整理');
  return json({ok:true});
 }
 if(method==='POST'&&(path==='/api/review/scan'||path==='/api/review/analysis')){
  await body(req,[]);
  const prefs=await config(env,op);
  return json(await (path.endsWith('/scan')?scan:aiScan)(env,a,prefs));
 }
 const crm=await stmt(env,"SELECT enabled FROM workspace_modules WHERE operator_id=? AND module='crm'",op).first();
 const scope='f.operator_id=?'+(crm?.enabled?'':" AND f.category NOT IN ('source','unbound')");
 if(method==='GET'&&path==='/api/review'){
  const p=url.searchParams,{from:begin,until}=period(url);
  let where=scope+' AND f.created_at>=? AND f.created_at<?';
  const args=[op,begin,until];
  for(const [key,col] of Object.entries({category:'f.category',owner:'f.actor_id'})){
   const v=p.get(key);if(v){where+=' AND '+col+'=?';args.push(text(v,'篩選',100));}
  }
  const q=p.get('q');
  if(q){const pattern='%'+text(q,'關鍵字',100)+'%';where+=' AND (b.name LIKE ? OR o.title LIKE ? OR u.name LIKE ? OR f.reason LIKE ?)';args.push(pattern,pattern,pattern,pattern);}
  const counts=(await stmt(env,'SELECT f.status,COUNT(*) AS n FROM '+from+' WHERE '+where+' GROUP BY f.status',...args).all()).results;
  if(p.get('status')){where+=' AND f.status=?';args.push(p.get('status')!);}
  const list=await listPage(env,url,{select:cols,from,where,args,time:'f.created_at',id:'f.id',timeKey:'created_at'});
  return json({...list,counts,config:await config(env,op),ai:enabled(env,a)});
 }
 const m=path.match(/^\/api\/review\/([\w-]+)$/);
 if(!m)fail(404,'找不到核查');
 if(method==='GET'){
  const row=await stmt(env,`SELECT ${cols},o.stage,o.followup_at,o.next_action,m.status AS delivery,CASE WHEN m.status<>'removed' THEN m.body END AS evidence,
    CASE WHEN m.status<>'removed' THEN ${prior} END AS context,h.reason AS correction,p.name AS person,p.id AS person_id,p.company_name
    FROM ${from} LEFT JOIN messages m ON m.operator_id=f.operator_id AND m.id=f.message_id
    LEFT JOIN visitor_changes h ON f.category='source' AND h.operator_id=f.operator_id AND h.id=f.source_key
    LEFT JOIN crm_people p ON f.category='unbound' AND p.operator_id=f.operator_id AND p.id=f.source_key
    WHERE ${scope} AND f.id=?`,op,m[1]).first();
  if(!row)return fail(404,'找不到核查');
  const history=await stmt(env,`SELECT h.status,h.note,h.created_at,u.name FROM review_history h JOIN staff_users u ON u.id=h.actor_id AND u.operator_id=h.operator_id
    WHERE h.operator_id=? AND h.flag_id=? ORDER BY h.created_at DESC,h.rowid DESC LIMIT 50`,op,m[1]).all();
  const transfers=await stmt(env,`SELECT e.created_at,u.name AS previous,t.name AS next FROM activity_events e
   LEFT JOIN staff_users u ON u.operator_id=e.operator_id AND u.id=json_extract(e.detail,'$.from_owner')
   LEFT JOIN staff_users t ON t.operator_id=e.operator_id AND t.id=json_extract(e.detail,'$.to_owner')
   WHERE e.operator_id=? AND e.opportunity_id=? AND e.action='assignment_changed' ORDER BY e.created_at DESC LIMIT 10`,op,row.opportunity_id).all();
  return json({...row,history:history.results,transfers:transfers.results});
 }
 if(method==='PATCH'){
  const d=await body(req,['version','status','note']),status=text(d.status,'核查狀態',20);
  if(!statuses.includes(status))fail(400,'核查狀態不正確');
  env.auditTrail?.version(d.version);
  const [r]=await env.DB.batch([
   stmt(env,'UPDATE review_flags AS f SET status=?,version=version+1 WHERE '+scope+' AND f.id=? AND f.version=?',status,op,m[1],version(d.version)),
   stmt(env,'INSERT INTO review_history(id,operator_id,flag_id,actor_id,status,note,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()>0',uid(),op,m[1],a.id,status,text(d.note,'核查說明',600),now())
  ]);
  if(!r.meta.changes)fail(409,'紀錄已更新或不存在，請重新整理');
  return json({ok:true});
 }
 fail(405,'不支援此操作');
}
