const site='https://taiwan-startup-park-staff.fangwl591021.workers.dev';
chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:false}).catch(()=>{});
chrome.action.onClicked.addListener(tab=>{
 if(tab.url?.startsWith('https://chat.line.biz/U49da51a4939ff030504d002cd688dd0b/')){
  chrome.tabs.sendMessage(tab.id,{action:'toggle'}).catch(()=>{});
 }else chrome.sidePanel.open({windowId:tab.windowId}).catch(()=>{});
});
chrome.runtime.onMessage.addListener((msg,s,reply)=>{
 if(s.id!==chrome.runtime.id||s.url!==chrome.runtime.getURL('panel.html'))return;
 handle(msg,s).then(reply).catch(()=>reply({error:'連線失敗，請按更新再試。'}));
 return true;
});
async function handle(msg,s){
 const tab=s.tab?await chrome.tabs.get(s.tab.id):(await chrome.tabs.query({active:true,currentWindow:true}))[0];
 const m=tab?.url?.match(/^https:\/\/chat\.line\.biz\/(U49da51a4939ff030504d002cd688dd0b)\/chat\/([UCR][a-f0-9]{32})(?:[/?#]|$)/);
 const room=m?.[2]||'';
 const key=chrome.extension.inIncognitoContext?'privateStaff':'regularStaff';
 const session=(await chrome.storage.session.get(key))[key];
 if(msg.action==='context')return {room,name:session?.name||''};
 if(msg.action!=='login'&&!session)return {expired:true};
 if(!['login','logout','lookup','search','link','unlink'].includes(msg.action))return {error:'未開放此功能'};
 const login=msg.action==='login';
 if(!login&&msg.action!=='logout'&&(!room||room!==msg.room))return {stale:true};
 const headers={'Content-Type':'application/json','X-Requested-With':'tsp-panel'};
 if(!login)headers['X-TSP-Panel']=session.token;
 const body=login?{username:msg.username,password:msg.password}:{action:msg.action,oa:m?.[1],room,query:msg.query,person:msg.person};
 if(msg.action==='logout')await chrome.storage.session.remove(key);
 const res=await fetch(site+'/api/staff-panel',{method:'POST',headers,body:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)});
 const data=await res.json();
 if(!login&&(await chrome.storage.session.get(key))[key]?.token!==session.token&&msg.action!=='logout')return {stale:true};
 if(!login&&res.status===401){await chrome.storage.session.remove(key);return {expired:true};}
 if(!res.ok)return {error:data.error||'未能取得資料'};
 if(login){
  if(!data.token)return {error:'登入失敗'};
  await chrome.storage.session.set({[key]:{token:data.token,name:data.name}});
  return {ok:true};
 }
 return data;
}