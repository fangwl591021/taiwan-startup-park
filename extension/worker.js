const site='https://taiwan-startup-park-staff.fangwl591021.workers.dev';
chrome.action.onClicked.addListener(tab=>chrome.tabs.sendMessage(tab.id,{action:'toggle'}).catch(()=>{}));
chrome.runtime.onMessage.addListener((msg,s,reply)=>{
 if(s.id!==chrome.runtime.id||s.url!==chrome.runtime.getURL('panel.html')||!s.tab)return;
 handle(msg,s.tab.id).then(reply).catch(()=>reply({error:'連線失敗，請按更新再試。'}));return true;
});
async function handle(msg,id){
 const tab=await chrome.tabs.get(id),m=tab.url?.match(/^https:\/\/chat\.line\.biz\/(U49da51a4939ff030504d002cd688dd0b)\/chat\/([UCR][a-f0-9]{32})(?:[/?#]|$)/);
 const room=m?.[2]||'';
 if(msg.action==='context')return {room};

 if(!room||room!==msg.room)return {stale:true};
 if(['scan','older','restore','rooms','select'].includes(msg.action))return await chrome.tabs.sendMessage(id,{action:msg.action,room,mode:msg.mode,key:msg.key,offset:msg.offset},{frameId:0});
 if(!['lookup','search','link','unlink','case','history','library'].includes(msg.action))return {error:'未開放此功能'};
 const body={action:msg.action,oa:m[1],room,entries:msg.entries,query:msg.query,person:msg.person,answer:msg.answer,speaker:msg.speaker,time:msg.time};
 const res=await fetch(site+'/api/staff-panel-session',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'tsp-panel'},body:JSON.stringify(body),cache:'no-store',credentials:'include',redirect:'error',signal:AbortSignal.timeout(15000)});
 if(res.status===401)return {expired:true};
 const data=await res.json();
 return res.ok?data:{error:data.error||'未能取得資料'};
}
