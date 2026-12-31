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
 function scan(){
  const rooms=[...document.querySelectorAll('.chatroom')].filter(n=>n.getClientRects().length);
  if(rooms.length!==1)return [];
  const rows=[...rooms[0].querySelectorAll('.chat-body[data-id]')];
  if(root&&rows.some(n=>old.includes(n.dataset.id)))return [];
  if(rows.length){root=false;old=[];known=rows.map(r=>r.dataset.id);}
  const list=[];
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
   const copy=item.cloneNode(true);
   copy.querySelectorAll('blockquote,.quoted,.reply-preview,a,img,video,button').forEach(n=>n.remove());
   const rawText=copy.textContent.trim();
   const text=/^(?:\d{1,2}:){1,2}\d{2}$|^(?:已讀|下載|照片|貼圖|\[sticker\])$/i.test(rawText)?'':rawText.slice(0,800);
   const time=row.querySelector('.chat-sub time,time')?.dateTime||row.querySelector('.chat-sub')?.innerText.match(/\d{1,2}:\d{2}/)?.[0]||'';
   list.push({id:row.dataset.id,role:/自動回[覆應]|機器人回覆/.test(name)&&role==='agent'?'auto':role,time:date+time,name:role==='agent'?name.slice(0,56):'',text});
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
  const img=node.querySelector('img.avatar,.avatar img,[class*="avatar"] img,img');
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
  const entry=list.find(r=>r.uid===uid)||list.find(r=>!r.uid&&r.node.matches('.active,.selected,[aria-selected="true"],[aria-current="page"]'));
  const header=[...document.querySelectorAll('[data-chat-id],[data-room-id]')].find(n=>(n.dataset.chatId||n.dataset.roomId)===uid&&!n.closest('.chatroom')&&n.getClientRects().length);
  const title=header?.querySelector('.chat-title,[data-display-name]');
  const name=(title?.dataset.displayName||title?.title||entry?.name||'').trim();
  return {displayName:name.length<=100&&!/[…。]|\.\.\./.test(name)&&name!==uid?name:'',avatar:avatar(entry?.node)||avatar(header)};
 }
 function listPage(mode,top){
  const rows=candidates();
  if(mode==='first'){listBox=getBox(rows[0]?.node);initialTop=listBox?.scrollTop||0;}
  if(!listBox?.isConnected)listBox=getBox(rows[0]?.node);
  if(listBox&&mode!=='read'){
   listBox.scrollTop=mode==='first'?0:mode==='back'?initialTop:mode==='seek'?top:listBox.scrollTop+Math.max(60,listBox.clientHeight*.78);
   listBox.dispatchEvent(new Event('scroll'));
  }
  const offset=listBox?.scrollTop||0;
  const items=rows.map(({node,key,name,uid})=>{
   const active=node.matches('.active,.selected,[aria-selected="true"],[aria-current="page"]')||node.parentElement?.matches('li.active,li.selected');
   return {key,name,avatar:mode==='read'?avatar(node):'',uid:uid||(active?location.pathname.split('/')[3]:''),offset};
  });
  return {items,offset,end:!listBox||offset+listBox.clientHeight>=listBox.scrollHeight-3};
 }
 function selectChat(key){
  const chosen=candidates().find(r=>r.key===key);
  if(!chosen)return {ok:false};
  const n=chosen.node;
  if(n.closest('button,form')||n.querySelector('input,textarea')||n.closest('a[target="_blank"]'))return {ok:false};
  known=currentIDs();
  n.click();
  return {ok:true};
 }
 chrome.runtime.onMessage.addListener((m,s,reply)=>{
  if(!active()||s.id!==chrome.runtime.id)return;
  if(m.action==='runner'&&location.pathname.startsWith(oa+'/chat/')){
   if(!open){open=true;draw();frame.style.cssText=compact+';right:4px;bottom:4px;height:110px;pointer-events:none;';}
   reply(true);return;
  }
  if(m.action==='toggle'){open=!open;draw();reply(true);}
  if(!open||location.pathname!==oa+'/chat/'+m.room||last!==location.pathname)return;
  if(m.action==='contact'){reply(profile(m.room));return;}
  if(m.action==='rooms')reply(listPage(m.mode,m.offset));
  if(m.action==='select')reply(selectChat(m.key));
  if(m.action==='scan')reply({rows:scan(),profile:m.profile?profile(m.room):null});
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
