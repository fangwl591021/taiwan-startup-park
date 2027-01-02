import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
await mkdir('dist/public', {recursive:true});
await cp('public', 'dist/public', {recursive:true});
await cp('dist/web/app.js', 'dist/public/app.js');
await cp('dist/web/line-workspace.js', 'dist/public/line-workspace.js');
await cp('dist/web/monitor-console.js', 'dist/public/monitor-console.js');
console.log('Built Worker and responsive dashboard. No deployment performed.');

await cp('dist/web/platform-workspaces.js','dist/public/platform-workspaces.js');
await cp('dist/web/workbench.js','dist/public/workbench.js');
for(const name of ['survey','intake','insights','governance','audit-center','shared-inbox','renewal-center','security-center','management-center'])await cp('dist/web/'+name+'.js','dist/public/'+name+'.js');

// Refresh the entire dashboard module graph together when a release changes.
const modules=['app','line-workspace','monitor-console','platform-workspaces','workbench','intake','insights','governance','audit-center','shared-inbox','renewal-center','security-center','management-center'];
const hash=createHash('sha256');
for(const file of ['app.css','shared-inbox.css',...modules.map(name=>name+'.js')])hash.update(await readFile('dist/public/'+file));
for(const name of ['daily.js','daily.css'])hash.update(await readFile('extension/'+name));
const version=hash.digest('hex').slice(0,16);
for(const name of ['index.html',...modules.map(name=>name+'.js')]){
 const file='dist/public/'+name;
 const source=await readFile(file,'utf8');
 const updated=name==='index.html'?source.replace(/\/(?:app|daily)\.(?:css|js)"/g,path=>path.slice(0,-1)+'?v='+version+'"')
  :source.replace(/(from ['"]\.\/[\w-]+\.js)(['"])/g,'$1?v='+version+'$2');
 await writeFile(file,updated);
}
// Publish a consistent browser assistant release. A new page request picks up all three files.
const assistantFiles=['assistant.html','assistant.css','assistant.js'];
const digest=createHash('sha256');
for(const name of assistantFiles)digest.update(await readFile('public/'+name));
const revision=digest.digest('hex').slice(0,12);
const assistant=(await readFile('public/assistant.html','utf8')).replace('__BUILD__',revision)
 .replace('/assistant.js','/assistant.js?v='+revision).replace('/assistant.css','/assistant.css?v='+revision);
await writeFile('dist/public/assistant.html',assistant);
await writeFile('dist/public/assistant-version.json',JSON.stringify({revision}));

for(const file of ['daily.js','daily.css','chat-demo.html','chat-demo.js','panel.css'])await cp('extension/'+file,'dist/public/'+file);
await import('./package-assistant.mjs');
