import type {Actor,Env} from './types.js';
import {audit,digest,fail,now,stmt} from './shared.js';
import {text} from './workspace-common.js';

type Row=Record<string,any>;
function query(env:Env,sql:string,...values:unknown[]){
 const args:unknown[]=[];
 const bound=sql.replace(/\?(\d+)/g,(_,index)=>{args.push(values[Number(index)-1]);return '?';});
 return stmt(env,bound,...args);
}
const oa='U49da51a4939ff030504d002cd688dd0b';
// Both link sources must identify the same active customer, including during a concurrent relink.
const links=`SELECT l.person_id FROM panel_links l JOIN crm_panel_uids u USING(operator_id,room_key)
 WHERE u.operator_id=?1 AND u.oa=?2 AND u.line_uid=?3 UNION
 SELECT cl.person_id FROM line_connections n JOIN line_contacts c ON c.connection_id=n.id AND c.operator_id=n.operator_id
 JOIN crm_line_links cl ON cl.operator_id=c.operator_id AND cl.line_contact_id=c.id
 WHERE n.operator_id=?1 AND n.destination=?2 AND c.user_id=?3 AND n.enabled=1`;

export function parseOfficialNote(raw:string){
 const s=raw.normalize('NFKC'), lines=s.split(/\n|[。；;]/).map(x=>x.trim()).filter(Boolean);
 const status=/未簽|待簽|取消|解約|預計簽|尚未簽|擬簽|若.*簽約|是否.*簽約|[?？].*簽約|簽約[^\n]{0,12}[?？]/.test(s)?'待核對':/已簽約|簽約客戶|完成簽約|簽約完成/.test(s)?'已記載簽約':'待核對';
 const services=['借址登記','借址營登','公司代辦','工商登記','辦公室租賃','公司設立','信件轉寄','郵件通知'].filter(n=>s.includes(n));
 const terms=[...new Set([...s.matchAll(/(\d{1,3})\s*個月|(?:租期|期間|合約|簽約)\s*[:：]?\s*(\d{1,3})\s*月/g)].map(m=>Number(m[1]||m[2])).filter(Boolean))];
 const amounts:{label:string,amount:number,included:boolean,source:string}[]=[];
 for(const line of lines){
  const used:[number,number][]=[];
  for(const m of line.matchAll(/(總(?:金)?額|總計|合計|租金|公司代辦(?:費)?|代辦費|押金|郵件通知費|信件通知費|服務費|登記費|規費|折扣|費用)\s*(?:每?\s*\d+\s*(?:年|個月|月))?\s*[:：為]?\s*(?:新臺幣|新台幣|NT\$|\$)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)\s*(元|圓)?/gi)){
   const n=Number(m[2].replaceAll(',',''));
   if(!Number.isFinite(n)||(!m[3]&&!/[$幣]/.test(m[0])&&!/總額|合計|總計/.test(m[1])))continue;
   used.push([m.index!,m.index!+m[0].length]);
   const tail=line.slice(m.index!+m[0].length);
   amounts.push({label:m[1],amount:n,included:/^\s*[(（]?\s*(已含|含在|已包含)/.test(tail),source:m[0]});
  }
  // Preserve explicitly denominated items whose service names are specific to this operator.
  const unknown=/([^\d\s$()（）:+，,。；;]{1,30}?)\s*[:：]?\s*(?:NT\s*\$|\$|新臺幣|新台幣)\s*([\d,]+(?:\.\d{1,2})?)\s*(元|圓)?/gi;
  for(const m of line.matchAll(unknown)){
   if(used.some(([start,end])=>m.index!<end&&m.index!+m[0].length>start))continue;
   const amount=Number(m[2].replaceAll(',',''));
   const label=m[1].replace(/^(?:含|加上|另加)/,'');
   if(!label||!Number.isFinite(amount)||amounts.some(v=>label.endsWith(v.label)&&v.amount===amount))continue;
   amounts.push({label,amount,included:/^\s*[(（]?\s*(已含|含在|已包含)/.test(line.slice(m.index!+m[0].length)),source:m[0]});
  }
 }
 return {status,services,months:terms.length===1?terms[0]:null,amounts};
}

export async function saveOfficial(env:Env,a:Actor,room:string,id:string,input:Row){
 if(!input||input.uid!==room||!/^U[a-f0-9]{32}$/.test(room)||room===oa)fail(400,'個人身分無法核對');
 const at=input.observedAt;
 if(!Number.isSafeInteger(at)||at<=0||at>Date.now()+60000)fail(400,'來源時間不正確');
 if(!Array.isArray(input.tags)||input.tags.length>30||!Array.isArray(input.notes)||input.notes.length>1000||
    input.total!==input.notes.length)fail(400,'官方資料尚未讀取完整');
 const tags=[...new Set<string>(input.tags.map((v:unknown)=>text(v,'官方標籤',120)))].sort();
 const owner=text(input.owner,'LINE 指派人',150,true);
 const notes=input.notes.map((n:Row)=>{
  if(!n||typeof n!=='object')fail(400,'記事格式不符');
  const body=text(n.body,'記事內容',20000);
  return {source_id:text(n.source_id??'','記事識別',160,true),author:text(n.author,'記事作者',150,true),
   written_at:text(n.written_at,'記事日期',80,true),body,purchase:parseOfficialNote(body)};
 });
 const revision=await digest(JSON.stringify([tags,owner,notes]));
 const args=[a.operator_id,oa,room,id];
 const guard=`FROM crm_oa_profiles WHERE operator_id=?1 AND oa=?2 AND line_uid=?3 AND person_id=?4 AND revision=?5 AND observed_at=?6`;
 const commands=[query(env,`WITH linked AS (${links}) INSERT INTO crm_oa_profiles
  SELECT ?1,?2,?3,p.id,?5,?6,?7,?8,?9,?10 FROM crm_people p WHERE p.operator_id=?1 AND p.id=?4 AND p.status='active'
  AND (SELECT count(*) FROM linked)=1 AND p.id IN(SELECT person_id FROM linked)
  ON CONFLICT(operator_id,oa,line_uid) DO UPDATE SET person_id=excluded.person_id,tags=excluded.tags,line_owner=excluded.line_owner,
  revision=excluded.revision,observed_at=excluded.observed_at,synced_at=excluded.synced_at,synced_by=excluded.synced_by
  WHERE excluded.observed_at>crm_oa_profiles.observed_at`,...args,JSON.stringify(tags),owner,revision,at,now(),a.id),
  query(env,`DELETE FROM crm_oa_profile_notes WHERE operator_id=?1 AND oa=?2 AND line_uid=?3 AND EXISTS(SELECT 1 ${guard})`,...args,revision,at)];
 // Keep JSON bind values below D1's per-value limit while committing the snapshot atomically.
 let chunk:Row[]=[],bytes=0,start=0;
 const flush=()=>{
  if(!chunk.length)return;
  commands.push(query(env,`INSERT INTO crm_oa_profile_notes SELECT ?1,?2,?3,?7+j.key,
  j.value->>'$.source_id',j.value->>'$.author',j.value->>'$.written_at',j.value->>'$.body',j.value->>'$.purchase'
  FROM json_each(?8) j WHERE EXISTS(SELECT 1 ${guard})`,...args,revision,at,start,JSON.stringify(chunk)));
  start+=chunk.length;chunk=[];bytes=0;
 };
 for(const n of notes){const size=new TextEncoder().encode(JSON.stringify(n)).length;if(bytes+size>250000)flush();chunk.push(n);bytes+=size;}
 flush();
 commands.push(audit(env,a,null,null,'oa_profile_sync',{person_id:id,notes:notes.length,tags:tags.length}));
 const result=await env.DB.batch(commands);
 if(!result[0].meta.changes){
  const current=await query(env,`WITH linked AS (${links}) SELECT revision FROM crm_oa_profiles
   WHERE operator_id=?1 AND oa=?2 AND line_uid=?3 AND person_id=?4 AND (SELECT count(*) FROM linked)=1 AND ?4 IN (SELECT person_id FROM linked)`,...args).first<Row>();
  if(current?.revision!==revision)fail(409,'來源或客戶已變動，請重新同步');
 }
 return {ok:true,notes:notes.length};
}
export async function officialProfiles(env:Env,op:string,id:string){
 // A profile remains visible only while the verified personal UID still belongs to this customer.
 const rows=await stmt(env,`SELECT * FROM crm_oa_profiles WHERE operator_id=? AND person_id=? ORDER BY synced_at DESC`,op,id).all<Row>();
 const result=[];
 for(const row of rows.results){
  const records=await query(env,`WITH linked AS (${links}) SELECT n.* FROM crm_oa_profiles p LEFT JOIN crm_oa_profile_notes n USING(operator_id,oa,line_uid)
   WHERE p.operator_id=?1 AND p.oa=?2 AND p.line_uid=?3 AND p.person_id=?4 AND p.revision=?5 AND
   (SELECT count(*) FROM linked)=1 AND ?4 IN(SELECT person_id FROM linked) ORDER BY n.pos`,op,oa,row.line_uid,id,row.revision).all<Row>();
  if(records.results.length)result.push({owner:row.line_owner,tags:JSON.parse(row.tags),synced_at:row.synced_at,
   notes:records.results.filter(n=>n.pos!==null).map(n=>({source_id:n.source_id,author:n.author,written_at:n.written_at,body:n.body,purchase:JSON.parse(n.purchase)}))});
 }
 return result;
}
