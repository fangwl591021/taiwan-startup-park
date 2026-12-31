import type {Actor,Env} from './types.js';
import {audit,stmt,fail,uid,now,demo} from './shared.js';
import {canManageStaff} from './employee.js';
import {body,text,json,role,version,requireModule} from './workspace-common.js';
export async function changes(req:Request,env:Env,a:Actor){
 role(a,['operator_owner']);
 if(!demo(req,env)&&!await canManageStaff(env,a))fail(403,'限總管理員');
 const op=a.operator_id;
 if(req.method==='GET'){
  const groups=await stmt(env,`SELECT g.id,g.name,c.group_id IS NOT NULL selected FROM monitor_groups g
   LEFT JOIN change_groups c ON c.group_id=g.id AND c.operator_id=g.operator_id
   WHERE g.operator_id=? AND g.enabled=1 AND g.departed=0 AND g.source_type='group'
   AND EXISTS(SELECT 1 FROM workspace_modules WHERE operator_id=g.operator_id AND module='monitor' AND enabled=1) ORDER BY g.name`,op).all();
  const items=await stmt(env,`SELECT r.id,r.state,r.version,r.note,r.created_at,g.name,
    CASE WHEN r.message_id IS NULL THEN r.manual WHEN m.removed=0 THEN trim(substr(trim(m.body),5)) ELSE '' END content
    FROM change_requests r LEFT JOIN monitor_group_messages m ON m.id=r.message_id AND m.operator_id=r.operator_id
    LEFT JOIN monitor_groups g ON g.id=m.group_id AND g.operator_id=r.operator_id WHERE r.operator_id=?
    ORDER BY r.state='pending' DESC,r.state='approved' DESC,r.created_at DESC LIMIT 100`,op).all();
  return json({groups:groups.results,items:items.results});
 }
 if(req.method!=='POST')fail(405,'方法不支援');
 const d=await body(req,['action','id','version','note']);
 const action=text(d.action,'操作',20),id=action==='add'?uid():text(d.id,'識別碼',100);
 let write;
 if(action==='add'){
  write=stmt(env,'INSERT INTO change_requests(id,operator_id,manual,created_at) VALUES(?,?,?,?)',id,op,text(d.note,'需求',2000),now());
 }else if(action==='enable'||action==='disable'){
  await requireModule(env,a,'monitor');
  write=action==='enable'?stmt(env,`INSERT OR IGNORE INTO change_groups(group_id,operator_id,enabled_at)
   SELECT id,operator_id,? FROM monitor_groups WHERE operator_id=? AND id=? AND enabled=1 AND departed=0 AND source_type='group'`,now(),op,id)
   :stmt(env,'DELETE FROM change_groups WHERE operator_id=? AND group_id=?',op,id);
 }else{
  if(!['approved','declined','done'].includes(action))fail(400,'操作不支援');
  write=stmt(env,'UPDATE change_requests SET state=?,note=CASE WHEN note=\'\' THEN ? ELSE note||char(10)||? END,version=version+1 WHERE operator_id=? AND id=? AND version=? AND state=?',
   action,text(d.note,'審核或交付說明',1000),text(d.note,'交付說明',1000),op,id,version(d.version),action==='done'?'approved':'pending');
 }
 const [result]=await env.DB.batch([write,audit(env,a,null,null,'change_request',{action,id},true)]);
 if(!result.meta.changes)fail(409,'資料已變更，請重新整理');
 return json({ok:true});
}
