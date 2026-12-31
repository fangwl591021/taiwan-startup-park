import {checkpoint,scanState,coverage} from './scan-policy.js';
import {learn} from './dialogue-learning.js';
import {replyHint} from './reply-hint.js';
import {privateDocument} from './document-vision.js';
import type {Env} from './types.js';
import {employeeActor,employeeLogin,employeeLogout,canManageStaff} from './employee.js';
import {scope} from './crm.js';
import {body,json,text,requireModule} from './workspace-common.js';
import {digest,audit,stmt,fail,now,uid} from './shared.js';
type Row=Record<string,any>;
export async function panelRoute(req:Request,env:Env,session=false){
 if(!/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.get('origin')||'')||req.headers.get('x-requested-with')!=='tsp-panel')fail(403,'僅供客服外掛');
 if(!session&&!req.headers.has('x-tsp-panel'))return employeeLogin(req,env,true);
 const a=await employeeActor(req,env,!session),op=a.operator_id;
 const admin=await canManageStaff(env,a);
 const upload=req.headers.get('x-tsp-document')==='1';
 if(upload&&(!session||!admin))fail(403,'僅總管理員可解析文件');
 const d=await body(req,upload?['action','room','oa','message','page','image']:['action','oa','room','query','person','answer','speaker','time','entries','displayName'],upload?2250000:16000);
 if(upload&&d.action!=='vision')fail(400,'無效的文件操作');
 if(!session&&d.action==='logout')return employeeLogout(req,env,true);
 if(op!=='tsp-primary-operator')fail(403,'無權限');
 const s=scope(a);
 await requireModule(env,a,'crm');
 if(d.action==='me')return json({name:a.name,admin});
 if(d.oa!=='U49da51a4939ff030504d002cd688dd0b'||typeof d.room!=='string'||!/^[UCR][a-f0-9]{32}$/.test(d.room))fail(403,'請選擇台灣創業園聊天室');
 const key=await digest(d.oa+'|'+d.room);
 if(d.action==='checkpoint'){
  if(!session||!admin)fail(403,'僅總管理員可記錄進度');
  return checkpoint(env,a,key,d.entries);
 }
 if(d.action==='learn'){
  if(!session)fail(403,'請登入員工後台');
  return learn(env,a,key,d.entries);
 }
 if(d.action==='hint'){
  if(!session)fail(403,'請登入員工後台');
  return replyHint(env,a,d.entries);
 }
 if(d.action==='documents'||d.action==='vision'){
  if(!session||!admin||(d.action==='vision'&&!upload))fail(403,'僅總管理員可查閱文件');
  return privateDocument(env,a,key,d);
 }
 if(d.action==='library'||d.action==='history'){
  if(!session||!admin)fail(403,'僅總管理員可匯入及核對歷史紀錄');
  const roster=(await stmt(env,'SELECT label FROM oa_roster WHERE operator_id=? ORDER BY label',op).all<{label:string}>()).results;
  if(d.action==='library'){
   const counts=(await stmt(env,'SELECT speaker,COUNT(*) n,COUNT(DISTINCT room_key) rooms FROM dialogue_replies WHERE operator_id=? GROUP BY speaker',op).all()).results;
   const cases=(await stmt(env,'SELECT (SELECT category FROM dialogue_flow_index x WHERE x.operator_id=c.operator_id AND x.canonical_id=c.id LIMIT 1) AS category,question,answer,speaker,label_time,approved_by IS NOT NULL AS approved FROM dialogue_cases c WHERE operator_id=? ORDER BY created_at DESC LIMIT 200',op).all()).results;
   const total=await stmt(env,'SELECT COUNT(*) n FROM dialogue_cases WHERE operator_id=?',op).first<Row>();
   return json({policy:await scanState(env,op,key),coverage:await coverage(env,op),labels:roster.map(r=>r.label),counts,cases,total:total?.n||0});
  }
  if(!Array.isArray(d.entries)||!d.entries.length||d.entries.length>20)fail(400,'批次格式錯誤');
  const batch=[],ids=new Set<string>();
  let skipped=0;
  for(const v of d.entries as Row[]){
   if(!v||typeof v.id!=='string'||!/^[\w-]{1,180}$/.test(v.id)||ids.has(v.id))fail(400,'請核對訊息識別碼');
   ids.add(v.id);
   const speaker=roster.find(r=>r.label===v.speaker)?.label||'署名未確認';
   const tm=typeof v.time==='string'&&/^[0-9T:.+ Z-]{0,36}$/.test(v.time)?v.time:'';
   const mid=await digest(key+'|'+v.id);
   batch.push(stmt(env,'INSERT OR IGNORE INTO dialogue_replies VALUES(?,?,?,?,?,?)',op,key,mid,speaker,tm,now()));
   if(!v.query&&!v.answer)continue;
   if(typeof v.query!=='string'||typeof v.answer!=='string'||!v.query.trim()||!v.answer.trim()||v.query.length>600||v.answer.length>800||/https?:|@|\d{6}|[身統分證帳]號|統一編號|身分證|負責人姓名|登記地址|密碼|驗證碼|[A-Za-z][12]\d{8}/i.test(v.query+v.answer)){skipped++;continue;}
   batch.push(stmt(env,'INSERT OR IGNORE INTO dialogue_cases VALUES(?,?,?,?,?,?,?,?,?,NULL)',await digest('case|'+mid),op,key,v.query,v.answer,speaker,tm,a.id,now()));
  }
  batch.push(audit(env,a,null,null,'dialogue_import',{room:key,replies:ids.size,skipped},true));
  await env.DB.batch(batch);
  return json({ok:true,skipped});
 }
 if(d.action==='case'){
  if(!session)fail(403,'請使用新版客服');
  const q=text(d.query,'問題',600),answer=text(d.answer,'回答',800);
  const speaker=text(d.speaker,'署名',56),tm=String(d.time||'').slice(0,36);
  if(/https?:|@|\d{6}|[身統分證帳]號|統一編號|身分證|負責人姓名|登記地址|電話|[A-Za-z][12]\d{8}/i.test(q+answer))fail(400,'請先移除聯絡資料與識別碼');
  const id=await digest(JSON.stringify([op,key,q,answer,speaker,tm]));
  await env.DB.batch([stmt(env,'INSERT OR IGNORE INTO dialogue_cases VALUES(?,?,?,?,?,?,?,?,?,NULL)',id,op,key,q,answer,speaker,tm,a.id,now()),audit(env,a,null,null,'dialogue_submit',{id},true)]);
  return json({ok:true});
 }
 const official=d.room.startsWith('U')?await stmt(env,`SELECT l.person_id FROM line_connections n JOIN line_contacts c ON c.connection_id=n.id AND c.operator_id=n.operator_id
 JOIN crm_line_links l ON l.operator_id=c.operator_id AND l.line_contact_id=c.id
 WHERE n.operator_id=? AND n.destination=? AND n.enabled=1 AND c.user_id=?`,op,d.oa,d.room).first<Row>():null;
 const manual=await stmt(env,'SELECT person_id FROM panel_links WHERE operator_id=? AND room_key=?',op,key).first<Row>();
 const id=official?.person_id||manual?.person_id;
 const personal=d.room.startsWith('U')&&d.room!==d.oa;
 const canCreate=session&&personal&&(admin||a.role==='operator_sales');
 const remember=()=>stmt(env,'INSERT OR IGNORE INTO crm_panel_uids(operator_id,room_key,oa,line_uid) SELECT operator_id,room_key,?,? FROM panel_links WHERE operator_id=? AND room_key=?',d.oa,d.room,op,key);
 const auto=d.action==='autoCreate';
 if(auto||d.action==='create'){
  if(auto&&!admin)fail(403,'僅總管理員可執行背景建檔');
  if(!canCreate)fail(403,'僅限有建檔權限的個人對話');
  const display=text(d.displayName??'','LINE 顯示名稱',100,true).replace(/[\u0000-\u001f\u007f]/g,'').trim();
  const placeholder='LINE 客戶 · '+d.room.slice(-6);
  if(id){
   if(auto&&manual&&(!official||manual.person_id===official.person_id)){
    await remember().run();
    if(display)await env.DB.batch([
     stmt(env,`UPDATE crm_people SET name=?,updated_at=?,version=version+1 WHERE operator_id=? AND id=? AND source='line_panel' AND name=? AND version=1 AND status='active' AND EXISTS(SELECT 1 FROM panel_links WHERE operator_id=? AND room_key=? AND person_id=?)`,display,now(),op,id,placeholder,op,key,id),
     audit(env,a,null,null,'crm_person_updated',{person_id:id,source:'background_name'},true)
    ]);
   }
   return json({ok:true,existing:true});
  }
  const name=display||placeholder;
  const pid=uid(),at=now();
  const [created]=await env.DB.batch([
   stmt(env,`INSERT INTO crm_people(id,operator_id,assigned_id,name,source,created_at,updated_at)
    SELECT ?,?,?,?,'line_panel',?,? WHERE NOT EXISTS(SELECT 1 FROM panel_links WHERE operator_id=? AND room_key=?)
    AND NOT EXISTS(SELECT 1 FROM line_contacts c JOIN line_connections n ON n.operator_id=c.operator_id AND n.id=c.connection_id
     JOIN crm_line_links l ON l.operator_id=c.operator_id AND l.line_contact_id=c.id
     WHERE n.operator_id=? AND n.destination=? AND c.user_id=?)`,pid,op,auto?null:a.id,name,at,at,op,key,op,d.oa,d.room),
   stmt(env,'INSERT INTO panel_links SELECT ?,?,?,?,? WHERE changes()>0',op,key,pid,a.id,at),
   audit(env,a,null,null,'crm_person_created',{person_id:pid,source:'line_panel',background:auto,room:key},true),
   remember()
  ]);
  if(!created.meta.changes&&!await stmt(env,'SELECT 1 FROM panel_links WHERE operator_id=? AND room_key=?',op,key).first())fail(409,'已有 LINE 紀錄，請由管理員確認串接狀態');
  return json({ok:true,existing:!created.meta.changes,needsName:!display&&!!created.meta.changes});
 }
 if(d.action==='unlink'){
  if(!admin||!manual||manual.person_id!==d.person)fail(409,'無法解除，請更新');
  const [r]=await env.DB.batch([stmt(env,'DELETE FROM panel_links WHERE operator_id=? AND room_key=? AND person_id=?',op,key,d.person),audit(env,a,null,null,'panel_unlink',{person_id:d.person,room:key},true)]);
  if(!r.meta.changes)fail(409,'請更新');
  return json({ok:true});
 }
 if(official&&manual&&official.person_id!==manual.person_id)return json({conflict:true,manual:admin?manual.person_id:null});
 if(d.action==='search'){
  if(id||!admin)fail(403,'僅總管理員可對應未綁定聊天室');
  const q=text(d.query,'會員關鍵字',80);
  if(q.length<2)fail(400,'請輸入至少兩個字');
  const items=(await stmt(env,`SELECT p.id,p.name,p.company_name,substr(p.phone,-3) tail FROM crm_people p WHERE p.operator_id=? AND p.status='active' AND (instr(p.name,?) OR instr(p.company_name,?) OR instr(p.phone,?)) ORDER BY p.updated_at DESC LIMIT 8`,op,q,q,q).all()).results;
  await audit(env,a,null,null,'assistant_search',{room:key,count:items.length}).run();
  return json({items});
 }
 if(d.action==='link'){
  if(id||!admin)fail(403,'無法對應');
  const person=text(d.person,'會員',100);
  const [r]=await env.DB.batch([stmt(env,`INSERT OR IGNORE INTO panel_links SELECT operator_id,?,id,?,? FROM crm_people WHERE operator_id=? AND id=? AND status='active'`,key,a.id,now(),op,person),audit(env,a,null,null,'panel_link',{room:key,person_id:person},true),...(personal?[remember()]:[])]);
  if(!r.meta.changes)fail(409,'資料已變更，請更新');
  return json({ok:true});
 }
 if(d.action!=='lookup')fail(400,'不支援的操作');
 const person=id?await stmt(env,`SELECT p.id,p.name,p.company_name,p.business_id,p.tags,u.name assigned FROM crm_people p LEFT JOIN staff_users u ON u.operator_id=p.operator_id AND u.id=p.assigned_id WHERE p.id=? AND p.status='active' AND `+s.sql,id,...s.args).first<Row>():null;
 await audit(env,a,null,null,'panel_read',{room:key,person_id:person?.id||null}).run();
 if(!person)return json({available:false,canCreate:canCreate&&!id,linked:!!id,canLink:admin&&!id,manual:admin?manual?.person_id:null});
 const bid=person.business_id;
 const cases=bid?(await stmt(env,`SELECT o.title,o.stage,o.followup_at,o.next_action,u.name owner FROM opportunities o JOIN staff_users u ON u.operator_id=o.operator_id AND u.id=o.owner_id WHERE o.operator_id=? AND o.business_id=?`+(a.role==='operator_sales'?' AND o.owner_id=?':'')+' ORDER BY o.updated_at DESC LIMIT 8',op,bid,...(a.role==='operator_sales'?[a.id]:[])).all()).results:[];
 const contracts=bid?(await stmt(env,`SELECT l.name,c.starts_on,c.ends_on,c.status FROM address_contracts c JOIN locations l ON l.operator_id=c.operator_id AND l.id=c.location_id WHERE c.operator_id=? AND c.business_id=? ORDER BY c.ends_on DESC LIMIT 5`,op,bid).all()).results:[];
 return json({person,cases,contracts,manual:admin?manual?.person_id:null});
}
