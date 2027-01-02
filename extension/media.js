// Keep attachment data out of dialogue pairs and the shared library.
const mediaLabel=m=>[m.kind,m.name,m.duration].filter(Boolean).join(' · ');
const mediaHash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))).map(n=>n.toString(16).padStart(2,'0')).join('');
const messageHash=async(uid,id)=>mediaHash(await mediaHash('U49da51a4939ff030504d002cd688dd0b|'+uid)+'|'+id);
let mediaDialog;
function closeMedia(){mediaDialog?.close();mediaDialog?.remove();mediaDialog=null;}
function showMedia(el,m,uid){
 const data=m.media;
 const preview=['圖片','貼圖','影片'].includes(data.kind);
 const valid=()=>!disposed&&(selected===uid||clientView?.uid===uid)&&el.isConnected;
 const load=src=>{
  const img=line(el,'img','');
  img.className='attachment';img.alt=data.kind;img.referrerPolicy='no-referrer';
  img.onclick=()=>openMedia(data,uid);
  img.onerror=()=>{img.remove();if(valid())missing();};
  img.src=src;
 };
 const missing=()=>{
  if(el.querySelector('.retry-image'))return;
  const box=line(el,'div','');box.className='retry-image';
  const status=line(box,'small','LINE 暫未提供可顯示的預覽。');
  const retry=line(box,'button','重新讀取圖片');
  retry.onclick=async()=>{
   retry.disabled=true;status.textContent='正在向 LINE 讀取…';
   try{
    let src;
    if(room===uid){
     src=(await send({action:'thumbnail',room,message:m.id}))?.thumb;
    }else if(/^U[a-f0-9]{32}$/.test(uid)){
     const res=await send({action:'readPersonal',room,uid});
     if(res?.uid===uid)src=res.rows?.find(v=>v.id===m.id&&v.media?.kind===data.kind)?.media.thumb;
    }
    if(!valid())return;
    if(src&&await decodes(src)&&valid()){
     data.thumb=src;box.remove();load(src);return;
    }
    status.textContent='LINE 未提供這張圖片，請至原對話確認檔案是否仍可查看。';
   }catch{status.textContent='讀取失敗，請檢查 LINE 登入狀態。';}
   finally{retry.disabled=false;}
  };
  if(uid!==room&&!uid.startsWith('U')){
   retry.remove();status.textContent='請在 LINE 原群組開啟此圖片。';
  }
 };
 if(data.thumb)load(data.thumb);
 else if(preview)missing();
 if(data.note&&(!data.thumb||!data.note.startsWith('未取得檔案')))line(el,'small',data.note);
 if(data.parsed)line(el,'button','查看私有解析').onclick=()=>openMedia(data,uid);
}
async function openMedia(data,uid){
 closeMedia();
 const dlg=mediaDialog=line(document.body,'dialog','');dlg.className='private-page';
 line(dlg,'button','關閉').onclick=closeMedia;
 line(dlg,'h3',mediaLabel(data));
 if(data.thumb){
  const photo=line(dlg,'img','');photo.referrerPolicy='no-referrer';photo.src=data.thumb;
 }
 dlg.showModal();
 if(!data.parsed)return;
 const note=line(dlg,'p','查詢中…');
 try{
  const key=await messageHash(uid,data.id);
  const result=await send({action:'documents',room:uid});
  if(mediaDialog!==dlg||selected!==uid&&clientView?.uid!==uid)return closeMediaIfSame();
  const pages=result.items.filter(p=>p.message_key===key).sort((a,b)=>a.page-b.page);
  note.textContent=pages.length?'阿里雲辨識結果，請核對原件。僅供內部查閱。':'尚無解析結果';
  for(const p of pages){
   line(dlg,'h4','第 '+p.page+' 頁 · '+({ready:'已辨識',pending:'處理中',failed:'辨識失敗'})[p.state]);
   for(const [k,v] of Object.entries(p.fields)){line(dlg,'strong',k);line(dlg,'p',v);}
  }
 }catch{note.textContent='請確認總管理員登入狀態後再試';}
 function closeMediaIfSame(){if(mediaDialog===dlg)closeMedia();}
}
async function readAttachments(list,uid,rev){
 const valid=()=>!disposed&&runner&&rev===generation&&!stopBatch&&!cancelled&&room===uid;
 for(const r of list){
  if(!valid())return;
  if(!['圖片','貼圖','影片','PDF'].includes(r.media?.kind)||r.role==='auto')continue;
  if(rows.get(r.id)?.media?.checked&&rows.get(r.id).media.kind===r.media.kind){r.media=rows.get(r.id).media;continue;}
  const m=r.media;m.checked=true;m.id=r.id;
  if(m.kind==='語音')continue;
  let doc,task;
  try{
   const asset=await send({action:'asset',room:uid,message:r.id});
   if(!valid())return;
   if(asset?.thumb&&asset.thumb.length<110000)m.thumb=asset.thumb;
   if(m.kind==='貼圖'||m.kind==='影片')continue;
   if(asset?.large){m.note='PDF 超過 10 MB，請人工核對';continue;}
   if(!asset?.pdf&&!asset?.image){m.note='未取得檔案，請至 LINE 核對原件或有效期限';continue;}
   if(asset.pdf){
    const lib=await import(chrome.runtime.getURL('pdf.min.mjs'));
    lib.GlobalWorkerOptions.workerSrc=chrome.runtime.getURL('pdf.worker.min.mjs');
    lib.GlobalWorkerOptions.rendererSrc=chrome.runtime.getURL('pdf.renderer.min.mjs');
    task=lib.getDocument({data:Uint8Array.from(atob(asset.pdf.split(',')[1]),c=>c.charCodeAt(0)),isEvalSupported:false,useSystemFonts:true,isOffscreenCanvasSupported:false,useWasm:false});
    doc=await task.promise;
   }
   const total=doc?.numPages||1;
   let ready=0;
   for(let page=1;page<=Math.min(total,15)&&valid();page++){
    let image=asset.image;
    if(doc){
     const pdfPage=await doc.getPage(page),base=pdfPage.getViewport({scale:1});
     const viewport=pdfPage.getViewport({scale:1600/Math.max(base.width,base.height)});
     const canvas=document.createElement('canvas');canvas.width=viewport.width;canvas.height=viewport.height;
     await pdfPage.render({canvas,canvasContext:canvas.getContext('2d'),viewport}).promise;
     image=canvas.toDataURL('image/jpeg',0.86);pdfPage.cleanup();
    }
    if(!valid())return;
    const res=await send({action:'vision',room:uid,message:r.id,page,image});
    if(res?.state)m.parsed=true;
    if(res?.state!=='ready'){m.note=res?.error||'辨識未完成，請核對原件';break;}
    ready++;
   }
   if(ready)m.note='已辨識 '+ready+' / '+total+' 頁'+(total>15?'，僅處理前 15 頁':'')+(m.note?' · '+m.note:'');
  }catch(e){m.note=e?.name==='PasswordException'?'PDF 已加密，請人工核對':'無法解析附件，請人工核對';}
  finally{if(task)await task.destroy().catch(()=>{});}
 }
}

// A chat URL UID and a webhook sender ID are different identifiers. Only exact
// customer message IDs are evidence. Never infer a link from message text.
let apiView,clientView;
const withdrawals=new Set();
const providerId=value=>typeof value==='string'&&/^\d{10,24}$/.test(value);
const apiId=m=>providerId(m.provider)?m.provider:m.id;
const incomingIds=messages=>[...new Set(messages.filter(m=>m.role==='customer').map(apiId).filter(providerId))].reverse();
const lastEvidence=new Map();
async function connectIncoming(uid,list,rev){
 const incoming=incomingIds(list);
 for(let i=0;i<incoming.length&&rev===generation&&room===uid&&!stopBatch;i+=80){
  const ids=incoming.slice(i,i+80);
  if(lastEvidence.get(uid)===ids.join(','))continue;
  const res=await send({action:'lineThread',target:uid,room,entries:{ids,linkOnly:true}}).catch(()=>null);
  if(res?.room!==uid||res.conflict)return;
  if(res.linked){lastEvidence.set(uid,ids.join(','));return;}
 }
}
function withdraw(uid,id){
 withdrawals.add(uid+'|'+id);
 const clear=m=>{
  if(m.role!=='customer'||apiId(m)!==id)return;
  withdrawals.add(uid+'|'+m.id);
  m.display='';m.text='';m.media={kind:'訊息已收回',id:m.id,removed:true};
 };
 if(uid===room)rows.forEach(clear);
 threads.get(uid)?.messages.forEach(clear);
 if(uid===selected||clientView?.uid===uid)closeMedia();
 if(uid===selected){resetHint();clearAnalysis();}
}
function newLineView(uid){
 return {uid,found:new Map(),checked:new Set(),previews:new Map(),objects:new Map(),busy:false,version:0};
}
function releaseView(state){
 if(!state)return;
 for(const value of state.objects.values())URL.revokeObjectURL(value.src);
 state.objects.clear();state.previews.clear();state.found.clear();
}
function releaseClientMedia(){
 if(clientView){releaseView(clientView);clientView=null;closeMedia();}
}
function resetLineView(){
 releaseView(apiView);apiView=null;previousTimeline=undefined;
}
function matchedLine(m,uid,state=apiView){
 if(m.role!=='customer')return;
 if(withdrawals.has(uid+'|'+apiId(m))||withdrawals.has(uid+'|'+m.id))return {removed:true};
 if(state?.uid!==uid||state===apiView&&(!library||selected!==uid))return;
 return state.found.get(apiId(m));
}
function apiLabel(event){
 if(event.removed)return '訊息已收回';
 if(event.text)return event.text;
 const d=event.detail;
 if(!d)return '舊訊息 · LINE 未提供類型';
 const duration=d.duration?Math.floor(d.duration/60000)+':'+String(Math.floor(d.duration/1000)%60).padStart(2,'0'):'';
 switch(d.type){
  case 'file':return ['檔案',d.fileName,d.fileSize?Math.ceil(d.fileSize/1024)+' KB':''].filter(Boolean).join(' · ');
  case 'location':return ['位置',d.title,d.address].filter(Boolean).join('\n');
  case 'sticker':return ['貼圖',d.text,d.stickerId?'#'+d.stickerId:''].filter(Boolean).join(' · ');
  case 'image':return '圖片';
  case 'video':return ['影片',duration].filter(Boolean).join(' · ');
  case 'audio':return ['語音',duration].filter(Boolean).join(' · ');
  default:return '請至 LINE 核對原始內容';
 }
}
function displayText(m,uid,state=apiView){
 const event=matchedLine(m,uid,state);
 if(event?.removed||m.media?.removed)return '訊息已收回';
 if(event?.text)return event.text;
 if(event?.detail&&!m.display)return apiLabel(event);
 if(event&&m.media?.pending)return apiLabel(event);
 if(!m.media||['文字','表情符號'].includes(m.media.kind))return m.display||m.text;
 if(m.display&&m.media.name&&m.display.includes(m.media.name))return m.display;
 return m.display&&m.display!==m.text?m.text+'\n'+m.display:m.text;
}
// The view model is disposable. Do not push webhook data into saved transcripts,
 // customer signals, suggestion prompts, or the shared knowledge library.
function retryLine(row,m,uid){
 const retry=line(row,'button','重新讀取訊息');
 if(uid!==room&&!uid.startsWith('U')){retry.remove();line(row,'small','請在 LINE 原群組確認。');return;}
 retry.onclick=async()=>{
  retry.disabled=true;
  const rev=generation;
  const data=await send(uid===room?{action:'scan',room,previews:true}:{action:'readPersonal',room,uid}).catch(()=>null);
  if(!retry.isConnected||rev!==generation||selected!==uid||disposed)return;
  const matches=(uid===room||data?.uid===uid?data?.rows||[]:[]).filter(r=>r.id===m.id&&r.role===m.role);
  apiView?.checked.delete(apiId(m));
  if(matches.length===1&&!matches[0].media?.pending){
   if(room===uid)collect(matches);
   Object.assign(m,formatThread(matches).messages[0]);renderList();renderThread();return;
  }
  if(library)void reconcileLine(threads.get(uid));
  retry.disabled=false;retry.textContent='再試一次';
  if(!row.querySelector('.unavailable'))line(row,'small','尚未讀到內容，請在 LINE 原對話確認。').className='unavailable';
 };
}

const localTime=at=>new Date(at+28800000).toISOString().slice(0,19).replace('T',' ');
function combinedThread(t,uid,state=apiView){
 if(state?.uid!==uid||!state?.found.size||state===apiView&&(!library||selected!==uid))return t;
 const messages=[...(t?.messages||[])],existing=new Set(messages.filter(m=>m.role==='customer').map(apiId));
 const extras=[...state.found.values()].filter(e=>!existing.has(e.id)).sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));
 if(!extras.length&&!messages.some(m=>matchedLine(m,uid,state)?.removed))return t;
 // Preserve original ordering within the same minute, and of undated DOM rows.
 for(const event of extras){
  const time=localTime(event.at),row={id:event.id,role:'customer',time,who:'客戶',text:apiLabel(event)};
  const before=messages.findIndex(m=>{
   const at=matchedLine(m,uid,state)?.at;
   return at?at>event.at:/^\d{4}-/.test(m.time)&&m.time.replace(/ (\d):/,' 0$1:')>time;
  });
  messages.splice(before<0?messages.length:before,0,row);
 }
 const last=messages.findLast(m=>!matchedLine(m,uid,state)?.removed&&!m.media?.removed);
 return {...t,uid,messages,pending:last?.role==='customer'};
}
function activeView(state){
 return !disposed&&(state===apiView&&selected===state.uid&&library&&full&&view==='monitor'||
  state===clientView&&state.ticket===detailRev&&drawer.open);
}
async function readThread(state,thread,older=false){
 if(state.busy||!activeView(state))return;
 const all=incomingIds(thread?.messages||[]);
 const ids=older?[]:all.filter(id=>!state.checked.has(id)).slice(0,80);
 if(!older&&!ids.length&&!state.linked&&Date.now()-state.last>=20000)ids.push(...all.slice(0,80));
 if(!older&&!ids.length&&Date.now()-state.last<20000)return;
 state.busy=true;
 try{
  const before=older?state.cursor:undefined;
  const data=await send({action:'lineThread',room,target:state.uid,entries:{ids,before}}).catch(()=>null);
  if(!activeView(state))return;
  state.last=Date.now();
  ids.forEach(id=>state.checked.add(id));
  if(data?.expired||data?.error||data?.room!==state.uid||!Array.isArray(data?.items)||data.conflict){
   if(data?.expired){library=null;invalidateOverview();}
   closeMedia();releaseView(state);state.signature='';state.more=false;state.linked=false;
   state.note=data?.conflict?'客戶對應有衝突，已暫停合併。':data?.expired?'登入已到期。':'暫時無法核對 LINE 來訊。';
   state.version++;return true;
  }
  const items=data.linked?data.items.filter(e=>providerId(e.id)&&Number.isSafeInteger(e.at)):[];
  const signature=JSON.stringify([data.linked,items,data.more]);
  if(!older&&state.signature===signature&&!state.note)return false;
  if(state.signature&&state.signature!==signature&&!older)closeMedia();
  if(!older){
   state.signature=signature;
   releaseView(state);
  }
  state.note='';state.linked=data.linked;
  for(const e of items){
   if(e.removed)withdraw(state.uid,e.id);
   state.found.set(e.id,e);
  }
  state.more=!!data.more&&items.length>0;
  if(state.more){const {id,at}=items.at(-1);state.cursor={id,at};}
  state.version++;
  return true;
 }finally{state.busy=false;}
}
async function reconcileLine(thread){
 if(apiView?.uid!==selected)resetLineView();
 if(!/^U[a-f0-9]{32}$/.test(selected)||!library||disposed||runner||thread&&thread.uid!==selected)return;
 const state=apiView||=newLineView(selected);
 if(await readThread(state,thread)&&apiView===state){
  if(!library)resetLineView();
  renderList();renderThread();
 }
}
function threadHeader(box,state){
 if(state.note)line(box,'small',state.note).className='line-note';
 if(!state.more)return;
 const btn=line(box,'button','載入更早的 LINE 來訊');btn.className='line-more';
 btn.onclick=async()=>{
  btn.disabled=true;
  const previous=box.scrollHeight;
  await readThread(state,threads.get(state.uid),true);
  if(!activeView(state))return;
  if(state===clientView)renderClientThread(state);
  else {renderList();renderThread();box.scrollTop+=box.scrollHeight-previous;}
 };
}
let previousTimeline;
function keepTimeline(box,t,search){
 const signature=JSON.stringify([selected,search,apiView?.version,apiView?.note,apiView?.found.size,
  t?.messages.map(m=>[m.id,m.display,m.text,m.time,m.who,m.media?.thumb?.length,m.media?.note])]);
 const reuse=signature===previousTimeline&&box.querySelector('.bubble')&&t;
 previousTimeline=signature;
 return !!reuse;
}
function showClientThread(box,uid,ticket){
 const state=clientView=Object.assign(newLineView(uid),{ticket});
 const heading=line(box,'div','');heading.className='row crm-thread-head';
 line(heading,'h3','LINE 對話紀錄');
 const refresh=line(heading,'button','更新對話');
 state.box=line(box,'div','');state.box.className='crm-thread';
 const load=async()=>{
  refresh.disabled=true;state.last=0;state.checked.clear();
  await readThread(state,threads.get(uid));
  if(!activeView(state))return;
  renderClientThread(state);refresh.disabled=false;
 };
 refresh.onclick=load;
 line(state.box,'small','正在核對這位客戶的來訊…');
 void load();
}
function renderClientThread(state){
 const box=state.box,uid=state.uid;
 box.replaceChildren();
 const thread=combinedThread(threads.get(uid),uid,state);
 if(!thread?.messages.length&&!state.note)line(box,'small','尚無可核對的來訊。同步此客戶對話後，系統會依訊息 ID 自動比對。');
 else if(!state.linked&&!state.note)line(box,'small','目前顯示 LINE 聊天室紀錄，尚未核對到同一則 API 來訊。');
 for(const m of [...thread?.messages||[]].reverse()){
  const row=line(box,'article','');row.className='crm-message '+m.role;
  renderIncoming(row,m,uid,state);
 }
 threadHeader(box,state);
}

function renderIncoming(row,m,uid,state){
 const event=matchedLine(m,uid,state),content=displayText(m,uid,state);
 const removed=event?.removed||m.media?.removed;
 if(content)line(row,'p',content);
 if(!removed){
  const local=m.media,kind=event?.detail?.type;
  if(!event?.text){
   if(local&&!local.pending&&(local.thumb||local.parsed||!event))showMedia(row,m,uid);
   if(event&&!local?.thumb)inlinePreview(row,event,state);
   if(local?.pending&&!event&&state!==clientView)retryLine(row,m,uid);
   const domFile=['PDF','檔案','影片','語音'].includes(local?.kind);
   if(event&&(!kind||['file','video','audio','image'].includes(kind))||domFile)
    mediaControl(row,m,uid,state,event);
  }
  if(!local?.thumb)inlineLink(row,content);
 }
 const when=event?.at?localTime(event.at):m.time;
 line(row,'small',[m.who,when,event?'LINE API':''].filter(Boolean).join(' · '));
}
function inlineLink(row,value){
 if(!/^https:\/\/\S+$/i.test(value))return;
 let url;
 try{url=new URL(value);}catch{return;}
 if(url.username||url.password||url.port)return;
 const image=/\.(jpe?g|png|gif|webp|avif)$/i.test(url.pathname);
 const type=image?'img':/\.(mp4|webm)$/i.test(url.pathname)?'video':/\.(mp3|wav|ogg|m4a)$/i.test(url.pathname)?'audio':'';
 if(!type)return;
 const load=()=>{
  const el=line(row,type,'');el.referrerPolicy='no-referrer';
  if(image){
   el.alt='連結圖片';el.className='attachment';el.loading='lazy';
   el.onclick=()=>openMedia({kind:'連結圖片',thumb:url.href});
  }else{el.controls=true;el.preload='none';}
  el.onerror=()=>{el.remove();line(row,'small','無法預覽此連結，原網址已保留。');};
  el.src=url.href;
 };
 // Don't silently contact arbitrary senders' tracking hosts.
 if(image&&['media.nownews.com','stickershop.line-scdn.net'].includes(url.hostname))load();
 else{
  const b=line(row,'button',image?'載入連結圖片':type==='video'?'載入連結影片':'載入連結音訊');
  b.onclick=()=>{b.remove();load();};
 }
}
function inlinePreview(row,event,state){
 if(event.removed||!state)return;
 if(event.detail?.type==='sticker'&&/^\d{1,24}$/.test(event.detail.stickerId||'')){
  const img=line(row,'img','');img.className='attachment';img.alt='貼圖';img.loading='lazy';img.referrerPolicy='no-referrer';
  img.onerror=()=>{img.remove();line(row,'small','LINE 未提供貼圖圖檔。');};
  img.onclick=()=>openMedia({kind:'貼圖',thumb:img.src});
  img.src='https://stickershop.line-scdn.net/stickershop/v1/sticker/'+event.detail.stickerId+'/iPhone/sticker.png';
  return;
 }
 if(event.detail&&!['image','video'].includes(event.detail.type))return;
 const result=line(row,'div','');result.className='api-preview';
 const valid=()=>activeView(state)&&result.isConnected&&state.found.get(event.id)===event;
 const attempt=async()=>{
  if(!valid())return;
  result.replaceChildren();line(result,'small','讀取預覽中…');
  let read=state.previews.get(event.id);
  if(!read){
   read=send({action:'linePreview',target:state.uid,room,entries:event.id}).catch(()=>null);
   state.previews.set(event.id,read);
  }
  const res=await read;
  if(!valid())return;
  result.replaceChildren();
  if(res?.id===event.id&&/^data:image\/(jpeg|png|webp|gif|avif);base64,/.test(res.thumb)&&await decodes(res.thumb)&&valid()){
   const photo=line(result,'img','');
   photo.className='attachment';photo.src=res.thumb;photo.alt='LINE 預覽';
   photo.onclick=()=>openMedia({kind:'LINE 預覽',thumb:res.thumb},state.uid);
   return;
  }
  line(result,'small',res?.error||'LINE 未提供預覽，可嘗試讀取原檔。');
  line(result,'button','重試預覽').onclick=()=>{state.previews.delete(event.id);void attempt();};
 };
 if(state.previews.has(event.id)||state.previews.size<24)void attempt();
 else line(result,'button','讀取 LINE 預覽').onclick=attempt;
}
function mediaControl(row,m,uid,state,event){
 const type=event?.detail?.type||({'影片':'video','圖片':'image','語音':'audio','PDF':'file','檔案':'file'})[m.media?.kind];
 const label=({image:'檢視原圖',audio:'載入語音',video:'載入影片',file:'下載附件'})[type]||'讀取原始內容';
 const area=line(row,'div','');area.className='file-controls';
 const key=event?.id||m.id;
 const valid=()=>!disposed&&area.isConnected&&(!state||activeView(state))&&!withdrawals.has(uid+'|'+key);
 const render=(file,download)=>{
  area.replaceChildren();
  const {src,mime}=file;
  const player=mime.split('/')[0];
  if(player==='image'){
   const img=line(area,'img','');img.className='attachment';img.src=src;img.alt='原圖';
   img.onclick=()=>openMedia({kind:'原圖',thumb:src},uid);
   img.onerror=()=>{img.remove();line(area,'small','無法預覽，請下載原檔。');};
   row.querySelector('.api-preview')?.remove();
  }else if(['audio','video'].includes(player)){
   const el=line(area,player,'');el.controls=true;el.preload='metadata';el.src=src;
   el.onerror=()=>{el.remove();line(area,'small','瀏覽器無法播放，請下載原檔。');};
  }
  const name=event?.detail?.fileName||m.media?.name||'LINE-'+key.slice(-6)+'.'+(mime.split('/')[1]||'bin');
  const a=line(area,'a','下載原檔');a.href=src;a.download=name.replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e]/g,'_');
  if(download)a.click();
 };
 const cached=state?.objects.get(key);
 if(cached){render(cached,false);return;}
 const btn=line(area,'button',label),status=line(area,'small','');
 btn.onclick=async()=>{
  btn.disabled=true;status.textContent='正在讀取…';
  try{
   let res=event?await send({action:'lineContent',target:uid,room,entries:key}):null;
   if(!valid())return;
   if(!res?.payload&&!res?.expired&&room===uid&&(!event||res?.fallback)){
    const local=await send({action:'localMedia',room,message:m.id});
    if(local?.id===m.id&&local.payload)res={...local,id:key};
   }
   if(!valid())return;
   if(!res?.payload||res.id!==key){
    status.textContent=res?.error||(res?.expired?'登入已到期，請重新登入。':'請在 LINE 原對話開啟此附件，或確認檔案是否已過期。');
    return;
   }
   const mime=/^(image\/(png|jpeg|webp|avif|gif)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|aac|x-m4a|wav|webm))$/.test(res.mime)?res.mime:'application/octet-stream';
   const pieces=[];
   for(let i=0;i<res.payload.length;i+=65536)pieces.push(Uint8Array.from(atob(res.payload.slice(i,i+65536)),c=>c.charCodeAt(0)));
   const src=URL.createObjectURL(new Blob(pieces,{type:mime}));
   const file={src,mime};
   if(state){
    let bytes=pieces.reduce((n,p)=>n+p.byteLength,0);
    for(const old of state.objects.values())bytes+=old.size;
    for(const [id,old] of state.objects){
     if(bytes<=64*1024*1024)break;
     URL.revokeObjectURL(old.src);state.objects.delete(id);bytes-=old.size;
    }
    state.objects.set(key,{...file,size:pieces.reduce((n,p)=>n+p.byteLength,0)});
   }
   else setTimeout(()=>URL.revokeObjectURL(src),300000);
   render(file,type==='file');
  }catch{status.textContent='讀取失敗，請再試一次。';}
  finally{btn.disabled=false;}
 };
}
