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
$('#new').onclick=()=>chrome.tabs.create({url:origin+'/#chat-new'});
$('#reply').onclick=()=>chrome.tabs.create({url:origin+'/#chat='+encodeURIComponent(thread)+'&cursor='+encodeURIComponent(cursors.at(-1))});
let tabId,actor,sequence=0,expiry;
function clearResults(){sequence++;$('#results').replaceChildren();$('input').value='';}
function resetDraft(){
 $('textarea').value='';$('select').value='';$('#warning').textContent='';$('#copied').textContent='';
}
function disconnect(message){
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
async function connect(){
 disconnect('連線中…');
 try{
  const tabs=(await chrome.tabs.query({url:origin+'/*',currentWindow:true})).filter(t=>new URL(t.url).pathname==='/'&&!new URL(t.url).searchParams.has('workspace'));
  if(!tabs.length)throw Error('請在同一個 Chrome 視窗開啟並登入業者工作台，然後按「更新」。');
  tabId=tabs[0].id;actor=await send('identity');
  $('#identity').textContent=actor.company+' · '+actor.name;
  $('#tools').hidden=false;statusText('');
  $('#new').hidden=!['operator_owner','operator_sales'].includes(actor.role);
  $('#chat').hidden=!['operator_owner','operator_sales','operator_service'].includes(actor.role);
  if(!$('#chat').hidden)await showChat();
 }catch(e){fail(e);}
}
$('#home').onclick=()=>chrome.tabs.create({url:origin+'/#chat'});
$('#reload').onclick=()=>{
 if($('textarea').value&&!confirm('重新載入會清除草稿，確定繼續？'))return;
 chrome.runtime.reload();
};
$('#close').onclick=()=>window.close();
$('#connect').onclick=()=>actor&&!$('#chat').hidden?showChat(thread):connect();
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
     await chrome.tabs.create({url:origin+'/#assistant='+encodeURIComponent(item.id)});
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
chrome.tabs.onRemoved.addListener(id=>{if(id===tabId)disconnect('工作台已關閉。');});
chrome.tabs.onUpdated.addListener((id,change)=>{if(id===tabId&&change.status==='loading')disconnect('工作台已重新載入，請按「更新」。');});
chrome.runtime.onMessage.addListener((m,s)=>{if(m.action==='session-end'&&s.tab?.url?.startsWith(origin+'/'))disconnect('登入狀態已變更，請按「更新」。');});
connect();
