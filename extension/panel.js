const $=s=>document.querySelector(s),send=m=>chrome.runtime.sendMessage(m);
let person='',pairs=[],scanId=0;
let room='',generation=0,stamp='',checking=false,request=0;
function wipe(){
 generation++;request++;scanId++;person='';pairs=[];$('#signatures').textContent=$('#dialogues').textContent=$('#review-status').textContent=$('#dialog-filter').value='';$('#kb-query').value=$('#kb-category').value='';$('#kb-query').dispatchEvent(new Event('input'));
 $('#find').hidden=true;$('#find').reset();
 $('#customer').replaceChildren();$('#results').replaceChildren();
 $('#status').textContent='';$('main section:last-of-type textarea').value='';$('#copied').textContent='';$('#warning').textContent='';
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
  if(room){void scan();void load('lookup');}
 }catch{wipe();stamp='';$('#status').textContent='請重新整理 LINE OA 或重新載入擴充功能。';}
 finally{checking=false;}
}
async function load(action,extra={}){
 const id=++request,rev=generation,active=room;
 $('#status').textContent='查詢中…';
 $('#results').replaceChildren();
 if(action!=='search'){person='';$('#customer').replaceChildren();$('#find').hidden=true;}
 try{
  const r=await send({action,room:active,...extra});
  if(id!==request||rev!==generation)return;
  const context=await send({action:'context'});
  if(id!==request||rev!==generation)return;
  if(r.stale||context.room!==active){switchNow();return;}
  if(r.expired){$('#status').textContent='CRM 未授權。請點放大登入後台，再按更新。';return;}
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
   const p=r.person;person=p.id;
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
$('#expand').onclick=()=>send({action:'expand',room,person});
$('#find').onsubmit=e=>{e.preventDefault();load('search',{query:$('#find input').value});};

$('#refresh').onclick=()=>sync(true);
$('#close').onclick=()=>{if(parent!==window)parent.postMessage('close','https://chat.line.biz');else window.close();};
$('#reload').onclick=()=>{if(!$('main section:last-of-type textarea').value||confirm('重新載入將清除草稿，確定繼續？'))chrome.runtime.reload();};
$('main section:last-of-type textarea').oninput=()=>{$('#copied').textContent='';$('#warning').textContent=/私[人下]|加我|轉帳|匯款|09[\d -]{8,}/.test($('main section:last-of-type textarea').value)?'請核對聯絡及收款資訊，僅使用公司核准的管道。':'';};
$('#copy').onclick=async()=>{if(!$('main section:last-of-type textarea').value)return;try{await navigator.clipboard.writeText($('main section:last-of-type textarea').value);$('#copied').textContent='已複製，請核對收件人後手動發送。';}catch{$('main section:last-of-type textarea').select();$('#copied').textContent='請按 Ctrl+C';}};
window.addEventListener('message',e=>{if(e.source===parent&&e.origin==='https://chat.line.biz'&&e.data==='room-change')switchNow();});

sync();setInterval(()=>{if(!document.hidden)sync();},700);

function redact(value){
 return value.replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+|[A-Z][12]\d{8}|\d[\d\s-]{5,}\d|[\u4e00-\u9fff]{2,8}(?:先生|小姐|有限公司)|[\u4e00-\u9fff]+(?:路|街|巷)\S*號/gi,'〔已遮蔽〕');
}
let seen='';
async function scan(){
 const rev=generation,id=++scanId;
 const result=await send({action:'scan',room}).catch(()=>null);
 if(id!==scanId||rev!==generation)return;
 const rows=result?.rows||[];
 const current=JSON.stringify([generation,rows]);
 if(current===seen)return;
 seen=current;
 const counts=new Map();pairs=[];let questions=[],last;
 for(const r of rows){
  if(r.role==='customer'){
   if(last){questions=[];last=null;}
   if(r.text)questions.push(redact(r.text));
   continue;
  }
  const speaker=r.name||'署名未確認';
  counts.set(speaker,(counts.get(speaker)||0)+1);
  if(!questions.length||!r.text)continue;
  if(last&&last.speaker===speaker)last.answer+='\n'+redact(r.text);
  else {last={speaker,time:r.time,query:questions.join('\n'),answer:redact(r.text)};pairs.push(last);}
 }
 $('#signatures').textContent=counts.size?[...counts].map(([n,c])=>n+' · '+c+' 則').join('\n'):'尚無可辨識的客服訊息';
 renderPairs();
}
function renderPairs(){
 const box=$('#dialogues');box.replaceChildren();
 for(const pair of pairs.slice().reverse()){
  if(![pair.query,pair.answer,pair.speaker].join(' ').includes($('#dialog-filter').value.trim()))continue;
  const rev=generation;
  const d=line(box,'details','');
  line(d,'summary',pair.query.slice(0,38));
  line(d,'small',pair.speaker+' '+pair.time);
  const q=line(d,'textarea',''),a=line(d,'textarea','');
  q.value=pair.query;a.value=pair.answer;q.rows=3;a.rows=4;
  line(d,'small','請移除姓名、地址及個資，核對問答後再提交。未審核前不列為正式答案。');
  const submit=line(d,'button','已核對，送後台審核');
  submit.onclick=async()=>{
   if(rev!==generation||!confirm('確認問答已去識別化，提交此筆供總管理員審核？'))return;
   submit.disabled=true;
   const r=await send({action:'case',room,...pair,query:q.value,answer:a.value}).catch(()=>null);
   if(rev!==generation)return;
   $('#review-status').textContent=r?.ok?'已提交，等待審核。':r?.expired?'請先放大登入後台。':r?.error||'未提交，請更新。';
   submit.disabled=!!r?.ok;
  };
 }
}
$('#dialog-filter').oninput=renderPairs;
setInterval(()=>{if(room&&!document.hidden&&!$('#dialogues details[open]'))scan();},3000);
