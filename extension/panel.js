const $=s=>document.querySelector(s),send=m=>chrome.runtime.sendMessage(m);
let pairs=[];
let room='',generation=0,stamp='',checking=false,request=0;
function wipe(){
 generation++;resetScan();request++;pairs=[];$('#signatures').textContent=$('#dialogues').textContent=$('#review-status').textContent=$('#dialog-filter').value='';$('#kb-query').value=$('#kb-category').value='';$('#kb-query').dispatchEvent(new Event('input'));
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
  if(room){void scan(force);void load('lookup');}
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
  if(r.stale||context.room!==active){switchNow();return;}
  if(r.expired){library=null;drawLibrary();$('#status').textContent='CRM 未授權。請在同一瀏覽器登入員工後台，再按更新。';return;}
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

$('#find').onsubmit=e=>{e.preventDefault();load('search',{query:$('#find input').value});};

$('#refresh').onclick=()=>sync(true);
$('#close').onclick=()=>{if(parent!==window)parent.postMessage('close','https://chat.line.biz');else window.close();};
$('#reload').onclick=()=>{if(!$('main section:last-of-type textarea').value||confirm('重新載入將清除草稿，確定繼續？'))chrome.runtime.reload();};
$('main section:last-of-type textarea').oninput=()=>{$('#copied').textContent='';$('#warning').textContent=/私[人下]|加我|轉帳|匯款|09[\d -]{8,}/.test($('main section:last-of-type textarea').value)?'請核對聯絡及收款資訊，僅使用公司核准的管道。':'';};
$('#copy').onclick=async()=>{if(!$('main section:last-of-type textarea').value)return;try{await navigator.clipboard.writeText($('main section:last-of-type textarea').value);$('#copied').textContent='已複製，請核對收件人後手動發送。';}catch{$('main section:last-of-type textarea').select();$('#copied').textContent='請按 Ctrl+C';}};
window.addEventListener('message',e=>{if(e.source===parent&&e.origin==='https://chat.line.biz'&&e.data==='room-change')switchNow();});

sync();setInterval(()=>{if(!document.hidden)sync();},700);

function redact(value){
 return value.replace(/(?:我叫|我是|姓名[：:]?)\s*[一-龥]{2,4}|[A-Za-z]+(?=您好|你好)|(?:LINE|電話|手機|地址|統編|戶名|信箱)[:：]\s*[^，。\n]+/gi,'〔已遮蔽〕').replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+|[A-Z][12]\d{8}|\d[\d\s-]{5,}\d|[\u4e00-\u9fff]{2,8}(?:先生|小姐|有限公司)|[\u4e00-\u9fff]+(?:路|街|巷)\S*號/gi,'〔已遮蔽〕');
}
let full=false,view='all',running=false,cancelled=false,library=null,rows=new Map(),uploads=new Set(),reading=false,started=false;
function display(next){
 view=next;
 document.body.classList.toggle('full',full);
 $('nav').hidden=!full;
 $('#metrics').hidden=!full||view!=='all';
 $('main').classList.toggle('overview',view==='all');
 for(const s of document.querySelectorAll('main section'))s.hidden=full?view!=='all'&&s.id!==view:['stats','archive'].includes(s.id);
 for(const b of document.querySelectorAll('nav button'))b.classList.toggle('active',b.dataset.view===view);
 $('#expand').textContent=full?'縮小':'放大';
 window.scrollTo(0,0);
}
$('#expand').onclick=()=>{
 full=!full;parent.postMessage(full?'full':'compact','https://chat.line.biz');display('all');
 if(full&&room)refreshLibrary(generation);
};
for(const b of document.querySelectorAll('nav button'))b.onclick=()=>display(b.dataset.view);
function resetScan(){
 rows=new Map();uploads=new Set();running=false;cancelled=false;reading=false;started=false;library=null;
 $('#history').textContent='掃描歷史對話';$('#progress').textContent='';$('#search-library').value='';
 drawLibrary();
}
function drawLibrary(){
 const cases=$('#cases'),totals=$('#totals'),metrics=$('#metrics');
 cases.replaceChildren();totals.replaceChildren();metrics.replaceChildren();
 for(const [title,value] of [['已整理問答',library?.total??'—'],['目前訊息',rows.size],['名單比對',library?library.labels.length+' 筆':'—'],['AI 回覆','關閉']]){
  const card=line(metrics,'div','');line(card,'small',title);line(card,'b',value);
 }
 if(!library){cases.textContent=totals.textContent='請以總管理員登入員工後台後按更新。';return;}
 for(const label of [...library.labels,'署名未確認']){
  const count=library.counts.find(c=>c.speaker===label);
  const item=line(totals,'div','');item.className='row';line(item,'span',label);line(item,'b',(count?.n||0)+' 則 · '+(count?.rooms||0)+' 間');
 }
 for(const c of library.cases){
  if(![c.question,c.answer,c.speaker].join(' ').includes($('#search-library').value.trim()))continue;
  const el=line(cases,'details','');line(el,'summary',c.question);
  line(el,'p',c.answer);line(el,'small',[c.speaker,c.label_time,c.approved?'已審核':'待審核'].join(' · '));
 }
 if(!cases.childElementCount)cases.textContent='沒有符合的問答';
}
$('#search-library').oninput=drawLibrary;
async function refreshLibrary(rev){
 const result=await send({action:'library',room}).catch(()=>null);
 if(rev!==generation)return;
 library=result?.labels?result:null;drawLibrary();
}
const normalize=s=>s.normalize('NFKC').replace(/\s/g,'');
function match(name){
 const matches=library?.labels.filter(s=>normalize(s)===normalize(name))||[];
 return matches.length===1?matches[0]:'署名未確認';
}
function collect(list){
 const merged=new Map();
 for(const r of list)if(r.id)merged.set(r.id,r);
 const first=rows.keys().next().value;
 if(first&&merged.has(first)&&list[0]?.id!==first)rows=new Map([...merged,...rows]);
 else if(running&&first&&!merged.has(first)&&!list.some(r=>rows.has(r.id)))rows=new Map([...merged,...rows]);
 else for(const [id,r] of merged)rows.set(id,r);
}
function organize(){
 const counts=new Map(),entries=[];pairs=[];let questions=[],answered=false,day='';
 for(const r of rows.values()){
  const date=r.time.match(/^\d{4}-\d\d-\d\d/)?.[0];
  if(r.role==='auto'||(day&&date&&day!==date)){questions=[];answered=false;}
  if(date)day=date;
  if(r.role==='auto')continue;
  if(r.role==='customer'){
   if(answered){questions=[];answered=false;}
   if(r.text)questions.push(redact(r.text));
   continue;
  }
  const speaker=match(r.name);
  counts.set(speaker,(counts.get(speaker)||0)+1);
  const entry={id:r.id,speaker,time:r.time};
  if(questions.length&&r.text){
   const query=questions.join('\n'),answer=redact(r.text);
   pairs.push({speaker,time:r.time,query,answer});answered=true;
   if(query.length<=600&&answer.length<=800&&!/密碼|驗證碼|帳號|身分證|https?:|@|\d{6}/i.test(query+answer))Object.assign(entry,{query,answer});
  }
  entries.push(entry);
 }
 $('#signatures').textContent=counts.size?[...counts].map(([n,c])=>n+' · '+c+' 則').join('\n'):'尚無可辨識的客服訊息';
 renderPairs();drawLibrary();return entries;
}
async function save(rev,entries){
 const queue=entries.filter(e=>!uploads.has(e.id+'|'+!!e.query));
 while(queue.length&&rev===generation&&!cancelled){
  const batch=[];let size=0;
  while(queue.length&&batch.length<18&&size+JSON.stringify(queue[0]).length<14000){
   const e=queue.shift();batch.push(e);size+=JSON.stringify(e).length+1;
  }
  if(!batch.length)return false;
  const result=await send({action:'history',room,entries:batch}).catch(()=>null);
  if(rev!==generation||!result?.ok)return false;
  for(const e of batch)uploads.add(e.id+'|'+!!e.query);
 }
 if(rev===generation)await refreshLibrary(rev);
 return true;
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function scan(manual=false){
 if(reading||running||!room)return;
 const rev=generation,active=room;
 reading=true;
 const read=async()=>{const res=await send({action:'scan',room:active});if(!res?.rows)throw Error();return res.rows;};
 try{
  if(!started||manual)await refreshLibrary(rev);
  if(rev!==generation)return;
  const list=await read();
  if(rev!==generation)return;
  const changed=list.some(r=>!rows.has(r.id)||rows.get(r.id).name!==r.name);
  collect(list);
  if(!library){started=true;organize();$('#progress').textContent='僅本機預覽。自動匯入需要總管理員工作階段。';return;}
  if(!list.length){$('#progress').textContent='等待 LINE OA 載入對話…';return;}
  if(started&&!manual&&!changed)return;
  const backfill=manual||!started;
  started=true;running=true;cancelled=false;
  $('#history').textContent='停止掃描';
  let idle=0,steps=0;
  if(backfill){
   organize();
   while(rev===generation&&!cancelled&&idle<3&&steps<150){
    $('#progress').textContent='回溯中 · 已讀 '+rows.size+' 則，完成後會返回原位置';
    const result=await send({action:'older',room:active});
    if(!result?.ok)throw Error();
    steps++;
    await pause(1250);
    if(rev!==generation||cancelled)return;
    const list=await read();
    if(rev!==generation)return;
    const before=rows.size;collect(list);idle=rows.size===before?idle+1:0;
   }
   if(rev!==generation)return;
   await send({action:'restore',room:active});
  }
  if(rev!==generation||cancelled)return;
  const entries=organize();
  $('#progress').textContent='正在比對署名及儲存候選問答…';
  const ok=await save(rev,entries);
  if(rev===generation)$('#progress').textContent=ok?(steps>=150?'本輪達上限':'已掃描可載入內容')+' · '+rows.size+' 則訊息 · '+pairs.length+' 組問答，敏感或過長內容略過':'同步未完成，請重新掃描';
 }catch{if(rev===generation)$('#progress').textContent='讀取中斷，請重新掃描';}
 finally{
  if(rev===generation){
   if(running)await send({action:'restore',room:active}).catch(()=>{});
   if(rev===generation){
    if(cancelled)$('#progress').textContent='已停止掃描';
    running=reading=false;$('#history').textContent='重新掃描歷史';
   }
  }
 }
}
$('#history').onclick=()=>{if(running)cancelled=true;else scan(true);};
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
  const submit=line(d,'button','另存修訂版送審');
  submit.onclick=async()=>{
   if(rev!==generation||!confirm('確認問答已去識別化，提交此筆供總管理員審核？'))return;
   submit.disabled=true;
   const r=await send({action:'case',room,...pair,query:q.value,answer:a.value}).catch(()=>null);
   if(rev!==generation)return;
   $('#review-status').textContent=r?.ok?'已提交，等待審核。':r?.expired?'請先登入員工後台。':r?.error||'未提交，請更新。';
   submit.disabled=!!r?.ok;
  };
 }
}
$('#dialog-filter').oninput=renderPairs;
setInterval(()=>{if(room&&!document.hidden&&!$('#dialogues details[open]'))scan();},3000);
