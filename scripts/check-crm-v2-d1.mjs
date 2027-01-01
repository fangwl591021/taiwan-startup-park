// Local only. Fresh Miniflare store and synthetic users, no remote Wrangler profile or binding.
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {database,seed} from './database.mjs';
import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import worker from '../dist/worker.js';

const mf=new Miniflare(convertV4MiniflareOptions({
 modules:true,script:'export default {fetch(){return new Response("local")}}',compatibilityDate:'2026-10-04',
 d1Databases:{DB:'fictional'}
}));
const db=database();
try{
 const DB=await mf.getD1Database('DB');
 // Create the real final schema on an empty D1 using SQLite's statement boundaries.
 const schema=db.sqlite.prepare("SELECT name,sql,type FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid").all();
 const p1=readFileSync(new URL('../migrations/0033_crm_authorization.sql',import.meta.url),'utf8');
 const sql=r=>DB.prepare(r.sql);
 await DB.batch(schema.map(sql));
 seed(db);
 const tables=schema.filter(r=>r.type==='table');
 // Production triggers may also create derived rows. Compare restored counts.
 const rows=tables.flatMap(t=>db.sqlite.prepare('SELECT * FROM "' + t.name + '"').all().map(row=>
  DB.prepare('INSERT OR IGNORE INTO "'+t.name+'" VALUES('+Object.keys(row).map(()=>'?').join(',')+')').bind(...Object.values(row))));
 await DB.batch([DB.prepare('PRAGMA defer_foreign_keys=ON'),...rows]);
 const counts=await DB.batch(tables.map(t=>DB.prepare('SELECT count(*) n FROM "'+t.name+'"')));
 for(const [i,t] of tables.entries())assert.equal(counts[i].results[0].n,db.sqlite.prepare('SELECT count(*) n FROM "'+t.name+'"').get().n,t.name);
 const verify=schema.filter(r=>p1.includes('IF NOT EXISTS '+r.name+' ')).map(r=>DB.prepare(r.sql.replace(/^CREATE (UNIQUE )?(TABLE|VIEW|INDEX|TRIGGER) /,'CREATE $1$2 IF NOT EXISTS ')));
 assert.ok(verify.length>=7);
 await DB.batch(verify);
 await DB.prepare("INSERT INTO crm_v2_settings(operator_id,enabled) VALUES('op-a',1)").run();
 await DB.prepare("INSERT INTO crm_audit_settings(operator_id,enabled) VALUES('op-a',1)").run();
 const env={DB,APP_ENV:'local',DEMO_MODE:'on',LINE_SEND_ENABLED:'off',HTTP:()=>assert.fail('outbound')};
 const origin='http://localhost',request=(path,data,cookie='')=>worker.fetch(new Request(origin+'/api/'+path,{method:'POST',headers:{'content-type':'application/json','X-Requested-With':'tsp',origin,cookie},body:JSON.stringify(data)}),env);
 const login=await request('demo/login',{user_id:'owner-a'});
 assert.equal(login.status,200);
 const token=login.headers.get('set-cookie').split(';')[0];
 const add=await request('crm/v2/customers',{request_key:crypto.randomUUID(),name:'虛構接待'},token);
 assert.equal(add.status,200);
 const {id}=await add.json();
 const claim=user=>request('crm/v2/customers/'+id+'/assign',{request_key:crypto.randomUUID(),owner_id:user,version:1,reason:'測試派案'},token);
 const results=await Promise.all(['sales-a1','sales-a2'].map(claim));
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 const row=await DB.prepare('SELECT assigned_id,version FROM crm_people WHERE id=?').bind(id).first();
 assert.equal(row.version,2);
 assert.equal(row.assigned_id,results[0].ok?'sales-a1':'sales-a2');
 assert.equal(await DB.prepare('SELECT count(*) n FROM crm_customer_assignments WHERE person_id=?').bind(id).first('n'),1);
 assert.equal(await DB.prepare("SELECT count(*) n FROM crm_v2_receipts WHERE operation='crm_pool_assigned'").first('n'),1);
 assert.equal((await DB.prepare('PRAGMA foreign_key_check').all()).results.length,0);
 assert.equal(await DB.prepare("SELECT count(*) n FROM crm_audit_events WHERE action='assignment_approved' AND result='success'").first('n'),1);
 await DB.prepare("CREATE TRIGGER probe_audit BEFORE INSERT ON crm_audit_events WHEN NEW.action='pii_reveal' BEGIN SELECT RAISE(ABORT,'test unavailable'); END").run();
 const reveal=await request('crm/v2/customers/'+id+'/reveal',{request_key:crypto.randomUUID(),reason:'回電',version:2},token);
 assert.equal(reveal.status,503);
 assert.equal(await DB.prepare("SELECT count(*) n FROM crm_v2_reveals").first('n'),0);
 assert.equal(await DB.prepare("SELECT count(*) n FROM crm_audit_outbox").first('n'),1);
 console.log('PASS P2 D1 one assignment event, disclosure failure rolled back and queued');
 console.log('PASS Miniflare D1 repeated schema and data counts, competing claims 200 / 409, one owner / receipt, zero FK violations');
}finally{db.close();await mf.dispose();}
