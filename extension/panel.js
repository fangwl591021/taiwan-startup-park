const $=s=>document.querySelector(s);
const origin='https://taiwan-startup-park-staff.fangwl591021.workers.dev';
const statusText=s=>$('#status').textContent=s;
let cursors=[''],thread='',requestId=0;
function clearChat(){
 requestId++;thread='';$('#threads').replaceChildren();$('#messages').replaceChildren();
 $('#subject').textContent='';$('#detail').hidden=true;$('#pager').hidden=true;
}
function note(parent,tag,value){
 const n=document.createElement(tag);n.textContent=value;parent.append(n);return n;
}
async function showChat(id=''){
 clearChat();thread=id;
 const index=requestId;
 const cursor=cursors.at(-1);
 const args={actor:actor.id,operator:actor.operator,cursor,id};
 statusText('讀取對話中…');
 try{
  const data=await send(id?'messages':'chats',args);
  if(index!==requestId)return;
  statusText('');
  if(id){
   $('#detail').hidden=false;$('#subject').textContent=subject;
   const box=$('#messages');
   if(!data.length)note(box,'p','尚無訊息');
   for(const m of data){
    const bubble=note(box,'article','');bubble.className=m.direction==='out'?'out':'in';
    note(bubble,'small',(m.actor_name||(m.direction==='out'?'專員':'客戶'))+' · '+new Date(m.created_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}));
    note(bubble,'div',m.body);
   }
   box.scrollTop=box.scrollHeight;return;
  }
  if(!data.items.length)note($('#threads'),'p','目前沒有可存取的對話');
  for(const c of data.items){
   const button=note($('#threads'),'button',c.business_name);
   note(button,'small',c.owner_name+' · '+(c.preview||'尚無訊息'));
   button.onclick=()=>{subject=c.business_name;showChat(c.id);};
  }
  $('#pager').hidden=cursors.length===1&&!data.next_cursor;
  $('#prev').disabled=cursors.length===1;$('#next').disabled=!data.next_cursor;
  $('#next').onclick=()=>{cursors.push(data.next_cursor);showChat();};
 }catch(err){if(index===requestId)fail(err);}
}
let subject='';
$('#prev').onclick=()=>{if(cursors.length>1)cursors.pop();showChat();};
$('#back').onclick=()=>showChat();
$('#new').onclick=()=>openWorkspace('/#chat-new');
$('#reply').onclick=()=>openWorkspace('/#chat='+encodeURIComponent(thread)+'&cursor='+encodeURIComponent(cursors.at(-1)));
let tabId,actor,sequence=0,expiry;
function clearResults(){sequence++;$('#results').replaceChildren();$('input').value='';}
function resetDraft(){
 $('textarea').value='';$('select').value='';$('#warning').textContent='';$('#copied').textContent='';
}
function disconnect(message){
 attempt++;
 clearChat();subject='';cursors=[''];clearTimeout(expiry);actor=null;tabId=null;clearResults();resetDraft();
 $('select').replaceChildren();$('select').hidden=true;$('#tools').hidden=true;
 $('#identity').textContent='尚未連線';statusText(message);
}
function renew(){clearTimeout(expiry);expiry=setTimeout(()=>disconnect('閒置五分鐘，請按「更新」。'),300000);}
async function send(action,data){
 const id=tabId;
 const answer=await chrome.tabs.sendMessage(id,{action,data},{frameId:0});
 if(id!==tabId||!answer)throw Error();
 if(answer.error)throw Error(answer.error);
 renew();return answer.result;
}
function fail(e){disconnect(/[\u4e00-\u9fff]/.test(e.message)?e.message:'請先登入台灣創業園工作台，重新整理分頁後按「更新」。');}
let hostWindow,attempt=0;
async function windowInfo(){
 if(!hostWindow)hostWindow=await chrome.windows.getCurrent();
 return hostWindow;
}
async function workTabs(){
 const win=await windowInfo();
 const tabs=await chrome.tabs.query({url:origin+'/*'});
 return tabs.filter(t=>{
  if(t.incognito!==win.incognito||!t.url)return false;
  const u=new URL(t.url);
  return u.origin===origin&&['/','/index.html'].includes(u.pathname)&&!u.searchParams.has('workspace');
 }).sort((a,b)=>Number(b.windowId===win.id)-Number(a.windowId===win.id));
}
async function openWorkspace(path,active=true){
 const win=await windowInfo();
 return chrome.tabs.create({windowId:win.id,active,url:origin+path});
}
async function connect(openMissing=false){
 disconnect('正在確認工作台登入狀態…');
 const current=attempt;
 try{
  const tabs=await workTabs();
  if(current!==attempt)return;
  const mode=hostWindow.incognito?'無痕':'一般';
  if(!tabs.length){
   statusText('請在'+mode+'視窗登入工作台，登入後會自動連線。');
   if(openMissing)await openWorkspace('/#chat',false);
   return;
  }
  let authError='';
  for(const t of tabs){
   let res;
   try{res=await chrome.tabs.sendMessage(t.id,{action:'identity'},{frameId:0});}catch{}
   if(current!==attempt)return;
   if(res?.error)authError=res.error;
   if(!res?.result?.id||!res.result.operator)continue;
   tabId=t.id;actor=res.result;break;
  }
  if(!actor){
   statusText(authError?mode+'視窗：'+authError+'登入後會自動連線。':'請按「登入工作台」開啟新版分頁，登入後會自動連線。');
   return;
  }
  renew();
  $('#identity').textContent=actor.company+' · '+actor.name;
  $('#tools').hidden=false;statusText('');
  $('#new').hidden=!['operator_owner','operator_sales'].includes(actor.role);
  $('#chat').hidden=!['operator_owner','operator_sales','operator_service'].includes(actor.role);
  if(!$('#chat').hidden)await showChat();
 }catch(e){if(current===attempt)fail(e);}
}
$('#home').onclick=async()=>{
 try{
  const tabs=await workTabs();
  const found=tabs.find(t=>t.windowId===hostWindow.id);
  if(found){
   try{
    const response=await chrome.tabs.sendMessage(found.id,{action:'identity'},{frameId:0});
    if(response){await chrome.tabs.update(found.id,{active:true});if(!actor)await connect();return;}
   }catch{}
  }
  await openWorkspace('/#chat');
 }catch(e){fail(e);}
};
$('#reload').onclick=()=>{
 if($('textarea').value&&!confirm('重新載入會清除草稿，確定繼續？'))return;
 chrome.runtime.reload();
};
$('#close').onclick=()=>window.close();
$('#connect').onclick=()=>actor&&!$('#chat').hidden?showChat(thread):connect(true);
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
     await openWorkspace('/#assistant='+encodeURIComponent(item.id));
     statusText('已開啟工作台，請核對會員與案件。');
    }catch(err){fail(err);}finally{b.disabled=false;}
   };
   $('#results').append(b);
  }
 }catch(err){if(n===sequence)fail(err);}
};
$('#load').onclick=async()=>{
 try{
  const t=await send('templates',{actor:actor.id,operator:actor.operator});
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
chrome.tabs.onRemoved.addListener(id=>{if(id===tabId)connect();});
chrome.tabs.onUpdated.addListener((id,change)=>{if(id===tabId&&change.status==='loading')disconnect('工作台正在重新載入…');});
chrome.runtime.onMessage.addListener((m,s)=>{
 if(!hostWindow||s.id!==chrome.runtime.id||!s.tab?.url?.startsWith(origin+'/')||s.tab.incognito!==hostWindow.incognito)return;
 if(m.action==='session-end')disconnect('工作台已登出，請重新登入。');
 if(m.action==='workspace-ready'&&!actor)connect();
});
connect(true);
