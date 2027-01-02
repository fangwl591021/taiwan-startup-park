import type {Actor,Env} from './types.js';
import {stmt,uid,now,digest,fail,audit} from './shared.js';
import {body,json,text} from './workspace-common.js';
export const staffOrigin='https://taiwan-startup-park-staff.fangwl591021.workers.dev';
const root='https://taiwan-startup-park.fangwl591021.workers.dev';
const cookie='__Host-tsp_staff';
const flags='; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=';
export function staffSite(req:Request,env:Env){
 return env.APP_ENV==='production'&&env.DEMO_MODE==='off'&&env.APP_ORIGIN===root&&new URL(req.url).origin===staffOrigin;
}
export function employeeEnabled(env:Env){
 return env.APP_ENV==='production'&&env.DEMO_MODE==='off'&&env.APP_ORIGIN===root&&!!env.passwordHash;
}
export async function canManageStaff(env:Env,a:Actor){
 if(!employeeEnabled(env)||a.role!=='operator_owner'||a.operator_id!=='tsp-primary-operator'||a.id!=='tsp-primary-owner')return false;
 return !!await stmt(env,"SELECT 1 FROM platform_admin_grants g JOIN staff_users u ON u.id=g.user_id WHERE u.id=? AND u.operator_id=? AND u.role='operator_owner' AND u.active=1 AND g.active=1",a.id,a.operator_id).first();
}
async function sessionKey(req:Request,panel=false){
 if(panel){
  const token=req.headers.get('x-tsp-panel')||'';
  if(!/^[a-f0-9-]{72}$/.test(token))fail(401,'請登入');
  return digest('panel:'+token);
 }
 const value=req.headers.get('cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1);
 if(!value||value.length!==72)fail(401,'請登入工作台');
 return digest(value);
}
export async function employeeActor(req:Request,env:Env,panel=false):Promise<Actor>{
 const a=await stmt(env,`SELECT u.id,u.operator_id,u.name,u.role,u.active FROM employee_sessions s
  JOIN employee_credentials c ON c.user_id=s.user_id AND c.revision=s.revision
  JOIN staff_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1`,await sessionKey(req,panel),now()).first<Actor>();
 if(!a)fail(401,'請重新登入');
 return a;
}
async function throttle(env:Env,req:Request,account:string){
 const time=Date.now(),expires=time+900000;
 const keys=await Promise.all(['ip:'+ (req.headers.get('cf-connecting-ip')||'unknown'),'name:'+account].map(digest));
 const counts=await env.DB.batch([
  stmt(env,'DELETE FROM employee_login_limits WHERE expires_at<=?',time),
  stmt(env,'DELETE FROM employee_sessions WHERE expires_at<=?',now()),
  ...keys.map(k=>stmt(env,'INSERT INTO employee_login_limits(bucket,expires_at,attempts) VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts',k,expires))
 ]);
 if(Number(counts[2].results[0].attempts)>60||Number(counts[3].results[0].attempts)>8)fail(429,'嘗試次數過多，請於 15 分鐘後再試。');
 return keys[1];
}
const canonical=(value:unknown)=>text(value,'員工帳號',64).toLowerCase();
const allowed=/^[a-z0-9][a-z0-9._@-]{2,63}$/;
const passwordOf=(v:unknown)=>{
 if(typeof v!=='string'||v.length>256||!v.length)fail(400,'請輸入密碼');
 return v;
};
export async function employeeLogin(req:Request,env:Env,panel=false){
 if(!staffSite(req,env)||!employeeEnabled(env))fail(404,'無此入口');
 const d=await body(req,['username','password']);
 const account=canonical(d.username),password=passwordOf(d.password);
 const bucket=await throttle(env,req,account);
 const row=await stmt(env,`SELECT u.id,u.operator_id,u.name,u.role,u.active,c.verifier,c.salt,c.revision
 FROM employee_credentials c JOIN staff_users u ON u.id=c.user_id WHERE c.username=? AND u.active=1`,account).first<Actor&{verifier:string;salt:string;revision:string}>();
 const valid=env.passwordCheck!(password,row?.salt||uid(),row?.verifier||'0'.repeat(64));
 if(!valid||!row)fail(401,'員工帳號或密碼不正確，請重新輸入。');
 if(panel&&(row.operator_id!=='tsp-primary-operator'||!['operator_owner','operator_sales','operator_service'].includes(row.role)))fail(403,'此帳號無客服權限');
 const token=uid()+uid(),expiry=new Date(Date.now()+28800000).toISOString();
 await env.auditTrail?.identify(row,token);
 const result=await env.DB.batch([
  stmt(env,'INSERT INTO employee_sessions(token_hash,user_id,revision,expires_at) SELECT ?,user_id,revision,? FROM employee_credentials WHERE user_id=? AND revision=?',await digest(panel?'panel:'+token:token),expiry,row.id,row.revision),
  audit(env,row,null,null,'employee_sign_in',{},true),
  stmt(env,'DELETE FROM employee_login_limits WHERE bucket=?',bucket)
 ]);
 if(!result[0].meta.changes)fail(401,'請重新登入');
 if(panel)return json({token,expiry,name:row.name});
 return Response.json({ok:true},{headers:{'Set-Cookie':cookie+'='+token+flags+'28800'}});
}
export async function employeeLogout(req:Request,env:Env,panel=false){
 await stmt(env,'DELETE FROM employee_sessions WHERE token_hash=?',await sessionKey(req,panel)).run();
 if(panel)return json({ok:true});
 return Response.json({ok:true},{headers:{'Set-Cookie':cookie+'='+flags+'0'}});
}
export async function stepUp(req:Request,env:Env,a:Actor,current:unknown){
 if(!staffSite(req,env)||!await canManageStaff(env,a))fail(403,'限員工站總管理員再次驗證');
 const bucket=await throttle(env,req,'change:'+a.id);
 const c=await stmt(env,'SELECT salt,verifier FROM employee_credentials WHERE user_id=?',a.id).first<{salt:string;verifier:string}>();
 if(!c||typeof current!=='string'||!env.passwordCheck!(passwordOf(current),c.salt,c.verifier))fail(403,'請再次驗證身分');
 await stmt(env,'DELETE FROM employee_login_limits WHERE bucket=?',bucket).run();
}
export async function setEmployee(req:Request,env:Env,a:Actor,id:string){
 if(!await canManageStaff(env,a))fail(403,'僅限總管理員設定帳密');
 const own=id===a.id;

 const user=await stmt(env,'SELECT id,role FROM staff_users WHERE operator_id=? AND id=?',a.operator_id,id).first();
 if(!user||(!own&&!['operator_sales','operator_service','operator_finance'].includes(String(user.role))))fail(404,'找不到可管理的人員');
 const d=await body(req,['username','password','current']);
 const username=canonical(d.username),password=passwordOf(d.password);
 if(own&&username!=='super')fail(400,'總管理員帳號固定為 super');
 if(!own&&username==='super')fail(403,'此帳號保留給總管理員');
 if(!allowed.test(username))fail(400,'帳號請輸入 3 至 64 個英文字母、數字或 . _ @ -，以英數開頭。');
 if([...password.trim()].length<8||new Set(password).size<5||password.toLowerCase().includes(username))fail(400,'請使用至少 8 碼的獨立密碼，避免重複字元或包含帳號。');
 if(staffSite(req,env)){
  const cred=await stmt(env,'SELECT salt,verifier FROM employee_credentials WHERE user_id=?',a.id).first<{salt:string;verifier:string}>();
  if(!cred)fail(403,'請重新登入');
  const bucket=await throttle(env,req,'change:'+a.id);
  if(typeof d.current!=='string'||!env.passwordCheck!(passwordOf(d.current),cred.salt,cred.verifier))fail(403,'管理員密碼不正確');
  if(own&&password===d.current)fail(400,'請使用不同的新密碼。');
  await stmt(env,'DELETE FROM employee_login_limits WHERE bucket=?',bucket).run();
 }
 const salt=uid(),verifier=env.passwordHash!(password,salt);
 try{
  await env.DB.batch([
   stmt(env,'INSERT INTO employee_credentials(user_id,username,salt,verifier,revision,changed_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET username=excluded.username,salt=excluded.salt,verifier=excluded.verifier,revision=excluded.revision,changed_at=excluded.changed_at',id,username,salt,verifier,uid(),now()),
   stmt(env,'DELETE FROM employee_sessions WHERE user_id=?',id),
   audit(env,a,null,null,'employee_password_set',{user_id:id})
  ]);
 }catch(err){
  if(String(err).includes('employee_credentials.username'))fail(409,'此帳號已使用，請換一個帳號。');
  throw err;
 }
 return json({ok:true});
}
