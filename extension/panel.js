const $=s=>document.querySelector(s);
let disposed=false,syncTimer,scanTimer;
const delays=new Map();
function shutdown(close=true){
 if(disposed)return;
 disposed=true;stopBatch=cancelled=true;
 generation++;request++;room='';
 clearTimeout(hintTimer);clearTimeout(analysisTimer);hintRev++;analysisRev++;
 clearInterval(syncTimer);clearInterval(scanTimer);
 for(const [timer,finish] of delays){clearTimeout(timer);finish();}
 delays.clear();
 window.removeEventListener('message',onRoom);
 if(close&&parent!==window)parent.postMessage('close','https://chat.line.biz');
}
function live(){
 if(disposed)return false;
 try{if(chrome.runtime?.id)return true;}catch{}
 shutdown();return false;
}
async function send(message){
 if(!live())return {stale:true};
 try{
  const result=await chrome.runtime.sendMessage(message);
  return live()?result:{stale:true};
 }catch(error){
  if(!live()||/extension context invalidated/i.test(String(error))){
   shutdown();return {stale:true};
  }
  if(/message port closed|receiving end does not exist|message channel closed/i.test(String(error)))return {error:'擴充程式連線中斷，請重新整理 LINE OA。'};
  throw error;
 }
}
window.addEventListener('unhandledrejection',event=>{
 if(/extension context invalidated/i.test(String(event.reason))){event.preventDefault();shutdown();}
});
let pairs=[];
let batch=false,stopBatch=false,syncInitialized=false,selected='',filter='all',note='',directory=new Map(),threads=new Map(),visited=new Set(),errors=new Set(),loadingList=false;
const tell=value=>{note=value;$('#crm-progress').textContent=value;if(runner)void send({action:'report',note:value}).catch(()=>{});$('#batch-progress').textContent=value;$('#batch-note').textContent=value;};
const rooms=async(mode='read',offset=0)=>{
 const result=await send({action:'rooms',room,mode,offset});
 if(!result?.items)throw Error('清單無法讀取');
 if(mode==='read')for(const entry of result.items){
  const old=directory.get(entry.key);
  if(!old)directory.set(entry.key,entry);
  else {
   if(entry.uid)old.uid=entry.uid;
   old.offset=entry.offset;old.direct=entry.direct;
   old.updated=entry.updated;
   if(entry.avatar)old.avatar=entry.avatar;
   if(entry.name)old.name=entry.name;
  }
 }
 return result;
};
function prioritize(chunk,coverage){
 const counts=new Map((coverage||[]).map(g=>[g.category,g.n]));
 const score=e=>Math.min(5,...(e.topics||[]).map(t=>counts.get(t)??5));
 return chunk.sort((a,b)=>score(a)-score(b)||(b.updated||0)-(a.updated||0));
}
async function listCard(d){
 // Keep the same row alias before and after LINE exposes its verified UID.
 return {key:d.key===d.uid?d.uid:await mediaHash(d.key),uid:d.uid,name:d.name,avatar:d.avatar};
}
const rowAliases=new Map();
function resolveCard(d){
 if(!d.key||d.key===d.uid)return d;
 if(d.uid){
  const prior=rowAliases.get(d.key);
  if(prior===null)return d;
  if(prior&&prior!==d.uid){rowAliases.set(d.key,null);return d;}
  rowAliases.set(d.key,d.uid);
  const old=directory.get(d.key);
  directory.delete(d.key);
  if(selected===d.key)selected=d.uid;
  return {...d,avatar:d.avatar||old?.avatar,name:d.name||old?.name,localKey:d.localKey||old?.localKey};
 }
 const uid=rowAliases.get(d.key);
 return uid?{...d,uid}:d;
}
function addCard(d){
 if(!d.uid&&rowAliases.has(d.key)&&rowAliases.get(d.key)===null)return;
 d=resolveCard(d);
 const id=d.uid||d.key;
 if(!id)return;
 const t=threads.get(id);
 if(t){
  if(d.name&&(!t.name||t.name.startsWith('LINE 客戶')))t.name=d.name;
  if(d.avatar&&(d.localKey||!t.avatar))t.avatar=d.avatar;
 }else{
  const old=directory.get(id);
  directory.set(id,{...d,name:d.name||old?.name,avatar:d.avatar||old?.avatar,localKey:d.localKey||old?.localKey});
 }
}
const isGroup=uid=>typeof uid==='string'&&/^[CR][a-f0-9]{32}$/.test(uid);
const roomKind=uid=>isGroup(uid)?'group':/^U[a-f0-9]{32}$/.test(uid)?'person':'unknown';
let monitorSeq=0,monitorLoaded=false,monitorBusy=false;
function invalidateDirectory(){
 savedGroups.clear();
 monitorLoaded=false;monitorBusy=false;monitorSeq++;clearClients();clearLeads();
 activityVersion='';$('#activity-update').hidden=true;$('#crm-tabs').hidden=true;
}
async function loadMonitorClients(){
 if(monitorBusy||monitorLoaded||runner||!full||view!=='monitor')return;
 const ticket=++monitorSeq;
 const valid=()=>!disposed&&full&&view==='monitor'&&ticket===monitorSeq;
 monitorBusy=true;
 let offset=0;
 try{
 while(valid()){
  const r=await send({action:'crmList',room,query:'',entries:offset}).catch(()=>null);
  if(!valid())return;
  if(!r?.items){
   if(r?.expired||r?.denied){invalidateDirectory();resetLineView();library=null;directory.clear();threads.clear();renderList();renderThread();}
   $('#room-count').textContent=r?.expired?'請重新登入':'CRM 名單暫時無法載入';
   return;
  }
  for(const c of r.items){
   if(!threads.has(c.line_uid)&&!directory.has(c.line_uid))addCard({key:c.line_uid,uid:c.line_uid,name:c.name,crmOnly:true});
   const card=directory.get(c.line_uid);
   if(card)card.incoming=c.line_incoming;
  }
  offset+=r.items.length;
  renderList();
  if(!r.items.length||offset>=r.total){monitorLoaded=true;return;}
  await pause(250);
 }
 }finally{if(monitorSeq===ticket)monitorBusy=false;}
}
async function showVisible(){
 const groups=view==='crm'&&library&&!$('#group-directory').hidden;
 if(runner||!full||view!=='monitor'&&!groups)return;
 const rev=generation;
 const res=await send({action:'visible',room});
 const cards=await Promise.all((res?.items||[]).map(async d=>({...await listCard(d),localKey:d.key})));
 if(rev!==generation||disposed)return;
 let changed=false;
 for(const card of cards){
  if(groups&&!isGroup(card.uid))continue;
  const old=threads.get(card.uid)||directory.get(card.key);
  if(card.uid&&card.key!==card.uid||!old||old.crmOnly||!old.localKey&&!threads.has(card.uid)||card.avatar&&old.avatar!==card.avatar){
   addCard(card);changed=true;
  }
 }
 if(changed){if(groups)renderGroups();else{renderList();renderThread();}}
}
async function* discover(){
 const pending=[],seen=new Set();
 await rooms('first');
 let idle=0,number=0,stalled=0;
 while(!stopBatch&&!disposed){
  await pause(600);
  if(stopBatch||disposed)return;
  // Never advance or claim the end while LINE is recycling its list nodes.
  let page=await rooms();
  for(let retry=0;!page.items.length&&retry<7&&!disposed&&!stopBatch;retry++){
   await pause(400);page=await rooms();
  }
  if(disposed||stopBatch)return;
  if(!page.items.length)throw Error('LINE 名單暫時無法讀取，已保留本輪進度');
  const before=seen.size;
  const found=page.items.filter(d=>!seen.has(d.key));
  for(let i=0;i<found.length;i+=12){
   const list=await Promise.all(found.slice(i,i+12).map(async d=>{
    const card=await listCard(d);
    directory.get(d.key).cardKey=card.key;
    return card;
   }));
   await send({action:'report',list});
  }
  let moved=false;
  for(const item of page.items){
   if(seen.has(item.key))continue;
   seen.add(item.key);
   pending.push(directory.get(item.key));
   if(pending.length===5){
    moved=true;
    yield {number:++number,items:prioritize(pending.splice(0),library?.coverage)};
    if(stopBatch||disposed)return;
   }
  }
  idle=page.end&&before===seen.size?idle+1:0;
  if(idle>=3)break;
  tell('已找到 '+seen.size+' 間 · 已掃描 '+visited.size+' 間 · 下一批 '+pending.length+' / 5'+historySummary());
  // Selecting a chat can move or remount the virtual list. Resume the discovery page.
  if(moved){await rooms('seek',page.offset);await pause(380);}
  if(stopBatch||disposed)return;
  const next=await rooms('next');
  if(!page.end&&Math.abs(next.offset-page.offset)<1&&before===seen.size){
   if(++stalled>=4)throw Error('清單捲動中斷，請確認 LINE 清單已設為全部');
  }else stalled=0;
 }
 if(pending.length&&!stopBatch&&!disposed)
  yield {number:++number,items:prioritize(pending,library?.coverage)};
 if(!seen.size&&!stopBatch&&!disposed)throw Error('找不到聊天室清單，請將 LINE OA 切至「全部」');
}
async function* historyChunks(){
 const manifest=[...directory.values()];
 for(let i=0;i<manifest.length&&!disposed&&!stopBatch;i+=5){
  yield {number:Math.floor(i/5)+1,items:prioritize(manifest.slice(i,i+5),library?.coverage)};
 }
}
async function goTo(entry){
 if(!entry)return false;
 if(entry.uid&&entry.uid===room)return true;
 const before=room;
 // Prefer an already mounted row. Only seek once when absent, and do not
 // click twice when LINE has already accepted a selection.
 const select=()=>send({action:'select',room,key:entry.key});
 let action=await select();
 if(action?.missing&&!stopBatch&&!disposed){
  await rooms('seek',entry.offset);
  for(const delay of [300,500,900,1200]){
   await pause(delay);
   if(stopBatch||disposed||room!==before)return false;
   action=await select();
   if(!action?.missing)break;
  }
 }
 if(!action?.ok)return false;
 for(let i=0;i<28;i++){
  await pause(300);
  if(stopBatch)return false;
  const c=await send({action:'context'});
  if(!c.room||room!==c.room||(entry.uid?room!==entry.uid:room===before))continue;
  // Wait for the actual message list before attributing customer fields.
  const data=await send({action:'scan',room});
  if(!data?.rows?.length&&i<9)continue;
  if(!data?.rows||room!==c.room)continue;
  entry.uid=c.room;
  return true;
 }
 return false;
}
let currentProfile={},activeEntry=null,messageTotal=0;
const threadSizes=new Map(),avatarRooms=new Set(),photoCounts=new Map();
let photoTotal=0,photoReady=0;
function decodes(src){
 if(!src)return false;
 const img=new Image();
 img.referrerPolicy='no-referrer';
 const loaded=new Promise(resolve=>{
  img.onload=()=>resolve(img.naturalWidth>0);
  img.onerror=()=>resolve(false);
  img.src=src;
  if(img.complete&&img.naturalWidth)resolve(true);
 });
 return Promise.race([loaded,pause(3000).then(()=>false)]);
}
async function publishThread(){
 if(!runner||!library||!room||!rows.size)return;
 keepThread();
 const t=threads.get(room);
 if(!t)return false;
 const uid=room,rev=generation;
  const saved=await send({action:'report',thread:{...t,key:activeEntry?.cardKey||t.key,total:t.messages.length,messages:t.messages.slice(-200)}});
 if(!saved?.accepted||rev!==generation||room!==uid)return false;
 const n=threadSizes.get(uid)||0;
 if(t.messages.length>n){messageTotal+=t.messages.length-n;threadSizes.set(uid,t.messages.length);}
 if(t.avatar&&!avatarRooms.has(uid)){
  if(await decodes(t.avatar))avatarRooms.add(uid);
 }
 const photos=t.messages.slice(-200).filter(m=>m.media?.kind==='圖片');
 const loaded=await Promise.all(photos.map(m=>decodes(m.media.thumb)));
 const old=photoCounts.get(uid)||[0,0],next=[photos.length,loaded.filter(Boolean).length];
 photoTotal+=next[0]-old[0];photoReady+=next[1]-old[1];
 photoCounts.set(uid,next);
 return true;
}
function rememberThread(t){
 if(!runner)t=resolveCard(t);
 const previous=threads.get(t.uid);
 for(const m of t.messages)if(m.role==='customer'&&withdrawals.has(t.uid+'|'+m.id)){
  m.display=m.text='';m.media={kind:'訊息已收回',id:m.id,removed:true};
 }
 const listed=directory.get(t.key)||directory.get(t.uid);
 if(!runner){
  if(t.key&&selected===t.key)selected=t.uid;
  directory.delete(t.uid);
 }
 if(!t.name||t.name.startsWith('LINE 客戶'))t.name=listed?.name||previous?.name;
 t.avatar||=listed?.avatar;
 if(previous){
  const known=new Map(previous.messages.map(m=>[m.id,m]));
  for(const m of t.messages){
   const earlier=known.get(m.id);
   if(!earlier||earlier.role!==m.role)continue;
   if(m.media?.pending&&!earlier.media?.pending)Object.assign(m,earlier);
   else if(m.media&&!m.media.checked&&m.media.kind===earlier.media?.kind)
    m.media={...earlier.media,...m.media,thumb:m.media.thumb||earlier.media.thumb};
  }
 }
 t.avatar=t.avatar||previous?.avatar||'';
 if(!t.name||t.name===t.uid.slice(-8)||t.name===t.uid)t.name=previous?.name||'LINE 客戶 · '+t.uid.slice(-6);
 threads.set(t.uid,t);
 if(runner&&threads.size>10)threads.delete(threads.keys().next().value);
}
function formatThread(source){
 let remaining=900000;
 const messages=[...source].reverse().map(r=>{
  const media=r.media&&{...r.media,id:r.id};
  if(media?.thumb){if(media.thumb.length>remaining)delete media.thumb;else remaining-=media.thumb.length;}
  const display=media?.removed?'':r.display||'';
  return {id:r.id,provider:r.provider,role:r.role,media,display,text:media?.removed?'':media?mediaLabel(media):redact(r.text),time:r.time,who:r.role==='agent'?match(r.name):r.role==='auto'?'自動回應':'客戶'};}).reverse();
 const last=messages.at(-1);
 const risk=messages.some(m=>m.role==='agent'&&/私下|私人帳|加我|個人帳戶|轉到我/.test(m.text));
 return {messages,pending:last.role==='customer',risk};
}
// Save the verified room label only. The worker independently checks the
// current LINE tab and reads its title. Never use the sender as a group ID.
const savedGroups=new Map();
async function rememberGroup(uid){
 if(!isGroup(uid)||uid!==room||!library)return;
 const name=currentProfile.displayName||'';
 if(savedGroups.get(uid)===name)return;
 const result=await send({action:'rememberGroup',room:uid}).catch(()=>null);
 if(result?.ok)savedGroups.set(uid,name);
}
function keepThread(){
 if(!room||!rows.size)return;
 const entry=runner?activeEntry:directory.get(room);
 rememberThread({key:currentProfile.cardKey||entry?.key,name:currentProfile.displayName||entry?.name||currentProfile.crmName,avatar:currentProfile.avatar||entry?.avatar,uid:room,...formatThread(rows.values())});
 if(!selected||(!batch&&!threads.has(selected)&&!directory.has(selected)))selected=room;
 renderList();renderThread();
 if(!runner&&full&&view==='crm')renderGroups();
}
let currentBatch='',crmOnly=false,signalCount=0,signalFailures=0;
const captured=new Set();
async function capture(active,list,rev){
 if(!/^U[a-f0-9]{32}$/.test(active)||rev!==generation||disposed||stopBatch)return false;
 list=[...list];
 const fields=customerSignals(list).filter(v=>!captured.has(active+'|'+v.kind+'|'+v.value));
 for(let i=0;i<fields.length;i+=20){
  if(active!==room||rev!==generation||disposed||stopBatch)return false;
  const entries=fields.slice(i,i+20);
  const r=await send({action:'signals',room:active,entries}).catch(()=>null);
  if(rev!==generation||disposed)return false;
  if(r?.expired){library=null;return false;}
  if(!r?.ok){signalFailures++;return false;}
  signalCount+=r.added||0;
  for(const v of entries)captured.add(active+'|'+v.kind+'|'+v.value);
 }
 if(library&&(runner||!full||view!=='monitor')){
  await connectIncoming(active,list,rev);
  if(active!==room||rev!==generation||disposed||stopBatch)return false;
 }
 return true;
}
async function batchRun(){
 if(disposed||batch||!library||reading||running)return;
 saturation=false;unchanged=0;samples=0;signalCount=signalFailures=0;
 const limit=library.policy?.cutoff;
 historyCounts={created:0,duplicate:0,skip:0,failed:0};
 batch=true;stopBatch=false;visited.clear();errors.clear();directory.clear();
 threadSizes.clear();avatarRooms.clear();photoCounts.clear();photoTotal=photoReady=0;
 let reason='',phase='contacts',added=0,existing=0,missing=0,interrupted=false;
 const oaCompleted=new Set(),oaMissed=new Set();let oaNotes=0;
 const registered=new Set(),failed=new Set(),processed=new Set(),groups=new Set(),unlocated=new Set();
 function progress(state,flush=false){
  if(!runner||disposed)return;
  const counts={state,phase,oaProfiles:oaCompleted.size,oaNotes,oaIncomplete:oaMissed.size,found:directory.size,checked:registered.size,added,existing,failed:failed.size,missing,
   errors:errors.size,unlocated:unlocated.size,signals:signalCount,signalFailures,processed:processed.size,groups:groups.size,
   threads:threadSizes.size,messages:messageTotal,avatars:avatarRooms.size,images:photoTotal,previews:photoReady,scanned:visited.size};
  return send({action:'report',progress:counts,flush}).catch(()=>null);
 }
 messageTotal=0;
 const heartbeat=setInterval(()=>{if(!disposed&&batch)void progress('running');},20000);
 function registeredOK(id,r){
  if(registered.has(id))return;
  registered.add(id);failed.delete(id);
  if(r.existing)existing++;else {added++;if(r.needsName)missing++;}
 }
 // Process rendered rows before history. Do not wait for slow OCR or model calls
 // to reach later pages of the virtual list. Recover unresolved rows on pass two.
 try{
  for(const pass of crmOnly?['contacts','journey']:['contacts','history']){
   if(disposed||stopBatch)break;
   phase=pass==='journey'?'history':pass;
   const contacts=pass==='contacts';
   for await(const chunk of contacts?discover():historyChunks()){
    currentBatch='第 '+chunk.number+' 批 · ';
    const uids=chunk.items.filter(e=>e.direct&&/^U[a-f0-9]{32}$/.test(e.uid)&&!registered.has(e.uid)).map(e=>e.uid);
    if(uids.length&&!stopBatch){
     const page=await send({action:'registerListed',room,uids}).catch(()=>null);
     if(page?.expired)throw Error('工作階段已失效');
     for(const r of page?.results||[])registeredOK(r.uid,r);
     for(const id of uids)if(!registered.has(id))failed.add(id);
    }
    await progress('running',chunk.number===1);
    for(const entry of chunk.items){
     if(disposed||stopBatch||(pass==='history'&&saturation))break;
     if(entry.uid&&/^[CR]/.test(entry.uid)){
      groups.add(entry.uid);
      if(crmOnly||pass==='journey')continue;
     }
     if(entry.uid&&(contacts?processed:visited).has(entry.uid))continue;
     if(pass==='history'&&limit&&Number.isFinite(entry.updated)&&entry.updated<Date.parse(limit)){unchanged++;continue;}
     tell(currentBatch+(contacts?'同步名單與對話 · '+processed.size:(pass==='journey'?'成交歷程回補 · ':'歷史分析 · ')+visited.size)+' / '+directory.size+' 間');
     let opened=false;
     try{opened=await goTo(entry);}catch{opened=false;}
     if(disposed||stopBatch)break;
     if(!opened){errors.add(entry.key);unlocated.add(entry.key);continue;}
     unlocated.delete(entry.key);
     activeEntry=entry;
     const target=room,rev=generation;
     if(!target||entry.uid!==target){errors.add(entry.key);continue;}
     if(target.startsWith('U')){
      if(!registered.has(target)){
       const result=await send({action:'autoCreate',room:target,verifiedRoom:entry.uid,listName:entry.name}).catch(()=>null);
       if(result?.expired)throw Error('工作階段已失效');
       if(!result?.ok)failed.add(target);else registeredOK(target,result);
      }
     }else{
      groups.add(target);
      if(crmOnly){
       await send({action:'report',list:[{...await listCard(entry),key:entry.cardKey||target}]});
       continue;
      }
     }
     if(rev!==generation||target!==room||stopBatch){errors.add(entry.key);continue;}
     if(target.startsWith('U')&&registered.has(target)&&!oaCompleted.has(target)){
      const r=await send({action:'officialProfile',room:target}).catch(()=>null);
      if(r?.expired)throw Error('工作階段已失效');
      if(r?.ok){oaCompleted.add(target);oaMissed.delete(target);oaNotes+=r.notes||0;}
      else oaMissed.add(target);
     }
     if(contacts){
      if(processed.has(target))continue;
      let data;
      for(let retry=0;retry<4&&rev===generation&&!stopBatch;retry++){
       data=await send({action:'scan',room:target,profile:true}).catch(()=>null);
       if(data?.rows?.length&&(entry.avatar||data.profile?.avatar||retry>=1)&&
        !data.rows.some(r=>r.media?.pending||['圖片','貼圖'].includes(r.media?.kind)&&!r.media.thumb))break;
       await pause(350);
      }
      if(!data?.rows?.length||rev!==generation||stopBatch){
       if(isGroup(target)&&rev===generation&&!stopBatch)await rememberGroup(target);
       errors.add(entry.key);continue;
      }
      if(!library)await refreshLibrary(rev);
      if(rev!==generation){errors.add(entry.key);continue;}
      if(!library)throw Error('無法驗證登入狀態');
      if(data.profile?.avatar)currentProfile.avatar=data.profile.avatar;
      if(data.profile?.displayName)currentProfile.displayName=data.profile.displayName;
      if(isGroup(target)){
       await rememberGroup(target);
       if(rev!==generation||target!==room||stopBatch)continue;
      }
      collect(data.rows);
      if(!await publishThread()){errors.add(entry.key);continue;}
      processed.add(target);
      if(rev===generation&&registered.has(target))await capture(target,data.rows,rev);
     }else{
      if(visited.has(target))continue;
     if(!await scan(true,true,pass==='journey')||room!==target){if(!stopBatch)errors.add(entry.key);await progress('running');continue;}
      visited.add(target);
      if(threadSizes.has(target))errors.delete(entry.key);
     }
     if(!library&&!stopBatch&&room===target)throw Error('工作階段已失效');
     await progress('running');
    }
    if(disposed||stopBatch)break;
    await progress('running',true);
    if(pass==='history'&&saturation){reason='知識庫已飽和，停止歷史掃描';break;}
   }
  }
 }catch(e){interrupted=true;reason=e.message||'掃描中斷';}
 finally{
  clearInterval(heartbeat);
  if(disposed)return;
  batch=false;cancelled=false;
  const incomplete=!directory.size||failed.size||errors.size||signalFailures||oaMissed.size;
  const state=stopBatch||interrupted?'stopped':incomplete?'partial':'completed';
  await progress(state,true);
  const end=stopBatch?'已停止':reason||(crmOnly?'CRM 同步結束':limit?'增量更新結束':'本輪結束');
  tell(end+(crmOnly?' · 清單 '+directory.size+' 間':' · 已掃描 '+visited.size+' / '+directory.size+' 間 · 略過分析 '+unchanged)+
   ' · 未完成 '+errors.size+'（未開啟 '+unlocated.size+'） · CRM 新增 '+added+'、已有 '+existing+'、待補名稱 '+missing+'、失敗 '+failed.size+
   ' · 官方資料 '+oaCompleted.size+' 間、記事 '+oaNotes+' 筆、待補 '+oaMissed.size+' 間 · 已讀對話 '+threadSizes.size+' 間、頭貼 '+avatarRooms.size+' 間 · 新線索 '+signalCount+'、線索未完成 '+signalFailures+historySummary());
 }
}
let runner=false,remoteRunning=false,remoteCRM=false,startedRunner=false,lastReport='',polling=false,reportRun=0,reportSeq=0;
let startError='';
async function reportStatus(command='status',manual=false,only=false){
 if(command==='start'){
  startError='';
  const since=Date.now();
  while(polling&&!disposed&&Date.now()-since<16000)await pause(100);
  if(polling||!library){startError=polling?'進度查詢逾時，請重新點同步':'請先選取 LINE 對話並確認管理員登入';tell(startError);return;}
 }
 if(disposed||runner||!library||polling)return;
 polling=true;
 const rev=generation;
 try{
  const info=await send({action:command,room,manual,crmOnly:only});
  if(disposed||rev!==generation)return;
  if(!info||info.error||info.stale||command==='start'&&!info.running){
   startError=info?.error||info?.note||'無法啟動或讀取背景作業，請確認 LINE 對話及登入狀態';
   tell(startError);return;
  }
  if(info.running)startError='';
  remoteRunning=!!info.running;remoteCRM=!!info.crmOnly;
  updateSync(info);
  tell(startError||info.note||(library?.policy?.cutoff?'已達飽和，只學習新對話':'背景掃描尚未啟動'));
  $('#batch').textContent=$('#batch-main').textContent=remoteRunning?'停止背景掃描':library?.policy?.cutoff?'更新新對話':info.run?'繼續背景掃描':'同步全部聊天室';
  const change=info.run+'|'+info.running+'|'+(info.version||0);
  if(info.run&&change!==lastReport&&(!remoteRunning||full)){
   if(reportRun!==info.run){reportRun=info.run;if(!threads.size)reportSeq=0;}
   while(rev===generation&&!disposed){
    const res=await send({action:'transcripts',room,since:reportSeq});
    if(rev!==generation)return;
    if(res?.expired){resetLineView();invalidateOverview();library=null;threads.clear();directory.clear();invalidateDirectory();drawLibrary();renderList();renderThread();return;}
    if(!res?.items)return;
    for(const item of res.items){
     if(item.messages)rememberThread(item);
     else addCard(item);
     reportSeq=item.seq;
    }
    if(full&&view==='crm'){refreshClientFaces();renderGroups();}
    if(!res.more||res.items.length===0)break;
    if(info.running&&reportSeq>=info.version)break;
   }
   if(rev!==generation)return;
   lastReport=change;renderList();renderThread();
   if(!remoteRunning){
    if(info.counts?.added)notifyActivity();
    await refreshLibrary(rev);
    if(room&&rev===generation&&!$('#find input').value&&!$('#results').childElementCount)void load('lookup');
   }
  }
 }catch{tell('背景掃描狀態暫時無法取得');}finally{polling=false;}
}
async function toggleBatch(){
 if(!library){tell('請先以總管理員登入後台，再更新');return;}
 if(!runner&&remoteRunning){
  const result=await send({action:'stop',room}).catch(()=>null);
  if(result&&!result.error){remoteRunning=false;tell(result.note||'已停止');$('#batch').textContent=$('#batch-main').textContent='重新背景掃描';}
  return;
 }
 if(!runner)await startSync(false);
}
$('#batch').onclick=$('#batch-main').onclick=toggleBatch;
async function initSyncStatus(){
 if(syncInitialized||!room||!library||runner||disposed)return;
 syncInitialized=true;
 const state=await send({action:'status',room}).catch(()=>null);
 if(state?.run){await reportStatus();return;}
 if(!state||disposed)return;
 updateSync(state);
 tell('按「同步全部聊天室」即可開始。請將 LINE 清單設為「全部」。');
}
async function runHidden(){
 if(startedRunner)return;
 startedRunner=true;
 try{
  await refreshLibrary(generation);
  if(!library){tell('請重新登入總管理員後再掃描');return;}
  if(!library.policy){tell('尚未取得掃描進度，請稍後再試');return;}
  for(let i=0;i<20&&!disposed;i++){
   const list=await rooms();
   if(list.items.length)break;
   await pause(750);
  }
  if(!disposed)await batchRun();
 }catch{tell('背景掃描中斷，請重新啟動');}
 finally{if(!disposed)await send({action:'report',done:true,note:note||'背景掃描結束'}).catch(()=>{});}
}

let previewId='',previewError='',previewSeq=0;
function resetPreview(){
 if(previewId)void send({action:'cancelPreview',room}).catch(()=>{});
 previewId='';previewError='';previewSeq++;
}
async function selectRoom(id,t){
 resetPreview();
 const ticket=previewSeq,rev=generation;
 const current=()=>!disposed&&rev===generation&&ticket===previewSeq&&selected===id;
 if(selected!==id){resetLineView();closeMedia();}
 selected=id;$('#message-filter').value='';
 const loaded=threads.has(id);
 if(!loaded)previewId=id;
 renderList();renderThread();
 if(loaded)return;
 try{
  if(id===room){
   await scan(true);
   if(!threads.has(id))throw Error('LINE 尚未載入訊息，請檢查原對話。');
   return;
  }
  if(t.localKey||!t.crmOnly){
   const opened=await send({action:'openVisible',room,uid:t.uid,key:t.localKey}).catch(()=>null);
   if(!current())return;
   if(opened?.ok){
    for(let i=0;i<10&&current();i++)await pause(200);
    if(!current())return;
   }
  }
  if(!/^U[a-f0-9]{32}$/.test(t.uid)||id!==t.uid)throw Error('找不到這個 LINE 對話，請重新整理名單。');
  const data=await send({action:'readPersonal',room,uid:id});
  if(!current()||threads.has(id))return;
  if(data?.uid!==id||!data.rows?.length)throw Error(data?.error||'無法讀取這個 LINE 對話。');
  rememberThread({uid:id,name:data.profile?.displayName||t.name,avatar:data.profile?.avatar||t.avatar,preview:true,...formatThread(data.rows)});
 }catch(error){
  if(current())previewError=error.message;
 }finally{
  if(current()){previewId='';renderList();renderThread();}
 }
}
function drawAvatar(icon,t){
 icon.replaceChildren();icon.hidden=!t;
 if(!t)return;
 icon.textContent=Array.from(t.name||'客')[0];
 if(!t.avatar)return;
 const img=document.createElement('img');
 img.alt='';img.referrerPolicy='no-referrer';img.decoding='async';
 img.onerror=()=>img.remove();
 img.src=t.avatar;icon.append(img);
}
function renderList(){
 if(runner)return;
 const box=$('#rooms'),search=$('#room-filter').value.trim().toLowerCase();
 const all=new Map(threads);
 const top=box.scrollTop;
 const previous=new Map([...box.children].map(b=>[b.dataset.key,b]));
 const anchor=[...previous.values()].find(b=>b.offsetTop+b.offsetHeight>box.offsetTop+top&&b.dataset.key);
 const shift=anchor?anchor.offsetTop-top:0;
 for(const d of directory.values())if(!d.crmOnly&&!all.has(d.uid||d.key))all.set(d.uid||d.key,{...d,messages:[]});
 const crm=[...directory.values()].filter(d=>d.crmOnly&&!all.has(d.uid));
 const kind=$('#room-kind').value;
 const matches=t=>kind==='all'||kind===roomKind(t.uid);
 const lineCount=[...all.values()].filter(matches).length;
 for(const d of crm)all.set(d.uid,{...d,messages:[]});
 let divider=false,shown=0;
 // Preserve the actual buttons, image nodes and focus while incoming data changes.
 let cursor=box.firstElementChild;
 function place(key,tag){
  let el=previous.get(key);
  if(!el){el=document.createElement(tag);el.dataset.key=key;}
  previous.delete(key);
  if(el!==cursor)box.insertBefore(el,cursor);
  cursor=el.nextElementSibling;
  return el;
 }
 for(const [id,raw] of all){
  if(!matches(raw))continue;
  const t=combinedThread(raw,id)||raw;
  if(filter==='pending'&&!t.pending||filter==='risk'&&!t.risk)continue;
  if(search&&![t.name,t.uid,...t.messages.map(m=>m.who+displayText(m,t.uid))].join(' ').toLowerCase().includes(search))continue;
  if(t.crmOnly&&!divider){
   divider=true;const title=place('divider','h3');title.className='crm-divider';
   if(!title.textContent)title.textContent='CRM 客戶 · 點選讀取，可能標記已讀';
  }
  if(!t.crmOnly)shown++;
  const b=place(id,'button'),last=t.messages.at(-1);
  b.classList.add('room-card');b.classList.toggle('picked',selected===id);
  b.onclick=()=>selectRoom(id,raw);
  const summary=JSON.stringify([t.name,last?.time,last&&displayText(last,t.uid),t.pending,t.messages.length,t.risk,t.incoming,t.crmOnly,previewId===id]);
  if(b._summary===summary&&b._avatar===t.avatar)continue;
  b._summary=summary;
  let icon=b.querySelector('i');
  if(!icon||b._avatar!==t.avatar||!t.avatar){
   if(!icon)icon=line(b,'i','');
   icon.className='face';drawAvatar(icon,t);b._avatar=t.avatar;
  }
  while(b.lastChild!==icon)b.lastChild.remove();
  const body=line(b,'div','');
  const title=line(body,'b','');
  if(isGroup(t.uid))line(title,'i','群組').className='room-badge';
  title.append(t.name||'待掃描');line(body,'small',last?.time||'');
  if(t.messages.length){
   line(body,'p',displayText(t.messages.at(-1),t.uid));
   line(body,'span',(t.pending?'待回覆':'已回覆')+' · '+t.messages.length+' 則');
  }else line(body,'small',previewId===id?'讀取中…':t.incoming?'已核對 '+t.incoming+' 則來訊 ›':t.crmOnly?'開啟對話 ›':'讀取 LINE 訊息 ›');
  if(t.risk)line(body,'em','高風險詞');
 }
 for(const old of previous.values())old.remove();
 $('#room-count').textContent=lineCount||kind!=='all'?shown+' / '+lineCount+' 間':'尚未讀到 LINE 清單';
 box.scrollTop=top>0&&anchor?.isConnected?anchor.offsetTop-shift:top;
 if(!box.childElementCount)line(box,'p',search||filter!=='all'||kind!=='all'?'沒有符合的聊天室':room?'尚未讀到聊天室，請確認 LINE 清單已載入':'請先選取一個 LINE 對話');
}
function renderThread(){
 const original=threads.get(selected),card=original||directory.get(selected),box=$('#timeline');
 if(full&&view==='monitor'&&library&&!runner)void reconcileLine(original);
 const t=combinedThread(original,selected);
 const top=box.scrollTop,readingEarlier=box.dataset.id===selected&&box.scrollHeight-box.clientHeight-top>40;
 box.dataset.id=selected;
 if(full&&view==='monitor'){
  if(t?.preview&&selected!==room){if(hintRoom!==selected){resetHint(true);hintRoom=selected;clearAnalysis();}tip.textContent='唯讀預覽，請切換至 LINE 原對話後回覆。';}
  else if(selected!==room)suggest(selected,original?.messages||[]);
  else if(hintRoom!==room)suggest(room,[...rows.values()]);
 }
 drawAvatar($('#thread-face'),card);
 $('#thread-name').textContent=card?.name||'選取聊天室';
 $('#thread-id').textContent=t?(t.total>t.messages.length?'顯示最近 '+t.messages.length+' / '+t.total:t.messages.length)+' 則訊息 · '+t.uid:'等待讀取 LINE 訊息';
 $('#thread-state').textContent=t?(t.pending?'待回覆':'已回覆'):previewId===selected?'讀取中':'待讀取';
 const search=$('#message-filter').value.trim();
 if(keepTimeline(box,t,search))return;
 box.replaceChildren();
 if(apiView?.uid===selected)threadHeader(box,apiView);
 for(const m of t?.messages||[]){
  const content=displayText(m,t.uid);
  if(search&&!(m.who+content).includes(search))continue;
  const row=line(box,'div','');row.className='bubble '+m.role;
  renderIncoming(row,m,t.uid,apiView);
 }
 if(!box.childElementCount){
  line(box,'p',t?'沒有符合的訊息':previewId===selected?'正在讀取 LINE 頭貼與對話…':previewError||'等待讀取此聊天室的 LINE 訊息…');
  if(!t&&card&&previewId!==selected)line(box,'button','重新讀取 LINE 對話').onclick=()=>selectRoom(selected,card);
 }
 box.scrollTop=readingEarlier?top:box.scrollHeight;
}
$('#room-kind').onchange=()=>{renderList();$('#rooms').scrollTop=0;};
$('#room-filter').oninput=renderList;$('#message-filter').oninput=renderThread;
for(const b of document.querySelectorAll('[data-filter]'))b.onclick=()=>{
 filter=b.dataset.filter;
 for(const a of document.querySelectorAll('[data-filter]'))a.classList.toggle('active',a===b);
 renderList();
};
$('#home').onclick=()=>display('daily');
$('#back-panel').onclick=()=>$('#expand').click();
$('#go-stats').onclick=()=>display('daily');
$('#go-library').onclick=()=>display('archive');

let room='',generation=0,stamp='',checking=false,request=0;
const tip=$('#tip'),draft=$('#draft textarea');
let hintRev=0,hintKey='',hintTimer,autoDraft='',hintRoom='';
function resetHint(clear=false){
 clearTimeout(hintTimer);hintRev++;hintKey='';
 if(clear||draft.value===autoDraft){draft.value='';$('#copied').textContent=$('#warning').textContent='';}
 autoDraft='';tip.textContent='等待客戶提問';$('#sources').textContent='';
}
let analysisRev=0,analysisKey='',analysisTimer;
const analysisBox=$('#analysis-body');
function clearAnalysis(){
 clearTimeout(analysisTimer);analysisRev++;analysisKey='';
 analysisBox.textContent='等待完整的客戶提問與客服回覆。';
}
function* historyCases(list){
 // Retain follow-up context; start a new unit for each completed customer/agent exchange.
 let context=[],turn=[],day='',answered=false,previous;
 const finish=()=>{
  if(!answered||!previous?.id)return null;
  const packet=[...context,...turn].slice(-16);
  while(packet.length&&packet[0].role!=='customer')packet.shift();
  if(packet.length<2)return null;
  const entries=packet.map(({role,text})=>({role,text}));
  Object.assign(entries.at(-1),{id:previous.id,time:previous.time,speaker:previous.who||match(previous.name||'')});
  return entries;
 };
 for(const m of list){
  const date=m.time?.match(/^\d{4}-\d\d-\d\d/)?.[0];
  const boundary=m.media||!['customer','agent'].includes(m.role)||!m.text?.trim()||m.text==='〔非文字訊息〕'||/密碼|驗證碼|銀行帳號|身分證/.test(m.text);
  const split=boundary||(date&&day&&date!==day);
  if(split||(answered&&m.role==='customer')){
   const packet=finish();if(packet)yield packet;
   context=split||/另外|其他問題|再請問|新問題/.test(m.text)?[]:[...context,...turn].slice(-8);
   turn=[];answered=false;
  }
  if(date)day=date;
  if(boundary)continue;
  if(!turn.length&&m.role!=='customer')continue;
  const text=redact(m.text).slice(0,350);
  if(!text.trim())continue;
  if(turn.length>=16){
   if(answered){
    const packet=finish();if(packet)yield packet;
    turn=[turn.find(v=>v.role==='customer')];context=[];
   }else turn.splice(1,1);
  }
  turn.push({role:m.role,text});previous=m;answered=m.role==='agent';
 }
 const packet=finish();if(packet)yield packet;
}
function caseTurns(list){
 let last=[];
 for(const entries of historyCases(list))last=entries;
 return last;
}
let historyCounts={},saturation=false,unchanged=0,samples=0;
function sinceCutoff(row,cutoff){
 if(!cutoff)return true;
 const m=/^(\d{4}-\d\d-\d\d)[ T](\d{1,2}):(\d\d)/.exec(row.time||'');
 return !!m&&Date.parse(m[1]+'T'+m[2].padStart(2,'0')+':'+m[3]+':00+08:00')>=Date.parse(cutoff);
}
async function freshRows(list,cursor,cutoff){
 let boundary=-1;
 if(cursor)for(let i=list.length-1;i>=0;i--){
  if(await mediaHash(list[i].id)===cursor){boundary=i;break;}
 }
 return {found:boundary>=0,items:list.slice(boundary+1).filter(m=>sinceCutoff(m,cutoff))};
}
function historySummary(){
 const c=historyCounts;
 return ' · 案例新增 '+c.created+'、重複 '+c.duplicate+'、略過 '+c.skip+'、未完成 '+c.failed;
}
async function learnHistory(active,rev,fresh){
 let done=0,failed=false;
 const source=library.policy?.cutoff?[...rows.values()].filter(m=>sinceCutoff(m,library.policy.cutoff)):rows.values();
 const cases=[...historyCases(source)].filter(packet=>fresh.has(packet.at(-1).id));
 for(const entries of cases){
  if(rev!==generation||disposed||cancelled||stopBatch||active!==room||!live())return false;
  tell(currentBatch+'歷史分析 · 聊天室 '+(visited.size+1)+' / '+directory.size+' · 案例 '+(++done)+' / '+cases.length+historySummary());
  let result=await send({action:'learn',room:active,target:active,entries}).catch(()=>null);
  for(let i=0;result?.state==='pending'&&i<5&&!disposed&&!stopBatch&&rev===generation;i++){
   await pause(4100);
   if(!live()||stopBatch||rev!==generation)return false;
   result=await send({action:'learn',room:active,target:active,entries}).catch(()=>null);
  }
  if(result?.expired){library=null;return false;}
  if(result?.state==='ready')historyCounts[result.cached?'duplicate':'created']++;
  else if(result?.state==='skip')historyCounts.skip++;
  else {historyCounts.failed++;failed=true;}
 }
 return !failed;
}
function analyze(uid,list){
 const entries=caseTurns(library?.policy?.cutoff?list.filter(m=>sinceCutoff(m,library.policy.cutoff)):list);
 if(!entries.length){clearAnalysis();return;}
 const key=uid+'|'+entries.at(-1).id;
 if(analysisKey===key)return;
 clearAnalysis();analysisKey=key;
 const rev=analysisRev,origin=room;
 const valid=()=>!disposed&&rev===analysisRev&&room===origin&&uid===(full&&view==='monitor'?selected:room);
 analysisBox.textContent='正在整理最近一段已回覆對話…';
 analysisTimer=setTimeout(async()=>{
  if(!valid())return;
  for(let attempt=0;attempt<5&&valid();attempt++){
   const result=await send({action:'learn',room:origin,target:uid,entries}).catch(()=>null);
   if(!valid())return;
   if(result?.state==='pending'){await pause(4300);continue;}
   if(result?.state==='ready'){
    analysisBox.replaceChildren();
    line(analysisBox,'strong',result.category?result.category+' · 客戶需求':'客戶需求');
    line(analysisBox,'p',result.question.replace(/^【流程案例】/,''));
    const [steps,check]=result.answer.split('\n待核對：');
    line(analysisBox,'strong','客服處理流程');line(analysisBox,'p',steps);
    line(analysisBox,'strong','待核對事項');line(analysisBox,'p',check||'請核對對話紀錄');
    line(analysisBox,'small',result.approved?'已採用 · 可供後續擬稿參考':'已存入對話知識庫 · 待總管理員核對');
    if(library&&!remoteRunning)void refreshLibrary(generation);
   }else analysisBox.textContent=result?.historical?'已達飽和，這段歷史對話不再分析。':result?.state==='skip'?'本段含敏感資料或缺少可用流程，未收錄。':result?.expired?'請先登入員工後台。':'本段未完成分析，未加入知識庫。';
   return;
  }
  if(valid())analysisBox.textContent='分析仍在處理，稍後可至對話知識庫核對。';
 },900);
}
function suggest(uid,list){
 if(runner||batch||disposed)return;
 if(uid!==hintRoom){resetHint(true);hintRoom=uid;}
 const last=list.at(-1);
 if(document.hidden)return;
 analyze(uid,list);
 if(!uid||!last||last.role!=='customer'||last.media||!last.text?.trim()||last.text==='〔非文字訊息〕'){
  if(hintKey)resetHint();
  tip.textContent=last?.role==='customer'?(last.media?.pending?'訊息尚未載入，請核對原對話。':last.media?.kind==='文字'?'請核對連結或原文後人工回覆。':'最新訊息是附件，請核對原件。'):last?'客服已回覆，等待客戶新訊息。':'等待客戶提問';
  return;
 }
 // Skip acknowledgements only when the entire unanswered turn is a courtesy.
 const pending=list.slice(list.findLastIndex(m=>m.role!=='customer')+1);
 if(pending.every(m=>!m.media&&/^(?:好[的喔哦啊啦]?|收到|了解|謝謝[您你]?|感謝[您你]?|多謝|ok|thanks|thankyou|辛苦了|👍|🙏)+$/iu.test((m.text||'').normalize('NFKC').replace(/[\s!~。,.、，～️]/gu,'')))){
  if(hintKey)resetHint();
  tip.textContent='客戶已確認或致謝，暫無需回覆。';
  return;
 }
 const entries=list.slice(-8).filter(m=>!m.media&&['agent','customer'].includes(m.role)&&m.text?.trim()&&m.text!=='〔非文字訊息〕')
  .map(m=>({role:m.role,text:redact(m.text).slice(0,360)}));
 const key=JSON.stringify([uid,last.id,last.time,entries.at(-1)]);
 if(key===hintKey)return;
 resetHint();hintKey=key;
 const rev=hintRev,origin=room;
 const valid=()=>!disposed&&rev===hintRev&&origin===room&&uid===(full&&view==='monitor'?selected:room);
 tip.textContent='正在比對知識庫並擬定回覆…';
 hintTimer=setTimeout(async()=>{
  if(!valid()||document.hidden){if(rev===hintRev)hintKey='';return;}
  try{
   const res=await send({action:'hint',room:origin,target:uid,entries});
   if(!valid())return;
   const ctx=await send({action:'context'});
   if(!valid()||ctx?.room!==origin)return;
   if(!res?.hint){
    tip.textContent=res?.expired?'請登入員工後台後更新。':res?.error||'未取得建議，可手動回覆。';
    return;
   }
   tip.textContent=res.hint;
   const sources=[...(res.sources||[]),...(res.examples?['已審核問答 '+res.examples+' 筆']:[])];
   $('#sources').textContent=sources.length?'參考 · '+sources.join('、'):'未找到直接相關資料，請先向客戶確認。';
   if(!draft.value){autoDraft=draft.value=res.hint;draft.dispatchEvent(new Event('input'));}
  }catch{if(valid())tip.textContent='無法取得建議，可手動回覆。';}
 },650);
}
function wipe(keepLists=false){
 currentTaskTurns=[];
 $('#current-task').hidden=true;$('#current-task').replaceChildren();
 resetPreview();
 resetLineView();
 if(typeof clearMarketing==="function"){
  clearMarketing();
  if(!keepLists)invalidateDirectory();
 }
 clearAnalysis();
 resetHint(true);hintRoom='';
 closeMedia();
 generation++;resetScan();request++;pairs=[];$('#signatures').textContent=$('#dialogues').textContent=$('#review-status').textContent=$('#dialog-filter').value='';$('#kb-query').value=$('#kb-category').value='';$('#kb-query').dispatchEvent(new Event('input'));
 $('#find').hidden=true;$('#find').reset();
 $('#customer').replaceChildren();$('#results').replaceChildren();
 $('#status').textContent='';$('#draft textarea').value='';$('#copied').textContent='';$('#warning').textContent='';
}
function switchNow(){
 wipe(true);stamp='';room='';$('#uid').textContent='';$('#room').textContent='確認目前對話…';
 sync();
}
function line(el,tag,value){const n=document.createElement(tag);n.textContent=value;el.append(n);return n;}
async function sync(force=false){
 if(disposed||checking)return;
 checking=true;
 const initial=generation;
 try{
  const c=await send({action:'context'});
  if(initial!==generation)return;
  if(c.error)throw Error();
  if(runner&&!c.runner){shutdown();return;}
  runner=!!c.runner;crmOnly=!!c.crmOnly;const next=JSON.stringify([c.room,runner]);
  if(!force&&stamp===next)return;
  const changed=stamp!==next;
  if(changed)wipe(true);
  stamp=next;room=c.room;
  $('#room').textContent=!room?'請選取台灣創業園對話':room.startsWith('U')?'個人對話':'群組對話';
  $('#uid').textContent=room;
  if(runner){void runHidden().catch(()=>{if(live())tell('背景作業中斷，請重新掃描');});return;}
  if(!room)void refreshLibrary(generation).then(()=>reportStatus()).catch(()=>{});
  if(room&&!batch){
   if(changed){
    selected=room;
    if($('#room-kind').value!=='all'&&$('#room-kind').value!==roomKind(room)){
     $('#room-kind').value=roomKind(room);renderList();
    }
    renderThread();
    if(full&&view==='monitor')void loadMonitorClients();
    void showVisible().catch(()=>{});
   }
   void scan(force);void load('lookup');if(!full)void compactTask(room,generation);
  }
 }catch{wipe();stamp='';$('#status').dataset.tone='error';$('#status').textContent='請重新整理 LINE OA 或重新載入擴充功能。';}
 finally{checking=false;}
}
async function load(action,extra={}){
 const id=++request,rev=generation,active=room;
 const status=(message,tone='normal')=>{$('#status').dataset.tone=tone;$('#status').textContent=message;};
 status(action==='create'?'正在建立 CRM 客戶…':'查詢中…');
 $('#results').replaceChildren();
 if(action!=='search'){$('#customer').replaceChildren();$('#find').hidden=true;}
 try{
  const r=await send({action,room:active,...extra});
  if(id!==request||rev!==generation)return;
  const context=await send({action:'context'});
  if(id!==request||rev!==generation)return;
  if(r.stale||context.room!==active){switchNow();return;}
  if(r.expired){$('#current-task').replaceChildren();$('#daily').replaceChildren();$('#manager-link').hidden=true;if(full&&view==='daily')mountDaily();resetLineView();library=null;invalidateOverview();captured.clear();invalidateDirectory();clearMarketing();resetHint(true);reportSeq=0;lastReport='';threads.clear();directory.clear();renderList();renderThread();drawLibrary();status('請在同一瀏覽器登入員工後台，再按更新。');return;}
  status(r.error||'',r.error?'error':'normal');
  if(r.error)return;
  if(action==='create'||action==='link'||action==='unlink')return load('lookup');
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
  if(r.conflict)status('手動對應與正式 LINE 資料不一致，已暫停顯示。','error');
  else if(!r.person){
   if(r.linked)status('已有對應紀錄，請聯絡管理員確認查看權限或會員狀態。');
   else if(!active.startsWith('U'))status('群組對話 · 可連結既有會員');
   else status('新客戶','new');
   if(r.canCreate){
    const create=line(box,'button','＋ 一鍵建檔');
    create.id='create-customer';create.className='primary';
    create.onclick=()=>{if(!create.disabled&&rev===generation&&room===active){
     create.disabled=true;void load('create');
    }};
    line(box,'small','使用此 LINE UID 建立 CRM 客戶');
   }
   if(r.canLink)line(box,'small','已有資料？搜尋並連結既有會員');
   $('#find').hidden=!r.canLink;
  }else{
   status(isGroup(active)?'群組對話 · 已人工連結既有會員':'已建檔','linked');
   const p=r.person;
   showSignals(box,r.signals);
   if(library&&!runner&&rows.size)void capture(active,rows.values(),rev);
   if(!currentProfile.displayName&&p.name&&!isGroup(active)){
    currentProfile.crmName=p.name;
    const t=threads.get(active);
    if(t?.name?.startsWith('LINE 客戶')){t.name=p.name;renderList();renderThread();}
   }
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
 }catch{if(id===request)status('操作未完成，請按更新確認。','error');}
}

$('#find').onsubmit=e=>{e.preventDefault();load('search',{query:$('#find input').value});};

$('#refresh').onclick=()=>sync(true);
$('#close').onclick=()=>{if(parent!==window)parent.postMessage('close','https://chat.line.biz');else window.close();};
$('#reload').onclick=()=>{
 if(!live())return;
 if((batch||running||$('#draft textarea').value)&&!confirm('重新整理會停止本輪掃描並清除草稿，確定繼續？'))return;
 shutdown(false);location.reload();
};
$('#draft textarea').oninput=()=>{if(draft.value!==autoDraft)autoDraft='';$('#copied').textContent='';$('#warning').textContent=/私[人下]|加我|轉帳|匯款|09[\d -]{8,}/.test($('#draft textarea').value)?'請核對聯絡及收款資訊，僅使用公司核准的管道。':'';};
$('#copy').onclick=async()=>{if(!draft.value||hintRoom!==room){$('#copied').textContent='請先切換到對應的 LINE 聊天室。';return;}
 const rev=generation,ctx=await send({action:'context'}).catch(()=>null);
 if(rev!==generation||ctx?.room!==room||hintRoom!==room)return;try{await navigator.clipboard.writeText($('#draft textarea').value);$('#copied').textContent='已複製，請核對收件人後手動發送。';}catch{$('#draft textarea').select();$('#copied').textContent='請按 Ctrl+C';}};
function onRoom(e){if(e.source===parent&&e.origin==='https://chat.line.biz'&&e.data==='room-change'&&live())switchNow();}
window.addEventListener('message',onRoom);
window.addEventListener('pagehide',shutdown,{once:true});

window.addEventListener('DOMContentLoaded',()=>{
 $('#expand').disabled=false;
 void sync().finally(()=>{if(!disposed&&!runner)$('#sync-all').disabled=false;});
},{once:true});
syncTimer=setInterval(()=>{if(runner||!document.hidden)sync();},700);

function redact(value){
 return value.replace(/(?:聯絡人|姓名|負責人|收件人|聯絡電話|手機|信箱|電郵|戶名|帳戶|公司名稱|抬頭|住址|統一編號|LINE\s*ID)\s*[:：是為]?\s*[^,，。!！?？\n]+|[\u4e00-\u9fff]{2,18}(?:有限公司|企業社|事務所)|[\u4e00-\u9fff]{2,4}(?:先生|小姐|女士)/gi,'〔已遮蔽〕').replace(/(?:我叫|我是|姓名[：:]?)\s*[一-龥]{2,4}|[A-Za-z]+(?=您好|你好)|(?:LINE|電話|手機|地址|統編|戶名|信箱)[:：]\s*[^，。\n]+/gi,'〔已遮蔽〕').replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+|[A-Z][12]\d{8}|\d[\d\s-]{5,}\d|[\u4e00-\u9fff]{2,8}(?:先生|小姐|有限公司)|[\u4e00-\u9fff]+(?:路|街|巷)\S*號/gi,'〔已遮蔽〕');
}
let currentTaskTurns=[];
let full=false,view='all',running=false,cancelled=false,library=null,rows=new Map(),uploads=new Set(),reading=false,started=false;
async function compactTask(active,rev){
 const box=$('#current-task');box.hidden=true;box.replaceChildren();
 if(full||runner||!/^U[a-f0-9]{32}$/.test(active))return;
 const data=await send({action:'dailyWork',entries:{mode:'current',room:active}}).catch(()=>null);
 if(full||disposed||rev!==generation||active!==room||!data?.id)return;
 box.hidden=false;window.mountServiceDaily(box,entries=>send({action:'dailyWork',entries}),{id:data.id,room:active,turns:()=>currentTaskTurns,home:()=>$('#daily-entry').click(),customer:openDailyCustomer});
}
function openDailyCustomer(id,uid){
 if(/^U[a-f0-9]{32}$/.test(uid||'')){void showClient({line_uid:uid});return;}
 window.open('https://taiwan-startup-park-staff.fangwl591021.workers.dev/#daily-person='+encodeURIComponent(id),'_blank','noopener');
}
function mountDaily(){
 window.mountServiceDaily($('#daily'),entries=>send({action:'dailyWork',entries}),{
  manager:allowed=>{$('#manager-link').hidden=!allowed;},
  customer:openDailyCustomer
 });
}
function display(next){
 if(!full||next!=='monitor'){resetLineView();closeMedia();$('#timeline').replaceChildren();}
 if(!full||next!=='monitor')resetPreview();
 view=next;
 if(full){$('#current-task').hidden=true;$('#current-task').replaceChildren();}else void compactTask(room,generation);
 document.body.classList.toggle('full',full);
 const desk=full&&view==='monitor';
 $('#desk').hidden=!desk;
 $('main').hidden=desk;
 $('nav').hidden=!full||desk;
 const editor=$('#draft');
 if(desk){
  $('#desk-draft').append(editor);editor.hidden=false;
  if(!library)selected=room;
  if(!runner){void showVisible().catch(()=>{});void loadMonitorClients();}
  renderList();renderThread();
 }else $('main').insertBefore(editor,$('#crm'));
 if((desk?selected:room)!==hintRoom){resetHint(true);hintRoom='';}
 if(!runner&&room&&view!=='daily'&&view!=='crm'&&!(full&&view==='all')&&(!desk||selected===room)){suggest(room,[...rows.values()]);void scan();}
 const overview=full&&view==='all';
 $('#overview').hidden=!overview;
 $('main').classList.toggle('overview',overview);
 for(const s of document.querySelectorAll('main > section'))s.hidden=full?s.id!==(view==='current'?'crm':view):['stats','archive'].includes(s.id);
 $('#daily').hidden=!full||view!=='daily';
 if(full&&view==='daily')mountDaily();else $('#daily').replaceChildren();
 if(overview)void loadOverview();else clearOverview();
 if(full&&['all','crm'].includes(view))showLeads(view);
 else clearLeads();
 $('#clients').hidden=!(full&&view==='crm');
 if(full&&view==='crm')$('#crm').hidden=true;
 for(const page of ['campaign','outcomes'])$('#'+page).hidden=!full||view!==page||!library;
 if(full&&library&&view==='campaign')void openCampaign();
 if(full&&library&&view==='outcomes')void showOutcomes();
 if(full&&view==='crm'){if(!$('#crm-list').childElementCount)void loadClients(0);}
 else clearClients();
 for(const b of document.querySelectorAll('nav button'))b.classList.toggle('active',b.dataset.view===view);
 $('#daily-entry').hidden=full;
 $('#expand').textContent=full?'縮小':'放大';
 window.scrollTo(0,0);
}
$('#daily-entry').onclick=()=>{full=true;parent.postMessage('full','https://chat.line.biz');display('daily');};
$('#expand').onclick=()=>{
 full=!full;parent.postMessage(full?'full':'compact','https://chat.line.biz');display(full?'daily':'all');
 if(full)refreshLibrary(generation);
};
for(const b of document.querySelectorAll('nav button'))b.onclick=()=>display(b.dataset.view);
function resetScan(){
 currentProfile={};
 rows=new Map();uploads=new Set();running=false;cancelled=false;reading=false;started=false;library=null;
 $('#history').textContent='掃描歷史對話';$('#progress').textContent='';$('#search-library').value='';
 drawLibrary();
}
const examples={
 '借址與工商登記':['收到補件通知怎麼辦？','確認通知機關、補件項目和期限。請承辦人核對可提供的文件，透過核准管道交付並記錄收件結果。'],
 '據點與預約':['預約參觀前要確認什麼？','詢問希望區域與可到訪時段，核對據點和接待人員的空檔，再回覆已確認的地點及時間。'],
 '租金與方案':['不同方案怎麼比較？','先確認地區、使用需求與租期，依當期價目表分列租金、押金及加購費用，核對報價有效期。'],
 '合約與簽約':['能由他人代簽嗎？','確認簽約主體及代理需求，交承辦人核對授權文件與適用規定，確認後才安排簽約。'],
 '遷址與變更':['遷出後怎麼辦理交接？','確認遷出進度，依合約核對所需證明、待結費用與文件交接，記錄未完成項目並追蹤。'],
 '發票與付款':['付款後尚未收到發票怎麼辦？','核對訂單及付款日期，請財務查詢入帳與開票狀態，再確認交付管道。不要求提供完整帳號。'],
 '續約與解約':['想提前解約怎麼辦？','確認租約與預計終止日，核對通知期限、遷址證明及結算條款。交主管確認後書面回覆，追蹤交接及結清。'],
 '信件與轉寄':['如何確認能否轉寄？','核對方案及可轉寄的信件類別，確認收件授權、費用和寄送方式，經客戶同意後再安排並留存紀錄。']
};
function drawLibrary(){
 for(const page of ['campaign','outcomes']){
  $('[data-view="'+page+'"]').hidden=!library;
  if(!library)$('#'+page).hidden=true;
 }
 if(full&&view==='crm'&&library)$('#crm-tabs').hidden=false;
 if(view!=='daily')$('#manager-link').hidden=!library;
 if(!library&&!runner)$('#sync-summary').textContent='需總管理員登入';
 const cases=$('#cases'),totals=$('#totals');
 const summary=$('#coverage');summary.replaceChildren();
 if(library?.coverage){
  line(summary,'strong',library.policy?.cutoff?'已飽和 · 僅更新新對話':'累積真實流程中');
  line(summary,'p',library.coverage.map(g=>g.category+' '+g.n+' 筆').join('　'));
  for(const g of library.coverage){
   if(g.n>=5)continue;
   const example=examples[g.category];
   if(!example||![g.category,...example].join(' ').includes($('#search-library').value.trim()))continue;
   const draft=line(summary,'details','');
   line(draft,'summary','補充草稿 · '+g.category+' · '+example[0]);
   line(draft,'p',example[1]);
   line(draft,'small','示範流程，非客戶案例。核對規定後再另行採用，不供 AI 擬稿。');
  }
 }
 cases.replaceChildren();totals.replaceChildren();
 if(!library){cases.textContent=totals.textContent='請以總管理員登入員工後台後按更新。';return;}
 for(const label of [...library.labels,'署名未確認']){
  const count=library.counts.find(c=>c.speaker===label);
  const item=line(totals,'div','');item.className='row';line(item,'span',label);line(item,'b',(count?.n||0)+' 則 · '+(count?.rooms||0)+' 間');
 }
 for(const c of library.cases){
  if(![c.category,c.question,c.answer,c.speaker].join(' ').includes($('#search-library').value.trim()))continue;
  const el=line(cases,'details','');line(el,'summary',(c.category?c.category+' · ':'')+c.question);
  line(el,'p',c.answer).style.whiteSpace='pre-line';line(el,'small',[c.speaker,c.label_time,c.approved?'已審核':'待審核'].join(' · '));
 }
 if(!cases.childElementCount)cases.textContent='沒有符合的問答';
}
$('#search-library').oninput=drawLibrary;
async function refreshLibrary(rev){
 const result=await send({action:'library',room}).catch(()=>null);
 if(rev!==generation)return;
 if(result?.expired||result?.denied&&library){resetLineView();invalidateOverview();invalidateDirectory();threads.clear();directory.clear();renderList();renderThread();}
 library=result?.labels?result:null;drawLibrary();
 if(full&&view==='crm'){
  $('#crm-tabs').hidden=!library;
  if(!library&&!$('#group-directory').hidden){clearGroups();selectDirectory('everyone');}
  else if(library&&!$('#group-directory').hidden&&!groupReady)void loadGroups();
 }
}
const normalize=s=>s.normalize('NFKC').replace(/\s/g,'');
function match(name){
 const matches=library?.labels.filter(s=>normalize(s)===normalize(name))||[];
 return matches.length===1?matches[0]:'署名未確認';
}
function collect(list){
 const merged=new Map();
 for(const r of list)if(r.id){
  const old=rows.get(r.id);
  if(withdrawals.has(room+'|'+r.id)&&r.role==='customer'){
   r.text=r.display='';r.media={kind:'訊息已收回',removed:true};
  }
  if(old&&old.role===r.role){
   if(r.media?.pending&&!old.media?.pending){merged.set(r.id,old);continue;}
   if(old.media?.thumb&&r.media?.kind===old.media.kind&&!r.media.thumb)r.media.thumb=old.media.thumb;
  }
  merged.set(r.id,r);
 }
 const first=rows.keys().next().value;
 if(first&&merged.has(first)&&list[0]?.id!==first)rows=new Map([...merged,...rows,...merged]);
 else if(running&&first&&!merged.has(first)&&!list.some(r=>rows.has(r.id)))rows=new Map([...merged,...rows]);
 else for(const [id,r] of merged)rows.set(id,r);
}
function organize(){
 const counts=new Map(),entries=[];pairs=[];let questions=[],answered=false,day='';
 for(const r of rows.values()){
  const date=r.time.match(/^\d{4}-\d\d-\d\d/)?.[0];
  if(r.media||r.role==='auto'||(day&&date&&day!==date)){questions=[];answered=false;}
  if(date)day=date;
  if(r.role==='auto')continue;
  if(r.role==='customer'){
   if(!r.text){questions=[];answered=false;continue;}
   if(answered){questions=[];answered=false;}
   if(r.text)questions.push(redact(r.text));
   continue;
  }
  const speaker=match(r.name);
  counts.set(speaker,(counts.get(speaker)||0)+1);
  const entry={id:r.id,speaker,time:r.time};
  if(questions.length&&r.text&&!/^(您好|你好)[，！! ]*我是.*(?:歡迎|感謝)/.test(r.text)){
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
 if(rev===generation&&!batch)await refreshLibrary(rev);
 return true;
}
const pause=ms=>new Promise(resolve=>{
 if(disposed){resolve();return;}
 const timer=setTimeout(()=>{delays.delete(timer);resolve();},ms);
 delays.set(timer,resolve);
});
// LINE runs in an inactive tab. Chromium heavily throttles chained page timers
// there, so let the extension service worker pace historical pagination.
async function historyPause(){
 const result=await send({action:'historyPause',room});
 if(!result?.ok)throw Error('背景歷史載入中斷');
}
async function scan(manual=false,inside=false,journeyOnly=false){
 if(disposed||batch&&!inside)return false;
 if(reading||running||!room)return;
 const rev=generation,active=room;
 reading=true;
 let profileChanged=false;
 const read=async(profile=false)=>{
  const res=await send({action:'scan',room:active,profile,previews:true});
  if(!res?.rows)throw Error();
  if(rev===generation&&profile&&res.profile){
   for(const key of ['displayName','avatar'])if(res.profile[key]&&currentProfile[key]!==res.profile[key]){
    currentProfile[key]=res.profile[key];profileChanged=true;
   }
   if(res.profile.rowKey){
    const cardKey=res.profile.rowKey===active?active:await mediaHash(res.profile.rowKey);
    if(rev===generation)currentProfile.cardKey=cardKey;
   }
  }
  // Check the saved message boundary before OCR.
  return res.rows;
 };
 try{
  if(!started||manual)await refreshLibrary(rev);
  if(rev!==generation)return;
  const list=await read(true);
  if(rev!==generation)return;
  const changed=profileChanged||list.some(r=>{
   const old=rows.get(r.id);
   if(!old||old.role!==r.role)return true;
   if(old.media?.removed)return false;
   if(r.media?.pending&&!old.media?.pending)return false;
   return old.name!==r.name||old.provider!==r.provider||old.display!==r.display||old.time!==r.time||old.media?.kind!==r.media?.kind||
    old.media?.name!==r.media?.name||old.media?.duration!==r.media?.duration||r.media?.thumb&&!old.media?.thumb;
  });
  collect(list);
  if(!runner&&!full&&active===room){
   const tail=list.slice(list.findLastIndex(m=>m.media||m.role==='auto')+1).slice(-8);
   currentTaskTurns=tail.filter(m=>['agent','customer'].includes(m.role)&&!m.media&&m.text?.trim())
    .map(m=>({role:m.role,text:[m.quoted?'引用：'+redact(m.quoted).slice(0,140):'',redact(m.text.replace(/負責人(?=雙證件|身分證|身份證)/g,'辦理人')).slice(0,492)].filter(Boolean).join('\n')}));
   $('#current-task .service-daily')?.onConversationChanged?.();
  }
  if(!runner&&view!=='crm'&&!(full&&view==='all')&&(!full||view!=='monitor'||selected===room))suggest(room,list);
  if(!library){resetLineView();started=true;if(!full){threads.clear();directory.clear();selected=room;}organize();keepThread();$('#progress').textContent='僅本機預覽。自動匯入需要總管理員工作階段。';return;}
  if(!runner){
   if(isGroup(active)&&(changed||manual||!started))void rememberGroup(active);
   if((changed||manual||!started)&&library&&room.startsWith('U')&&$('#status').dataset.tone==='linked')await capture(active,list,rev);
   if(rev!==generation)return;
   if(changed||manual||!started||!threads.has(room)){organize();keepThread();}
   started=true;
   $('#progress').textContent='目前聊天室 · '+rows.size+' 則訊息';
   void initSyncStatus();return;
  }
  if(!library.policy)throw Error('伺服器尚未支援進度保存');
  if(!list.length){$('#progress').textContent='等待 LINE OA 載入對話…';return;}
  if(journeyOnly){
   if(library.journeyComplete)return await capture(active,list,rev)&&await publishThread();
   running=true;cancelled=false;
   let idle=0,steps=0;
   const end=Date.now()+180000;
   while(rev===generation&&!cancelled&&!stopBatch&&idle<3&&steps<10000&&Date.now()<end){
    $('#progress').textContent='回補成交歷程 · 已讀 '+rows.size+' 則';
    tell(currentBatch+'成交歷程回補 · 已讀 '+rows.size+' 則 · 第 '+(steps+1)+' 頁');
    const result=await send({action:'older',room:active});
    if(!result?.ok)return false;
    await historyPause();
    if(rev!==generation||cancelled||stopBatch)return false;
    const before=rows.size;collect(await read());steps++;
    idle=rows.size===before?idle+1:0;
   }
   if(rev!==generation||cancelled||stopBatch)return false;
   if(!await capture(active,rows.values(),rev)||rev!==generation||stopBatch||!await publishThread())return false;
   if(idle<3)return false;
   const last=[...rows.values()].at(-1);
   if(!last?.id)return false;
   const result=await send({action:'signals',room:active,entries:[{kind:'followup',value:'歷程已回補',id:last.id,time:last.time||''}]});
   return result?.ok===true;
  }
  if(started&&!manual&&!changed)return;
  const {cursor,cutoff}=library.policy||{};
  let delta=await freshRows(list,cursor,cutoff);
  if(rev!==generation||stopBatch)return false;
  if(!await publishThread())return false;
  await capture(active,list,rev);
  if(!library||rev!==generation)return false;
  if(delta.found&&!delta.items.length){unchanged++;return true;}
  const backfill=!delta.found&&(!cutoff||delta.items.length===list.length);
  started=true;running=true;cancelled=false;
  $('#history').textContent='停止掃描';
  let idle=0,steps=0;
  const end=Date.now()+180000;
  if(backfill){
   organize();keepThread();
   while(rev===generation&&!cancelled&&!stopBatch&&idle<3&&steps<10000&&Date.now()<end){
    $('#progress').textContent='回溯中 · 已讀 '+rows.size+' 則，完成後會返回原位置';
    const result=await send({action:'older',room:active});
    if(!result?.ok)throw Error();
    steps++;
    await historyPause();
    if(rev!==generation||cancelled)return;
    const list=await read();
    if(rev!==generation)return;
    const before=rows.size;collect(list);
    const page=await freshRows(list,cursor,cutoff);
    if(page.found||(cutoff&&page.items.length<list.length))break;
    idle=rows.size===before?idle+1:0;
   }
   if(rev!==generation)return;
   await send({action:'restore',room:active});
  }
  if(rev!==generation||cancelled)return;
  if(!currentProfile.avatar){
   await read(true);
   if(rev!==generation||cancelled)return;
  }
  await capture(active,rows.values(),rev);
  if(!library||rev!==generation)return false;
  delta=await freshRows([...rows.values()],cursor,cutoff);
  const fresh=new Set(delta.items.map(m=>m.id));
  if(rev!==generation||stopBatch||steps>=10000||backfill&&Date.now()>=end&&idle<3)return false;
  if(!fresh.size){unchanged++;return true;}
  await readAttachments(delta.items,active,rev);
  if(rev!==generation||stopBatch)return false;
  const entries=organize().filter(e=>fresh.has(e.id));if(!await publishThread())return false;
  $('#progress').textContent='正在比對署名及儲存候選問答…';
  // Preserve staff counters only. Knowledge comes from redacted procedure summaries.
  let ok=await save(rev,entries.map(({id,speaker,time})=>({id,speaker,time})));
  const previous={...historyCounts};
  if(ok&&runner&&library&&rev===generation&&!cancelled&&!stopBatch)ok=await learnHistory(active,rev,fresh);
  if(ok&&runner&&library?.policy&&rev===generation&&!cancelled&&!stopBatch){
   const added=historyCounts.created-previous.created;
   const evaluated=added+historyCounts.duplicate-previous.duplicate;
   const mark=await mediaHash(delta.items.at(-1).id);
   const result=await send({action:'checkpoint',room:active,entries:[mark,added,evaluated]});
   if(result?.expired)library=null;
   if(!result?.ok||rev!==generation)return false;
   samples=result.samples||samples;
   if(!cutoff&&result.cutoff)saturation=true;
  }

  if(rev===generation)$('#progress').textContent=ok?(steps>=10000?'本輪達上限':'已掃描可載入內容')+' · '+rows.size+' 則訊息 · '+pairs.length+' 組問答，敏感或過長內容略過':'同步未完成，請重新掃描';
  return ok&&rev===generation&&steps<10000&&!cancelled;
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
$('#history').hidden=true;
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
scanTimer=setInterval(()=>{if(!runner&&!document.hidden&&full&&library)void checkActivity();if(!runner&&!document.hidden&&full&&view==='monitor'){void showVisible().catch(()=>{});if(library)void reconcileLine(threads.get(selected));}if(!runner&&!document.hidden){void reportStatus();if(room&&!$('#dialogues details[open]'))scan();}},3000);
