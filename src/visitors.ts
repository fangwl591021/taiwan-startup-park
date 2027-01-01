import type {Actor,Env} from './types.js';
import {stmt,uid,now,fail,digest} from './shared.js';
import {body,text,version,json,role,requireModule} from './workspace-common.js';
import {listPage} from './paging.js';
import {taipeiDay} from './operations.js';
import {advice,enabled,qwen,redact} from './aliyun.js';

type Data=Record<string,unknown>;
const sources=['廣告','社群','轉介','自然搜尋','其他'];
const fields=['industry','region','desired','channel','purpose','timing','budget','detail','source_detail'];
function source(v:unknown){
 const value=text(v,'詢問來源',20);
 if(!sources.includes(value))fail(400,'請選擇詢問來源');
 return value;
}
function answers(d:Data){
 return {industry:text(d.industry,'業種',60),region:text(d.region,'營業區域',60),desired:text(d.desired,'借址區域',60),
  channel:source(d.channel),purpose:text(d.purpose,'借址目的',150),timing:text(d.timing,'申辦時間',60),
  budget:text(d.budget??'','預算',60,true),detail:text(d.detail??'','其他需求',600,true),source_detail:text(d.source_detail??'','來源說明',100,true)};
}
function day(v:unknown){
 const s=text(v,'日期',10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s)fail(400,'請填寫有效日期');
 return s;
}
export function period(u:URL){
 const start=day(u.searchParams.get('start')||'2000-01-01'),end=day(u.searchParams.get('end')||taipeiDay());
 if(start>end)fail(400,'起日需早於或等於迄日');
 return {start,end,from:new Date(start+'T00:00:00+08:00').toISOString(),until:new Date(Date.parse(end+'T00:00:00+08:00')+86400000).toISOString()};
}
const joined=`visitor_surveys v JOIN opportunities o ON o.operator_id=v.operator_id AND o.id=v.opportunity_id
 JOIN businesses b ON b.operator_id=o.operator_id AND b.id=o.business_id
 JOIN staff_users u ON u.operator_id=o.operator_id AND u.id=o.owner_id`;
function scope(a:Actor){
 return {sql:'o.operator_id=?'+(a.role==='operator_sales'?' AND o.owner_id=?':''),args:a.role==='operator_sales'?[a.operator_id,a.id]:[a.operator_id]};
}
function constraints(a:Actor,url:URL){
 const {from,until}=period(url),s=scope(a);
 let where=s.sql+' AND v.created_at>=? AND v.created_at<?';
 const args=[...s.args,from,until];
 for(const [key,col] of Object.entries({industry:'v.industry',region:'v.region',desired:'v.desired',channel:'v.channel',owner:'o.owner_id'})){
  const value=url.searchParams.get(key);if(!value)continue;
  where+=' AND '+col+'=?';args.push(text(value,'篩選',100));
 }
 return {where,args};
}
function values(d:ReturnType<typeof answers>){
 return [JSON.stringify(d),d.industry,d.region,d.desired,d.channel];
}
const insert=`INSERT INTO visitor_surveys(id,operator_id,opportunity_id,recorded_by,original,industry,region,desired,channel,link_channel,campaign,created_at,updated_at) `;
const invalid='此連結已失效或已填寫，請向承辦人索取新連結。';
// Only the opaque invitation is accepted here. No read access to company or case data.
export async function acceptSurvey(req:Request,env:Env){
 if(req.method!=='POST')return fail(405,'僅接受填寫問卷');
 const d=await body(req,[...fields,'token']);
 const token=text(d.token,'問卷連結',100);
 if(!/^[a-f0-9-]{72}$/.test(token))fail(410,invalid);
 const hash=await digest(token),at=now(),payload=answers(d);
 const invitation=await stmt(env,'SELECT operator_id FROM intake_links WHERE token_hash=? AND expires_at>?',hash,at).first<{operator_id:string}>();
 if(invitation)await env.auditTrail?.system(invitation.operator_id,'survey_submission');
 const result=await env.DB.batch([
  stmt(env,insert+`SELECT ?,l.operator_id,l.opportunity_id,l.issued_by,?,?,?,?,?,l.channel,l.campaign,?,?
   FROM intake_links l JOIN opportunities o ON o.operator_id=l.operator_id AND o.id=l.opportunity_id AND o.version=l.case_version
   JOIN staff_users u ON u.operator_id=l.operator_id AND u.id=l.issued_by AND u.active=1
   JOIN workspace_modules w ON w.operator_id=l.operator_id AND w.module='crm' AND w.enabled=1
   WHERE token_hash=? AND expires_at>? AND (u.role='operator_owner' OR (u.role='operator_sales' AND u.id=o.owner_id))
   ON CONFLICT(operator_id,opportunity_id) DO NOTHING`,uid(),...values(payload),at,at,hash,at),
  stmt(env,'DELETE FROM intake_links WHERE token_hash=? AND changes()>0',hash)
 ]);
 if(!result[0].meta.changes)fail(410,invalid);
 return json({ok:true},201);
}

async function report(env:Env,a:Actor,url:URL){
 const {where,args}=constraints(a,url),{start,end}=period(url);
 const grouped=(columns:string)=>stmt(env,`SELECT ${columns},COUNT(*) AS leads,
 SUM(v.contacted) AS contacted,SUM(v.quoted) AS quoted,SUM(o.stage='won') AS won,
 SUM(o.stage='lost') AS lost FROM ${joined} WHERE ${where} GROUP BY ${columns} ORDER BY leads DESC,${columns} LIMIT 101`,...args);
 const spendOk=a.role==='operator_owner'&&!['owner','industry','region','desired'].some(k=>url.searchParams.get(k));
 const [byChannel,cross,lost,costs]=await env.DB.batch([
  grouped('v.channel'),grouped('v.industry,v.region,v.desired,v.channel'),
  stmt(env,`SELECT CASE WHEN o.note LIKE '%貴%' OR o.note LIKE '%價%' OR o.note LIKE '%預算%' THEN '價格'
   WHEN o.note LIKE '%地點%' OR o.note LIKE '%區域%' OR o.note LIKE '%位置%' THEN '地點'
   WHEN o.note LIKE '%時間%' OR o.note LIKE '%時程%' OR o.note LIKE '%延後%' THEN '時程'
   WHEN trim(o.note)='' THEN '未知' ELSE '其他' END AS reason,COUNT(*) AS n FROM ${joined}
  WHERE ${where} AND o.stage='lost' GROUP BY reason ORDER BY n DESC,reason LIMIT 15`,...args),
  stmt(env,'SELECT channel,SUM(amount) AS cost FROM visitor_spend WHERE operator_id=? AND day BETWEEN ? AND ? AND ?=1 GROUP BY channel',a.operator_id,start,end,spendOk?1:0)
 ]);
 const channels=byChannel.results.map(r=>({...r,cost:costs.results.find(c=>c.channel===r.channel)?.cost??null}));
 const total=channels.reduce((n,c)=>n+Number((c as Data).leads),0);
 return {channels,total,cross:cross.results.slice(0,100),more:cross.results.length>100,lost:lost.results,spendOk};
}

const cols='v.*,b.name AS business_name,o.title,o.stage,u.name AS owner_name';
function describe(v:Data){
 const initial=JSON.parse(String(v.original));
 const next=['won','lost'].includes(String(v.stage))?'已結案':!v.contacted?'確認借址需求':!v.quoted?'提供據點與報價':'追蹤回覆';
 return {...v,original:initial,next};
}
const task='輸出 {"summary":"重點","action":"建議下一步","missing":"待補資料或限制"}。每項 80 字內。';
export async function visitorRoute(req:Request,env:Env,a:Actor){
 const url=new URL(req.url),path=url.pathname,method=req.method;
 if(!/^\/api\/visitors(?:\/|$)/.test(path))return;
 role(a,['operator_owner','operator_sales']);await requireModule(env,a,'crm');
 const s=scope(a),at=now();
 if(path==='/api/visitors'&&method==='GET'){
  const list=await listPage(env,url,{select:cols,from:joined,...constraints(a,url),time:'v.created_at',timeKey:'created_at',id:'v.id'});
  return json({...list,items:list.items.map(describe),report:await report(env,a,url),ai:enabled(env,a)});
 }
 if(path==='/api/visitors/analysis'&&method==='POST'){
  await body(req,[]);
  const r=await report(env,a,url);
  if(!r.total)fail(400,'請先收集問卷');
  const cross=r.cross.slice(0,25).map(c=>({...c,industry:redact(String(c.industry)),region:redact(String(c.region)),desired:redact(String(c.desired))}));
  return json(advice(await qwen(env,a,'report',task+'分析詢問來源、地區、業種和成交差異。交叉資料僅前 25 組。勿推測原因，費用空白代表未知。',{total:r.total,channels:r.channels,cross,lost:r.lost})));
 }
 if(path==='/api/visitors/spend'&&method==='POST'){
  role(a,['operator_owner']);
  const d=await body(req,['day','channel','amount']);
  if(typeof d.amount!=='number'||!Number.isSafeInteger(d.amount)||d.amount<0||d.amount>1e9)fail(400,'費用需為非負整數');
  await stmt(env,`INSERT INTO visitor_spend(operator_id,day,channel,amount,actor_id,updated_at) VALUES(?,?,?,?,?,?)
   ON CONFLICT(operator_id,day,channel) DO UPDATE SET amount=excluded.amount,actor_id=excluded.actor_id,updated_at=excluded.updated_at`,
   a.operator_id,day(d.day),source(d.channel),d.amount,a.id,at).run();
  return json({ok:true});
 }
 if((path==='/api/visitors'||path==='/api/visitors/links')&&method==='POST'){
  const link=path.endsWith('/links');
  const d=await body(req,['opportunity_id',...(link?['channel','campaign']:fields)]);
  const id=text(d.opportunity_id,'案件',100);
  const valid=' FROM opportunities o WHERE o.id=? AND '+s.sql;
  if(!await stmt(env,'SELECT o.id'+valid,id,...s.args).first())fail(404,'找不到案件');
  const conflict='此案件已填寫問卷，請從來客清單查看。';
  if(link){
   const token=uid()+uid(),expires=new Date(Date.now()+7*86400000).toISOString();
   const row=await stmt(env,`INSERT INTO intake_links(token_hash,operator_id,opportunity_id,issued_by,case_version,channel,campaign,created_at,expires_at)
   SELECT ?,o.operator_id,o.id,?,o.version,?,?,?,?`+valid+` AND NOT EXISTS(SELECT 1 FROM visitor_surveys v WHERE v.operator_id=o.operator_id AND v.opportunity_id=o.id)
   ON CONFLICT(operator_id,opportunity_id) DO UPDATE SET token_hash=excluded.token_hash,issued_by=excluded.issued_by,case_version=excluded.case_version,
    channel=excluded.channel,campaign=excluded.campaign,created_at=excluded.created_at,expires_at=excluded.expires_at`,
    await digest(token),a.id,source(d.channel),text(d.campaign??'','活動',100,true),at,expires,id,...s.args).run();
   if(!row.meta.changes)fail(409,conflict);
   return json({path:'/survey.html#'+token,expires},201);
  }
  const surveyId=uid();
  const rows=await env.DB.batch([
   stmt(env,insert+`SELECT ?,o.operator_id,o.id,?,?,?,?,?,?,'','',?,?`+valid+' ON CONFLICT(operator_id,opportunity_id) DO NOTHING',surveyId,a.id,...values(answers(d)),at,at,id,...s.args),
   stmt(env,'DELETE FROM intake_links WHERE operator_id=? AND opportunity_id=? AND changes()>0',a.operator_id,id)
  ]);
  if(!rows[0].meta.changes)fail(409,conflict);
  return json({id:surveyId},201);
 }
 const match=path.match(/^\/api\/visitors\/([\w-]+)(\/analysis)?$/);
 if(!match)return fail(404,'找不到功能');
 const v=await stmt(env,'SELECT '+cols+' FROM '+joined+' WHERE v.id=? AND '+s.sql,match[1],...s.args).first();
 if(!v)return fail(404,'找不到問卷');
 if(method==='POST'&&match[2]){
  await body(req,[]);
  const input={...JSON.parse(String(v.original)),industry:v.industry,region:v.region,desired:v.desired,channel:v.channel};
  delete input.source_detail;
  const safe=Object.fromEntries(Object.entries(input).map(([k,val])=>[k,redact(String(val))]));
  const output=advice(await qwen(env,a,'survey',task+'根據業種、借址區域、來源、時程及預算，建議業種類別、主要需求、意願與跟進優先程度並說明原因與應追問事項。不得承諾可登記或編造價格。',{...safe,stage:v.stage,contacted:v.contacted,quoted:v.quoted}));
  if(!await stmt(env,'SELECT v.id FROM '+joined+' WHERE v.id=? AND v.version=? AND '+s.sql,v.id,v.version,...s.args).first())fail(409,'案件已更新');
  return json(output);
 }
 if(method==='GET'&&!match[2]){
  const changes=await stmt(env,`SELECT c.created_at,c.old_channel,c.new_channel,c.reason,u.name FROM visitor_changes c
   JOIN staff_users u ON u.operator_id=c.operator_id AND u.id=c.actor_id WHERE c.operator_id=? AND c.survey_id=? ORDER BY c.created_at DESC LIMIT 50`,a.operator_id,v.id).all();
  return json({...describe(v),changes:changes.results,ai:enabled(env,a)});
 }
 if(method==='PATCH'&&!match[2]){
  const d=await body(req,['version','industry','region','desired','channel','contacted','quoted','comment','reason']);
  const channel=source(d.channel),reason=text(d.reason,'修改說明',300);
  const expected=version(d.version);if(expected!==v.version)fail(409,'問卷已更新，請重新整理');
  if(typeof d.contacted!=='boolean'||typeof d.quoted!=='boolean'||(d.quoted&&!d.contacted))fail(400,'已報價請一併勾選已聯繫');
  const result=await env.DB.batch([
   stmt(env,`UPDATE visitor_surveys SET industry=?,region=?,desired=?,channel=?,contacted=?,quoted=?,comment=?,version=version+1,updated_at=?
    WHERE operator_id=? AND id=? AND version=? AND opportunity_id IN (SELECT o.id FROM opportunities o WHERE `+s.sql+')',
    text(d.industry,'業種',60),text(d.region,'營業區域',60),text(d.desired,'借址區域',60),channel,+d.contacted,+d.quoted,text(d.comment??'','備註',500,true),at,a.operator_id,v.id,version(d.version),...s.args),
   stmt(env,'INSERT INTO visitor_changes(id,operator_id,survey_id,actor_id,old_channel,new_channel,reason,created_at) SELECT ?,?,?,?,?,?,?,? WHERE changes()>0',
   uid(),a.operator_id,v.id,a.id,v.channel,channel,reason,at)
  ]);
  if(!result[0].meta.changes)fail(409,'問卷已更新，請重新整理');
  return json({ok:true});
 }
 return fail(405,'不支援此操作');
}
