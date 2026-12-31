(()=>{
 const oa='/U49da51a4939ff030504d002cd688dd0b';
 const mount=document.createElement('div');
 const shadow=mount.attachShadow({mode:'closed'});
 const frame=document.createElement('iframe');
 frame.title='台灣創業園人工客服';
 frame.style.cssText='display:block;width:100%;height:100%;border:none;background:white';
 frame.allow='clipboard-write';
 shadow.append(frame);
 let last='',hidden=false,previous,adjusted;
 function stop(){
  mount.remove();
  if(adjusted&&document.documentElement.style.marginRight===adjusted)document.documentElement.style.marginRight=previous;
  adjusted=null;
 }
 function draw(){
  const path=location.pathname;
  if(hidden||!(path===oa||path.startsWith(oa+'/'))){stop();last='';return;}
  if(!mount.isConnected){
   document.documentElement.append(mount);
   frame.src=chrome.runtime.getURL('panel.html');
   previous=document.documentElement.style.marginRight;
  }
  const width=Math.min(390,innerWidth);
  mount.style.cssText='all:initial;display:block;position:fixed;right:0;top:0;height:100vh;z-index:2147483646;width:'+width+'px;box-shadow:-2px 0 12px #1232;';
  adjusted=innerWidth>=1120?width+'px':previous;
  document.documentElement.style.marginRight=adjusted;
  if(last!==path){last=path;frame.contentWindow?.postMessage('room-change','*');}
 }
 window.addEventListener('message',e=>{
  if(e.source===frame.contentWindow&&e.origin==='chrome-extension://'+chrome.runtime.id&&e.data==='close'){hidden=true;draw();}
 });
 chrome.runtime.onMessage.addListener((m,s,respond)=>{
  if(m.action==='toggle'&&s.id===chrome.runtime.id){hidden=!hidden;draw();respond(true);}
 });
 addEventListener('resize',draw);addEventListener('popstate',draw);
 const check=()=>{if(!hidden&&last!==location.pathname)draw();};
 new MutationObserver(check).observe(document.body,{childList:true,subtree:true});
 setInterval(check,300);draw();
})();