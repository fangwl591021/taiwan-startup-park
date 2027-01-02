(()=>{
 const oa='/U49da51a4939ff030504d002cd688dd0b';
 const host=document.createElement('div'),shadow=host.attachShadow({mode:'closed'});
 host.style.cssText='all:initial;position:fixed;right:18px;bottom:78px;z-index:2147483646';
 const btn=document.createElement('button'),frame=document.createElement('iframe');
 btn.textContent='園  ·  客服';btn.title='展開台灣創業園客服';
 btn.style.cssText='background:#07654f;color:white;font:bold 15px system-ui;border:2px solid white;border-radius:28px;padding:12px 18px;box-shadow:0 4px 18px #09392b40;cursor:pointer';
 frame.title='台灣創業園人工客服';frame.allow='clipboard-write';
 frame.style.cssText='border:0;background:white;position:fixed;right:12px;bottom:16px;width:min(390px,96vw);height:min(800px,94vh);border-radius:16px;box-shadow:0 8px 40px #153f3444';
 const compact=frame.style.cssText;
 let anchor=null;
 function restore(){
  if(anchor&&anchor.path===location.pathname&&anchor.el.isConnected){
   const {el,top,height}=anchor;
   el.scrollTop=top+el.scrollHeight-height;
  }
  anchor=null;
 }
 let last='',open=false,old=[],root,known=[];
 function currentIDs(){return [...document.querySelectorAll('.chatroom .chat-body[data-id]')].map(n=>n.dataset.id);}
 let stopped=false;
 function detach(){
  if(stopped)return;
  stopped=true;open=false;
  clearInterval(timer);observer.disconnect();
  removeEventListener('popstate',check);removeEventListener('message',receive);
  btn.onclick=null;restore();host.remove();
 }
 function active(){
  if(stopped)return false;
  try{if(chrome.runtime?.id)return true;}catch{}
  detach();return false;
 }
 function draw(){
  if(!active())return;
  const path=location.pathname;
  if(!(path===oa||path.startsWith(oa+'/'))){host.remove();last='';open=false;return;}
  if(!host.isConnected)document.documentElement.append(host);
  if(last!==path){
   anchor=null;if(last){old=[...new Set([...old,...known])].slice(-5000);root=true;}
   known=[];
   last=path;frame.contentWindow?.postMessage('room-change','*');
  }
  if(open&&frame.parentNode!==shadow){try{frame.src=chrome.runtime.getURL('panel.html');}catch{detach();return;}shadow.replaceChildren(frame);}
  if(!open&&btn.parentNode!==shadow){restore();frame.style.cssText=compact;shadow.replaceChildren(btn);}
 }
 btn.onclick=()=>{open=true;draw();};
 // Prepare previews in the original LINE document while its blob URLs are valid.
 // No raw blob URL, cross-site credentials or arbitrary link is forwarded.
 const previewCache=new WeakMap();
 function imageURL(raw){
  if(!raw)return '';
  if(/^data:image\/(png|jpeg|webp|gif);base64,/i.test(raw)&&raw.length<=110000)return raw;
  try{
   const url=new URL(raw,location.href);
   if(url.protocol==='https:'&&!url.username&&!url.password&&/(^|\.)(?:line-scdn\.net|line\.biz|line-apps\.com|line\.me|line-cdn\.net)$/i.test(url.hostname))return url.href;
  }catch{}
  return '';
 }
 function backgroundURL(node){
  return node&&getComputedStyle(node).backgroundImage.match(/^url\(["']?([^"')]+)["']?\)$/)?.[1]||'';
 }
 function thumbnail(source){
  if(!source)return '';
  const src=source.currentSrc||source.src||source.poster||source.dataset.src||source.dataset.original||backgroundURL(source);
  const w=source.naturalWidth||source.videoWidth||source.width,h=source.naturalHeight||source.videoHeight||source.height;
  const cached=previewCache.get(source);
  if(cached?.src===src&&cached?.thumb&&src&&cached.w===w)return cached.thumb;
  if(w&&h){
   try{
    const scale=Math.min(1,360/Math.max(w,h)),c=document.createElement('canvas');
    c.width=Math.max(1,Math.round(w*scale));c.height=Math.max(1,Math.round(h*scale));
    const ctx=c.getContext('2d');
    ctx.drawImage(source,0,0,c.width,c.height);
    const thumb=c.toDataURL('image/webp',.78);
    if(thumb.startsWith('data:image/')&&thumb.length<=110000){
     previewCache.set(source,{src,w,thumb});return thumb;
    }
   }catch{}
  }
  return imageURL(source.poster)||imageURL(src)||imageURL(source.dataset.src);
 }
 const ignored='blockquote,.quoted,.reply-preview,.avatar,.chat-sub,script,style,template,[hidden],.dropdown-menu';
 const emoji='.emoji,.line-emoji,[class*="emoji-"],[data-emoji]';
 const label=n=>n.getAttribute('alt')||n.getAttribute('aria-label')||n.getAttribute('title')||'';
 // Extract the visible label, never a hidden href or the original HTML.
 function visibleText(item){
  const parts=[];
  function visit(n){
   if(n.nodeType===3){parts.push(n.nodeValue);return;}
   if(n.nodeType!==1||n.matches(ignored))return;
   if(n.tagName==='BR'){parts.push('\n');return;}
   if(n.tagName==='IMG'){
    if(n.closest(emoji))parts.push(label(n)||label(n.closest(emoji)));
    return;
   }
   if(n.matches('audio,video,canvas,svg,button[aria-haspopup]'))return;
   const css=getComputedStyle(n);
   if(css.display==='none'||css.visibility==='hidden')return;
   const block=n!==item&&css.display==='block';
   if(block&&parts.length&&!parts.at(-1).endsWith('\n'))parts.push('\n');
   const before=parts.length;
   for(const child of n.childNodes)visit(child);
   if(before===parts.length&&n.matches('a,button,[role="img"],'+emoji))parts.push(label(n));
   if(block&&parts.length>before)parts.push('\n');
  }
  visit(item);
  return (parts.join('').trim()||label(item)).slice(0,5000);
 }
 function attachment(row,item){
  if(!item)return null;
  const find=selector=>[...(item.matches(selector)?[item]:[]),...item.querySelectorAll(selector)]
   .find(n=>!n.closest(ignored+','+emoji+',.link-preview'));
  const img=find('img'),movie=find('video'),sound=find('audio'),link=find('a[download],a[href*=".pdf" i],a[href^="blob:"],a[href^="data:application/pdf"]');
  const poster=img||movie||find('canvas,[style*="background-image"],[data-src]')||
   (backgroundURL(item)?item:null)||[...item.querySelectorAll('[class*="sticker"],[class*="image"],[class*="photo"]')].find(n=>!n.closest(ignored+','+emoji+',.link-preview')&&backgroundURL(n));
  const text=item.textContent.trim(),file=item.dataset.fileName||row.dataset.fileName||link?.download||find('.file-name,[data-file-name]')?.textContent?.trim()||text.match(/[^\n]*?\.(?:pdf|docx?|xlsx?|pptx?|zip|rar|txt|csv)\b/i)?.[0]||'';
  const hint=[item.dataset.messageType,row.dataset.messageType,item.className,img?.alt,img?.className,img?.src?.includes('/sticker/')?'sticker':'',find('[class*="sticker"],[class*="audio"],[class*="video"],[class*="voice"]')?.className].join(' ');
  const duration=text.match(/^(?:\d{1,2}:){1,2}\d{2}$/)?.[0]||'';
  const fileCard=file&&(text===file||link||find('button,.file-name,[class*="file"]')||/file|pdf/i.test(hint)||text.includes('下載'));
  const kind=movie||/video|影片/i.test(hint)?'影片':sound||/audio|voice|語音/i.test(hint)?'語音':
   /sticker|貼圖/i.test(hint)||/^(貼圖|\[sticker\])$/i.test(text)?'貼圖':
   (fileCard&&/\.pdf\s*$/i.test(file))||/\.pdf(?:[?#]|$)/i.test(link?.href||'')||/\bpdf\b/i.test(hint)||link?.type==='application/pdf'?'PDF':
   fileCard||/\bfile\b/i.test(hint)?'檔案':/\blocation\b/i.test(hint)?'位置':/\bcontact\b/i.test(hint)?'聯絡人':
   poster||/photo|image|照片/i.test(hint)||text==='照片'?'圖片':duration?'語音':'';
  if(!kind)return null;
  const seconds=Math.floor((sound||movie)?.duration);
  return {kind,name:['PDF','檔案'].includes(kind)?file.slice(0,160):'',duration:['語音','影片'].includes(kind)?duration||(seconds>0?Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):''):'',img,link,movie,sound,poster};
 }
 // Read an already mounted LINE attachment on demand, never an arbitrary text URL.
 async function localMedia(m){
  const rows=[...document.querySelectorAll('.chatroom .chat-body[data-id]')].filter(n=>n.dataset.id===m.message&&n.getClientRects().length);
  if(rows.length!==1)return {};
  const row=rows[0],item=row.querySelector('.chat-item');
  const {movie,sound,link,kind}=attachment(row,item)||{};
  const player=movie||sound;
  const src=player?.currentSrc||player?.src||player?.querySelector('source')?.src||link?.getAttribute('href');
  if(!src||!['影片','語音','PDF','檔案'].includes(kind))return {};
  const url=new URL(src,location.href);
  if(!(url.origin===location.origin&&['blob:','https:'].includes(url.protocol))&&
     !/^data:(audio\/[\w+-]+|video\/[\w+-]+|application\/pdf);base64,/.test(src))return {};
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!res.ok||!res.body)return {};
  const reader=res.body.getReader(),chunks=[];let size=0;
  while(true){
   const {done,value}=await reader.read();if(done)break;
   if((size+=value.length)>33554432){await reader.cancel();return {error:'附件超過 32 MB，請在 LINE 開啟。'};}
   chunks.push(value);
  }
  const mime=res.headers.get('Content-Type')?.split(';')[0]||'application/octet-stream';
  if(!size||/html|javascript|xml/i.test(mime))return {};
  const bytes=new Uint8Array(await new Blob(chunks).arrayBuffer());
  let payload='';
  for(let i=0;i<size;i+=49152)payload+=btoa(String.fromCharCode(...bytes.subarray(i,i+49152)));
  return {id:m.message,mime,payload};
 }
 async function asset(m){
  const nodes=[...document.querySelectorAll('.chatroom .chat-body[data-id]')].filter(n=>n.dataset.id===m.message&&n.getClientRects().length);
  if(root||nodes.length!==1)return {};
  const row=nodes[0],item=row.querySelector('.chat-item');
  const {kind,img,link,movie}=attachment(row,item)||{};
  if(kind==='PDF'){
   if(!link?.href)return {};
   const url=new URL(link.href);
   if(!((url.origin===location.origin&&['blob:','https:'].includes(url.protocol))||url.href.startsWith('data:application/pdf;base64,')))return {};
   const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000)});
   if(!response.ok)return {};
   if(Number(response.headers.get('Content-Length'))>10485760)return {large:true};
   const reader=response.body.getReader(),chunks=[];let size=0;
   while(true){
    const {done,value}=await reader.read();if(done)break;
    size+=value.length;if(size>10485760){await reader.cancel();return {large:true};}chunks.push(value);
   }
   const blob=new Blob(chunks);
   if(await blob.slice(0,5).text()!=='%PDF-')return {};
   return {pdf:await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(blob);})};
  }
  let source=img||movie;
  function draw(limit){
   const w=source.naturalWidth||source.videoWidth,h=source.naturalHeight||source.videoHeight;
   if(!w||!h)throw Error();
   const scale=Math.min(1,limit/Math.max(w,h)),c=document.createElement('canvas');
   c.width=Math.max(1,Math.round(w*scale));c.height=Math.max(1,Math.round(h*scale));
   const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
   ctx.drawImage(source,0,0,c.width,c.height);return c.toDataURL('image/jpeg',0.85);
  }
  if(!source)return {};
  try{if(img)await img.decode();draw(2);}catch{
   const url=new URL(img?.currentSrc||img?.src||movie?.poster||'');
   if(!(/^https:$/.test(url.protocol)&&/(^|\.)(line-scdn\.net|line\.biz|line-apps\.com)$/i.test(url.hostname))&&!url.href.startsWith('data:image/'))return {};
   source=new Image();source.crossOrigin='anonymous';source.referrerPolicy='no-referrer';source.src=url.href;await source.decode();
  }
  return {thumb:draw(420),image:kind==='圖片'?draw(1600):undefined};
 }
 function scan(previews=false){
  const rooms=[...document.querySelectorAll('.chatroom')].filter(n=>n.getClientRects().length);
  if(rooms.length!==1)return [];
  const rows=[...rooms[0].querySelectorAll('.chat-body[data-id]')];
  if(root&&rows.some(n=>old.includes(n.dataset.id)))return [];
  if(rows.length){root=false;old=[];known=rows.map(r=>r.dataset.id);}
  const list=[];
  let remaining=900000;
  for(const row of rows){
   const item=row.querySelector('.chat-item');
   if(!item||!item.getClientRects().length||row.querySelectorAll('.chat-item').length!==1)continue;
   const [r,g,b]=getComputedStyle(item).backgroundColor.match(/\d+/g)?.map(Number)||[];
   const chat=row.closest('.chat');
   const role=chat?(chat.classList.contains('chat-reverse')?'agent':'customer'):row.dataset.senderRole||(b-r>15&&b>=g?'agent':r>=210&&r<=248&&Math.max(r,g,b)-Math.min(r,g,b)<20?'customer':'');
   if(!['agent','customer'].includes(role))continue;
   const labels=[...row.querySelectorAll('.chat-name,.chat-sender,.sender-name,[data-sender-name],.chat-header,span,small')].filter(n=>!n.closest('.chat-item,.chat-sub,blockquote')&&!n.children.length&&n.getClientRects().length);
   const names=[...new Set(labels.map(n=>n.innerText.trim()).filter(v=>v&&v.length<=56&&!/^(已讀|未讀|下載|\d+:\d+)$/.test(v)))];
   const group=row.closest('.chat-content');
   const header=group?.querySelector(':scope > .chat-header > span')?.innerText.trim();
   const name=header||(names.length===1?names[0]:'');
   const day=row.closest('.date-group')?.querySelector(':scope > .chatsys-date')?.dataset.timestamp;
   const date=/^\d{13}$/.test(day||'')?new Date(+day+28800000).toISOString().slice(0,10)+' ':'';
   const info=attachment(row,item);
   const media=info?{kind:info.kind,name:info.name,duration:info.duration}:undefined;
   if(previews&&media&&['圖片','貼圖','影片'].includes(media.kind)&&remaining>0&&info.poster){
    if(info.img?.loading==='lazy'&&!info.img.complete)info.img.loading='eager';
    const thumb=thumbnail(info.poster);
    if(thumb&&thumb.length<=remaining){media.thumb=thumb;remaining-=thumb.length;}
   }
   const quote=item.querySelector('blockquote,.quoted,.reply-preview');
   const quoted=quote?.getClientRects().length?quote.innerText.trim().slice(0,240):'';
   const raw=visibleText(item);
   const inline=item.matches(emoji)?item:item.querySelector(emoji);
   const emoticon=inline?.matches('img')?inline:inline?.querySelector('img')||inline;
   const caption=media&&!['下載','已讀','照片','圖片','貼圖','[sticker]',media.duration,media.name].includes(raw)?raw:'';
   // Keep links and card labels for on-screen use only. No URL target, button
   // command, emoji markup or quoted response enters learning or CRM extraction.
   const rich=!!(item.matches('a,button,'+emoji)||item.querySelector('a,button,'+emoji+',.link-preview')||/https?:\/\//i.test(raw));
   const display=media?caption:raw;
   const text=media||rich?'':raw.slice(0,800);
   const extra=!media&&(rich||!raw)?(inline?{kind:'表情符號',thumb:previews&&emoticon&&!raw&&remaining>0?thumbnail(emoticon):''}:
    raw?{kind:'文字'}:{kind:'LINE 尚未載入內容',pending:true}):undefined;
   if(extra?.thumb){if(extra.thumb.length>remaining)delete extra.thumb;else remaining-=extra.thumb.length;}
   const time=row.querySelector('.chat-sub time,time')?.dateTime||row.querySelector('.chat-sub')?.innerText.match(/\d{1,2}:\d{2}/)?.[0]||'';
   const instant=/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(time)?Date.parse(time):NaN;
   const label=Number.isFinite(instant)?new Date(instant+28800000).toISOString().slice(0,16).replace('T',' '):/^\d{4}-/.test(time)?time:date+time;
   const provider=row.dataset.messageId||item.dataset.messageId||row.closest('.chat')?.dataset.messageId;
   list.push({media:media||extra,display,quoted,id:row.dataset.id,provider:/^\d{10,24}$/.test(provider||'')?provider:undefined,role:/自動回[覆應]|機器人回覆/.test(name)&&role==='agent'?'auto':role,time:label,name:role==='agent'?name.slice(0,56):'',text});
  }
  return list;
 }
 const roomPattern=/^[UCR][a-f0-9]{32}$/;
 let listBox=null,initialTop=0;
 function candidates(){
  const result=new Map(),fields=[...document.querySelectorAll('input[placeholder]')];
  const edge=fields.find(n=>/搜尋|搜索|search/i.test(n.placeholder)&&n.getBoundingClientRect().left<innerWidth/2)?.getBoundingClientRect().right;
  const limit=edge?edge+65:Math.min(640,innerWidth*.48);
  const elements=new Set(document.querySelectorAll('a[href*="/chat/"],[data-chat-id],[data-room-id]'));
  for(const img of document.querySelectorAll('img')){
   if(img.closest('.chatroom,header,nav,button')||img.getBoundingClientRect().left>limit)continue;
   for(let n=img.parentElement;n&&n!==document.body;n=n.parentElement){
    const r=n.getBoundingClientRect();
    if(r.width<180||r.height<42)continue;
    if(r.left>=40&&r.right<=limit&&r.height<=170&&r.top>=85)elements.add(n.closest('a[href*="/chat/"],[data-chat-id],[data-room-id]')||n);
    break;
   }
  }
  for(const n of elements){
   if(!n.getClientRects().length||n.closest('.chatroom,header,nav,button,form')||n.querySelector('input,textarea'))continue;
   const a=n.closest('a[href]')||n.querySelector('a[href*="/chat/"]');
   const raw=a?.getAttribute('href')||'';
   const url=raw&&raw!=='#'?new URL(raw,location.href):null;
   if(url&&(url.origin!==location.origin||!url.pathname.startsWith(oa+'/chat/')))continue;
   const uid=url?.pathname.split('/')[3]||n.dataset.chatId||n.dataset.roomId||'';
   if(uid&&!roomPattern.test(uid))continue;
   const label=n.querySelector('.chat-title,.name,[data-name],[data-display-name]');
   const name=(label?.dataset.displayName||label?.dataset.name||label?.title||label?.innerText||n.innerText||'').trim().split('\n')[0].replace(/\s*\d{1,2}:\d\d\s*$/,'').trim().slice(0,101);
   if(!name&&!uid)continue;
   if(!uid&&(!getBox(n)||n.querySelector('a[href]:not([href="#"])')))continue;
   const key=uid||'row:'+name+'|'+(n.querySelector('img')?.src||'').split('?')[0].slice(-90)+'|'+n.innerText.split('\n').slice(1,3).join('').slice(0,45);
   if(!result.has(key))result.set(key,{node:n,key,name,uid});
  }
  return [...result.values()];
 }
 function getBox(n){
  for(let el=n?.parentElement;el&&el!==document.body;el=el.parentElement)
   if(/auto|scroll/.test(getComputedStyle(el).overflowY)&&el.clientHeight>0)return el;
 }
 const thumbnails=new WeakMap();
 function avatar(node){
  if(!node)return '';
  const img=node.matches('img')?node:node.querySelector('img.avatar,.avatar img,[class*="avatar"] img,img');
  if(img?.loading==='lazy'&&!img.complete)img.loading='eager';
  const src=img?.currentSrc||img?.getAttribute('src')||img?.dataset.src||'';
  if(img?.complete&&img.naturalWidth&&img.naturalHeight&&src){
   const cached=thumbnails.get(img);
   if(cached?.src===src)return cached.data;
   try{
    const canvas=document.createElement('canvas');canvas.width=canvas.height=96;
    const side=Math.min(img.naturalWidth,img.naturalHeight);
    canvas.getContext('2d').drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,96,96);
    const data=canvas.toDataURL('image/webp',.84);
    thumbnails.set(img,{src,data});return data;
   }catch{/* Cross-origin images may only be displayed from the original LINE CDN. */}
  }
  const icon=node.querySelector('.avatar,[class*="avatar"],[style*="background-image"]');
  const bg=icon?getComputedStyle(icon).backgroundImage.match(/^url\(["']?([^"')]+)["']?\)$/)?.[1]:'';
  for(const raw of [src,img?.dataset.src,bg]){
   if(!raw)continue;
   if(/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(raw)&&raw.length<64000)return raw;
   try{
    const u=new URL(raw,location.href);
    if(u.protocol==='https:'&&!u.username&&!u.password&&/(^|\.)(?:line-scdn\.net|line\.biz|line-apps\.com|line\.me|line-cdn\.net)$/i.test(u.hostname))return u.href;
   }catch{}
  }
  return '';
 }
 function profile(uid){
  const list=candidates();
  const entry=list.find(r=>r.uid===uid)||list.find(r=>!r.uid&&(r.node.matches('.active,.selected,[aria-selected="true"],[aria-current="page"]')||r.node.parentElement?.matches('li.active,li.selected')));
  const header=[...document.querySelectorAll('[data-chat-id],[data-room-id]')].find(n=>(n.dataset.chatId||n.dataset.roomId)===uid&&!n.closest('.chatroom')&&n.getClientRects().length);
  const title=header?.querySelector('.chat-title,[data-display-name]');
  const name=(title?.dataset.displayName||title?.title||title?.innerText||entry?.name||'').trim();
  // A direct room link need not have a mounted sidebar row. Only use
  // an incoming message avatar for a one-to-one conversation.
  const incoming=uid.startsWith('U')&&!root&&[...document.querySelectorAll('.chatroom .chat:not(.chat-reverse)')].find(n=>n.getClientRects().length&&n.querySelector('.chat-body[data-id]')&&n.querySelector('.chat-avatar img,.avatar img,img.avatar,.chat-profile img,.chat-icon img,.chat-picture img'));
  const face=incoming&&incoming.querySelector('.chat-avatar img,.avatar img,img.avatar,.chat-profile img,.chat-icon img,.chat-picture img');
  return {displayName:name.length<=100&&!/[…。]|\.\.\./.test(name)&&name!==uid?name:'',avatar:avatar(entry?.node)||avatar(header)||(face?avatar(face):''),rowKey:entry?.key||''};
 }
 // Only send category hints from the list, never the preview text.
 const topics=[
  ['續約與解約',/續約|續租|退租|解約|終止|到期/],['發票與付款',/付款|發票|匯款|收據|繳費/],
  ['租金與方案',/費用|詢價|報價|押金|租金|價格|方案/],['信件與轉寄',/收信|郵件|轉寄|信件/],
  ['合約與簽約',/簽約|合約|租約/],['遷址與變更',/變更|遷址|遷入|遷出/],
  ['據點與預約',/據點|預約|參觀|空位/],['借址與工商登記',/借址|登記|設立|營登|工商|預查/]
 ];
 function listPage(mode,top){
  const rows=candidates();
  if(mode==='first'){listBox=getBox(rows[0]?.node);initialTop=listBox?.scrollTop||0;}
  if(!listBox?.isConnected)listBox=getBox(rows[0]?.node);
  if(listBox&&mode!=='read'){
   listBox.scrollTop=mode==='first'?0:mode==='back'?initialTop:mode==='seek'?top:listBox.scrollTop+Math.max(60,listBox.clientHeight*.78);
   // A real offset change dispatches a native scroll event. Replaying it here
   // can unmount the same virtual page again while it is being read.
  }
  const offset=listBox?.scrollTop||0;
  const items=rows.map(({node,key,name,uid})=>{
   const active=node.matches('.active,.selected,[aria-selected="true"],[aria-current="page"]')||node.parentElement?.matches('li.active,li.selected');
   const stamp=node.querySelector('time[datetime]')?.dateTime||'';
   const updated=/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(stamp)?Date.parse(stamp):null;
   const preview=mode==='read'?(node.querySelector('.chat-preview,.last-message,[data-preview]')?.innerText||node.innerText.replace(name,'')).slice(0,350):'';
   return {direct:!!uid,topics:topics.filter(([,re])=>re.test(preview)).map(([topic])=>topic),updated,key,name,avatar:mode==='read'?avatar(node):'',uid:uid||(active?location.pathname.split('/')[3]:''),offset};
  });
  return {items,offset,end:!listBox||offset+listBox.clientHeight>=listBox.scrollHeight-3};
 }
 function selectChat(key){
  const chosen=candidates().find(r=>r.key===key);
  if(!chosen)return {ok:false,missing:true};
  const n=chosen.node;
  if(n.closest('button,form')||n.querySelector('input,textarea')||n.closest('a[target="_blank"]'))return {ok:false};
  known=currentIDs();
  n.click();
  return {ok:true};
 }
 chrome.runtime.onMessage.addListener((m,s,reply)=>{
  if(!active()||s.id!==chrome.runtime.id)return;
  if(m.action==='runner'&&(location.pathname.startsWith(oa+'/chat/')||[oa,oa+'/chat'].includes(location.pathname.replace(/\/$/,'')))){
   if(!open){open=true;draw();frame.style.cssText=compact+';right:4px;bottom:4px;height:110px;pointer-events:none;';}
   reply(true);return;
  }
  if(m.action==='toggle'){open=!open;draw();reply(true);}
  const path=location.pathname.replace(/\/$/,'');
  if(m.action==='preview'&&path===oa+'/chat/'+m.room&&last===location.pathname){
   const rows=scan(true).slice(-200);
   reply({uid:m.room,rows,profile:profile(m.room)});return;
  }
  if(!open||last!==location.pathname)return;
  if(!m.room&&(path===oa||path===oa+'/chat')&&['rooms','select','openVisible'].includes(m.action)){
   if(m.action==='rooms'){reply(listPage(m.mode,m.offset));return;}
  }else if(path!==oa+'/chat/'+m.room)return;
  if(m.action==='contact'){reply(profile(m.room));return;}
  if(m.action==='rooms')reply(listPage(m.mode,m.offset));
  if(m.action==='select')reply(selectChat(m.key));
  if(m.action==='openVisible'){
   const matches=candidates().filter(r=>m.uid?r.uid===m.uid:r.key===m.key);
   reply(matches.length===1?selectChat(matches[0].key):{ok:false});
  }
  if(m.action==='localMedia'){
   localMedia(m).then(value=>reply(active()&&last===location.pathname&&last===oa+'/chat/'+m.room?value:{}),()=>reply({})).catch(()=>{});return true;
  }
  if(m.action==='asset'){
   Promise.race([asset(m),new Promise(ok=>setTimeout(()=>ok({}),15000))]).then(v=>{if(active())reply(last===location.pathname&&last===oa+'/chat/'+m.room?v:{});},()=>{if(active())reply({});}).catch(()=>{if(!active())detach();});return true;
  }
  if(m.action==='scan')reply({rows:scan(m.profile||m.previews),profile:m.profile?profile(m.room):null});
  if(m.action==='thumbnail'){
   const matches=scan(true).filter(v=>v.id===m.message);
   reply(matches.length===1?{thumb:matches[0].media?.thumb}:{});return;
  }
  if(m.action==='restore'){restore();reply({ok:true});}
  if(m.action==='older'){
   const areas=[...document.querySelectorAll('.chatroom')].filter(n=>n.getClientRects().length);
   if(areas.length!==1||root){reply({ok:false});return;}
   const el=areas[0];
   anchor||={el,path:last,height:el.scrollHeight,top:el.scrollTop};
   el.scrollTop=0;el.dispatchEvent(new Event('scroll'));reply({ok:true});
  }
 });
 function receive(e){
  if(!active()||!open||e.source!==frame.contentWindow||e.origin!=='chrome-extension://'+chrome.runtime.id)return;
  if(e.data==='close'){open=false;draw();}
  if(e.data==='compact')frame.style.cssText=compact;
  if(e.data==='full')frame.style.cssText=compact+';inset:0;width:100vw;height:100vh;border-radius:0;';
 }
 window.addEventListener('message',receive);
 const check=()=>{if(!active())return;if(last!==location.pathname)draw();else if(last&&!root){const ids=currentIDs();if(ids.length)known=ids;}};
 const observer=new MutationObserver(check);
 observer.observe(document.body,{childList:true,subtree:true});
 const timer=setInterval(check,350);
 addEventListener('popstate',check);draw();check();
})();
