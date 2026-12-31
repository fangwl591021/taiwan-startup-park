const $=s=>document.querySelector(s);

const statusText=s=>$('#status').textContent=s;
let actor,sequence=0,expiry,session=0;
function clearResults(){sequence++;$('#results').replaceChildren();$('input').value='';}
function resetDraft(){
 $('textarea').value='';$('select').value='';$('#warning').textContent='';$('#copied').textContent='';
}
function disconnect(message){
 clearTimeout(expiry);actor=null;session++;clearResults();resetDraft();
 $('select').replaceChildren();$('select').hidden=true;$('#tools').hidden=true;
 $('#identity').textContent='尚未連線';statusText(message);
}
function renew(){clearTimeout(expiry);expiry=setTimeout(()=>disconnect('閒置五分鐘，請重新連線。'),300000);}
async function send(action,data){
 const current=session;
 const paths={identity:'/api/me',search:'/api/crm/assistant/search',open:'/api/crm/assistant/open',templates:'/api/templates'};
 const post=action==='search'||action==='open';
 const options={cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(12000)};
 if(post)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'tsp'},body:JSON.stringify(data)});
 const response=await fetch(paths[action],options);
 if(response.type==='opaqueredirect'||response.status===401)throw Error('請先開啟工作台登入，再按重新連線。');
 if(!response.ok)throw Error(response.status===403?'沒有權限或登入身分已變更。':'目前無法讀取，請重新連線。');
 const v=await response.json();
 if(current!==session)throw new DOMException('連線已切換','AbortError');
 renew();
 if(action==='identity')return {id:v.id,operator:v.operator_id,name:v.name,company:v.operator_name};
 if(action==='templates')return v.items.filter(t=>t.kind==='message'&&t.status==='ready');
 return v;
}
function fail(e){
 if(e.name==='AbortError')return;
 disconnect(/[\u4e00-\u9fff]/.test(e.message)?e.message:'暫時無法連線，請重新連線。');
}
async function connect(){
 disconnect('正在連線…');
 try{
  actor=await send('identity');
  if(!actor.id||!actor.operator)throw Error('請使用業者帳號登入。');
  $('#identity').textContent=actor.company+' · '+actor.name;
  $('#tools').hidden=false;statusText('');
  const saved=sessionStorage.getItem('tsp-update');
  sessionStorage.removeItem('tsp-update');
  if(saved){
   const d=JSON.parse(saved);
   if(d.actor===actor.id&&d.operator===actor.operator&&Date.now()<d.until){
    $('textarea').value=d.draft;check();
    statusText(d.target===$('#version span').textContent?'已更新至最新版本。':'版本尚在發布中，請稍後再按更新。');
   }
  }
 }catch(e){sessionStorage.removeItem('tsp-update');fail(e);}
}
$('#update').onclick=async()=>{
 const button=$('#update'),current=session;
 button.disabled=true;statusText('正在檢查版本…');
 try{
  const res=await fetch('/assistant-version.json?ts='+Date.now(),{cache:'no-store',redirect:'manual',signal:AbortSignal.timeout(10000)});
  if(!res.ok)throw Error();
  const {revision}=await res.json();
  if(!/^[a-f0-9]{12}$/.test(revision))throw Error();
  if(current!==session)return;
  if(actor){
   const active=await send('identity');
   if(active.id!==actor.id||active.operator!==actor.operator){endSession();return;}
  }
  if(revision===$('#version span').textContent){
   if(!actor)await connect();
   else statusText('已是最新版本。');
   return;
  }
  if(actor)sessionStorage.setItem('tsp-update',JSON.stringify({target:revision,actor:actor.id,operator:actor.operator,until:Date.now()+60000,draft:$('textarea').value}));
  location.replace('/assistant.html?v='+revision);
 }catch{statusText('未能更新，已保留目前版本。請確認登入及網路後重試。');}
 finally{button.disabled=false;}
};
$('#close').onclick=()=>{window.close();if(!window.closed)location.replace('/');};
$('#connect').onclick=connect;
$('#clear').onclick=()=>{clearResults();statusText('');};
$('#reset').onclick=resetDraft;
$('input').oninput=()=>{sequence++;$('#results').replaceChildren();statusText('');};
$('#lookup').onsubmit=async e=>{
 e.preventDefault();const n=++sequence,q=$('input').value.trim();
 if(q.length<2){statusText('請輸入至少兩個字。');return;}
 $('#results').replaceChildren();statusText('查詢中…');
 try{
  const {items,more}=await send('search',{q,actor:actor.id,operator:actor.operator});
  if(n!==sequence)return;
  statusText(!items.length?'查無可查看的會員，請改用公司名稱或電話。':more?'僅列前 8 筆，請縮小查詢範圍。':'');
  for(const p of items){
   const b=document.createElement('button');
   b.textContent=p.name+' · '+(p.company||'公司待補')+'\n'+(p.tail?'末碼 '+p.tail+' · ':'')+(p.assigned||'尚未指派')+'　開啟 ›';
   b.onclick=async()=>{
    b.disabled=true;
    try{
     const item=await send('open',{id:p.id,actor:actor.id,operator:actor.operator});
     if(n!==sequence)return;
     const opened=window.open('/#assistant='+encodeURIComponent(item.id),'_blank');
     if(!opened){statusText('請允許工作台開啟會員分頁。');return;}
     opened.opener=null;
     statusText('已開啟工作台，請核對會員與案件。');
    }catch(err){fail(err);}finally{b.disabled=false;}
   };
   $('#results').append(b);
  }
 }catch(err){if(n===sequence)fail(err);}
};
$('#load').onclick=async()=>{
 try{
  const active=await send('identity');
  if(active.id!==actor.id||active.operator!==actor.operator){endSession();return;}
  const t=await send('templates');
  $('select').replaceChildren(new Option('選擇回覆範本',''),...t.map(x=>new Option(x.name,x.content)));
  $('select').hidden=false;statusText(t.length?'':'沒有可用的文字範本。');
 }catch(err){fail(err);}
};
$('select').onchange=()=>{
 if(!$('select').value)return;
 if($('textarea').value&&!confirm('要以範本取代目前草稿嗎？'))return;
 $('textarea').value=$('select').value;check();
};
function check(){
 $('#copied').textContent='';
 $('#warning').textContent=/私[人下]|加我|轉帳|匯款|09[\d -]{8,}/.test($('textarea').value)?'請核對聯絡及收款資訊，僅使用公司核准的管道。':'';
}
$('textarea').oninput=check;
$('#copy').onclick=async()=>{
 const draft=$('textarea').value.trim();if(!draft)return;
 try{await navigator.clipboard.writeText(draft);$('#copied').textContent='已複製，尚未傳送。';}
 catch{$('textarea').select();$('#copied').textContent='請按 Ctrl+C 複製。';}
};
function endSession(){sessionStorage.removeItem('tsp-update');disconnect('已登出，請重新登入工作台。');}
if('BroadcastChannel' in window)new BroadcastChannel('tsp-session').onmessage=endSession;
window.addEventListener('pageshow',event=>{if(event.persisted)connect();});
window.addEventListener('pagehide',()=>disconnect(''));
connect();
