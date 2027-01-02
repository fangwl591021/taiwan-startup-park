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
 drawer.close();$('#drawer-title').textContent='客戶詳情';
 $('#crm-info').replaceChildren();
 for(const b of $('#crm-list').children)b.setAttribute('aria-pressed','false');
}
$('#drawer-close').onclick=closeClient;
drawer.oncancel=e=>{e.preventDefault();closeClient();};
drawer.onclick=e=>{if(e.target===drawer&&e.clientX<drawer.getBoundingClientRect().left)closeClient();};
function clearClients(){
 if(drawer.open)closeClient();
 clientRev++;detailRev++;clearGroups();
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
$('#crm-service-review').onclick=async()=>{
 releaseClientMedia();
 const ticket=++detailRev,box=$('#crm-info');
 $('#drawer-title').textContent='服務署名與待確認';
 box.textContent='讀取中…';drawer.showModal();box.scrollTop=0;
 const r=await send({action:'serviceReview',room}).catch(()=>null);
 if(ticket!==detailRev||disposed)return;
 if(!r?.items){box.textContent='目前無法取得署名清單。';return;}
 box.replaceChildren();
 line(box,'p','依 OA 名單核對人工回覆。CRM 登入身分另行綁定。');
 for(const [name,items] of [['已核對署名',r.items.filter(v=>v.replies)],['尚無相符回覆',r.items.filter(v=>!v.replies)]]){
  const group=line(box,'details','');group.open=true;
  line(group,'summary',name+'（'+items.length+'）');
  for(const v of items)line(group,'p',v.label+' · '+v.rooms+' 間 · '+v.replies+' 則');
 }
 line(box,'h3','回覆署名待確認');
 line(box,'p',r.unknown.replies+' 則，涉及 '+r.unknown.rooms+' 間聊天室。以下為可連結的個人客戶。');
 for(const v of r.customers)line(box,'p',v.name+' · '+v.replies+' 則');
};
function showServiceHistory(box,items=[]){
 const history=line(box,'details','');
 line(history,'summary','服務接續紀錄（'+items.length+' 段）');
 if(!items.length)line(history,'p','尚無可連結的人工回覆。');
 for(const v of items){
  const at=[v.day||'日期待確認',v.day?(v.from||'時刻待確認'):'',v.from!==v.to?'至 '+v.to:''].filter(Boolean).join(' ');
  line(history,'p',at+' · '+v.speakers.map(s=>s||'署名待確認').join('、')+(v.speakers.length>1?'（先後待確認）':'')+' · '+v.replies+' 則');
 }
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
 line(box,'h2',p.name);line(box,'b',c.outcome||stageName(c.stage));line(box,'small',c.line_uid);
 line(box,'p','首接人（最早可核對歷史） · '+(p.first_service||'待核對'));
 line(box,'p','案件主責人（下一步跟進） · '+(p.assigned||'待認領／指派'));
 line(box,'p','最近服務人 · '+(p.last_service||'待核對'));
 showServiceHistory(box,p.service_history);
 for(const source of p.official_profiles||[]){
  line(box,'h3','LINE OA 官方客戶資料');
  line(box,'p','LINE 指派負責人 · '+(source.owner||'未指派'));
  line(box,'p','官方標籤 · '+(source.tags.join('、')||'無'));
  line(box,'small','來源：LINE OA Manager · '+new Date(source.synced_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}));
  line(box,'h4','官方記事本（'+source.notes.length+'）');
  for(const note of source.notes){
   const card=line(box,'details',''),facts=note.purchase;
   line(card,'summary',[note.written_at,note.author,...facts.services].filter(Boolean).join(' · ')||'記事');
   line(card,'p',[facts.status,...facts.services,facts.months?facts.months+' 個月':''].filter(Boolean).join(' · '));
   for(const v of facts.amounts)line(card,'p',v.label+' · NT$ '+v.amount.toLocaleString('zh-TW')+(v.included?'（已含）':''));
   line(card,'p',note.body).style.whiteSpace='pre-wrap';
  }
 }
 const ownership=line(box,'a','認領、指派與交接紀錄');
 ownership.href='https://taiwan-startup-park-staff.fangwl591021.workers.dev/#crm-ownership='+encodeURIComponent(p.id);
 ownership.target='_blank';ownership.rel='noopener';
 if(p.company_name)line(box,'p',p.company_name);
 showJourney(box,data,c,ticket);
 const labels=line(box,'div','');labels.className='crm-labels';
 for(const t of JSON.parse(c.labels||'[]'))line(labels,'span',t);
 if(data.admin&&!c.fromLead){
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
   closeClient();void loadClients();
  };
 }
 if(!c.fromLead)line(box,'p',c.blocked?'拒絕聯絡':c.allowed?'已記錄行銷同意':'未開放行銷聯絡');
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
 const rev=++clientRev,query=$('#crm-search input').value.trim();
 const count=$('#crm-count'),list=$('#crm-list');
 if(!list.childElementCount)count.textContent='讀取名單中…';
 $('#crm-prev').disabled=$('#crm-next').disabled=true;
 const result=await send({action:'crmList',room,query,entries:page*25}).catch(()=>null);
 if(rev!==clientRev||disposed)return;
 if(!result?.items){
  if(result?.expired||result?.denied){invalidateDirectory();clearOverview();}
  count.textContent=result?.expired?'登入已到期，請重新登入。':result?.error||'名單載入失敗，請更新。';
  $('#crm-prev').disabled=!clientPage;$('#crm-next').disabled=true;return;
 }
 if(!result.items.length&&page)return loadClients(0);
 clientPage=page;
 count.textContent=(query?'符合條件':'已建檔')+' · '+result.total+' 位 LINE 個人客戶';
 $('#crm-page').textContent='第 '+(page+1)+' / '+Math.max(1,Math.ceil(result.total/25))+' 頁';
 $('#crm-prev').disabled=!page;
 $('#crm-next').disabled=(page+1)*25>=result.total;
 const fragment=document.createDocumentFragment();
 for(const c of result.items){
  const b=line(fragment,'button','');b.dataset.uid=c.line_uid;
  b.setAttribute('aria-haspopup','dialog');
  const name=line(b,'b','');name.title=c.name;
  const icon=line(name,'i','');icon.className='face';icon.setAttribute('aria-hidden','true');
  drawAvatar(icon,{name:c.name,avatar:threads.get(c.line_uid)?.avatar||directory.get(c.line_uid)?.avatar});
  line(name,'span',c.name);
  const uid=line(b,'small','…'+c.line_uid.slice(-6));
  if(c.line_incoming)line(uid,'span','來訊 '+c.line_incoming+' 則').className='incoming-count';
  const service=line(b,'span','');
  line(service,'span',c.assigned||'待認領／指派');
  line(service,'small','首接 · '+(c.first_service||'待核對'));
  line(service,'small','最近 · '+(c.last_service||'待核對'));
  service.className='service-roles';
  line(b,'span',c.outcome||'未建案').className='stage';
  const tags=JSON.parse(c.labels||'[]').join('　/　')||'—';
  const labels=line(b,'span','');labels.className='list-tags';labels.title=tags;
  if(tags==='—')labels.textContent='—';
  else for(const tag of JSON.parse(c.labels).slice(0,3))line(labels,'span',tag);
  line(b,'strong','詳情 ›');
  b.onclick=()=>showClient(c);
 }
 list.replaceChildren(fragment);
 list.scrollTop=oldScroll;
 if(!result.items.length)line(list,'p',query?'沒有符合條件的客戶。':'尚無可檢視的個人聊天室客戶。');
}
$('#crm-search').onsubmit=e=>{e.preventDefault();void loadClients(0);};
$('#crm-reset').onclick=()=>{$('#crm-search input').value='';void loadClients(0);};
$('#crm-prev').onclick=()=>loadClients(clientPage-1);
$('#crm-next').onclick=()=>loadClients(clientPage+1);
$('#crm-refresh').onclick=()=>{monitorLoaded=false;void loadClients();};
function updateSync(info){
 const c=info.counts,top=$('#sync-summary');
 $('#sync-all').textContent=info.running?'查看同步進度':'同步全部聊天室';
 $('#crm-sync').textContent=info.running?(info.crmOnly?'停止個人同步':'改為只同步個人'):'只同步個人聊天室';
 const box=$('#sync-metrics');box.hidden=!c;
 if(!c){top.textContent=info.running?'背景同步啟動中':info.note||'可同步 LINE 名單';return;}
 const status=info.running?(c.phase==='contacts'?'名單同步':info.crmOnly?'成交歷程回補':'歷史分析'):({completed:'已完成',partial:'部分完成',stopped:'已停止'}[info.terminal]||'已停止');
 top.textContent=status+' · '+(c.phase==='contacts'?c.processed:c.scanned)+' / '+c.found+' 間';
 const signature=JSON.stringify([status,c,info.unconfirmed]);
 if(box.dataset.state===signature)return;
 box.dataset.state=signature;box.replaceChildren();
 for(const [title,n] of [['已發現',c.found],['新增客戶',c.added],['既有客戶',c.existing],['已讀對話',c.threads],['已讀頭貼',c.avatars],['未完成',c.errors]]){
  const badge=line(box,'div','');line(badge,'small',title);line(badge,'b',String(n??0));
 }
 line(box,'small',status+' · 本輪讀取 '+c.messages+' 則訊息 · 圖片預覽 '+c.previews+' / '+c.images+' 張 · 群組 '+c.groups+' 間不建檔'+(c.errors&&c.unlocated!=null?' · 未開啟 '+c.unlocated+' 間、開啟後未完成 '+(c.errors-c.unlocated)+' 間':'')+' · 官方資料 '+(c.oaProfiles??0)+' 間、記事 '+(c.oaNotes??0)+' 筆、待補 '+(c.oaIncomplete??0)+' 間 · 建檔失敗 '+c.failed+' 位 · 新線索 '+c.signals+' 筆'+(info.unconfirmed?' · 進度尚未回傳':''));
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

const stageName=k=>({contact:'接觸中',onboarding:'導入中',billing:'待收費',won:'成交',lost:'未成交',paused:'暫緩'}[k]||'未建案');
const localDate=value=>{
 const at=typeof value==='number'?value:Date.parse(value);
 return value&&Number.isFinite(at)?new Date(at+28800000).toISOString().slice(0,16).replace('T',' '):'—';
};
const amountText=v=>typeof v==='number'?' · NT$ '+v.toLocaleString('zh-TW'):'';
function showJourney(box,data,c,ticket){
 const a=data.activity;
 if(a){
  line(box,'h3','加入與互動');
  const fields=line(box,'div','');fields.className='journey';
  for(const [label,value] of [['加入好友',localDate(a.joined)],['首次來訊',localDate(a.first_in)],['最近來訊',localDate(a.last_in)],['已核對來訊',a.messages+' 則']]){
   const el=line(fields,'div','');line(el,'small',label);line(el,'b',value);
  }
 }
 line(box,'h3','成交紀錄');
 const sales=(data.cases||[]).filter(v=>v.stage==='won');
 if(!sales.length)line(box,'small','尚無已登錄的成交案件');
 for(const v of sales){
  const sale=line(box,'div','');sale.className='order';
  line(sale,'b',v.title+amountText(v.amount));
  line(sale,'small',[v.won_at?localDate(v.won_at):'成交日期待核對',v.owner,v.payment_status==='paid'?'已收款':v.payment_status==='unpaid'?'待收款':''].filter(Boolean).join(' · '));
 }
 line(box,'h3','企業購買服務');
 if(!data.purchases?.length)line(box,'small','尚無已啟用的合約或訂閱');
 for(const v of data.purchases||[]){
  const order=line(box,'div','');order.className='order';
  line(order,'b',v.name+amountText(v.amount));
  line(order,'small',v.starts_on+' 至 '+v.ends_on+' · '+(v.renewal?'續約':'首期')+' · '+({active:'已啟用',ended:'已終止',paused:'暫停',cancelled:'已取消'}[v.status]||v.status));
 }
 if(!data.canNote)return;
 line(box,'h3','內部跟進紀錄');
 const input=line(box,'textarea','');input.rows=2;input.maxLength=500;input.placeholder='記錄客戶需求、報價或下次跟進安排';
 const add=line(box,'button','加入紀錄');add.disabled=true;
 const state=line(box,'small','只寫入 CRM，不會傳送 LINE 訊息。'),log=line(box,'div','');
 const show=v=>{
  const n=line(log,'div','');n.className='order';
  line(n,'small',localDate(v.created_at)+' · '+v.actor);line(n,'p',v.note);
  return n;
 };
 for(const n of data.notes||[])show(n);
 let key='';
 input.oninput=()=>{key='';add.disabled=!input.value.trim();};
 add.onclick=async()=>{
  if(!input.value.trim()||add.disabled||ticket!==detailRev)return;
  add.disabled=true;input.disabled=true;
  const note=input.value.trim();
  key||=crypto.randomUUID();
  const r=await send({action:'crmFollowup',room,target:c.line_uid,person:data.person.id,query:note,entries:key}).catch(()=>null);
  if(ticket!==detailRev||!drawer.open)return;
  input.disabled=false;
  if(!r?.ok){add.disabled=false;state.textContent=r?.error||'未確認儲存，請重試。';return;}
  log.prepend(show({...r,note}));input.value='';key='';state.textContent='已加入跟進紀錄';
 };
}
const leadFilters={all:'全部',reply:'待核對回覆',silent:'加入未來訊',followup:'待跟進',billing:'待收費',won:'已成交',waiting:'待核對身分'};
let leadPage=0,leadMode='all',leadRev=0,activityVersion='',activityBusy=false,activityAt=0;
function clearLeads(){
 leadRev++;leadPage=0;leadMode='all';
 $('#lead-work').hidden=true;
 for(const id of ['lead-filters','lead-note','lead-rows','lead-page'])$('#'+id).replaceChildren();
}
function notifyActivity(){
 if(!runner&&full&&library)$('#activity-update').hidden=false;
}
async function checkActivity(){
 if(activityBusy||Date.now()-activityAt<15000)return;
 activityBusy=true;activityAt=Date.now();
 try{
  const res=await send({action:'activityStamp',room});
  if(disposed||runner)return;
  if(res?.expired||res?.denied){
   invalidateDirectory();invalidateOverview();resetLineView();library=null;
   threads.clear();directory.clear();renderList();renderThread();return;
  }
  if(!res?.stamp)return;
  if(activityVersion&&activityVersion!==res.stamp)notifyActivity();
  activityVersion=res.stamp;
 }catch{}finally{activityBusy=false;}
}
// The API directory and local scan may both know a room. Only a complete,
// validated C/R identifier can join the two. No sender or display-name joins.
let groupPage=0,groupRev=0,groupQuery='',groupIndex=new Map(),groupReady=false;
function clearGroups(){
 if(drawer.open&&!$('#group-directory').hidden)closeClient();
 groupRev++;groupPage=0;groupQuery='';groupIndex.clear();groupReady=false;
 $('#group-directory').hidden=true;$('#group-refresh').disabled=false;
 $('#group-search').reset();
 $('#group-count').textContent='';$('#group-list').replaceChildren();$('#group-list')._signature='';
 $('#group-pages').hidden=true;
}
function groupRows(){
 const merged=new Map(groupIndex);
 function merge(card){
  if(!isGroup(card.uid))return;
  const previous=merged.get(card.uid);
  const label=card.name&&!card.name.startsWith('LINE 客戶 · ')&&(!previous?.name||!/…|\.\.\./.test(card.name))?card.name:'';
  merged.set(card.uid,{...previous,...card,name:label||previous?.name||'',avatar:card.avatar||previous?.avatar});
 }
 for(const card of directory.values())merge(card);
 for(const card of threads.values())merge(card);
 if(isGroup(room)&&!merged.has(room))merge({uid:room,name:currentProfile.displayName,avatar:currentProfile.avatar});
 return [...merged.values()];
}
function groupName(g){
 return g.name||((g.uid.startsWith('R')?'多人聊天室':'LINE 群組')+' · '+g.uid.slice(-6));
}
function lastGroupActivity(g){
 const local=g.messages?.at(-1)?.time,api=localDate(g.last_event);
 if(!local||api==='—')return local||api;
 if(!/^\d{4}-/.test(local))return api;
 const stamp=local.replace(/ (\d):/,' 0$1:');
 return stamp>api?local:api;
}
function showGroup(g){
 if(!groupReady||!library||!full||view!=='crm'||$('#group-directory').hidden)return;
 releaseClientMedia();
 const state=clientView=Object.assign(newLineView(g.uid),{ticket:++detailRev});
 const box=$('#crm-info');
 $('#drawer-title').textContent='群組詳情';
 box.replaceChildren();drawer.showModal();box.scrollTop=0;
 line(box,'h2',groupName(g));
 line(box,'small','群組 ID · '+g.uid);
 line(box,'p','最近動態 · '+lastGroupActivity(g));
 if(g.last_event)line(box,'small','LINE API 最近事件 · '+localDate(g.last_event));
 const messages=threads.get(g.uid)?.messages||[];
 line(box,'h3','群組對話紀錄'+(messages.length?' · 已載入 '+messages.length+' 則':''));
 if(!messages.length){
  line(box,'small','尚未載入對話。請於 LINE 開啟該群組，或使用「同步全部聊天室」補齊。');
  return;
 }
 const list=line(box,'div','');list.className='crm-thread';
 for(const m of [...messages].reverse()){
  const row=line(list,'article','');row.className='crm-message '+m.role;
  renderIncoming(row,m,g.uid,state);
 }
}
function renderGroups(page=groupPage){
 if(!groupReady||!library||!full||view!=='crm'||$('#group-directory').hidden)return;
 const all=groupRows(),list=$('#group-list');
 const matches=all.filter(g=>[groupName(g),g.uid].some(s=>s.toLowerCase().includes(groupQuery)));
 const pages=Math.max(1,Math.ceil(matches.length/25));
 page=Math.max(0,Math.min(page,pages-1));
 const scroll=page===groupPage?list.scrollTop:0;
 groupPage=page;
 $('#group-count').textContent=groupQuery?'符合 '+matches.length+' / '+all.length+' 個群組':'共 '+all.length+' 個群組';
 $('#group-pages').hidden=pages<=1;
 $('#group-prev').disabled=page===0;$('#group-next').disabled=page+1>=pages;
 $('#group-page').textContent='第 '+(page+1)+' / '+pages+' 頁';
 const current=matches.slice(25*page,25*(page+1));
 const signature=JSON.stringify(current.map(g=>[g.uid,g.name,g.avatar,lastGroupActivity(g),g.messages?.length,g.last_event]));
 if(list._signature===signature&&list.childElementCount&&current.length)return;
 list._signature=signature;
 const focus=list.contains(document.activeElement)?document.activeElement.dataset.uid:'';
 const frag=document.createDocumentFragment();
 for(const g of current){
  const b=line(frag,'button','');b.dataset.uid=g.uid;b.setAttribute('aria-haspopup','dialog');
  const name=line(b,'b','');name.title=groupName(g);
  const icon=line(name,'i','');icon.className='face';icon.setAttribute('aria-hidden','true');
  drawAvatar(icon,{...g,name:name.title});line(name,'span',name.title);
  line(b,'small',g.uid[0]+'…'+g.uid.slice(-6));
  line(b,'span',lastGroupActivity(g));
  line(b,'span',g.messages?.length?g.messages.length+' 則':'待同步').className='group-size';
  line(b,'strong','詳情 ›');
  b.onclick=()=>showGroup(g);
 }
 if(!current.length)line(frag,'p',groupQuery?'沒有符合的群組。':'尚未辨識到群組聊天室。');
 list.replaceChildren(frag);list.scrollTop=scroll;
 if(focus)list.querySelector('[data-uid="'+focus+'"]')?.focus({preventScroll:true});
}
async function loadGroups(){
 if(!library||disposed||runner||view!=='crm'||!full||$('#group-directory').hidden)return;
 const ticket=++groupRev,active=()=>ticket===groupRev&&!disposed&&full&&view==='crm'&&library&&!$('#group-directory').hidden;
 const button=$('#group-refresh'),notice=$('#group-count'),index=new Map();
 button.disabled=true;notice.textContent='讀取群組中…';
 let after='';
 try{
  for(;;){
   const result=await send({action:'groupList',room,query:after});
   if(!active())return;
   if(result?.expired||result?.denied){
    if(drawer.open)closeClient();
    clearGroups();$('#group-directory').hidden=false;
    notice.textContent=result.expired?'登入已到期，請重新登入。':'沒有群組名單存取權限。';
    return;
   }
   if(!Array.isArray(result?.items))throw Error();
   for(const g of result.items)if(isGroup(g.uid))index.set(g.uid,g);
   if(!result.more)break;
   const next=result.items.at(-1)?.uid;
   if(!isGroup(next)||next<=after)throw Error();
   after=next;
  }
  groupIndex=index;groupReady=true;renderGroups();
  // Read only mounted rows. No scroll, navigation, or start of a scan.
  void showVisible().catch(()=>{});
 }catch{
  if(active())notice.textContent='群組名單讀取失敗，請按「更新名單」重試。';
 }finally{if(ticket===groupRev)button.disabled=false;}
}
$('#group-search').onsubmit=e=>{e.preventDefault();groupQuery=$('#group-search input').value.trim().toLowerCase();renderGroups(0);};
$('#group-reset').onclick=()=>{$('#group-search').reset();groupQuery='';renderGroups(0);};
$('#group-prev').onclick=()=>renderGroups(groupPage-1);
$('#group-next').onclick=()=>renderGroups(groupPage+1);
$('#group-refresh').onclick=loadGroups;
function selectDirectory(tab){
 const groups=tab==='groups',intake=tab==='intake';
 if((groups||intake)&&!library)return;
 if(drawer.open)closeClient();
 groupRev++;$('#group-refresh').disabled=false;
 $('#crm-directory').hidden=groups||intake;$('#crm-leads').hidden=!intake;
 $('#group-directory').hidden=!groups;
 $('#crm-sync').hidden=groups||intake;
 for(const id of ['everyone','groups','intake'])$('#crm-'+id).setAttribute('aria-pressed',String(tab===id));
 clearLeads();
 if(intake){$('#crm-leads').append($('#lead-work'));void loadLeads();}
 if(groups)void loadGroups();
}
function showLeads(page){
 $('#crm-tabs').hidden=!library;
 selectDirectory('everyone');
 if(page==='all'){
  $('#ov-leads').append($('#lead-work'));void loadLeads();
 }
}
$('#crm-intake').onclick=()=>selectDirectory('intake');
$('#crm-everyone').onclick=()=>{
 selectDirectory('everyone');
 if(!$('#crm-list').childElementCount)void loadClients(0);
};
$('#crm-groups').onclick=()=>selectDirectory('groups');
$('#lead-prev').onclick=()=>loadLeads(leadMode,leadPage-1);
$('#lead-next').onclick=()=>loadLeads(leadMode,leadPage+1);
$('#lead-refresh').onclick=()=>loadLeads(leadMode,leadPage);
$('#activity-update').onclick=()=>{
 $('#activity-update').hidden=true;monitorLoaded=false;
 if(view==='crm'){selectDirectory('intake');return;}
 if(view!=='all')display('all');else{void loadOverview();void loadLeads();}
};
async function loadLeads(mode='all',page=0){
 if(!full||runner||page<0||!['all','crm'].includes(view))return;
 const rev=++leadRev,notice=$('#lead-note'),root=$('#lead-work');
 root.hidden=false;notice.textContent='正在核對 LINE 動態…';
 const result=await send({action:'leadList',room,query:mode,entries:25*page}).catch(()=>null);
 if(disposed||rev!==leadRev)return;
 if(!result?.counts||!Array.isArray(result.items)){
  if(result?.expired||result?.denied){invalidateDirectory();invalidateOverview();return;}
  notice.textContent=result?.error||'目前無法取得新客動態，請更新。';return;
 }
 if(page&&!result.items.length)return loadLeads(mode,0);
 leadPage=page;leadMode=mode;
 const total=result.counts[mode],filters=$('#lead-filters'),body=$('#lead-rows');
 notice.textContent=total?'':'此分類沒有紀錄';
 filters.replaceChildren();
 for(const [key,label] of Object.entries(leadFilters)){
  const button=line(filters,'button',label+' '+result.counts[key]);
  button.setAttribute('aria-pressed',String(mode===key));
  button.onclick=()=>loadLeads(key);
 }
 const frag=document.createDocumentFragment();
 for(const v of result.items){
  const row=line(frag,'div','');row.className='lead-item';
  const info=line(row,'div','');line(info,'b',v.name||'LINE 新客 · 待核對身分');
  line(info,'small',v.origin||'來源待確認');
  const dates=line(row,'div','');
  line(dates,'span',v.joined?'加入 '+localDate(v.joined).slice(5):'加入時間未提供');
  line(dates,'small',v.messages?'最近來訊 '+localDate(v.last_in).slice(5)+' · '+v.messages+' 則':'尚未來訊');
  const stage=line(row,'div','');
  const waiting=v.last_in&&(!v.last_reply||v.last_reply<v.last_in);
  line(stage,'span',waiting?'待核對回覆':v.stage?stageName(v.stage):v.messages?'已有回覆':'已加入').className=waiting?'lead-wait':'lead-status';
  line(stage,'small',v.owner||v.assigned||'未指派');
  const next=line(row,'div','');
  line(next,'b',v.needs||'需求待確認');
  line(next,'small',[v.followup_at&&localDate(v.followup_at).slice(5),v.next_action||stageName(v.stage)].filter(Boolean).join(' · '));
  if(v.line_uid){
   const open=line(row,'button','詳情');
   open.onclick=()=>showClient({...v,fromLead:true});
  }else line(row,'small','待對應').title='需核對聊天室相同的 LINE 訊息 ID，才可查看個資及對話。';
 }
 body.replaceChildren(frag);
 $('#lead-pages').hidden=total<=25;
 $('#lead-page').textContent=(page+1)+' / '+Math.max(1,Math.ceil(total/25))+' 頁';
 $('#lead-prev').disabled=page===0;$('#lead-next').disabled=(page+1)*25>=total;
}
