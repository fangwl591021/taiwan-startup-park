import {dailyRoute} from './inbox.js';
import {saveOfficial,officialProfiles} from './official-profile.js';
import {serviceRoles,serviceHistory,serviceReview} from './crm-service-roles.js';
import {resolvePolicy,forbid} from './crm-policy.js';
import {activityStamp,leadList,purchases,saleDate,interactions,platformAccount} from './customer-journey.js';
import {panelLine,incomingCount} from './panel-line.js';
import {panelOverview} from './panel-overview.js';
import {campaigns} from './campaigns.js';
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
 await env.auditTrail?.identify(a);
 const admin=await canManageStaff(env,a);
 const upload=req.headers.get('x-tsp-document')==='1';
 if(upload&&(!session||!admin))fail(403,'僅總管理員可解析文件');
 const d=await body(req,upload?['action','room','oa','message','page','image']:['action','oa','room','query','person','answer','speaker','time','entries','displayName'],upload?2250000:session&&admin&&req.headers.get('x-tsp-profile')==='1'?12000000:16000);
 await env.auditTrail?.panel(d);
 if(req.headers.get('x-tsp-profile')==='1'&&d.action!=='officialProfile')fail(400,'無效的官方資料操作');
 if(upload&&d.action!=='vision')fail(400,'無效的文件操作');
 if(!session&&d.action==='logout')return employeeLogout(req,env,true);
 if(op!=='tsp-primary-operator')fail(403,'無權限');
 await resolvePolicy(env,a);
 if(d.action==='dailyWork'){
  if(!session||d.oa!=='U49da51a4939ff030504d002cd688dd0b'||d.room!=='')forbid();
  const entries=d.entries as Row;
  if(entries?.mode==='current'){
   if(typeof entries.room!=='string'||!/^U[a-f0-9]{32}$/.test(entries.room))forbid();
   return dailyRoute(env,a,{mode:'current',room:entries.room});
  }
  return dailyRoute(env,a,entries);
 }
 if(a.policy&&(a.policy.job==='desk'||a.policy.job==='finance'))forbid();
 const limited=!!a.policy&&!admin;
 if(limited&&!['me','lookup','crmList','hint'].includes(String(d.action)))forbid();
 const s=scope(a);
 await requireModule(env,a,'crm');
 if(d.action==='me')return json({name:a.name,admin});
 if(d.oa!=='U49da51a4939ff030504d002cd688dd0b'||typeof d.room!=='string'||(!(session&&['crmList','groupList','library','insights','overview','crmSyncStatus','leadList','activityStamp','serviceReview'].includes(String(d.action))&&d.room==='')&&!/^[UCR][a-f0-9]{32}$/.test(d.room)))fail(403,'請選擇台灣創業園聊天室');
 if(d.action==='serviceReview'){
  if(!session||!admin)forbid();
  return json(await serviceReview(env,op));
 }
 if(d.action==='groupList'||d.action==='rememberGroup'){
  if(!admin||!session)fail(403,'僅總管理員可檢視群組名單');
  await requireModule(env,a,'monitor');
  if(d.action==='rememberGroup'){
   if(!/^[CR][a-f0-9]{32}$/.test(d.room))fail(400,'請指定 LINE 群組');
   const name=text(d.displayName??'','群組名稱',100,true).replace(/[\u0000-\u001f\u007f]/g,'').trim();
   const value=name===d.room||/…|\.\.\./.test(name)?'':name;
   await env.DB.batch([
    stmt(env,`INSERT INTO panel_groups(operator_id,oa,room_id,name) VALUES(?,?,?,?)
     ON CONFLICT(operator_id,oa,room_id) DO UPDATE SET name=excluded.name
     WHERE excluded.name<>'' AND name<>excluded.name`,op,d.oa,d.room,value),
    audit(env,a,null,null,'panel_group_seen',{room:await digest(d.oa+'|'+d.room)},true)
   ]);
   return json({ok:true});
  }
  // Keyset pagination keeps the list stable when new events arrive. Never
  // return sender IDs or bodies, or join groups to CRM via their participants.
  const after=text(d.query??'','群組游標',33,true);
  if(after&&!/^[CR][a-f0-9]{32}$/.test(after))fail(400,'無效群組游標');
  const groups=await stmt(env,`WITH records AS (
    SELECT room_id uid,name,0 last_event FROM panel_groups WHERE operator_id=? AND oa=? AND room_id>?
    UNION ALL
    SELECT e.group_uid,'',MAX(e.event_at) FROM platform_line_events e
    JOIN platform_line_account a ON a.id=e.account_id AND a.messaging_channel_id=e.channel_id
    WHERE ${platformAccount} AND e.group_uid IS NOT NULL AND e.group_uid>?
     AND ((e.source_type='group' AND substr(e.group_uid,1,1)='C') OR (e.source_type='room' AND substr(e.group_uid,1,1)='R'))
     AND length(e.group_uid)=33 AND substr(e.group_uid,2) NOT GLOB '*[^0-9a-f]*'
    GROUP BY e.group_uid
   ) SELECT uid,MAX(name) name,MAX(last_event) last_event FROM records GROUP BY uid ORDER BY uid LIMIT 201`,
    op,d.oa,after,after).all();
  const items=groups.results.slice(0,200);
  await audit(env,a,null,null,'panel_group_list',{count:items.length}).run();
  return json({items,more:groups.results.length>200});
 }
 if(d.action==='leadList'||d.action==='activityStamp'){
  if(!admin||!session)fail(403,'僅總管理員可檢視 LINE 新客統計');
  if(d.action==='activityStamp')return activityStamp(env,a);
  const offset=Number(d.entries??0);
  if(!Number.isSafeInteger(offset)||offset<0||offset>10000000)fail(400,'頁碼錯誤');
  return leadList(env,a,text(d.query??'all','篩選',20),offset);
 }
 if(d.action==='crmSyncStatus'){
  if(!admin||!session)fail(403,'限總管理員');
  const data=d.entries as Row;
  if(!data||!['started','running','completed','partial','stopped'].includes(data.state))fail(400,'無效同步狀態');
  const detail:Row={state:data.state,mode:data.mode==='crm'?'crm':'history'};
  if(['contacts','history'].includes(data.phase))detail.phase=data.phase;
  for(const k of ['run','found','checked','added','existing','failed','missing','errors','unlocated','signals','signalFailures','avatars','threads','messages','groups','scanned','processed','images','previews','oaProfiles','oaNotes','oaIncomplete']){
   const n=data[k]??0;
   if(!Number.isSafeInteger(n)||n<0)fail(400,'無效同步數量');
   detail[k]=n;
  }
  await audit(env,a,null,null,'crm_sync_status',detail).run();
  return json({ok:true});
 }
 const key=await digest(d.oa+'|'+d.room);
 const personal=d.room.startsWith('U')&&d.room!==d.oa;
 const campaign=['campaigns','audience','campaignSave','campaignApprove','campaignReview','campaignSend'].includes(String(d.action));
 if(campaign&&!admin)fail(403,'僅限總管理員');
 if(d.action==='crmList'||d.action==='insights'||d.action==='overview'||campaign){
  if(!session)fail(403,'請登入員工後台');
  const q=text(d.query??'','搜尋',100,true);
  const offset=campaign?0:Number(d.entries??0);
  if(!Number.isSafeInteger(offset)||offset<0||offset>10000000)fail(400,'頁碼錯誤');
  const links=` WITH links AS (
   SELECT u.line_uid AS line_uid,l.person_id FROM crm_panel_uids u
   JOIN panel_links l ON l.operator_id=u.operator_id AND l.room_key=u.room_key
   WHERE u.operator_id=? AND u.oa=?
   UNION
   SELECT c.user_id,l.person_id FROM line_connections n JOIN line_contacts c ON c.connection_id=n.id AND c.operator_id=n.operator_id
   JOIN crm_line_links l ON l.operator_id=c.operator_id AND l.line_contact_id=c.id
   WHERE n.operator_id=? AND n.destination=? AND n.enabled=1
  ), unique_links AS (
   SELECT line_uid,MIN(person_id) pid FROM links WHERE length(line_uid)=33 AND substr(line_uid,1,1)='U'
   AND substr(line_uid,2) NOT GLOB '*[^0-9a-f]*' AND line_uid<>? GROUP BY line_uid HAVING COUNT(*)=1
  ) `;
  const params=[op,d.oa,op,d.oa,d.oa,...s.args];
  if(d.action==='overview'){
   if(!admin)fail(403,'僅限總管理員');
   return panelOverview(env,a,d.oa,links+`, customers AS (
    SELECT l.line_uid,p.id pid,p.created_at FROM unique_links l JOIN crm_people p ON p.id=l.pid
    WHERE p.status='active' AND `+s.sql+`) `,params);
  }
  if(limited){
   const clause=links+`SELECT l.line_uid,p.id pid,p.name,p.company_name,p.created_at,(SELECT name FROM staff_users WHERE operator_id=p.operator_id AND id=p.assigned_id) assigned FROM unique_links l
     JOIN crm_people p ON p.id=l.pid WHERE p.status='active' AND `+s.sql+' AND (instr(p.name,?) OR instr(p.company_name,?))';
   const list=(await stmt(env,clause+' ORDER BY p.created_at DESC,l.line_uid LIMIT 25 OFFSET ?',...params,q,q,offset).all()).results;
   const count=await stmt(env,'SELECT count(*) n FROM ('+clause+')',...params,q,q).first();
   await audit(env,a,null,null,'panel_crm_list',{count:list.length}).run();
   return json({total:count?.n,items:await serviceRoles(env,op,list.map(i=>({...i,labels:'[]'})))});
  }
  const base=links+`, clients AS (
   SELECT l.line_uid,p.id pid,p.name,p.company_name,p.created_at,u.name assigned,
    (SELECT CASE o.stage WHEN 'won' THEN '成交' WHEN 'lost' THEN '未成交' ELSE '洽談中' END FROM crm_case_requests r JOIN opportunities o ON o.operator_id=r.operator_id AND o.id=r.opportunity_id WHERE r.operator_id=p.operator_id AND r.person_id=p.id ORDER BY r.created_at DESC,r.opportunity_id DESC LIMIT 1) outcome,
    COALESCE((SELECT allowed FROM crm_marketing_preferences m WHERE m.operator_id=p.operator_id AND m.person_id=p.id AND m.line_uid=l.line_uid),0) allowed,
    (EXISTS(SELECT 1 FROM json_each(p.tags) WHERE value IN ('拒絕聯絡','拒絕行銷','勿擾','退訂')) OR EXISTS(SELECT 1 FROM crm_line_signals v WHERE v.operator_id=p.operator_id AND v.person_id=p.id AND v.kind='followup' AND v.value='拒絕聯絡')) blocked,
    (SELECT json_group_array(tag) FROM (
     SELECT '人工 · '||value tag FROM json_each(p.tags)
     UNION SELECT CASE kind WHEN 'need' THEN '需求' WHEN 'area' THEN '地區' WHEN 'source' THEN '來源' WHEN 'company' THEN '公司' WHEN 'region' THEN '營業區域' WHEN 'desired' THEN '借址區域' WHEN 'timing' THEN '申辦時間' WHEN 'budget' THEN '預算' WHEN 'industry' THEN '業種' WHEN 'purpose' THEN '借址目的' WHEN 'source_detail' THEN '來源說明' WHEN 'phone' THEN '聯絡' ELSE '跟進' END||' · '||CASE WHEN kind='phone' THEN '已留電話' ELSE value END FROM crm_line_signals v WHERE v.operator_id=p.operator_id AND v.person_id=p.id AND v.kind NOT IN ('positive','negative','risk')
     UNION SELECT '公司 · '||p.company_name WHERE p.company_name<>''
     UNION SELECT '聯絡 · 已留電話' WHERE p.phone<>''
     UNION SELECT j.key||' · '||j.value FROM crm_case_requests r
       JOIN visitor_surveys vs ON vs.operator_id=r.operator_id AND vs.opportunity_id=r.opportunity_id
       JOIN json_each(json_object('營業區域',vs.region,'借址區域',vs.desired,'來源',vs.channel,'業種',vs.industry,
         '借址目的',json_extract(vs.original,'$.purpose'),'申辦時間',json_extract(vs.original,'$.timing'),'預算',json_extract(vs.original,'$.budget'),'來源說明',json_extract(vs.original,'$.source_detail'))) j
       WHERE r.operator_id=p.operator_id AND r.person_id=p.id AND length(trim(j.value)) BETWEEN 1 AND 50
       AND j.value NOT LIKE '%@%' AND j.value NOT GLOB '*[0-9][0-9][0-9][0-9][0-9][0-9]*'
    )) labels,
    (SELECT group_concat(DISTINCT v.value) FROM crm_line_signals v WHERE v.operator_id=p.operator_id AND v.person_id=p.id AND v.kind IN ('need','area','followup')) interests
    FROM unique_links l
   JOIN crm_people p ON p.id=l.pid LEFT JOIN staff_users u ON u.operator_id=p.operator_id AND u.id=p.assigned_id
   WHERE p.status='active' AND `+s.sql+` AND (instr(lower(p.name),lower(?)) OR instr(lower(p.company_name),lower(?)) OR instr(lower(l.line_uid),lower(?)) OR instr(lower(u.name),lower(?)) OR instr(p.phone,?) OR instr(lower(labels),lower(?)) OR EXISTS(SELECT 1 FROM crm_line_signals v WHERE v.operator_id=p.operator_id AND v.person_id=p.id AND v.kind<>'risk' AND instr(lower(v.value),lower(?))))
  ) `;
  const args=[...params,q,q,q,q,q,q,q];
  if(d.action==='insights'){
   if(!admin)fail(403,'僅限總管理員');
   const summary=await stmt(env,base+" SELECT COALESCE(outcome,'未建案') stage,COUNT(*) n FROM clients GROUP BY outcome",...args).all();
   const factors=await stmt(env,base+` SELECT c.outcome stage,v.value,COUNT(DISTINCT c.line_uid) n FROM clients c
    JOIN crm_line_signals v ON v.person_id=c.pid AND v.operator_id=?
    WHERE (c.outcome='成交' AND v.kind='positive') OR (c.outcome='未成交' AND v.kind='negative')
    GROUP BY c.outcome,v.value ORDER BY n DESC`,...args,op).all();
   const risks=await stmt(env,base+` SELECT c.name,c.line_uid,v.value,v.label_time FROM clients c
    JOIN crm_line_signals v ON v.person_id=c.pid AND v.operator_id=? AND v.kind='risk'
    ORDER BY v.created_at DESC LIMIT 100`,...args,op).all();
   await audit(env,a,null,null,'panel_crm_insights',{count:risks.results.length}).run();
   return json({summary:summary.results,factors:factors.results,risks:risks.results});
  }
  if(campaign)return campaigns(env,a,d,base,args);
  const total=await stmt(env,base+'SELECT COUNT(*) n FROM clients',...args).first<Row>();
  const items=await stmt(env,base+`SELECT customer.*${admin?','+incomingCount:'' } FROM (SELECT * FROM clients ORDER BY created_at DESC,line_uid LIMIT 25 OFFSET ?) customer ORDER BY created_at DESC,line_uid`,...args,offset).all();
  await audit(env,a,null,null,'panel_crm_list',{offset,count:items.results.length,filtered:!!q}).run();
  return json({total:total?.n||0,items:await serviceRoles(env,op,items.results)});
 }
 if(d.action==='checkpoint'){
  if(!session||!admin)fail(403,'僅總管理員可記錄進度');
  return checkpoint(env,a,key,d.entries);
 }
 if(d.action==='learn'){
  if(!session)fail(403,'請登入員工後台');
  return learn(env,a,key,d.entries);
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
   const journeyComplete=personal&&!!await stmt(env,"SELECT 1 FROM crm_line_signals v JOIN panel_links l ON l.operator_id=v.operator_id AND l.person_id=v.person_id AND l.room_key=v.room_key WHERE v.operator_id=? AND v.room_key=? AND v.kind='followup' AND v.value='歷程已回補'",op,key).first();
   return json({policy:await scanState(env,op,key),coverage:await coverage(env,op),labels:roster.map(r=>r.label),counts,cases,total:total?.n||0,journeyComplete});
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
 if(d.action!=='lookup')env.auditTrail?.person(id);
 if(d.action==='officialProfile'){
  if(!session||!admin||!personal||!id||official&&manual&&official.person_id!==manual.person_id)forbid();
  return json(await saveOfficial(env,a,d.room,id,d.entries as Row));
 }
 if(d.action==='hint'){
  if(!session)fail(403,'請登入員工後台');
  if(limited&&(!personal||!id||official&&manual&&official.person_id!==manual.person_id||
    !await stmt(env,"SELECT 1 FROM crm_people p WHERE p.id=? AND p.status='active' AND "+s.sql,id,...s.args).first()))forbid();
  return replyHint(env,a,d.entries);
 }
 if(d.action==='lineThread'||d.action==='lineContent'||d.action==='linePreview'){
  if(!admin||!session)fail(403,'限平台總管理員檢視已驗簽來訊');
  if(!personal)fail(400,'請指定個人對話');
  if(official&&manual&&official.person_id!==manual.person_id)fail(409,'客戶對應不一致');
  return panelLine(env,a,d.action,key,d.room,d.entries);
 }
 if(d.action==='crmFollowup'){
  if(!session||!personal||!id||!admin||manual?.person_id!==id||d.person!==id)fail(403,'請重新核對此客戶');
  const note=text(d.query,'跟進內容',500);
  const requestId=text(d.entries,'請求識別',45);
  if(!/^[a-f0-9-]{36}$/.test(requestId))fail(400,'跟進識別格式不符');
  const at=now(),eventId=await digest([op,id,a.id,requestId].join('|'));
  await stmt(env,`INSERT OR IGNORE INTO activity_events(id,operator_id,business_id,opportunity_id,actor_id,action,detail,created_at)
   SELECT ?,p.operator_id,NULL,NULL,?,'crm_followup',?,? FROM crm_people p
   JOIN panel_links l ON l.operator_id=p.operator_id AND l.person_id=p.id
   WHERE p.id=? AND p.status='active' AND p.operator_id=? AND l.room_key=?`,
   eventId,a.id,JSON.stringify({person_id:id,note}),at,id,op,key).run();
  const saved=await stmt(env,`SELECT created_at FROM activity_events WHERE id=? AND operator_id=? AND actor_id=?
   AND action='crm_followup' AND json_extract(detail,'$.person_id')=? AND json_extract(detail,'$.note')=?`,
   eventId,op,a.id,id,note).first();
  if(!saved)fail(409,'客戶已變更，請重新開啟詳情');
  return json({ok:true,created_at:saved.created_at,actor:a.name});
 }
 if(d.action==='crmClassify'){
  if(!admin||!session||!personal||!id||(official&&manual&&official.person_id!==manual.person_id))fail(403,'無法管理此客戶');
  const input=d.entries as Row;
  const tags=input?.tags;
  if(!Array.isArray(tags)||tags.length>12||tags.some(t=>typeof t!=='string'||!t.trim()||t.length>40))fail(400,'人工標籤最多 12 個，每個 40 字');
  const fields=await stmt(env,"SELECT version FROM crm_people WHERE operator_id=? AND id=? AND status='active'",op,id).first<Row>();
  if(!fields||input.personId!==id||fields.version!==input.version)fail(409,'客戶資料已變動，請更新');
  env.auditTrail?.version(input.version);
  const cmds=[stmt(env,'UPDATE crm_people SET tags=?,version=version+1,updated_at=? WHERE operator_id=? AND id=? AND version=?',JSON.stringify([...new Set(tags)]),now(),op,id,input.version)];
  if(typeof input.allow==='boolean'){
   const evidence=input.allow?text(input.evidence,'客戶同意紀錄',120):'停止聯絡';
   cmds.push(stmt(env,`INSERT INTO crm_marketing_preferences SELECT ?,?,?,?,?,?,? WHERE changes()>0 ON CONFLICT(operator_id,person_id,line_uid) DO UPDATE SET allowed=excluded.allowed,evidence=excluded.evidence,actor=excluded.actor,updated_at=excluded.updated_at`,op,id,d.room,input.allow?1:0,evidence,a.id,now()));
  }
  cmds.push(audit(env,a,null,null,'crm_classified',{person_id:id,consent:input.allow??null},true));
  const saved=await env.DB.batch(cmds);
  if(!saved[0].meta.changes)fail(409,'客戶資料已變動');
  return json({ok:true});
 }
 if(d.action==='signals'){
  if(!session||!admin||!personal||!id||(official&&manual&&official.person_id!==manual.person_id))fail(403,'不可寫入此對話');
  if(!Array.isArray(d.entries)||!d.entries.length||d.entries.length>20)fail(400,'線索格式錯誤');
  const rules:Record<string,RegExp>={
   positive:/^(價格符合預算|據點便利|服務滿意)$/,negative:/^(價格超出預算|據點不符|時程不符|選擇其他業者|需求暫緩)$/,risk:/^(客服疑似引導私聯|客服疑似私人收款|客服疑似繞過公司|客戶申訴或個資疑慮)$/,
   phone:/^(09\d{8}|0[2-8]\d{7,8})$/,
   company:/^(?!.*(?:\d{6}|電話|身分證|帳號))[\p{Script=Han}A-Za-z0-9&· /~$()-]{2,50}$/u,
   need:/^(借址登記|公司設立|工商登記|記帳報稅|辦公空間|遷址變更|續約|解約|詢價|預約參觀|簽約|信件轉寄)$/,
   ...Object.fromEntries(['industry','region','desired','timing','budget','source_detail','purpose','area'].map(k=>[k,/^(?!.*(?:\d{6}|先生|小姐|女士|地址|[路街巷弄].*號|身分證|電話|姓名|統編|帳號))[\p{Script=Han}A-Za-z0-9&· /~$()-]{1,50}$/u])),
   source:/^(轉介|廣告|社群|自然搜尋|其他)$/,followup:/^(拒絕聯絡|暫緩決定|要求回電|已有客戶來訊|客戶已傳附件|客戶已提供文件|已報價|待核對成交|歷程已回補)$/
  };
  const commands=[];
  for(const v of d.entries as Row[]){
   if(!v||typeof v.kind!=='string'||!Object.hasOwn(rules,v.kind)||typeof v.value!=='string'||!rules[v.kind].test(v.value)||typeof v.id!=='string'||!/^[\w-]{1,180}$/.test(v.id))fail(400,'客情欄位錯誤');
   const tm=typeof v.time==='string'&&/^[0-9T:.+ Z-]{0,36}$/.test(v.time)?v.time:'';
   commands.push(stmt(env,`INSERT OR IGNORE INTO crm_line_signals SELECT p.operator_id,p.id,?,?,?,?,?,? FROM crm_people p WHERE p.id=? AND p.status='active' AND `+s.sql,key,v.kind,v.value,await digest(key+'|'+v.id),tm,now(),id,...s.args));
  }
  const wrote=await env.DB.batch(commands);
  const added=wrote.reduce((sum,r)=>sum+r.meta.changes,0);
  if(added)await audit(env,a,null,null,'crm_signal_added',{person_id:id,added}).run();
  return json({ok:true,added});
 }
 const canCreate=!limited&&session&&personal&&(admin||a.role==='operator_sales');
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
 if(official&&manual&&official.person_id!==manual.person_id)return limited?json({available:false,canCreate:false,linked:false,canLink:false}):json({conflict:true,manual:admin?manual.person_id:null});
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
 const person=id?await stmt(env,`SELECT p.id,p.name,p.company_name,p.business_id,p.tags,p.version,u.name assigned FROM crm_people p LEFT JOIN staff_users u ON u.operator_id=p.operator_id AND u.id=p.assigned_id WHERE p.id=? AND p.status='active' AND `+s.sql,id,...s.args).first<Row>():null;
 if(session&&personal&&person)Object.assign(person,(await serviceRoles(env,op,[person]))[0]);
 if(session&&personal&&person&&d.query==='service-history'){
  person.service_history=await serviceHistory(env,op,person.id);
  if(admin)person.official_profiles=await officialProfiles(env,op,person.id);
 }
 env.auditTrail?.person(person?.id);
 await audit(env,a,null,null,'panel_read',{room:key,person_id:person?.id||null}).run();
 if(limited)return json(person?{person:{...person,tags:'[]'},signals:[],contracts:[],cases:[],purchases:[],notes:[],admin:false}:{available:false,canCreate:false,linked:false,canLink:false});
 if(!person)return json({available:false,canCreate:canCreate&&!id,linked:!!id,canLink:admin&&!id,manual:admin?manual?.person_id:null});
 const bid=person.business_id;
 const cases=bid?(await stmt(env,`SELECT o.title,o.stage,o.followup_at,o.next_action,u.name owner,
  CASE WHEN o.stage='won' THEN ${saleDate} END won_at${!session||a.role==='operator_service'?'':',o.amount,o.payment_status'}
  FROM opportunities o JOIN staff_users u ON u.operator_id=o.operator_id AND u.id=o.owner_id WHERE o.operator_id=? AND o.business_id=?`+(a.role==='operator_sales'?' AND o.owner_id=?':'')+' ORDER BY o.updated_at DESC',op,bid,...(a.role==='operator_sales'?[a.id]:[])).all()).results:[];
 const contracts=bid?(await stmt(env,`SELECT l.name,c.starts_on,c.ends_on,c.status FROM address_contracts c JOIN locations l ON l.operator_id=c.operator_id AND l.id=c.location_id WHERE c.operator_id=? AND c.business_id=? ORDER BY c.ends_on DESC LIMIT 5`,op,bid).all()).results:[];
 const signals=session&&personal?(await stmt(env,"SELECT kind,value,label_time,created_at FROM crm_line_signals WHERE operator_id=? AND person_id=? AND room_key=? AND (kind<>'risk' OR ?=1) ORDER BY created_at DESC",op,id,key,admin?1:0).all()).results:[];
 const preference=session&&admin?await stmt(env,'SELECT allowed FROM crm_marketing_preferences WHERE operator_id=? AND person_id=? AND line_uid=?',op,id,d.room).first():null;
 const bought=session?await purchases(env,a,bid):[];
 const verified=session&&personal&&admin&&manual?.person_id===person.id;
 const activity=verified?await interactions(env,a,person.id,key):null;
 const notes=verified?(await stmt(env,`SELECT ev.created_at,u.name actor,json_extract(ev.detail,'$.note') note
  FROM activity_events ev JOIN staff_users u ON u.operator_id=ev.operator_id AND u.id=ev.actor_id
  WHERE ev.action='crm_followup' AND ev.operator_id=? AND json_extract(ev.detail,'$.person_id')=?
  ORDER BY ev.created_at DESC LIMIT 50`,op,person.id).all()).results:[];
 return json({person,cases,contracts,purchases:bought,activity,notes,canNote:!!verified,signals,admin,preference,manual:admin?manual?.person_id:null});
}
