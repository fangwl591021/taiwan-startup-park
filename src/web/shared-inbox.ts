type Row=Record<string,any>;
type API=(path:string,method?:string,data?:Row)=>Promise<any>;
const base='/crm/inbox/';
const filters:Row={all:'全部',unassigned:'待分派',mine:'我的對話',team:'團隊',unread:'未讀',open:'待回覆',waiting:'待客戶',overdue:'逾期',resolved:'已結案'};
const states:Row={open:'待回覆',waiting:'待客戶',resolved:'已結案',queued:'待投遞',sending:'投遞中',accepted:'LINE 已受理',received:'來訊',removed:'已收回',retry:'待重試',unknown:'結果不明',failed:'失敗',blocked:'授權已變更',needs_review:'待人工核查',simulated:'測試'};
const time=(v:any)=>v?new Date(v).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false}):'—';

export function mountSharedInbox(host:Element,api:API,e:(v:any)=>string,me:Row){
 const desk=me.crm_job==='desk',manager=['owner','lead'].includes(me.crm_job);
 host.innerHTML='<section class="shared-inbox"><div class="si-toolbar"><span>人工客服 · AI 自動回覆關閉</span>'+(me.crm_job==='owner'?'<button data-si="backfill">補齊驗簽歷史</button>':'')+'<button data-si="refresh">更新</button></div><div class="si-layout">'+
 '<aside class="si-directory"><div class="si-filters">'+Object.entries(filters).map(([k,v])=>'<button data-view="'+k+'" type="button">'+v+'</button>').join('')+'</div><p data-si-info aria-live="polite"></p><div data-si-list></div><button data-si="more" hidden>下一頁</button></aside>'+
 '<section class="si-conversation" aria-label="對話內容"><div data-si-head>請選擇聊天室</div><div data-si-messages></div><div data-si-compose></div></section>'+
 '<aside class="si-tools" aria-label="客戶與交接"><div data-si-customer></div><div data-si-operations></div><div data-si-notes></div></aside></div></section>';
 const root=host.querySelector('.shared-inbox') as HTMLElement;
 const q=(sel:string)=>root.querySelector<HTMLElement>(sel)!;
 const info=q('[data-si-info]'),list=q('[data-si-list]'),head=q('[data-si-head]'),timeline=q('[data-si-messages]'),compose=q('[data-si-compose]'),operations=q('[data-si-operations]'),customer=q('[data-si-customer]'),notes=q('[data-si-notes]');
 let view='all',rows:Row[]=[],selected='',cursor='',messageCursor='',agents:Row[]=[],current:Row|undefined,detail:Row|undefined,seq=0,listSeq=0,busy=false,ticking=false;
 let draft='',noteDraft='';
 const alive=()=>root.isConnected;
 const path=(action:string)=>base+'threads/'+selected+'/'+action;
 const label=(x:Row)=>x.person_name||'LINE 客戶 · '+x.id.slice(-6);
 const status=(x:Row)=>states[x.status]||x.status;
 function paintList(){
  list.innerHTML=rows.map(x=>'<button class="si-room '+(selected===x.id?'selected':'')+'" data-room="'+e(x.id)+'"><strong>'+e(label(x))+'</strong><small>'+e(x.source==='platform'?'平台 LINE OA':'業者 LINE OA')+' · '+e(time(x.last_customer_at))+'</small><span>'+e(x.owner_name||'未分派')+' · '+e(status(x))+(x.unread?' · 未讀':'')+'</span></button>').join('')||'<p class="muted">目前沒有符合條件的聊天室</p>';
  q('[data-si="more"]').hidden=!cursor;
  root.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(b=>b.classList.toggle('selected',b.dataset.view===view));
 }
 async function loadList(append=false){
  const n=++listSeq,p=new URLSearchParams({view,limit:'30'});
  if(append&&cursor)p.set('cursor',cursor);
  const data=await api(base+'threads?'+p);
  if(!alive()||n!==listSeq)return;
  rows=append?[...rows,...data.items]:data.items;cursor=data.cursor||'';
  if(selected&&!rows.some(x=>x.id===selected)&&view==='all'){
   clearRoom();info.textContent='對話已重新分派或不在目前頁面';
  }else info.textContent='本頁 '+rows.length+' 間';
  paintList();
 }
 function clearRoom(){
  seq++;selected='';current=undefined;detail=undefined;draft='';noteDraft='';head.textContent='請選擇聊天室';timeline.textContent='';compose.textContent='';customer.textContent='';operations.textContent='';notes.textContent='';
 }
 function captureDraft(){
  draft=(compose.querySelector('textarea') as HTMLTextAreaElement)?.value??draft;
  noteDraft=(notes.querySelector('textarea') as HTMLTextAreaElement)?.value??noteDraft;
 }
 function paintMessage(x:Row){
  const media=x.mid&&x.state==='received'&&!x.body;
  let detailLabel='附件或非文字訊息';
  if(x.detail){try{const d=JSON.parse(x.detail);detailLabel=({image:'圖片',video:'影片',audio:'語音',file:'檔案',sticker:'貼圖',location:'位置'} as Row)[d.type]||detailLabel;if(d.fileName)detailLabel+=' · '+d.fileName;}catch{}}
  return '<article class="si-bubble '+(x.direction==='out'?'out':'in')+'"><p>'+e(x.state==='removed'?'訊息已收回':x.body||detailLabel)+'</p>'+
   (media?'<a href="/api/crm/inbox/threads/'+e(selected)+'/attachment/'+e(x.mid)+'" target="_blank" rel="noopener" download>讀取原附件</a>':'')+
   '<small>'+e(x.direction==='in'?'客戶 · LINE 驗簽':x.actor_name||'原生／歷史署名未確認')+' · '+e(time(x.at))+' · '+e(states[x.state]||x.state)+'</small>'+
   (x.direction==='out'&&x.actor_id===me.id&&['failed','retry','unknown'].includes(x.state)?'<button data-si="retry" data-message="'+e(x.id)+'">重試原訊息</button>':'')+'</article>';
 }
 function paint(){
  if(!current)return;
  const t=current,owned=t.owner_id===me.id,locked=owned&&t.lock_owner===me.id&&t.lock_until>Date.now(),canAssign=(desk||manager)&&!t.owner_id;
  head.innerHTML='<div><h2>'+e(label(t))+'</h2><small>'+e(t.owner_name||'未分派')+' · '+e(status(t))+' · '+e(t.lock_owner&&t.lock_until>Date.now()?'接手中':'未接手')+'</small></div><button data-si="room-refresh">更新對話</button>';
  customer.innerHTML='<h3>客戶資料</h3><p>'+e(label(t))+'</p><p>'+e(t.person_id?'已核對 CRM 客戶':'等待核對客戶身分')+'</p><p>最後來訊 '+e(time(t.last_customer_at))+'</p><p>最後回覆 '+e(time(t.last_reply_at))+'</p><p>回覆期限 '+e(time(t.sla_due))+'</p><p>來源為可取得的 LINE 驗簽訊息與既有系統紀錄。原生客服署名可能未知。</p>';
  if(desk){timeline.innerHTML='<p class="si-empty">總機可確認來客並派案。</p>';compose.innerHTML='';}
  else{
   timeline.innerHTML=(messageCursor?'<button data-si="older">載入較早訊息</button>':'')+(detail?.items||[]).slice().reverse().map(paintMessage).join('');
   if(!timeline.innerHTML)timeline.innerHTML='<p class="si-empty">尚無可讀取的訊息</p>';
   const templates=(detail?.templates||[]).map((x:Row)=>'<option value="'+e(x.id)+'">'+e(x.name)+'</option>').join('');
   compose.innerHTML='<div class="si-reply">'+(templates?'<select aria-label="回覆模板"><option value="">選擇回覆模板</option>'+templates+'</select>':'')+'<textarea aria-label="人工回覆" placeholder="輸入人工回覆" maxlength="2000">'+e(draft)+'</textarea><small>'+e(detail?.send_enabled?'人工確認後送至 LINE':'LINE 外送尚未啟用')+'</small><div>'+
    (owned?'<button data-si="claim">'+(locked?'續期接手':'接手')+'</button>':'')+
    (locked?'<button data-si="release">釋放接手</button><button data-si="reply" '+(detail?.send_enabled?'':'disabled')+'>確認送出</button>':'')+'</div></div>';
  }
  const choices=agents.filter(x=>x.id!==t.owner_id).map(x=>'<option value="'+e(x.id)+'">'+e(x.name)+'</option>').join('');
  operations.innerHTML='<h3>分派與處理</h3>'+
   (canAssign||(owned||manager)&&choices?'<select aria-label="承辦人" data-agent><option value="">選擇承辦人</option>'+choices+'</select><input data-reason placeholder="交接或分派原因" maxlength="200"><button data-si="'+(canAssign?'assign':'handover')+'">'+(canAssign?'派案':'申請交接')+'</button>':'')+
   (locked?'<div class="si-actions"><button data-si="waiting">待客戶</button><button data-si="resolve">結案</button><button data-si="reopen">重開</button></div><label>標籤<input data-tags value="'+e(JSON.parse(t.tags||'[]').join('、'))+'"></label><label>下次跟進<input data-followup type="datetime-local" value="'+e(t.followup_at?new Date(Date.parse(t.followup_at)+28800000).toISOString().slice(0,16):'')+'"></label><button data-si="followup">儲存跟進</button>':'')+
   (detail?.handovers||[]).map((x:Row)=>'<div class="si-handover"><span>'+e(x.reason)+' · '+e(x.status)+'</span>'+(manager&&x.status==='pending'&&x.requested_by!==me.id?'<button data-si="decision" data-decision="approved" data-assignment="'+e(x.id)+'">核准</button><button data-si="decision" data-decision="rejected" data-assignment="'+e(x.id)+'">退回</button>':'')+'</div>').join('');
  notes.innerHTML=desk?'':'<h3>內部備註</h3><small>僅工作台內部可見</small>'+(detail?.notes||[]).map((x:Row)=>'<p class="si-note">'+e(x.body)+'<small>'+e(x.actor_name)+' · '+e(time(x.created_at))+'</small></p>').join('')+
   (owned||manager?'<textarea aria-label="內部備註" maxlength="1000">'+e(noteDraft)+'</textarea><button data-si="notes">儲存備註</button>':'');
 }
 async function room(id:string,keep=false){
  const n=++seq;const changed=id!==selected;
  if(changed){draft='';noteDraft='';current=undefined;detail=undefined;timeline.textContent='讀取中…';compose.textContent='';operations.textContent='';notes.textContent='';}
  selected=id;paintList();
  try{
   const local=rows.find(x=>x.id===id)||current;
   const d=await api(path('detail'));
   if(n!==seq||!alive()||selected!==id)return;
   current={...local,...d};
   detail=desk?{}:await api(path('messages'));
   if(n!==seq||!alive()||selected!==id)return;
   messageCursor=detail?.cursor||'';paint();
   timeline.scrollTop=timeline.scrollHeight;
   if(!desk&&!keep&&local?.unread){
    await api(path('mark-read'),'POST',{request_key:crypto.randomUUID(),version:d.version,read_at:d.last_customer_at,read_id:d.last_customer_id});
    if(n===seq&&alive()){const match=rows.find(x=>x.id===id);if(match)match.unread=false;paintList();}
   }
  }catch(error){if(n===seq&&alive()){clearRoom();info.textContent=(error as Error).message;}}
 }
 async function mutate(action:string,body:Row={}){
  if(!current)return;
  const id=selected,token=seq;
  await api(path(action),'POST',{request_key:crypto.randomUUID(),version:current.version,lock_version:current.lock_version,...body});
  if(!alive()||selected!==id||seq!==token)return;
  if(action==='reply'){draft='';if(compose.querySelector('textarea'))compose.querySelector('textarea')!.value='';}
  if(action==='notes'){noteDraft='';if(notes.querySelector('textarea'))notes.querySelector('textarea')!.value='';}
  await loadList();if(selected===id)await room(id,true);
 }
 root.onchange=event=>{const select=event.target as HTMLSelectElement;if(select.getAttribute('aria-label')==='回覆模板'){const template=detail?.templates?.find((x:Row)=>x.id===select.value);if(template){draft=String(template.content).slice(0,2000);(compose.querySelector('textarea') as HTMLTextAreaElement).value=draft;}}};
 root.onclick=async event=>{
  const b=(event.target as Element).closest<HTMLButtonElement>('button');if(!b||busy)return;
  event.preventDefault();busy=true;captureDraft();
  try{
   if(ticking)return;
   if(b.dataset.view){view=b.dataset.view;clearRoom();await loadList();}
   else if(b.dataset.room)await room(b.dataset.room);
   else{
    const action=b.dataset.si;
    if(action==='backfill'){let cursor: string|undefined;let checked=0;do{const result=await api(base+'backfill','POST',cursor?{cursor}:{});checked+=result.checked;cursor=result.cursor||undefined;info.textContent='已處理 '+checked+' 筆驗簽紀錄';}while(cursor&&alive());await loadList();info.textContent='歷史補齊完成 · '+checked+' 筆驗簽紀錄';}
    else if(action==='refresh'){await loadList();if(selected)await room(selected,true);}
    else if(action==='more')await loadList(true);
    else if(action==='room-refresh'&&selected)await room(selected,true);
    else if(action==='older'&&messageCursor&&detail){
     const before=selected,old=await api(path('messages')+'?cursor='+encodeURIComponent(messageCursor));
     if(alive()&&selected===before){detail.items.push(...old.items);messageCursor=old.cursor||'';paint();}
    }else if(action==='assign'||action==='handover')await mutate(action,{owner_id:(operations.querySelector('select') as HTMLSelectElement).value,reason:(operations.querySelector('[data-reason]') as HTMLInputElement).value});
    else if(action==='decision')await mutate(action,{assignment_id:b.dataset.assignment,decision:b.dataset.decision});
    else if(action==='reply'){if(draft.trim()&&confirm('確認將這段人工回覆送至 LINE？'))await mutate(action,{body:draft});}
    else if(action==='notes')await mutate(action,{body:noteDraft});
    else if(action==='retry')await mutate(action,{message_id:b.dataset.message});
    else if(action==='followup'){const t=(operations.querySelector('[data-followup]') as HTMLInputElement).value;await mutate(action,{tags:(operations.querySelector('[data-tags]') as HTMLInputElement).value.split('、').map(x=>x.trim()).filter(Boolean),followup_at:t?new Date(t+'+08:00').toISOString():''});}
    else if(action&&['claim','release','resolve','reopen','waiting'].includes(action))await mutate(action);
   }
  }catch(error){info.textContent=(error as Error).message;}finally{busy=false;}
 };
 // One loop for this mounted page; never reload the entire OA contact directory.
 const timer=setInterval(async()=>{
  if(!alive()){clearInterval(timer);return;}
  if(document.hidden||busy||ticking)return;
  ticking=true;
  try{
   captureDraft();
   if(current&&current.lock_owner===me.id&&current.lock_until>Date.now()&&current.lock_until-Date.now()<45000)await mutate('claim');
   else{await loadList();if(selected&&!draft&&!noteDraft)await room(selected,true);}
  }catch(error){if(alive())info.textContent=(error as Error).message;}finally{ticking=false;}
 },30000);
 void (async()=>{try{agents=await api(base+'agents');await loadList();}catch(err){if(alive())info.textContent=(err as Error).message;}})();
}
