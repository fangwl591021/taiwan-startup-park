const $=s=>document.querySelector(s),send=m=>chrome.runtime.sendMessage(m);
let room='',generation=0,stamp='',checking=false,request=0;
function wipe(){
 generation++;request++;$('#kb-clear').click();
 $('#find').hidden=true;$('#find').reset();
 $('#customer').replaceChildren();$('#results').replaceChildren();
 $('#status').textContent='';$('textarea').value='';$('#copied').textContent='';$('#warning').textContent='';
}
function switchNow(){
 wipe();stamp='';room='';$('#uid').textContent='';$('#room').textContent='確認目前對話…';
 sync();
}
function line(el,tag,value){const n=document.createElement(tag);n.textContent=value;el.append(n);return n;}
async function sync(force=false){
 if(checking)return;
 checking=true;
 const initial=generation;
 try{
  const c=await send({action:'context'});
  if(initial!==generation)return;
  if(c.error)throw Error();
  const next=JSON.stringify([c.room,c.name]);
  if(!force&&stamp===next)return;
  const changed=stamp!==next;
  if(changed)wipe();
  stamp=next;room=c.room;
  $('#room').textContent=!room?'請選取台灣創業園對話':room.startsWith('U')?'個人對話':'群組對話';
  $('#uid').textContent=room;
  $('#login').hidden=!!c.name;$('#staff').hidden=!c.name;$('#identity').textContent=c.name;
  if(c.name&&room)void load('lookup');
  else if(!c.name)$('#status').textContent='登入即可查閱 CRM。官網知識庫可直接搜尋。';
 }catch{wipe();stamp='';$('#status').textContent='請重新整理 LINE OA 或重新載入擴充功能。';}
 finally{checking=false;}
}
async function load(action,extra={}){
 const id=++request,rev=generation,active=room;
 $('#status').textContent='查詢中…';
 $('#results').replaceChildren();
 if(action!=='search'){$('#customer').replaceChildren();$('#find').hidden=true;}
 try{
  const r=await send({action,room:active,...extra});
  if(id!==request||rev!==generation)return;
  const context=await send({action:'context'});
  if(id!==request||rev!==generation)return;
  if(r.stale||r.expired||context.room!==active||!context.name){switchNow();return;}
  $('#status').textContent=r.error||'';
  if(r.error)return;
  if(action==='link'||action==='unlink')return load('lookup');
  if(action==='search'){
   if(!r.items.length)$('#status').textContent='無符合會員，請核對名稱或電話。';
   for(const p of r.items){
    const label=[p.name,p.company_name,p.tail?'末碼 '+p.tail:''].filter(Boolean).join(' · ');
    line($('#results'),'button',label+' · 確認對應').onclick=()=>{
     if(room===active&&confirm('將目前'+(room.startsWith('U')?'個人':'群組')+'對話（末六碼 '+room.slice(-6)+'）對應到 '+label+'？只用於本系統查詢。'))load('link',{person:p.id});
    };
   }
   return;
  }
  const box=$('#customer');
  if(r.conflict)$('#status').textContent='手動對應與正式 LINE 資料不一致，已暫停顯示。';
  else if(!r.person){
   $('#status').textContent=r.canLink?'尚未對應。搜尋既有會員，核對後再連結。':'尚未對應或無查看權限，請聯絡總管理員。';
   $('#find').hidden=!r.canLink;
  }else{
   const p=r.person;
   line(box,'h2',p.company_name||p.name);
   line(box,'p',p.name+' · 負責人 '+(p.assigned||'未指派'));
   line(box,'small',JSON.parse(p.tags||'[]').join(' · '));
   line(box,'h3','借址與租約');
   if(!r.contracts.length)line(box,'small','沒有可檢視的租約');
   for(const c of r.contracts)line(box,'p',c.name+' · '+({draft:'草稿',active:'有效',ended:'已終止'}[c.status]||c.status)+'\n'+c.starts_on+' 至 '+c.ends_on);
   line(box,'h3','案件與跟進');
   if(!r.cases.length)line(box,'small','沒有可檢視的案件');
   for(const c of r.cases)line(box,'p',c.title+' · '+c.owner+' · '+({contact:'接觸',onboarding:'導入',billing:'收費',won:'成交',paused:'暫緩',lost:'未成交'}[c.stage]||c.stage)+'\n'+[c.followup_at,c.next_action].filter(Boolean).join(' '));
  }
  if(r.manual)line(box,'button','解除人工對應').onclick=()=>{if(room===active&&confirm('只解除此聊天室的人工對應？'))load('unlink',{person:r.manual});};
 }catch{if(id===request)$('#status').textContent='查詢失敗，請按更新。';}
}
$('#login').onsubmit=async e=>{
 e.preventDefault();const f=e.target,b=f.querySelector('button');b.disabled=true;
 const values=Object.fromEntries(new FormData(f));f.elements.password.value='';
 try{const r=await send({action:'login',...values});if(r.error)$('#status').textContent=r.error;else switchNow();}
 catch{$('#status').textContent='登入失敗，請重新整理。';}finally{b.disabled=false;}
};
$('#find').onsubmit=e=>{e.preventDefault();load('search',{query:$('#find input').value});};
$('#logout').onclick=async()=>{wipe();try{await send({action:'logout'});}finally{switchNow();}};
$('#refresh').onclick=()=>sync(true);
$('#close').onclick=()=>{if(parent!==window)parent.postMessage('close','https://chat.line.biz');else window.close();};
$('#reload').onclick=()=>{if(!$('textarea').value||confirm('重新載入將清除草稿，確定繼續？'))chrome.runtime.reload();};
$('textarea').oninput=()=>{$('#copied').textContent='';$('#warning').textContent=/私[人下]|加我|轉帳|匯款|09[\d -]{8,}/.test($('textarea').value)?'請核對聯絡及收款資訊，僅使用公司核准的管道。':'';};
$('#copy').onclick=async()=>{if(!$('textarea').value)return;try{await navigator.clipboard.writeText($('textarea').value);$('#copied').textContent='已複製，請核對收件人後手動發送。';}catch{$('textarea').select();$('#copied').textContent='請按 Ctrl+C';}};
window.addEventListener('message',e=>{if(e.source===parent&&e.origin==='https://chat.line.biz'&&e.data==='room-change')switchNow();});
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='session'&&changes[chrome.extension.inIncognitoContext?'privateStaff':'regularStaff'])switchNow();});
sync();setInterval(()=>{if(!document.hidden)sync();},700);
