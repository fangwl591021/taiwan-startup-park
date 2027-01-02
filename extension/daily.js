// Both the staff site and the extension mount this view with their authenticated transport.
window.mountServiceDaily = function mountServiceDaily(host, request, options = {}) {
 const root = document.createElement('div');
 root.className = 'service-daily';
 host.replaceChildren(root);
 let screen = 0;
 function node(parent, tag, text) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  parent.append(el);
  return el;
 }
 function button(parent, label, onClick) {
  const el = node(parent, 'button', label);
  el.type = 'button'; el.onclick = onClick;
  return el;
 }
 async function call(data) {
  const r = await request(data);
  if (!r || r.error || r.expired || r.stale) throw Error(r?.error || (r?.expired ? '請先登入員工工作台，再更新待辦。' : '無法讀取最新資料，請重新整理。'));
  return r;
 }
 function live(token) {return root.isConnected && screen === token;}
 function headline(label, action, actionLabel) {
  const h = node(root, 'div'); h.className = 'daily-bar';
  node(h, 'h2', label);
  if (action) button(h, actionLabel, action);
 }
 function list() {
  const token = ++screen;
  root.onConversationChanged=null;
  root.replaceChildren(); headline('今天要處理', list, '更新待辦');
  for (const [mode, label, empty] of [['pending','新客待回覆','目前沒有待回覆的新客。'],['today','今天要跟進','今天沒有排定跟進的客戶。'],['returning','已接待客戶的新來訊','目前沒有需要核對的後續來訊。']]) {
   const returning=mode==='returning';
   const area=node(root,returning?'details':'article'); node(area,returning?'summary':'h3',label);
   if(mode==='pending')node(area,'small','目前已同步的紀錄中，還找不到人工回覆。');
   if(returning)node(area,'small','曾由客服接待，請核對最近來訊是否需要再回覆。');
   const rows = node(area,'div'), status = node(area,'small','讀取中…'); status.setAttribute('role','status');
   const more = button(area,'載入更多',()=>load()); more.hidden=true;
   let page=0;
   async function load() {
    more.disabled=true;
    try {
     const data=await call({mode,page});
     if(!live(token))return;
     if (options.manager) options.manager(data.manager);
     for(const r of data.items){
      const b=button(rows,'',()=>detail(r.id)); b.className='daily-row';
      const info=node(b,'span'); node(info,'strong',r.name);
      node(info,'small',[r.responsible||'待認領',r.next_action].filter(Boolean).join(' · '));
      node(b,'span',mode==='today'?'查看跟進 ›':'查看詢問 ›');
     }
     page++; more.hidden=!data.more;status.textContent=rows.childElementCount?'':empty;
    }catch(e){if(live(token)){status.textContent=e.message;more.textContent='重試';more.hidden=false;}}
    finally{more.disabled=false;}
   }
   void load();
  }
 }
 async function detail(id, message=''){
  const token=++screen;
  root.onConversationChanged=null;
  root.replaceChildren();button(root,'← 返回待辦',options.home||list);
  const status=node(root,'p','讀取客戶資料…');status.setAttribute('role','status');
  try{
   const data=await call({mode:'detail',id});if(!live(token))return;
   const r=data.item;status.textContent=message;
   headline(r.name);
   const card=node(root,'article');
   node(card,'small','案件主責人');node(card,'strong',r.responsible||'待認領');
   async function save(mode,fields,b){
    b.disabled=true;const payload={mode,id,fields:{...fields,version:r.version,case_version:r.case_version,request_key:b.dataset.request||crypto.randomUUID()}};
    const fingerprint=JSON.stringify(fields);
    if(b.dataset.fields!==fingerprint){payload.fields.request_key=crypto.randomUUID();b.dataset.fields=fingerprint;}
    b.dataset.request=payload.fields.request_key;
    try{await call(payload);if(live(token))await detail(id,mode==='take'?'已由你認領。':'已儲存跟進紀錄。');}
    catch(e){if(live(token)){status.textContent=e.message;button(status,'重新讀取客戶',()=>detail(id));b.disabled=false;}}
   }
   if(r.take){const b=button(card,'我來跟進',()=>save('take',{},b));}
   node(card,'h3','最近客戶來訊');node(card,'p',data.question||(r.take?'認領後可查看客戶來訊。':'依目前權限僅顯示接待摘要。'));
   if(!r.masked){
    const work=node(root,'article');node(work,'h3','對話中的下一步');
    if(r.next_action||r.day)node(work,'p',[r.next_action,r.day].filter(Boolean).join(' · '));
    if(!id.startsWith('case:')){
     const brief=node(work,'div');brief.setAttribute('role','status');
     let previous,run=0;
     async function update(){
      const context=options.turns?.();
      const key=JSON.stringify(context??null);
      if(previous===key)return;
      previous=key;
      const current=++run;
      brief.replaceChildren();
      if(context&&!context.length){brief.textContent='等待聊天室載入可讀的文字對談。';return;}
      brief.textContent='正在整理對話中的約定…';
      try{
       const answer=await call({mode:'brief',id,...(context?{room:options.room,turns:context}:{})});
       if(!live(token)||run!==current)return;
       brief.replaceChildren();
       if(answer.empty){brief.textContent='目前沒有可整理的文字對談。';return;}
       node(brief,'b',[answer.status,answer.action].filter(Boolean).join(' · '));
       if(answer.status==='待釐清')node(brief,'small','目前對談尚不足以確認下一步。');
       for(const turn of answer.evidence)node(brief,'p',(turn.role==='agent'?'客服：':'客戶：')+turn.text);
      }catch(e){
       if(!live(token)||run!==current)return;
       brief.textContent=e.message;
       if(context?.length){
        node(brief,'small','最近對談（尚未取得 AI 摘要）');
        for(const turn of context.slice(-2))node(brief,'p',(turn.role==='agent'?'客服：':'客戶：')+turn.text);
       }
       button(brief,'重新整理摘要',()=>{previous=undefined;void update();});
      }
     }
     root.onConversationChanged=update;void update();
    }else if(!r.next_action&&!r.day)node(work,'p','目前沒有已連結的 LINE 對談。');
    const details=node(root,'details');node(details,'summary','查看完整資料');
    if(r.edit){
     node(details,'h3','人工補充（選填）');
     const form=node(details,'form');
     function field(label,tag,value){const l=node(form,'label',label),input=node(l,tag);input.value=value||'';return input;}
     const next=field('下一步行動','input',r.next_action);next.maxLength=500;
     const day=field('跟進日期','input','');day.type='date';day.value=r.day;
     const note=field('本次跟進紀錄','textarea','');note.maxLength=1000;note.required=true;
     const submit=node(form,'button','儲存跟進');submit.type='submit';
     form.onsubmit=e=>{e.preventDefault();void save('save-step',{next_action:next.value,followup_at:day.value,body:note.value},submit);};
    }
    node(details,'p','聊天室標籤 · '+(data.tags.join('、')||'無'));
    node(details,'h3','跟進紀錄');
    if(!data.notes.length)node(details,'p','尚無跟進紀錄');
    for(const n of data.notes){node(details,'small',n.actor+' · '+new Date(n.created_at).toLocaleString('zh-TW',{timeZone:'Asia/Taipei'}));node(details,'p',n.body);}
    if(data.person_id&&options.customer){button(details,'開啟完整 CRM 資料',()=>options.customer(data.person_id,data.room_uid));}
   }
  }catch(e){if(live(token)){status.textContent=e.message;button(root,'重試',()=>detail(id));}}
 }
 if(options.id)void detail(options.id);else list();
};
