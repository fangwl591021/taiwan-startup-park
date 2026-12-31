// Isolated content script, accessible only from this extension. No page message relay.
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
 if(sender.id!==chrome.runtime.id||sender.url!==chrome.runtime.getURL('panel.html')||!['/','/index.html'].includes(location.pathname)||window.top!==window)return;
 const routes={identity:'/api/me',search:'/api/crm/assistant/search',open:'/api/crm/assistant/open',templates:'/api/templates'};
 if(msg.action==='chats')routes.chats='/api/conversations?paged=1&limit=50&cursor='+encodeURIComponent(msg.data.cursor||'');
 if(msg.action==='messages'&&/^[a-zA-Z0-9_-]{1,100}$/.test(msg.data.id))routes.messages='/api/conversations/'+msg.data.id+'/messages';
 if(!Object.hasOwn(routes,msg.action))return;
 const post=['search','open'].includes(msg.action);
 const options={redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(12000)};
 if(post)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'tsp'},body:JSON.stringify(msg.data)});
 async function request(){
  if(['templates','chats','messages'].includes(msg.action)){
   const current=await fetch(routes.identity,options);
   if(!current.ok)throw Error('請回工作台重新登入。');
   const actor=await current.json();
   if(actor.id!==msg.data.actor||actor.operator_id!==msg.data.operator)throw Error('登入身分已變更，請按「更新」。');
  }
  const result=await fetch(routes[msg.action],options);
  if(['chats','messages'].includes(msg.action)){
   const check=await fetch(routes.identity,options);
   const current=check.ok?await check.json():null;
   if(!current||current.id!==msg.data.actor||current.operator_id!==msg.data.operator)throw Error('登入身分已變更，請按「更新」。');
  }
  return result;
 }
 request().then(async r=>{
  if(r.type==='opaqueredirect'||r.status===401)throw Error('請回工作台重新登入。');
  if(!r.ok)throw Error(r.status===403?'此帳號無權使用這項功能。':'無法讀取，請確認權限或重新查詢。');
  const v=await r.json();
  if(msg.action==='identity')return {name:v.name,company:v.operator_name,id:v.id,operator:v.operator_id,role:v.role};
  if(msg.action==='templates')return v.items.filter(t=>t.kind==='message'&&t.status==='ready').map(t=>({name:t.name,content:t.content}));
  return v;
 }).then(result=>reply({result})).catch(e=>reply({error:e.message.includes('請')||e.message.includes('權限')?e.message:'連線中斷，請按「更新」。'}));
 return true;
});

document.addEventListener('tsp-session-end',()=>chrome.runtime.sendMessage({action:'session-end'}).catch(()=>{}));

if(window.top===window&&['/','/index.html'].includes(location.pathname)&&!new URL(location.href).searchParams.has('workspace')){
 const ready=()=>chrome.runtime.sendMessage({action:'workspace-ready'}).catch(()=>{});
 ready();
 let signedIn=!!document.querySelector('.shell .sidebar');
 new MutationObserver(()=>{
  const next=!!document.querySelector('.shell .sidebar');
  if(next&&!signedIn)ready();
  signedIn=next;
 }).observe(document.body,{childList:true,subtree:true});
}
