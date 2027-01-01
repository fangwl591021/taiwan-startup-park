// Keep attachment data out of dialogue pairs and the shared library.
const mediaLabel=m=>[m.kind,m.name,m.duration].filter(Boolean).join(' · ');
const mediaHash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))).map(n=>n.toString(16).padStart(2,'0')).join('');
const messageHash=async(uid,id)=>mediaHash(await mediaHash('U49da51a4939ff030504d002cd688dd0b|'+uid)+'|'+id);
let mediaDialog;
function closeMedia(){mediaDialog?.close();mediaDialog?.remove();mediaDialog=null;}
function showMedia(el,m,uid){
 const data=m.media;
 const preview=['圖片','貼圖','影片'].includes(data.kind);
 const valid=()=>!disposed&&selected===uid&&el.isConnected;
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
  if(mediaDialog!==dlg||selected!==uid)return closeMediaIfSame();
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

// Platform API results are scoped to one selected thread and one live admin
// session. They never become input to CRM, hints, transcript reports or learning.
let apiView,apiDialog;
// On switching threads only the removal markers survive. Never reuse API data.
const withdrawals=new Set();
function withdraw(uid,id){
 withdrawals.add(uid+'|'+id);
 const clear=m=>{
  if(m?.role!=='customer')return;
  m.display='';m.text='';m.media={kind:'訊息已收回',id,removed:true};
 };
 if(uid===room)clear(rows.get(id));
 clear(threads.get(uid)?.messages.find(m=>m.id===id));
 if(uid===selected){closeMedia();resetHint();clearAnalysis();}
}
function resetLineView(){
 apiView=null;
 apiDialog?.close();apiDialog?.remove();apiDialog=null;
}
const providerId=value=>typeof value==='string'&&/^\d{10,24}$/.test(value);
function matchedLine(m,uid){
 if(m.role!=='customer')return;
 if(withdrawals.has(uid+'|'+m.id))return {removed:true};
 if(!library||selected!==uid||apiView?.uid!==uid)return;
 return apiView.found.get(m.id);
}
function apiLabel(event){
 if(event.removed)return '訊息已收回';
 if(event.text)return event.text;
 const d=event.detail;
 if(!d)return '這則舊紀錄只保留了訊息 ID';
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
function displayText(m,uid){
 const event=matchedLine(m,uid);
 if(event?.removed||m.media?.removed)return '訊息已收回';
 if(event?.text&&!m.media?.thumb)return event.text;
 if(event&&(m.media?.pending||event.detail&&!m.media?.thumb&&!m.display))return apiLabel(event);
 if(!m.media||['文字','表情符號'].includes(m.media.kind))return m.display||m.text;
 if(m.display&&m.media.name&&m.display.includes(m.media.name))return m.display;
 return m.display&&m.display!==m.text?m.text+'\n'+m.display:m.text;
}
async function reconcileLine(thread){
 if(apiView?.uid!==selected)apiView=null;
 if(!thread||thread.uid!==selected||!/^U[a-f0-9]{32}$/.test(selected)||!library||disposed||runner)return;
 const state=apiView||={uid:selected,found:new Map(),checked:new Map(),previews:new Map(),busy:false};
 if(state.busy)return;
 const now=Date.now();
 const entries=[...new Set(thread.messages.filter(m=>m.role==='customer'&&providerId(m.id)&&
  (!state.checked.has(m.id)||now-state.checked.get(m.id)>60000)).map(m=>m.id))].reverse().slice(0,40);
 if(!entries.length)return;
 state.busy=true;
 for(const id of entries)state.checked.set(id,now);
 try{
  const data=await send({action:'lineMatches',target:state.uid,room,entries}).catch(()=>null);
  if(disposed||apiView!==state||state.uid!==selected||!library)return;
  if(!data?.items){
   state.found.clear();state.previews.clear();
   if(data?.expired){library=null;invalidateOverview();resetLineView();}
   renderList();renderThread();
   return;
  }
  let changed=false;
  for(const id of entries){
   const item=data.items.find(e=>e.id===id);
   const prev=state.found.get(id);
   if(JSON.stringify(prev)===JSON.stringify(item))continue;
   changed=true;
   if(item?.removed){
    state.previews.delete(id);
    if(!withdrawals.has(state.uid+'|'+id))withdraw(state.uid,id);
   }
   if(item)state.found.set(id,item);
   else {state.found.delete(id);state.previews.delete(id);}
  }
  if(changed){renderList();renderThread();}
 }finally{state.busy=false;}
}
function showLinePreview(row,event,uid){
 if(!event.removed&&event.detail?.type==='sticker'&&/^\d{1,24}$/.test(event.detail.stickerId||'')){
  const img=line(row,'img','');img.className='attachment';img.alt='貼圖';img.loading='lazy';img.referrerPolicy='no-referrer';
  img.onerror=()=>img.remove();img.src='https://stickershop.line-scdn.net/stickershop/v1/sticker/'+event.detail.stickerId+'/iPhone/sticker.png';
  return;
 }
 if(event.text||event.removed||!providerId(event.id)||event.detail&&!['image','video'].includes(event.detail.type))return;
 const result=line(row,'div','');result.className='api-preview';
 const valid=()=>!disposed&&result.isConnected&&(!uid||selected===uid&&apiView?.found.get(event.id)===event);
 const attempt=async()=>{
  if(!valid())return;
  result.replaceChildren();
  line(result,'small','讀取 LINE 預覽中…');
  let res=uid&&apiView?.previews.get(event.id);
  if(!res){
   const read=send({action:'linePreview',room,entries:event.id}).catch(()=>null);
   if(uid&&apiView&&apiView.previews.size<24)apiView.previews.set(event.id,read);
   res=read;
  }
  res=await res;
  if(!valid())return;
  result.replaceChildren();
  if(res?.id===event.id&&/^data:image\/(jpeg|png|webp|gif);base64,/.test(res.thumb)&&await decodes(res.thumb)&&valid()){
   const photo=line(result,'img','');
   photo.className='attachment';photo.src=res.thumb;photo.alt='LINE 預覽';
   photo.onclick=()=>openMedia({kind:'LINE 預覽',thumb:res.thumb},uid);
   return;
  }
  line(result,'small',res?.error||'LINE 未提供此預覽，請核對原對話。');
  line(result,'button','重試').onclick=()=>{if(uid)apiView?.previews.delete(event.id);void attempt();};
 };
 if(uid&&(apiView.previews.has(event.id)||apiView.previews.size<24))void attempt();
 else line(result,'button','讀取 LINE 預覽').onclick=attempt;
}
function retryLine(row,m,uid){
 const retry=line(row,'button','重新讀取訊息');
 if(uid!==room&&!uid.startsWith('U')){retry.remove();line(row,'small','請在 LINE 原群組確認。');return;}
 retry.onclick=async()=>{
  retry.disabled=true;
  const rev=generation;
  const data=await send(uid===room?{action:'scan',room,previews:true}:{action:'readPersonal',room,uid}).catch(()=>null);
  if(!retry.isConnected||rev!==generation||selected!==uid||disposed)return;
  const matches=(uid===room||data?.uid===uid?data?.rows||[]:[]).filter(r=>r.id===m.id&&r.role===m.role);
  apiView?.checked.delete(m.id);
  if(matches.length===1&&!matches[0].media?.pending){
   if(room===uid)collect(matches);
   Object.assign(m,formatThread(matches).messages[0]);renderList();renderThread();return;
  }
  if(library)void reconcileLine(threads.get(uid));
  retry.disabled=false;retry.textContent='再試一次';
  if(!row.querySelector('.unavailable'))line(row,'small','尚未讀到內容，請在 LINE 原對話確認。').className='unavailable';
 };
}
async function openLineInbox(){
 if(apiDialog?.open||!library)return;
 const dlg=apiDialog=line(document.body,'dialog','');dlg.className='private-page line-inbox';
 const top=line(dlg,'div','');top.className='row';
 line(top,'h3','LINE API 來訊');
 line(top,'button','關閉').onclick=()=>dlg.close();
 dlg.onclose=()=>{dlg.remove();if(apiDialog===dlg)apiDialog=null;};
 line(dlg,'small','台灣創業園 · 已驗簽的個人來訊，依台北時間排序。未核對的訊息不會併入客戶。');
 const list=line(dlg,'div',''),pager=line(dlg,'div','');pager.className='row';
 dlg.showModal();
 async function loadPage(offset){
  list.replaceChildren();pager.replaceChildren();line(list,'p','讀取中…');
  const data=await send({action:'lineInbox',room,entries:offset}).catch(()=>null);
  if(!dlg.open||dlg!==apiDialog||disposed)return;
  if(data?.expired||!library){resetLineView();return;}
  list.replaceChildren();
  if(!data?.items)line(list,'p',data?.error||'目前無法讀取，請確認總管理員登入狀態。');
  else if(!data.items.length)line(list,'p','尚無已驗簽的個人來訊。');
  else for(const event of data.items){
   const row=line(list,'article','');
   const time=new Date(event.at+28800000).toISOString().slice(0,19).replace('T',' ');
   line(row,'small',time+' · 訊息尾碼 '+String(event.id).slice(-6));
   line(row,'p',apiLabel(event));
   showLinePreview(row,event);
  }
  if(offset)line(pager,'button','上一頁').onclick=()=>loadPage(offset-40);
  line(pager,'button','重新整理').onclick=()=>loadPage(0);
  if(data?.more)line(pager,'button','下一頁').onclick=()=>loadPage(offset+40);
  dlg.scrollTop=0;
 }
 await loadPage(0);
}
document.querySelector('#line-inbox').onclick=openLineInbox;
