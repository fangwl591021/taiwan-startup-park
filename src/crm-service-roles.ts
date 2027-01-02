import type {Env} from './types.js';
import {stmt} from './shared.js';

type Row=Record<string,any>;
const selectedPeople='SELECT value FROM json_each(?)';
const normalize=(people=selectedPeople)=>`WITH linked AS (
  SELECT l.person_id,r.speaker,trim(r.label_time) stamp,t.label
  FROM panel_links l JOIN crm_panel_uids u USING(operator_id,room_key)
  JOIN dialogue_replies r USING(operator_id,room_key)
  LEFT JOIN crm_service_signatures t ON t.operator_id=r.operator_id AND t.label=r.speaker
  WHERE l.operator_id=? AND l.person_id IN (${people})
  AND u.oa='U49da51a4939ff030504d002cd688dd0b' AND substr(u.line_uid,1,1)='U'
  AND NOT EXISTS(SELECT 1 FROM crm_line_links cl JOIN line_contacts lc ON lc.operator_id=cl.operator_id AND lc.id=cl.line_contact_id
   JOIN line_connections n ON n.operator_id=lc.operator_id AND n.id=lc.connection_id
   WHERE cl.operator_id=l.operator_id AND cl.person_id<>l.person_id AND n.enabled=1 AND n.destination=u.oa AND lc.user_id=u.line_uid)
 ), normalized AS (
  SELECT *,CASE WHEN substr(stamp,1,10) GLOB '20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]' THEN date(substr(stamp,1,10)) END day,
  CASE WHEN substr(stamp,12) GLOB '[0-9]:[0-5][0-9]' THEN '0'||substr(stamp,12)
       WHEN substr(stamp,12) GLOB '[0-2][0-9]:[0-5][0-9]' AND substr(stamp,12,2)<'24' THEN substr(stamp,12) END minute FROM linked
 )`;

// Project existing reply evidence onto already-authorized CRM rows. Recompute on read so
// later imports, corrected room links and removals take effect without rewriting history.
export async function serviceRoles(env:Env,op:string,rows:Row[]){
 const ids=[...new Set(rows.map(r=>r.pid||r.id).filter(Boolean))];
 if(!ids.length)return rows;
 const facts=await stmt(env,`${normalize()}, bounds AS (
  SELECT *,min(day||coalesce(minute,'23:59')) OVER(PARTITION BY person_id) first_end,
   max(day||coalesce(minute,'00:00')) OVER(PARTITION BY person_id) last_start FROM normalized
 ), candidates AS (
  SELECT person_id,label,CASE WHEN day IS NULL OR day||coalesce(minute,'00:00')<=first_end THEN 1 END first_match,
   CASE WHEN day IS NULL OR day||coalesce(minute,'23:59')>=last_start THEN 1 END last_match FROM bounds
 ) SELECT person_id,
 CASE WHEN count(DISTINCT CASE WHEN first_match THEN coalesce(label,'') END)=1 THEN min(CASE WHEN first_match THEN label END) END first_service,
 CASE WHEN count(DISTINCT CASE WHEN last_match THEN coalesce(label,'') END)=1 THEN min(CASE WHEN last_match THEN label END) END last_service
 FROM candidates GROUP BY person_id`,op,JSON.stringify(ids)).all<Row>();
 const byPerson=new Map(facts.results.map(r=>[r.person_id,r]));
 return rows.map(r=>{
  const f=byPerson.get(r.pid||r.id);
  return {...r,first_service:f?.first_service??null,last_service:f?.last_service??null};
 });
}

type ServicePeriod={day:string|null,from:string|null,to:string|null,speakers:(string|null)[],replies:number};

// A tie lists every observed signature without inferring an order.
// Undated and date-only replies remain separately identified.
export async function serviceHistory(env:Env,op:string,id:string){
 const result=await stmt(env,normalize()+`
  SELECT day,minute,label,count(*) replies FROM normalized GROUP BY day,minute,label
  ORDER BY day IS NULL,day,minute IS NULL,minute,label`,op,JSON.stringify([id])).all<Row>();
 const slots:ServicePeriod[]=[];
 for(const r of result.results){
  const last=slots.at(-1);
  if(last&&last.day===r.day&&last.from===r.minute){
   last.speakers.push(r.label);last.replies+=r.replies;
  }else slots.push({day:r.day,from:r.minute,to:r.minute,speakers:[r.label],replies:r.replies});
 }
 const periods:ServicePeriod[]=[];
 for(const slot of slots){
  const last=periods.at(-1);
  if(last&&last.day===slot.day&&slot.day&&slot.from&&last.to&&last.speakers.length===1&&slot.speakers.length===1&&slot.speakers[0]&&last.speakers[0]===slot.speakers[0]){
   last.to=slot.to;last.replies+=slot.replies;
  }else periods.push(slot);
 }
 return periods;
}

export async function serviceReview(env:Env,op:string){
 const active=normalize("SELECT id FROM crm_people WHERE operator_id=? AND status='active'");
 const [roster,unknown,customers]=await env.DB.batch([
  stmt(env,`SELECT t.label,t.level,count(r.message_key) replies,count(DISTINCT r.room_key) rooms
   FROM oa_roster t LEFT JOIN crm_service_signatures s USING(operator_id,label)
   LEFT JOIN dialogue_replies r ON r.operator_id=t.operator_id AND r.speaker=s.label
   WHERE t.operator_id=? GROUP BY t.label,t.level ORDER BY replies DESC,t.label`,op),
  stmt(env,`SELECT count(*) replies,count(DISTINCT r.room_key) rooms FROM dialogue_replies r
   LEFT JOIN crm_service_signatures s ON s.operator_id=r.operator_id AND s.label=r.speaker
   WHERE r.operator_id=? AND s.label IS NULL`,op),
  stmt(env,active+` SELECT p.id,p.name,count(*) replies FROM normalized n
   JOIN crm_people p ON p.id=n.person_id WHERE n.label IS NULL
   GROUP BY p.id,p.name ORDER BY replies DESC,p.name,p.id`,op,op)
 ]);
 return {items:roster.results,unknown:unknown.results[0],customers:customers.results};
}
