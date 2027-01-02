// Isolated content-script world. No page messages or third-party requests.
async function readOfficialProfile(uid,direct){
 const path='/U49da51a4939ff030504d002cd688dd0b/chat/'+uid;
 const same=()=>location.pathname.replace(/\/$/,'')===path;
 const visible=n=>!!n?.getClientRects().length&&getComputedStyle(n).visibility!=='hidden';
 const txt=n=>(n?.innerText||'').trim();
 const outside=n=>!n.closest('.chatroom,form,dialog,nav,[role="listbox"]');
 const wait=ms=>new Promise(ok=>setTimeout(ok,ms));
 const nodes=(root,selector)=>[...root.querySelectorAll(selector)].filter(visible);
 const countRE=/^記事本\s*([\d,]+)\s*\/\s*[\d,]+$/;
 function extract(){
  if(!same())return null;
  const headings=nodes(document,'h1,h2,h3,h4,h5,h6,label,span,strong,p,div').filter(n=>outside(n)&&
   n.childElementCount<5&&countRE.test(txt(n).replace(/\s+/g,' ')));
  const heading=headings.find(n=>!headings.some(other=>other!==n&&n.contains(other)));
  if(!heading)return null;
  const total=Number(txt(heading).match(countRE)[1].replaceAll(',',''));
  let panel=heading.parentElement,ownerLabel;
  while(panel&&panel!==document.body&&!panel.querySelector('.chatroom')){
   ownerLabel=nodes(panel,'span,div,label,p,strong,dt').find(n=>txt(n)==='負責人員'&&!n.firstElementChild);
   if(ownerLabel)break;
   panel=panel.parentElement;
  }
  if(!panel||!ownerLabel)return null;
  // LINE can put the note list and the customer header in sibling sections.
  const inSidebar=n=>n&&n!==document.body&&n!==document.documentElement&&
   !n.querySelector('.chatroom,nav,a[href*="/chat/"]')&&n.getBoundingClientRect().width<Math.max(650,innerWidth*.65);
  while(inSidebar(panel.parentElement)&&!panel.matches('aside,[role="complementary"],[data-user-id],[data-room-id],[data-chat-id]'))panel=panel.parentElement;
  const bound=panel.closest('[data-chat-id],[data-room-id],[data-user-id]')||panel.querySelector('[data-user-id]');
  const panelUid=bound&&(bound.dataset.chatId||bound.dataset.roomId||bound.dataset.userId);
  if(panelUid?panelUid!==uid:!direct)return null;
  let ownerBox=ownerLabel.parentElement;
  while(ownerBox!==panel&&!txt(ownerBox).replace('負責人員','').trim())ownerBox=ownerBox.parentElement;
  if(ownerBox===panel||ownerBox.contains(heading))return null;
  let owner=txt(ownerBox).replace('負責人員','').trim();
  if(/^(未指派|未設定|尚未設定|未指定|設定負責人員|新增負責人員|無)$/.test(owner))owner='';
  if(owner.length>150||owner.includes('\n'))return null;
  const precedes=(a,b)=>!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);
  const tags=nodes(panel,'[data-tag-name],.badge,.tag,.label,[class*="tag-name"],[class*="tag-item"],[class*="TagName"]')
   .filter(n=>precedes(n,ownerLabel)&&!n.contains(ownerLabel)).map(n=>n.dataset.tagName||txt(n)).filter(Boolean);
  const tagRegion=panel.querySelector('[data-tags],.tags,[class*="tag-list"],[class*="TagList"]');
  if(!tags.length&&!tagRegion&&!/新增標籤|尚無標籤/.test(txt(panel)))return null;
  const stamps=nodes(panel,'time,small,span,p,div').filter(n=>precedes(heading,n)&&!n.contains(heading)&&n.childElementCount<3&&
   /^\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+(?:上午|下午)?\s*\d{1,2}:\d{2}(?:\s|$)/.test(txt(n)));
  const leaves=stamps.filter(n=>!stamps.some(other=>other!==n&&n.contains(other)));
  const notes=[];
  for(const stamp of leaves){
   let card=stamp.parentElement;
   while(card&&card!==panel&&(!txt(card).slice(0,txt(card).indexOf(txt(stamp))).trim()))card=card.parentElement;
   if(!card||card===panel||card.contains(heading)||leaves.some(n=>n!==stamp&&card.contains(n)))continue;
   const full=txt(card),cut=full.lastIndexOf(txt(stamp)),body=full.slice(0,cut).trim();
   const footer=full.slice(cut).match(/^(\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+(?:上午|下午)?\s*\d{1,2}:\d{2})\s*([\s\S]*)$/);
   if(!footer||!body)return null;
   notes.push({source_id:card.dataset.noteId||'',author:footer[2].trim(),written_at:footer[1],body});
  }
  return {uid,owner,tags:[...new Set(tags)],total,notes,panel};
 }
 let opened=false,prior=null;
 const end=Date.now()+(direct?12500:700);
 do{
  if(!same())return null;
  const snap=extract();
  if(snap&&snap.notes.length===snap.total){
   const {panel,...data}=snap;
   const value=JSON.stringify(data);
   if(value===prior)return data;
   prior=value;
  }else if(direct&&document.hidden){
   if(snap){
    const more=nodes(snap.panel,'button,a,[role="button"]').find(n=>/^(載入更多記事|顯示更多記事|查看更多記事|載入更多)$/.test(txt(n)));
    if(more)more.click();
    else for(const n of [snap.panel,...snap.panel.querySelectorAll('div,section')]){
     if(n.clientHeight>80&&n.scrollHeight>n.clientHeight+2&&/auto|scroll/.test(getComputedStyle(n).overflowY))n.scrollTop+=n.clientHeight;
    }
   }else if(!opened){
    const toggle=nodes(document,'button,[role="button"],a[title]').find(n=>outside(n)&&
     /^(開啟|展開|顯示)?(用戶資訊|用戶資料|客戶資訊|聯絡人資訊|個人檔案|個人資料|聊天對象資訊|聊天室資訊|顯示詳細資料|用戶個人檔案)$/.test(n.getAttribute('aria-label')||n.getAttribute('data-original-title')||n.title||txt(n)));
    if(toggle){toggle.click();opened=true;}
   }
  }
  await wait(180);
 }while(Date.now()<end);
 return null;
}
const officialInitialPath=location.pathname;
let officialNavigated=false;
const officialNavigation=new MutationObserver(()=>{if(location.pathname!==officialInitialPath)officialNavigated=true;});
officialNavigation.observe(document.documentElement,{childList:true,subtree:true});
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(s.id!==chrome.runtime.id||m.action!=='readOfficialProfile'||!/^U[a-f0-9]{32}$/.test(m.room))return;
 const direct=m.direct===true&&!officialNavigated&&location.pathname===officialInitialPath;
 readOfficialProfile(m.room,direct).then(v=>reply(v&&(!direct||!officialNavigated)?v:null),()=>reply(null));return true;
});
