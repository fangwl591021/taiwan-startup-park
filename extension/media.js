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
  if(!r.media||r.role==='auto')continue;
  if(rows.get(r.id)?.media?.checked){r.media=rows.get(r.id).media;continue;}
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
