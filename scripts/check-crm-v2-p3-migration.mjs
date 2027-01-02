import {DatabaseSync,backup} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

// Source is the immediately preceding phase's isolated fictional D1 backup.
const source=new DatabaseSync('../p2/reports/p2-d1.sqlite',{readOnly:true});
const copy='reports/p3-migration-verify-'+Date.now()+'.sqlite';
await backup(source,copy);source.close();
const db=new DatabaseSync(copy);
db.exec('PRAGMA foreign_keys=ON');
function summary(conn){
 const names=conn.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
 return Object.fromEntries(names.map(({name})=>{
  const rows=conn.prepare('SELECT * FROM "'+name+'"').all();
  const content=rows.map(x=>JSON.stringify(x)).sort().join('\n');
  return [name,{count:rows.length,hash:createHash('sha256').update(content).digest('hex')}];
 }));
}
function validate(conn){assert.deepEqual(conn.prepare('PRAGMA foreign_key_check').all(),[]);assert.equal(conn.prepare('PRAGMA integrity_check').get().integrity_check,'ok');}
const before=summary(db),migration=readFileSync(new URL('../migrations/0035_crm_shared_inbox.sql',import.meta.url),'utf8');
db.exec(migration);const first=summary(db);db.exec(migration);assert.deepEqual(summary(db),first);
for(const name of Object.keys(before))assert.deepEqual(first[name],before[name],name);
validate(db);const recovery=copy+'.recovery';await backup(db,recovery);db.close();
const restored=new DatabaseSync(recovery,{readOnly:true});validate(restored);assert.deepEqual(summary(restored),first);restored.close();
console.log('PASS preserved',Object.keys(before).length,'prior tables; added',Object.keys(first).length-Object.keys(before).length,'tables; reapply and independent backup recovery verified');
