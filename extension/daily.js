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
 function list(notice='') {
  const token = ++screen;
  root.replaceChildren(); headline('今天要處理', ()=>list(), '更新待辦');
  if(typeof notice==='string'&&notice)node(root,'p',notice).setAttribute('role','status');
  for (const [mode, label, empty] of [['pending','新客待回覆','目前沒有待回覆的新客。'],['today','今天要跟進','今天沒有排定跟進的客戶。'],['unscheduled','待安排跟進','目前沒有尚待排日期的跟進線索。'],['returning','已接待客戶的新來訊','目前沒有需要核對的後續來訊。']]) {
   const returning=mode==='returning';
   const area=node(root,returning?'details':'article'); const title=node(area,returning?'summary':'h3',label);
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
     if(mode==='unscheduled'&&Number.isSafeInteger(data.total))title.textContent=label+' · '+data.total+' 位';
     for(const r of data.items){
      const b=button(rows,'',()=>detail(r.id,'',r)); b.className='daily-row';
      const info=node(b,'span'); node(info,'strong',r.name);
      if(mode==='unscheduled'){
       node(info,'small','主責人 · '+(r.responsible||'待認領'));
       node(info,'small','跟進原因 · '+r.reasons.join('、'));
       node(info,'small','下一步 · '+r.next_action);
      }else node(info,'small',[r.responsible||'待認領',r.next_action].filter(Boolean).join(' · '));
      node(b,'span',mode==='unscheduled'?'查看詳情 ›':mode==='today'?'查看跟進 ›':'查看詢問 ›');
      if(mode==='unscheduled'&&(r.edit||r.take)){
       const form=node(rows,'form');form.className='daily-schedule';
       const label=node(form,'label','跟進日期');const day=node(label,'input');day.type='date';day.required=!r.take;
       const submit=node(form,'button',r.take?'我來認領':'排定跟進');submit.type='submit';
       const claimKey=crypto.randomUUID();let saveKey=crypto.randomUUID(),lastDate='';
       form.onsubmit=async e=>{
        e.preventDefault();submit.disabled=true;
        try{
         if(r.take){await call({mode:'take',id:r.id,fields:{version:r.version,request_key:claimKey}});
          if(!live(token))return;
          if(day.value){const fresh=await call({mode:'detail',id:r.id});r.version=fresh.item.version;r.case_version=fresh.item.case_version;}
          r.take=false;day.required=true;submit.textContent='排定跟進';
         }
         if(day.value){if(lastDate!==day.value){lastDate=day.value;saveKey=crypto.randomUUID();}
          await call({mode:'save-step',id:r.id,fields:{version:r.version,case_version:r.case_version,request_key:saveKey,followup_at:day.value,next_action:r.next_action,body:'安排跟進 · '+day.value}});
         }
         if(live(token))list(day.value?'跟進日期已儲存 · '+day.value:'已認領，可安排跟進日期。');
        }catch(err){if(live(token)){status.textContent=err.message;submit.disabled=false;}}
       };
      }
     }
     page++; more.hidden=!data.more;status.textContent=rows.childElementCount?'':empty;
    }catch(e){if(live(token)){status.textContent=e.message;more.textContent='重試';more.hidden=false;}}
    finally{more.disabled=false;}
   }
   void load();
  }
 }
 async function detail(id, message='',source=null){
  const token=++screen;
  root.replaceChildren();button(root,'← 返回待辦',options.home||list);
  const status=node(root,'p','讀取客戶資料…');status.setAttribute('role','status');
  try{
   const data=await call({mode:'detail',id});if(!live(token))return;
   const r=data.item;const reasons=r.reasons||source?.reasons;status.textContent=message;
   headline(r.name);
   const card=node(root,'article');
   node(card,'small','案件主責人');node(card,'strong',r.responsible||'待認領');
   async function save(mode,fields,b){
    b.disabled=true;const payload={mode,id,fields:{...fields,version:r.version,case_version:r.case_version,request_key:b.dataset.request||crypto.randomUUID()}};
    const fingerprint=JSON.stringify(fields);
    if(b.dataset.fields!==fingerprint){payload.fields.request_key=crypto.randomUUID();b.dataset.fields=fingerprint;}
    b.dataset.request=payload.fields.request_key;
    try{await call(payload);if(live(token))await detail(id,mode==='take'?'已由你認領。':'已儲存跟進紀錄。',source);}
    catch(e){if(live(token)){status.textContent=e.message;button(status,'重新讀取客戶',()=>detail(id));b.disabled=false;}}
   }
   if(r.take){const b=button(card,'我來跟進',()=>save('take',{},b));}
   if(reasons?.length){node(card,'h3','跟進原因');node(card,'p',reasons.join('、'));}
   if(data.question||!reasons?.length){node(card,'h3','客戶問題');node(card,'p',data.question||(r.take?'認領後可查看客戶來訊。':'依目前權限僅顯示接待摘要。'));}
   if(!r.masked){
    const work=node(root,'article');node(work,'h3','下一步');
    if(r.edit){
     const form=node(work,'form');
     function field(label,tag,value){const l=node(form,'label',label),input=node(l,tag);input.value=value||'';return input;}
     const next=field('下一步行動','input',r.next_action||source?.next_action);next.maxLength=500;
     const day=field('跟進日期','input','');day.type='date';day.value=r.day;
     const note=field('本次跟進紀錄','textarea','');note.maxLength=1000;note.required=!reasons?.length;
     const submit=node(form,'button','儲存跟進');submit.type='submit';
     form.onsubmit=e=>{e.preventDefault();if(reasons?.length&&!day.value&&!note.value.trim()){day.required=true;day.reportValidity();day.required=false;return;}
      void save('save-step',{next_action:next.value,followup_at:day.value,body:note.value.trim()||('安排跟進 · '+day.value)},submit);};
    }else node(work,'p',[r.next_action||'尚未安排',r.day].filter(Boolean).join(' · '));
    const details=node(root,'details');node(details,'summary','查看完整資料');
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
