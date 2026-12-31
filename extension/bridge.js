// Isolated content script, accessible only from this extension. No page message relay.
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
 if(sender.id!==chrome.runtime.id||sender.url!==chrome.runtime.getURL('panel.html')||location.pathname!=='/'||window.top!==window)return;
 const routes={identity:'/api/me',search:'/api/crm/assistant/search',open:'/api/crm/assistant/open',templates:'/api/templates'};
 if(!Object.hasOwn(routes,msg.action))return;
 const post=['search','open'].includes(msg.action);
 const options={redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(12000)};
 if(post)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'tsp'},body:JSON.stringify(msg.data)});
 async function request(){
  if(msg.action==='templates'){
   const current=await fetch(routes.identity,options);
   if(!current.ok)throw Error('請回工作台重新登入。');
   const actor=await current.json();
   if(actor.id!==msg.data.actor||actor.operator_id!==msg.data.operator)throw Error('登入身分已變更，請重新連線。');
  }
  return fetch(routes[msg.action],options);
 }
 request().then(async r=>{
  if(r.type==='opaqueredirect'||r.status===401)throw Error('請回工作台重新登入。');
  if(!r.ok)throw Error(r.status===403?'此帳號無權使用這項功能。':'無法讀取，請確認權限或重新查詢。');
  const v=await r.json();
  if(msg.action==='identity')return {name:v.name,company:v.operator_name,id:v.id,operator:v.operator_id};
  if(msg.action==='templates')return v.items.filter(t=>t.kind==='message'&&t.status==='ready').map(t=>({name:t.name,content:t.content}));
  return v;
 }).then(result=>reply({result})).catch(e=>reply({error:e.message.includes('請')||e.message.includes('權限')?e.message:'連線中斷，請重新連線。'}));
 return true;
});

document.addEventListener('tsp-session-end',()=>chrome.runtime.sendMessage({action:'session-end'}).catch(()=>{}));
