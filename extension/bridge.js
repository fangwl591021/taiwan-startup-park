(()=>{
 const oa='/U49da51a4939ff030504d002cd688dd0b';
 const host=document.createElement('div'),shadow=host.attachShadow({mode:'closed'});
 host.style.cssText='all:initial;position:fixed;right:18px;bottom:78px;z-index:2147483646';
 const btn=document.createElement('button'),frame=document.createElement('iframe');
 btn.textContent='園  ·  客服';btn.title='展開台灣創業園客服';
 btn.style.cssText='background:#07654f;color:white;font:bold 15px system-ui;border:2px solid white;border-radius:28px;padding:12px 18px;box-shadow:0 4px 18px #09392b40;cursor:pointer';
 frame.title='台灣創業園人工客服';frame.allow='clipboard-write';
 frame.style.cssText='border:0;background:white;position:fixed;right:12px;bottom:16px;width:min(390px,96vw);height:min(800px,94vh);border-radius:16px;box-shadow:0 8px 40px #153f3444';
 let last='',open=false,old=[],root,known=[];
 function currentIDs(){return [...document.querySelectorAll('.chatroom .chat-body[data-id]')].map(n=>n.dataset.id);}
 function draw(){
  const path=location.pathname;
  if(!chrome.runtime?.id||!(path===oa||path.startsWith(oa+'/'))){host.remove();last='';open=false;return;}
  if(!host.isConnected)document.documentElement.append(host);
  if(last!==path){
   if(last){old=known;root=true;}
   known=[];
   last=path;frame.contentWindow?.postMessage('room-change','*');
  }
  if(open&&frame.parentNode!==shadow){frame.src=chrome.runtime.getURL('panel.html');shadow.replaceChildren(frame);}
  if(!open&&btn.parentNode!==shadow)shadow.replaceChildren(btn);
 }
 btn.onclick=()=>{open=true;draw();};
 function scan(){
  const rooms=[...document.querySelectorAll('.chatroom')].filter(n=>n.getClientRects().length);
  if(rooms.length!==1)return [];
  const rows=[...rooms[0].querySelectorAll('.chat-body[data-id]')];
  if(root&&rows.some(n=>old.includes(n.dataset.id)))return [];
  if(rows.length)root=false;
  const list=[];
  for(const row of rows){
   const item=row.querySelector('.chat-item');
   if(!item||!item.getClientRects().length||row.querySelectorAll('.chat-item').length!==1)continue;
   const [r,g,b]=getComputedStyle(item).backgroundColor.match(/\d+/g)?.map(Number)||[];
   const role=row.dataset.senderRole||(b-r>15&&b>=g?'agent':r>=210&&r<=248&&Math.max(r,g,b)-Math.min(r,g,b)<20?'customer':'');
   if(!['agent','customer'].includes(role))continue;
   const labels=[...row.querySelectorAll('.chat-name,.chat-sender,.sender-name,[data-sender-name],.chat-header,span,small')].filter(n=>!n.closest('.chat-item,.chat-sub,blockquote')&&!n.children.length&&n.getClientRects().length);
   const names=[...new Set(labels.map(n=>n.innerText.trim()).filter(v=>v&&v.length<=56&&!/^(已讀|未讀|下載|\d+:\d+)$/.test(v)))];
   const copy=item.cloneNode(true);
   copy.querySelectorAll('blockquote,.quoted,.reply-preview,a,img,video,button').forEach(n=>n.remove());
   const text=copy.textContent.trim().slice(0,480);
   const time=row.querySelector('.chat-sub time,time')?.dateTime||row.querySelector('.chat-sub')?.innerText.match(/\d{1,2}:\d{2}/)?.[0]||'';
   list.push({role,time,name:role==='agent'&&names.length===1?names[0]:'',text});
  }
  return list.slice(-100);
 }
 chrome.runtime.onMessage.addListener((m,s,reply)=>{
  if(s.id!==chrome.runtime.id)return;
  if(m.action==='toggle'){open=!open;draw();reply(true);}
  if(m.action==='scan'&&open&&location.pathname===oa+'/chat/'+m.room&&last===location.pathname)reply(scan());
 });
 window.addEventListener('message',e=>{
  if(e.source===frame.contentWindow&&e.origin==='chrome-extension://'+chrome.runtime.id&&e.data==='close'){open=false;draw();}
 });
 const check=()=>{if(last!==location.pathname)draw();else if(last){const ids=currentIDs();if(ids.length)known=ids;}};
 new MutationObserver(check).observe(document.body,{childList:true,subtree:true});
 addEventListener('popstate',check);setInterval(check,350);draw();check();
})();
