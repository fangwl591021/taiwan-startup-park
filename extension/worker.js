const site='https://taiwan-startup-park-staff.fangwl591021.workers.dev';
const slot=chrome.extension.inIncognitoContext?'privateJob':'regularJob';
const job=async()=> (await chrome.storage.session.get(slot))[slot]||{};
const storeJob=j=>chrome.storage.session.set({[slot]:j});
let lock=Promise.resolve(),transcripts=new Map(),listing=new Map(),sequence=0;
function serial(fn){
 const pending=lock.then(fn,fn);lock=pending.catch(()=>{});return pending;
}
async function track(j,state){
 if(typeof j.originRoom!=='string')return;
 const entries={...j.counts,run:j.run,state,mode:j.crmOnly?'crm':'history'};
 const ack=await request({action:'crmSyncStatus',room:j.originRoom,oa:'U49da51a4939ff030504d002cd688dd0b',entries}).catch(()=>null);
 j.unconfirmed=!ack?.ok;
 j.lastSent=Date.now();
}
async function finish(j,note){
 const id=j.id;
 const ended={note,running:false,run:j.run,version:sequence,counts:j.counts,originRoom:j.originRoom,crmOnly:j.crmOnly,terminal:j.terminal||'stopped',unconfirmed:true};
 await storeJob(ended);
 if(id){
  const tab=await chrome.tabs.get(id).catch(()=>null);
  if(tab&&!tab.active&&tab.url?.startsWith('https://chat.line.biz/U49da51a4939ff030504d002cd688dd0b/')&&['','chat'].includes(new URL(tab.url).pathname.split('/')[2]))await chrome.tabs.remove(id).catch(()=>{});
 }
 await track(ended,ended.terminal);
 await storeJob(ended);
}
chrome.tabs.onRemoved.addListener(id=>serial(async()=>{
 const j=await job();
 if(j.id===id)await finish(j,'背景分頁已關閉，掃描停止');
}));
chrome.tabs.onActivated.addListener(({tabId})=>serial(async()=>{
 const j=await job();
 if(j.id===tabId)await finish(j,'已切到掃描分頁，背景作業停止');
}));
chrome.tabs.onUpdated.addListener((id,change)=>{if(change.status==='complete')serial(async()=>{
 const j=await job();
 if(j.id!==id)return;
 const ok=await chrome.tabs.sendMessage(id,{action:'runner'},{frameId:0}).catch(()=>false);
 if(!ok)await finish(j,'背景分頁未能連接 LINE OA，請檢查登入狀態');
});});
async function control(msg,tab,room){
 let j=await job();
 if(j.running&&msg.action!=='report'&&msg.action!=='stop'){
  const scanTab=await chrome.tabs.get(j.id).catch(()=>null);
  if(!scanTab||j.lastBeat&&Date.now()-j.lastBeat>180000){
   await finish(j,scanTab?'背景掃描超過三分鐘未回報，已停止並保留進度':'背景分頁已關閉，掃描停止');
   j=await job();
  }
 }
 if(msg.action==='status'&&!j.running&&j.unconfirmed&&Date.now()-(j.lastSent||0)>30000){
  await track(j,j.terminal||'stopped');await storeJob(j);
 }
 if(msg.action==='start'){
  if(j.running||(!msg.manual&&j.run))return j;
  if(msg.room!==room||!tab.active)return {stale:true};
  const check=await handle({action:'library',room},tab.id);
  if(!check?.labels)return {note:'總管理員登入失效'};
  const url=new URL(tab.url);
  url.hash='';url.search='';
  const bg=await chrome.tabs.create({windowId:tab.windowId,active:false,url:url.href});
  const state={originRoom:room,crmOnly:!!msg.crmOnly,id:bg.id,run:Date.now(),lastBeat:Date.now(),running:true,note:'正在載入背景聊天室…'};
  sequence=Math.max(sequence,j.version||0);await storeJob(state);
  await track(state,'started');await storeJob(state);
  await chrome.tabs.sendMessage(bg.id,{action:'runner'},{frameId:0}).catch(()=>{});
  return state;
 }
 if(msg.action==='stop'&&j.id&&j.id!==tab.id){
  await finish(j,'背景掃描已停止');return job();
 }
 if(msg.action==='report'&&j.id===tab.id){
  if(msg.progress){
   const {state,...counts}=msg.progress;
   j.lastBeat=Date.now();
   j.counts=counts;
   if(state!=='running')j.terminal=state;
   if(!j.terminal&&(msg.flush||Date.now()-(j.lastSent||0)>15000))await track(j,'running');
   await storeJob(j);
  }
  sequence=Math.max(sequence,j.version||0);
  if(Array.isArray(msg.list)){
   for(const item of msg.list){
    if(!item.key)continue;
    if(item.uid&&item.key!==item.uid)listing.delete(item.key);
    listing.set(item.uid||item.key,{...item,seq:++sequence});
   }
   j.version=sequence;
   await storeJob(j);
  }
  if(msg.thread?.uid===room&&room){
   if(msg.thread.key)listing.delete(msg.thread.key);
   listing.delete(room);
   const earlier=transcripts.get(room);
   transcripts.set(room,{...msg.thread,avatar:msg.thread.avatar||earlier?.avatar||'',seq:++sequence});
   j.version=sequence;
   j.completed=(j.completed||0)+1;
   await storeJob(j);
   if(transcripts.size>500)transcripts.delete(transcripts.keys().next().value);
  }
  if(msg.done)await finish(j,msg.note);
  else if(msg.note)await storeJob({...j,note:msg.note});
  return {ok:true,accepted:!!room&&msg.thread?.uid===room};
 }
 return {...j,runner:j.id===tab.id};
}
chrome.action.onClicked.addListener(tab=>chrome.tabs.sendMessage(tab.id,{action:'toggle'}).catch(()=>{}));
chrome.runtime.onMessage.addListener((msg,s,reply)=>{
 if(s.id!==chrome.runtime.id||s.url!==chrome.runtime.getURL('panel.html')||!s.tab)return;
 handle(msg,s.tab.id).then(reply).catch(()=>reply({error:'連線失敗，請按更新再試。'}));return true;
});
// A CRM record may not be mounted in the virtual LINE list. Load only the
// requested personal room in the same window/session, without starting a scan.
const previews=new Map();
async function readPersonal(tab,uid){
 const oa='U49da51a4939ff030504d002cd688dd0b';
 if(!tab.active||!/^U[a-f0-9]{32}$/.test(uid)||uid===oa||(await job()).id===tab.id)return {error:'無法開啟此對話'};
 const key=Symbol();
 previews.set(tab.id,key);
 const current=()=>previews.get(tab.id)===key;
 const url='https://chat.line.biz/'+oa+'/chat/'+uid;
 let bg,owned=true;
 const release=info=>{if(bg&&info.tabId===bg.id)owned=false;};
 chrome.tabs.onActivated.addListener(release);
 try{
  const access=await request({action:'lookup',oa,room:uid});
  if(!current())return {stale:true};
  if(!access?.person)return {error:access?.expired?'請重新登入工作台':'此對話尚未連結可檢視的 CRM 客戶'};
  bg=await chrome.tabs.create({windowId:tab.windowId,active:false,url});
  const deadline=Date.now()+18000;
  let ready=0;
  while(current()&&owned&&Date.now()<deadline){
   await new Promise(resolve=>setTimeout(resolve,300));
   const state=await chrome.tabs.get(bg.id);
   if(state.active||!owned){owned=false;return {stale:true};}
   if(state.status!=='complete')continue;
   if(state.url?.split(/[?#]/)[0].replace(/\/$/,'')!==url)return {error:'LINE 未開啟指定對話，請確認官方帳號與登入狀態'};
   const data=await chrome.tabs.sendMessage(bg.id,{action:'preview',room:uid},{frameId:0}).catch(()=>null);
   if(!current()||!owned)return {stale:true};
   if(data?.uid!==uid||!data.rows?.length)continue;
   if((!data.profile?.avatar||data.rows.some(v=>v.media?.pending||['圖片','貼圖'].includes(v.media?.kind)&&!v.media.thumb))&&++ready<7)continue;
   const final=await chrome.tabs.get(bg.id);
   if(final.url!==state.url||final.active||!owned||!current())return {stale:true};
   return data;
  }
  return current()?{error:'LINE 尚未提供訊息，請確認對話是否仍可查看'}:{stale:true};
 }finally{
  if(current())previews.delete(tab.id);
  if(bg&&owned){
   const t=await chrome.tabs.get(bg.id).catch(()=>null);
   if(t&&!t.active&&owned&&t.url?.startsWith('https://chat.line.biz/'))await chrome.tabs.remove(bg.id).catch(()=>{});
  }
  chrome.tabs.onActivated.removeListener(release);
 }
}
// A fresh inactive document provides a UID boundary when LINE's sidebar has no UID attribute.
async function syncOfficial(tab,oa,room){
 const url='https://chat.line.biz/'+oa+'/chat/'+room;
 async function allowed(){
  const t=await chrome.tabs.get(tab.id).catch(()=>null);
  return t&&!t.active&&t.url===tab.url&&(await job()).id===tab.id;
 }
 if(!await allowed())return {stale:true};
 const read=(id,direct)=>chrome.tabs.sendMessage(id,{action:'readOfficialProfile',room,direct},{frameId:0}).catch(()=>null);
 const observedAt=Date.now();
 let data=await read(tab.id,false),helper,owned=true;
 const activated=({tabId})=>{if(helper?.id===tabId)owned=false;};
 chrome.tabs.onActivated.addListener(activated);
 try{
  if(!data&&await allowed()){
   helper=await chrome.tabs.create({windowId:tab.windowId,active:false,url});
   const end=Date.now()+16000;
   while(owned&&Date.now()<end&&await allowed()){
    const t=await chrome.tabs.get(helper.id);
    if(t.active||t.url&&t.url!==url)break;
    if(t.status==='complete'&&t.url===url){data=await read(helper.id,true);break;}
    await new Promise(resolve=>setTimeout(resolve,180));
   }
   const t=await chrome.tabs.get(helper.id).catch(()=>null);
   if(!owned||!t||t.active||t.url!==url)return {stale:true};
  }
  if(data?.uid!==room||!await allowed())return {incomplete:true};
  return request({action:'officialProfile',oa,room,entries:{...data,observedAt}});
 }finally{
  const t=helper&&await chrome.tabs.get(helper.id).catch(()=>null);
  if(owned&&t&&!t.active&&t.url===url)await chrome.tabs.remove(t.id).catch(()=>{});
  chrome.tabs.onActivated.removeListener(activated);
 }
}
async function handle(msg,id){
 const tab=await chrome.tabs.get(id),m=tab.url?.match(/^https:\/\/chat\.line\.biz\/(U49da51a4939ff030504d002cd688dd0b)\/chat\/([UCR][a-f0-9]{32})(?:[/?#]|$)/);
 const room=m?.[2]||'';
 const atList=!room&&tab.url?.split(/[?#]/)[0].replace(/\/$/,'').match(/\/U49da51a4939ff030504d002cd688dd0b(?:\/chat)?$/)&&tab.url.startsWith('https://chat.line.biz/');
 if((atList||room)&&msg.room===room){
  if(msg.action==='readPersonal')return readPersonal(tab,msg.uid);
  if(msg.action==='cancelPreview'){previews.delete(id);return {ok:true};}
  if(msg.action==='visible')return chrome.tabs.sendMessage(id,{action:'rooms',room,mode:'read'},{frameId:0});
  if(msg.action==='openVisible'&&tab.active&&(await job()).id!==id)
   return chrome.tabs.sendMessage(id,{action:'openVisible',room,uid:msg.uid,key:msg.key},{frameId:0});
 }
 if((atList||room)&&msg.room===room&&['lineThread','linePreview','lineContent'].includes(msg.action)){
  const target=msg.target;
  const linking=msg.action==='lineThread'&&msg.entries?.linkOnly===true;
  if(!/^U[a-f0-9]{32}$/.test(target)||(!tab.active&&!(linking&&room===target&&(await job()).id===id)))return {stale:true};
  const result=await request({action:msg.action,oa:'U49da51a4939ff030504d002cd688dd0b',room:target,entries:msg.entries});
  const current=await chrome.tabs.get(id);
  return (current.active||linking)&&current.url===tab.url?result:{stale:true};
 }
 if(room&&tab.active&&msg.room===room&&msg.action==='localMedia'){
  return chrome.tabs.sendMessage(id,{action:'localMedia',room,message:msg.message},{frameId:0});
 }
 if(msg.action==='rememberGroup'&&msg.room===room&&/^[CR][a-f0-9]{32}$/.test(room)){
  const scanning=(await job()).id===id;
  if(scanning===tab.active)return {stale:true};
  const contact=await chrome.tabs.sendMessage(id,{action:'contact',room},{frameId:0});
  const current=await chrome.tabs.get(id);
  if(!contact||current.url!==tab.url||current.active!==tab.active)return {stale:true};
  return request({action:'rememberGroup',oa:m[1],room,displayName:contact.displayName||''});
 }
 if(msg.action==='dailyWork'&&msg.entries?.turns!==undefined&&(!room||msg.entries.room!==room))return {stale:true};
 if((atList||room)&&tab.active&&msg.action==='dailyWork')return request({action:'dailyWork',oa:'U49da51a4939ff030504d002cd688dd0b',room:'',entries:msg.entries});
 if((atList||room)&&tab.active&&['leadList','activityStamp','crmList','groupList','serviceReview','crmDetail','crmFollowup'].includes(msg.action)){
  const detail=msg.action==='crmDetail'||msg.action==='crmFollowup';
  if(detail&&!/^U[a-f0-9]{32}$/.test(msg.target))return {stale:true};
  return request({action:msg.action==='crmDetail'?'lookup':msg.action,oa:'U49da51a4939ff030504d002cd688dd0b',
   room:detail?msg.target:'',query:msg.action==='crmDetail'?'service-history':msg.query,entries:msg.entries,person:msg.person});
 }
 if((atList||room)&&msg.action==='overview'&&tab.active)return request({action:'overview',room:'',oa:'U49da51a4939ff030504d002cd688dd0b'});
 if(atList&&['library','insights'].includes(msg.action))return request({action:msg.action,room:'',oa:'U49da51a4939ff030504d002cd688dd0b'});
 if(msg.action==='context'){const j=await job();return {room,runner:j.id===id,crmOnly:j.id===id&&!!j.crmOnly};}
 if(msg.action==='historyPause'){
  if(!room||msg.room!==room||tab.active||(await job()).id!==id)return {stale:true};
  await new Promise(resolve=>setTimeout(resolve,1250));
  return {ok:(await job()).id===id};
 }
 if(['start','stop','report','status'].includes(msg.action))return (room||atList)?serial(()=>control(msg,tab,room)):{stale:true};
 if(['checkpoint','rooms','older','select','restore','history','vision','asset'].includes(msg.action)&&(tab.active||(await job()).id!==id))return {error:'僅供背景掃描'};
 if(msg.action==='transcripts'&&(room||atList)){
  const check=await request({action:'me'});
  if(!check?.admin)return {expired:true};
  const since=Number(msg.since)||0;
  const items=[...transcripts.values(),...listing.values()].filter(t=>t.seq>since)
   .sort((a,b)=>a.seq-b.seq).slice(0,26);
  return {items:items.slice(0,25),more:items.length>25};
 }

 if(room&&msg.action==='documents'&&transcripts.has(msg.room))return request({action:'documents',room:msg.room,oa:m[1]});
 if(atList&&msg.room===''&&['rooms','select'].includes(msg.action))return chrome.tabs.sendMessage(id,{action:msg.action,room,mode:msg.mode,key:msg.key,offset:msg.offset},{frameId:0});
 if((!room&&!(atList&&msg.action==='registerListed'))||room!==msg.room)return {stale:true};
 if(msg.action==='officialProfile'&&/^U[a-f0-9]{32}$/.test(room)&&room!==m[1])return syncOfficial(tab,m[1],room);
 if(msg.action==='hint'||msg.action==='learn'){
  const background=(await job()).id===id;
  if(background?(tab.active||msg.action!=='learn'||msg.target!==room):!tab.active)return {stale:true};
  if(msg.target!==room){
   if(!transcripts.has(msg.target))return {stale:true};
   if(msg.action==='learn')return request({action:'learn',oa:m[1],room:msg.target,entries:msg.entries});
  }
 }
 if(msg.action==='crmClassify'&&tab.active&&/^U[a-f0-9]{32}$/.test(msg.target))return request({action:'crmClassify',oa:m[1],room:msg.target,entries:msg.entries});
 if(msg.action==='registerListed'){
  if(msg.room!==room||tab.active||(await job()).id!==id)return {error:'非背景作業'};
  const page=await chrome.tabs.sendMessage(id,{action:'rooms',room,mode:'read'},{frameId:0});
  const wanted=new Set((msg.uids||[]).slice(0,5));
  const results=[];
  for(const item of page.items){
   if(!item.direct||!wanted.delete(item.uid)||!/^U[a-f0-9]{32}$/.test(item.uid)||item.uid==='U49da51a4939ff030504d002cd688dd0b')continue;
   if((await job()).id!==id||(await chrome.tabs.get(id)).active)break;
   const name=item.name||'';
   const displayName=name.length<=100&&!/…|\.\.\./.test(name)&&name!==item.uid?name:'';
   const r=await request({action:'autoCreate',oa:'U49da51a4939ff030504d002cd688dd0b',room:item.uid,displayName}).catch(()=>null);
   if(r?.expired)return {expired:true};
   if(r?.ok)results.push({uid:item.uid,existing:r.existing,needsName:r.needsName});
  }
  return {results};
 }
 if(['asset','scan','older','restore','rooms','select','thumbnail'].includes(msg.action))return await chrome.tabs.sendMessage(id,{action:msg.action,room,message:msg.message,mode:msg.mode,key:msg.key,offset:msg.offset,profile:msg.profile,previews:msg.previews},{frameId:0});
 let displayName='';
 const auto=msg.action==='autoCreate';
 if(auto||msg.action==='create'){
  const runner=(await job()).id===id;
  if(!room.startsWith('U')||room===m[1]||(auto?(!runner||tab.active):runner))return {error:'僅限個人聊天室建檔'};
  const contact=await chrome.tabs.sendMessage(id,{action:'contact',room},{frameId:0});
  const current=await chrome.tabs.get(id);
  if(!contact||current.url!==tab.url||(auto&&(current.active||(await job()).id!==id)))return {stale:true};
  displayName=contact.displayName||'';
  if(auto&&!displayName&&msg.verifiedRoom===room&&typeof msg.listName==='string'&&msg.listName.length<=100&&!/[…]|\.\.\.|[\r\n]/.test(msg.listName)&&msg.listName!==room)displayName=msg.listName.trim();
 }
 if(!['insights','campaigns','audience','campaignSave','campaignApprove','campaignReview','campaignSend','signals','checkpoint','autoCreate','create','lookup','search','link','unlink','case','history','library','documents','vision','hint','learn'].includes(msg.action))return {error:'未開放此功能'};
 const body={action:msg.action,oa:m[1],room,displayName:displayName||undefined,entries:msg.entries,query:msg.query,person:msg.person,answer:msg.answer,speaker:msg.speaker,time:msg.time};
 if(msg.action==='vision')Object.assign(body,{message:msg.message,page:msg.page,image:msg.image});
 return request(body);
}
async function request(body){
 const vision=body.action==='vision';
 const res=await fetch(site+'/api/staff-panel-session',{method:'POST',headers:{...(vision?{'X-TSP-Document':'1'}:body.action==='officialProfile'?{'X-TSP-Profile':'1'}:{}),'Content-Type':'application/json','X-Requested-With':'tsp-panel'},body:JSON.stringify(body),cache:'no-store',credentials:'include',redirect:'error',signal:AbortSignal.timeout(vision||body.action==='lineContent'?50000:body.action==='dailyWork'&&body.entries?.mode==='brief'?24000:['hint','learn'].includes(body.action)?24000:15000)});
 if(res.status===401)return {expired:true};
 if(body.action==='lineContent'){
  if(!res.ok)return {fallback:res.status===410,error:res.status===413?'原檔超過 32 MB，請至 LINE 開啟。':'LINE 未提供原檔，可能已收回或過期。'};
  const bytes=new Uint8Array(await res.arrayBuffer());
  if(!bytes.length||bytes.length>33554432)return {error:'請至 LINE 開啟原檔。'};
  let payload='';
  for(let i=0;i<bytes.length;i+=49152)payload+=btoa(String.fromCharCode(...bytes.subarray(i,i+49152)));
  return {id:body.entries,mime:res.headers.get('content-type'),payload};
 }
 const data=await res.json();
 return res.ok?data:{denied:res.status===403,error:data.error||'未能取得資料'};
}
