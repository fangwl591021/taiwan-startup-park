// Private stdin only. The key is scoped to the Singapore endpoint and this one Worker.
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {validateIntegration} from './aliyun-validation.mjs';
const worker='taiwan-startup-park',operator='tsp-primary-operator';
const bind=process.argv[2]==='--bind-production',check=process.argv[2]==='--check-target';
let step='input';
function wrangler(args,payload){
 const r=spawnSync(process.execPath,['node_modules/wrangler/bin/wrangler.js',...args],{
  input:payload,encoding:'utf8',windowsHide:true,timeout:60000,env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_LOG:payload?'error':undefined,WRANGLER_LOG_SANITIZE:'true'}});
 if(r.status!==0)throw Error();
 if(!payload)return JSON.parse(r.stdout);
}
function bindings(){
 return wrangler(['secret','list','--name',worker,'--format','json']).filter(b=>b.type==='secret_text').map(b=>b.name);
}
try{
 if(![undefined,'--bind-production','--check-target'].includes(process.argv[2])||(!check&&process.stdin.isTTY))throw Error();
 const key=check?'':readFileSync(0,'utf8').trim();
 if(!check&&!/^sk-[a-z0-9_-]{16,240}$/i.test(key))throw Error();
 const fields=['DASHSCOPE_API_KEY','QWEN_OPERATOR_ID'];
 const preflight=()=>{
  step='verify target and existing secrets';
  const originals=bindings();
  if(!originals.includes('LINE_CREDENTIALS_KEY')||fields.some(n=>originals.includes(n)))throw Error();
  const result=wrangler(['d1','execute','taiwan-startup-park-prod','--remote','--json','--command',
   "SELECT COUNT(*) AS n FROM operators WHERE id='tsp-primary-operator' AND name='台灣創業園'"]);
  if(result[0]?.results?.[0]?.n!==1)throw Error();
 };
 if(bind||check)preflight();
 if(check){console.log('ALIYUN_TARGET_VERIFIED '+worker);process.exit(0);}
 step='model checks';
 const verified=await validateIntegration(key);
 console.log('ALIYUN_VALIDATED '+JSON.stringify(verified));
 if(bind){
  preflight();
  step='bind and check secrets';
  wrangler(['secret','bulk','--name',worker],JSON.stringify({DASHSCOPE_API_KEY:key,QWEN_OPERATOR_ID:operator}));
  const updated=bindings();
  if(![...fields,'LINE_CREDENTIALS_KEY'].every(n=>updated.includes(n)))throw Error();
  console.log('ALIYUN_BOUND '+worker);
 }
}catch{
 console.error('Stopped at '+step+'. Check status before retrying. No model calls are automatically retried.');
 process.exitCode=1;
}
