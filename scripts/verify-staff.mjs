import assert from 'node:assert/strict';
const origin='https://taiwan-startup-park-staff.fangwl591021.workers.dev';
async function read(path,status,post=false){
 const r=await fetch(origin+path,{redirect:'manual',signal:AbortSignal.timeout(12000),...(post?{method:'POST',headers:{origin,'Content-Type':'application/json','X-Requested-With':'tsp'},body:'{}'}:{})});
 assert.equal(r.status,status,path+' HTTP '+r.status);
 return r;
}
async function check(){
 assert.match(await (await read('/',200)).text(),/台灣創業園/);
 assert.match(await (await read('/app.js',200)).text(),/employee-login/);
 assert.equal((await (await read('/api/bootstrap',200)).json()).auth,'employee');
 await read('/api/auth/employee',400,true);
 for(const path of ['/api/me','/api/tenants','/api/staff','/api/crm/people','/api/conversations','/api/dashboard','/api/platform/overview','/api/review'])await read(path,401);
 await read('/api/demo/users',404);await read('/api/line/webhook/menu-upload/page',404);
 await read('/api/auth/access',404,true);
 console.log('EMPLOYEE_ENTRY_VERIFIED');
}
for(let i=0;i<6;i++){
 try{await check();break;}catch(error){if(i===5)throw error;await new Promise(resolve=>setTimeout(resolve,5000));}
}
