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
 function draw(){
  const path=location.pathname;
  if(!chrome.runtime?.id||!(path===oa||path.startsWith(oa+'/'))){host.remove();last='';open=false;return;}
  if(!host.isConnected)document.documentElement.append(host);
  if(last!==path){
   anchor=null;if(last){old=[...new Set([...old,...known])].slice(-5000);root=true;}
   known=[];
   last=path;frame.contentWindow?.postMessage('room-change','*');
  }
  if(open&&frame.parentNode!==shadow){frame.src=chrome.runtime.getURL('panel.html');shadow.replaceChildren(frame);}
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
   const text=copy.textContent.trim().slice(0,480);
   const time=row.querySelector('.chat-sub time,time')?.dateTime||row.querySelector('.chat-sub')?.innerText.match(/\d{1,2}:\d{2}/)?.[0]||'';
   list.push({id:row.dataset.id,role:/自動回[覆應]|機器人回覆/.test(name)&&role==='agent'?'auto':role,time:date+time,name:role==='agent'?name.slice(0,56):'',text});
  }
  return list;
 }
 chrome.runtime.onMessage.addListener((m,s,reply)=>{
  if(s.id!==chrome.runtime.id)return;
  if(m.action==='toggle'){open=!open;draw();reply(true);}
  if(!open||location.pathname!==oa+'/chat/'+m.room||last!==location.pathname)return;
  if(m.action==='scan')reply({rows:scan()});
  if(m.action==='restore'){restore();reply({ok:true});}
  if(m.action==='older'){
   const areas=[...document.querySelectorAll('.chatroom')].filter(n=>n.getClientRects().length);
   if(areas.length!==1||root){reply({ok:false});return;}
   const el=areas[0];
   anchor||={el,path:last,height:el.scrollHeight,top:el.scrollTop};
   el.scrollTop=0;el.dispatchEvent(new Event('scroll'));reply({ok:true});
  }
 });
 window.addEventListener('message',e=>{
  if(!open||e.source!==frame.contentWindow||e.origin!=='chrome-extension://'+chrome.runtime.id)return;
  if(e.data==='close'){open=false;draw();}
  if(e.data==='compact')frame.style.cssText=compact;
  if(e.data==='full')frame.style.cssText=compact+';inset:0;width:100vw;height:100vh;border-radius:0;';
 });
 const check=()=>{if(last!==location.pathname)draw();else if(last&&!root){const ids=currentIDs();if(ids.length)known=ids;}};
 new MutationObserver(check).observe(document.body,{childList:true,subtree:true});
 addEventListener('popstate',check);setInterval(check,350);draw();check();
})();
