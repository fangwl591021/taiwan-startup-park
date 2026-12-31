const $=s=>document.querySelector(s);
const origin='https://taiwan-startup-park.fangwl591021.workers.dev';
const statusText=s=>$('#status').textContent=s;
let tabId,actor,sequence=0,expiry;
function clearResults(){sequence++;$('#results').replaceChildren();$('input').value='';}
function resetDraft(){
 $('textarea').value='';$('select').value='';$('#warning').textContent='';$('#copied').textContent='';
}
function disconnect(message){
 clearTimeout(expiry);actor=null;tabId=null;clearResults();resetDraft();
 $('select').replaceChildren();$('select').hidden=true;$('#tools').hidden=true;
 $('#identity').textContent='尚未連線';statusText(message);
}
function renew(){clearTimeout(expiry);expiry=setTimeout(()=>disconnect('閒置五分鐘，請重新連線。'),300000);}
async function send(action,data){
 const id=tabId;
 const answer=await chrome.tabs.sendMessage(id,{action,data},{frameId:0});
 if(id!==tabId||!answer)throw Error();
 if(answer.error)throw Error(answer.error);
 renew();return answer.result;
}
function fail(e){disconnect(/[\u4e00-\u9fff]/.test(e.message)?e.message:'請先登入台灣創業園工作台，重新整理分頁後再連線。');}
async function connect(){
 disconnect('連線中…');
 try{
  const tabs=(await chrome.tabs.query({url:origin+'/*',currentWindow:true})).filter(t=>new URL(t.url).pathname==='/'&&!new URL(t.url).searchParams.has('workspace'));
  if(!tabs.length)throw Error('請在同一個 Chrome 視窗開啟並登入業者工作台，然後按「重新連線」。');
  tabId=tabs[0].id;actor=await send('identity');
  $('#identity').textContent=actor.company+' · '+actor.name;
  $('#tools').hidden=false;statusText('');
 }catch(e){fail(e);}
}
$('#home').onclick=()=>chrome.tabs.create({url:origin+'/'});
$('#close').onclick=()=>window.close();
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
chrome.tabs.onUpdated.addListener((id,change)=>{if(id===tabId&&change.status==='loading')disconnect('工作台已重新載入，請重新連線。');});
chrome.runtime.onMessage.addListener((m,s)=>{if(m.action==='session-end'&&s.tab?.url?.startsWith(origin+'/'))disconnect('登入狀態已變更，請重新連線。');});
connect();
