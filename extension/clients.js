let clientPage=0,clientRev=0,detailRev=0;
function clearMarketing(){
 statsSeq++;adSeq++;
 for(const id of ['campaign-log','campaign-preview','audience-list','choices','outcome-data','audience-count','campaign-note'])$('#'+id).replaceChildren();
 for(const id of ['campaign-text','campaign-name','audience-key'])$('#'+id).value='';
 $('#save-draft').disabled=true;
}
const drawer=$('#client-drawer');
function closeClient(){
 releaseClientMedia();
 detailRev++;
 drawer.close();
 $('#crm-info').replaceChildren();
 for(const b of $('#crm-list').children)b.setAttribute('aria-pressed','false');
}
$('#drawer-close').onclick=closeClient;
drawer.oncancel=e=>{e.preventDefault();closeClient();};
drawer.onclick=e=>{if(e.target===drawer&&e.clientX<drawer.getBoundingClientRect().left)closeClient();};
function clearClients(){
 if(drawer.open)closeClient();
 clientRev++;detailRev++;
 for(const id of ['crm-list','crm-count','crm-info','crm-page'])$('#'+id).replaceChildren();
}
function showSignals(box,signals=[]){
 if(!signals.length)return;
 line(box,'h3','LINE 客情線索 · 待核對');
 if(signals.some(v=>v.value==='拒絕聯絡'))line(box,'strong','客戶曾表示拒絕聯絡');
 for(const v of signals){
  const name={positive:'正向線索',negative:'成交阻力',risk:'高風險待核對',company:'公司',phone:'電話',need:'需求',area:'地區',region:'營業區域',desired:'借址區域',industry:'業種',timing:'申辦時間',budget:'預算',source_detail:'來源說明',purpose:'借址目的',source:'詢問來源',followup:'跟進'}[v.kind];
  const row=line(box,'p','');line(row,'b',name+'　');line(row,'span',v.value);
  line(row,'small',v.label_time?'對話 · '+v.label_time:'客戶訊息 · 時間未提供');
 }
 line(box,'small','僅供內部核對，不代表成交或同意行銷。');
}
async function showClient(c){
 releaseClientMedia();
 const ticket=++detailRev,box=$('#crm-info');
 for(const b of $('#crm-list').children)b.setAttribute('aria-pressed',String(b.dataset.uid===c.line_uid));
 box.textContent='正在取得客戶資料…';
 drawer.showModal();box.scrollTop=0;
 const data=await send({action:'crmDetail',room,target:c.line_uid}).catch(()=>null);
 if(ticket!==detailRev||disposed)return;
 if(!data?.person){box.textContent=data?.expired?'登入已到期，請重新登入。':'無法取得資料，請更新名單。';return;}
 box.replaceChildren();
 const p=data.person;
 line(box,'h2',p.name);line(box,'b',c.outcome||'未建案');line(box,'small',c.line_uid);
 line(box,'p','負責人 · '+(p.assigned||'未指派'));
 if(p.company_name)line(box,'p',p.company_name);
 const labels=line(box,'div','');labels.className='crm-labels';
 for(const t of JSON.parse(c.labels||'[]'))line(labels,'span',t);
 if(data.admin){
  const edit=line(box,'details','');
  line(edit,'summary','管理人工標籤與聯絡意願');
  const tags=line(edit,'input','');tags.value=JSON.parse(p.tags||'[]').join('、');tags.placeholder='例：潛在客戶、已報價';
  line(edit,'small','以頓號分隔，問卷與對話標籤另行保留。');
  const allow=line(edit,'select','');
  for(const [v,n] of [['','保留目前狀態'],['yes','已有同意紀錄'],['no','停止行銷聯絡']])line(allow,'option',n).value=v;
  const proof=line(edit,'input','');proof.placeholder='同意來源及日期（開放時必填）';proof.maxLength=120;
  const save=line(edit,'button','儲存標籤與意願'),note=line(edit,'small','');
  save.onclick=async()=>{
   const entries={tags:tags.value.split(/[、,，]/).map(x=>x.trim()).filter(Boolean),personId:p.id,version:p.version};
   if(allow.value)Object.assign(entries,{allow:allow.value==='yes',evidence:proof.value.trim()});
   const r=await send({action:'crmClassify',room,target:c.line_uid,entries});
   if(ticket!==detailRev)return;
   if(!r?.ok){note.textContent=r?.error||'儲存失敗';return;}
   void loadClients();
  };
 }
 line(box,'p',c.blocked?'拒絕聯絡':c.allowed?'已記錄行銷同意':'未開放行銷聯絡');
 if(data.admin)showClientThread(box,c.line_uid,ticket);
 showSignals(box,data.signals);
 line(box,'h3','借址與租約');
 if(!data.contracts?.length)line(box,'small','沒有可檢視的租約');
 for(const v of data.contracts||[])line(box,'p',v.name+' · '+v.starts_on+' 至 '+v.ends_on);
 line(box,'h3','案件與跟進');
 if(!data.cases?.length)line(box,'small','沒有可檢視的案件');
 for(const v of data.cases||[])line(box,'p',[v.title,v.owner,v.followup_at,v.next_action].filter(Boolean).join(' · '));
}
function refreshClientFaces(){
 for(const b of $('#crm-list').querySelectorAll('button[data-uid]')){
  const icon=b.querySelector('.face'),uid=b.dataset.uid;
  const thread=threads.get(uid),avatar=thread?.avatar||directory.get(uid)?.avatar;
  if(icon&&avatar&&icon.querySelector('img')?.src!==avatar)drawAvatar(icon,{name:b.querySelector('b').title,avatar});
 }
}
async function loadClients(page=clientPage){
 if(!full||view!=='crm'||runner)return;
 const oldScroll=page===clientPage?$('#crm-list').scrollTop:0;
 clearClients();
 const rev=clientRev,query=$('#crm-search input').value.trim();
 const count=$('#crm-count'),list=$('#crm-list');
 count.textContent='讀取名單中…';
 $('#crm-prev').disabled=$('#crm-next').disabled=true;
 const result=await send({action:'crmList',room,query,entries:page*25}).catch(()=>null);
 if(rev!==clientRev||disposed||drawer.open)return;
 if(!result?.items){count.textContent=result?.expired?'登入已到期，請重新登入。':result?.error||'名單載入失敗，請更新。';return;}
 if(!result.items.length&&page)return loadClients(0);
 clientPage=page;
 count.textContent=(query?'符合條件':'已建檔')+' · '+result.total+' 位 LINE 客戶';
 $('#crm-page').textContent='第 '+(page+1)+' / '+Math.max(1,Math.ceil(result.total/25))+' 頁';
 $('#crm-prev').disabled=!page;
 $('#crm-next').disabled=(page+1)*25>=result.total;
 for(const c of result.items){
  const b=line(list,'button','');b.dataset.uid=c.line_uid;
  b.setAttribute('aria-haspopup','dialog');
  const name=line(b,'b','');name.title=c.name;
  const icon=line(name,'i','');icon.className='face';icon.setAttribute('aria-hidden','true');
  drawAvatar(icon,{name:c.name,avatar:threads.get(c.line_uid)?.avatar||directory.get(c.line_uid)?.avatar});
  line(name,'span',c.name);
  const uid=line(b,'small','…'+c.line_uid.slice(-6));
  if(c.line_incoming)line(uid,'span','來訊 '+c.line_incoming+' 則').className='incoming-count';
  line(b,'span',c.assigned||'未指派');
  line(b,'span',c.outcome||'未建案').className='stage';
  const tags=JSON.parse(c.labels||'[]').join('　/　')||'—';
  const labels=line(b,'span','');labels.className='list-tags';labels.title=tags;
  if(tags==='—')labels.textContent='—';
  else for(const tag of JSON.parse(c.labels).slice(0,3))line(labels,'span',tag);
  line(b,'strong','詳情 ›');
  b.onclick=()=>showClient(c);
 }
 list.scrollTop=oldScroll;
 if(!result.items.length)line(list,'p',query?'沒有符合條件的客戶。':'尚無可檢視的個人聊天室客戶。');
}
$('#crm-search').onsubmit=e=>{e.preventDefault();void loadClients(0);};
$('#crm-reset').onclick=()=>{$('#crm-search input').value='';void loadClients(0);};
$('#crm-prev').onclick=()=>loadClients(clientPage-1);
$('#crm-next').onclick=()=>loadClients(clientPage+1);
$('#crm-refresh').onclick=()=>loadClients();
function updateSync(info){
 const c=info.counts,top=$('#sync-summary');
 $('#sync-all').textContent=info.running?'查看同步進度':'同步全部聊天室';
 $('#crm-sync').textContent=info.running?(info.crmOnly?'停止個人同步':'改為只同步個人'):'只同步個人聊天室';
 const box=$('#sync-metrics');box.hidden=!c;
 if(!c){top.textContent=info.running?'背景同步啟動中':info.note||'可同步 LINE 名單';return;}
 const status=info.running?(c.phase==='contacts'?'名單同步':'歷史分析'):({completed:'已完成',partial:'部分完成',stopped:'已停止'}[info.terminal]||'已停止');
 top.textContent=status+' · '+(c.phase==='contacts'?c.processed:c.scanned)+' / '+c.found+' 間';
 const signature=JSON.stringify([status,c,info.unconfirmed]);
 if(box.dataset.state===signature)return;
 box.dataset.state=signature;box.replaceChildren();
 for(const [title,n] of [['已發現',c.found],['新增客戶',c.added],['既有客戶',c.existing],['已讀對話',c.threads],['已讀頭貼',c.avatars],['未完成',c.errors]]){
  const badge=line(box,'div','');line(badge,'small',title);line(badge,'b',String(n??0));
 }
 line(box,'small',status+' · 本輪讀取 '+c.messages+' 則訊息 · 圖片預覽 '+c.previews+' / '+c.images+' 張 · 群組 '+c.groups+' 間不建檔 · 建檔失敗 '+c.failed+' 位 · 新線索 '+c.signals+' 筆'+(info.unconfirmed?' · 進度尚未回傳':''));
}
async function startSync(only){
 const main=$('#sync-all'),button=$('#crm-sync'),status=$('#sync-summary');
 if(main.disabled||button.disabled||runner)return;
 main.disabled=button.disabled=true;syncInitialized=true;
 try{
  status.textContent='正在確認同步狀態…';
  // A newly expanded panel can still be resolving the LINE tab context.
  for(let attempt=0;attempt<2&&!disposed;attempt++){
   const rev=generation;
   await refreshLibrary(rev);
   if(rev===generation)break;
  }
  if(disposed||runner)return;
  if(!library){status.textContent='請以總管理員登入後再試';tell(status.textContent);return;}
  const state=await send({action:'status',room});
  if(state?.running){
   remoteRunning=true;remoteCRM=!!state.crmOnly;
   if(!only){
    if(!full){full=true;parent.postMessage('full','https://chat.line.biz');}
    display('crm');updateSync(state);tell(state.note||'同步中');return;
   }
   if(remoteCRM){await toggleBatch();await reportStatus();return;}
   const stopped=await send({action:'stop',room}).catch(()=>null);
   if(!stopped||stopped.error||stopped.running){status.textContent='無法切換同步模式';return;}
   remoteRunning=false;
  }
  status.textContent='啟動中…';
  await reportStatus('start',true,only);
  if(startError)status.textContent=startError;
 }catch{status.textContent='未能連線，請再試一次';}
 finally{main.disabled=button.disabled=false;}
}
$('#sync-all').onclick=()=>startSync(false);
$('#crm-sync').onclick=()=>startSync(true);

let statsSeq=0,adSeq=0;
async function showOutcomes(){
 const seq=++statsSeq,box=$('#outcome-data');
 box.textContent='分析中…';
 const r=await send({action:'insights',room}).catch(()=>null);
 if(seq!==statsSeq||!library||disposed)return;
 if(!r?.summary){box.textContent=r?.error||'無法載入分析';return;}
 box.replaceChildren();
 const cards=line(box,'div','');cards.className='stage-grid';
 const counts=new Map(r.summary.map(v=>[v.stage,v.n]));
 for(const stage of ['成交','未成交','洽談中','未建案']){
  const card=line(cards,'div','');
  line(card,'small',stage);
  const total=line(card,'b',String(counts.get(stage)||0));line(total,'span','位');
 }
 const grid=line(box,'div','');grid.className='factor-grid';
 for(const stage of ['成交','未成交']){
  const col=line(grid,'div','');line(col,'h3',stage+'因素分析');
  const factors=r.factors.filter(v=>v.stage===stage);
  if(!factors.length)line(col,'p',counts.get(stage)?'尚未從對話辨識出相關因素。':'尚無'+stage+'案件，建案並更新進度後即可統計。').className='empty-note';
  for(const v of factors){
   const row=line(col,'div','');row.className='factor-row';
   line(row,'span',v.value);line(row,'b',v.n+' 位');
  }
 }
 const risk=line(box,'div','');risk.className='risk-panel';
 const title=line(risk,'h3','高風險對話');line(title,'span',r.risks.length+' 筆待核對');
 line(risk,'small','每位客戶的同類警示合併列出，最多顯示 100 筆。請核對原對話後再判斷。');
 if(!r.risks.length)line(risk,'p','已同步的對話中，尚無風險標記。').className='empty-note';
 for(const v of r.risks){
  const row=line(risk,'div','');row.className='factor-row';
  const desc=line(row,'div','');line(desc,'b',v.value);line(desc,'small',[v.name,v.label_time].filter(Boolean).join(' · '));
  const b=line(row,'button','查看 CRM ›');
  b.onclick=()=>{$('#crm-search input').value=v.line_uid;display('crm');};
 }
}
$('#reload-outcomes').onclick=showOutcomes;
async function openCampaign(){
 const seq=++adSeq,origin=room,selected=new Set();
 const valid=()=>seq===adSeq&&library&&full&&view==='campaign'&&origin===room&&!disposed;
 const call=(action,entries,query)=>send({action,room:origin,entries,query}).catch(()=>null);
 const log=$('#campaign-log'),note=$('#campaign-note'),list=$('#audience-list'),choices=$('#choices'),draft=$('#save-draft');
 let page=0,request=0;
 const reset=()=>{
  request++;selected.clear();list.replaceChildren();draft.disabled=true;
  $('#aud-prev').disabled=$('#aud-next').disabled=$('#pick-page').disabled=true;
  $('#aud-page').textContent='';$('#audience-count').textContent='請預覽受眾';
 };
 reset();choices.replaceChildren();log.replaceChildren();note.textContent='';
 $('#delivery').textContent='正在確認推播狀態…';
 $('#campaign-text').oninput=()=>$('#campaign-preview').textContent=$('#campaign-text').value;
 async function refresh(){
  const r=await call('campaigns');
  if(!valid())return;
  log.replaceChildren();
  $('#delivery').textContent=!r?.items?'無法讀取草稿':r.enabled?'須核對名單並人工確認發送':'LINE 外送關閉 · 可預覽、儲存及審核草稿';
  for(const c of r?.items||[]){
   const row=line(log,'article','');
   const status={draft:'待審核',approved:'已審核',sending:'處理中',accepted:'LINE 已受理',failed:'發送失敗',unknown:'結果待查'};
   line(row,'b',c.title+' · '+c.n+' 位 · '+status[c.state]);
   line(row,'p',c.body);
   if(!['draft','approved'].includes(c.state))continue;
   const review=line(row,'button','核對收件人'),detail=line(row,'div','');
   review.onclick=async()=>{
    review.disabled=true;
    const res=await call('campaignReview',{id:c.id});
    if(!valid())return;
    if(!res?.items){detail.textContent=res?.error||'無法核對';return;}
    for(const v of res.items)line(detail,'small',v.name+' · …'+v.line_uid.slice(-6));
    const approve=c.state==='draft';
    const action=line(detail,'button',approve?'確認審核草稿':'確認發送給 '+c.n+' 位');
    action.disabled=!approve&&!r.enabled;
    action.onclick=async()=>{
     if(!valid()||!confirm(approve?'已核對名單與內容，確認審核？':'即將發出「'+c.title+'」給 '+c.n+' 位客戶，確定發送？'))return;
     action.disabled=true;
     const out=await call(approve?'campaignApprove':'campaignSend',{id:c.id,confirm:c.id});
     if(!valid())return;
     note.textContent=out?.ok?(approve?'已審核':status[out.state]):out?.error||'無法確認結果，請重新核對';
     void refresh();
    };
   };
  }
 }
 async function preview(p=0){
  const ticket=++request,tags=[...choices.querySelectorAll(':checked')].map(n=>n.value);
  const r=await call('audience',{mode:$('#logic').value,tags,offset:p*50},$('#audience-key').value.trim());
  if(!valid()||ticket!==request)return;
  if(!r?.items){reset();$('#audience-count').textContent=r?.error||'篩選失敗';return;}
  page=p;
  if(!choices.children.length)for(const v of r.options){
   const l=line(choices,'label',''),cb=line(l,'input','');cb.type='checkbox';cb.value=v.tag;line(l,'span',v.tag);
  }
  const count=()=>{
   $('#audience-count').textContent='符合 '+r.total+' 位 · 可聯絡 '+r.eligible+' 位 · 已選 '+selected.size+' / 200';
   draft.disabled=!selected.size;
  };
  list.replaceChildren();
  for(const c of r.items){
   const l=line(list,'label',''),cb=line(l,'input','');cb.type='checkbox';cb.disabled=!!c.blocked||!c.allowed;
   if(cb.disabled)selected.delete(c.line_uid);
   cb.checked=selected.has(c.line_uid);
   cb.onchange=()=>{
    if(!cb.checked)selected.delete(c.line_uid);
    else if(selected.size<200)selected.add(c.line_uid);
    else cb.checked=false;
    count();
   };
   line(l,'span',c.name+' · …'+c.line_uid.slice(-6)+(c.blocked?' · 拒絕聯絡':!c.allowed?' · 無同意紀錄':''));
  }
  count();$('#aud-prev').disabled=!page;$('#aud-next').disabled=(page+1)*50>=r.total;
  $('#aud-page').textContent='第 '+(page+1)+' 頁';$('#pick-page').disabled=!r.eligible;
 }
 $('#pick-page').onclick=()=>{for(const n of list.querySelectorAll('input:enabled:not(:checked)'))n.click();};
 choices.onchange=$('#logic').onchange=$('#audience-key').oninput=reset;
 $('#preview').onclick=()=>{reset();void preview();};
 $('#aud-prev').onclick=()=>preview(page-1);$('#aud-next').onclick=()=>preview(page+1);
 draft.onclick=async()=>{
  if(!valid())return;
  draft.disabled=true;
  const r=await call('campaignSave',{title:$('#campaign-name').value.trim(),message:$('#campaign-text').value.trim(),recipients:[...selected]});
  if(!valid())return;
  if(!r?.ok){note.textContent=r?.error||'無法儲存';draft.disabled=!selected.size;return;}
  note.textContent='已儲存草稿，尚未發送。';reset();void refresh();
 };
 void refresh();void preview();
}
