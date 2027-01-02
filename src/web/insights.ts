import {channels,inquiry} from './intake.js';
type Row=Record<string,any>;
type Helpers={api:(path:string,method?:string,data?:Row)=>Promise<any>,e:(v:unknown)=>string,date:(s:string)=>string,
 money:(n:number)=>string,owner:()=>boolean,staff:()=>Row[],modal:(html:string)=>void,toast:(s:string)=>void,
 refresh:()=>Promise<void>,dialog:HTMLDialogElement,page:()=>string,stages:Row};
const states:Row={pending:'待核查',tracking:'追蹤中',confirmed:'已確認異常',false_positive:'誤判',closed:'結案'};
const types:Row={private:'私人聯絡',payment:'收款指示',bypass:'繞過流程',source:'來源異動',overdue:'跟進逾期',idle:'長期未追蹤',transfer:'頻繁轉交',unbound:'尚未建案'};
const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
const submit=(label:string)=>`<p role="alert" class="form-error"></p><button class="primary" type="submit">${label}</button>`;
const panel=(label:string,html:string)=>`<section class="panel"><div class="panel-heading"><h2>${label}</h2></div>${html}</section>`;
export function insights(h:Helpers){
 const {e,date,money,api,modal,toast,dialog}=h;
 let filters:Row={},pages:string[]=[],data:Row={},generation=0;
 const reset=(name='')=>{filters=name==='review'?{status:'pending'}:{};pages=[];data={};generation++;};
 const path=(name:string,action='')=>'/'+name+action+'?'+new URLSearchParams({...filters,...(pages.length&&!action?{cursor:pages.at(-1)}:{}),limit:'20'});
 const opt=(v:string,label:string,selected='')=>`<option value="${e(v)}" ${v===selected?'selected':''}>${e(label)}</option>`;
 const pick=(key:string,title:string,map:Row,v='',all=false)=>`<label>${title}<select name="${key}" ${all?'':'required'}>${all?opt('','全部'):''}${Object.entries(map).map(([k,t])=>opt(k,t,v)).join('')}</select></label>`;
 const sources=Object.fromEntries(channels.map(k=>[k,k]));
 const field=(key:string,title:string,v='',required=true)=>`<label>${title}<input name="${key}" maxlength="60" value="${e(v)}" ${required?'required':''}></label>`;
 const notes=(key:string,label:string,v='',required=true,max=500)=>`<label>${label}<textarea name="${key}" maxlength="${max}" ${required?'required':''}>${e(v)}</textarea></label>`;
 const flat=(rows:Row[])=>rows.map(v=>`<button class="insight-row" data-ix="visit" data-id="${e(v.id)}"><span><b>${e(v.business_name)}</b><small>${e(v.industry)} · ${e(v.region)} → ${e(v.desired)}</small></span><span>${e(v.channel)}<small>${e(v.owner_name)} · ${date(v.created_at)}</small></span><strong>${e(v.next)} ›</strong></button>`).join('');
 const aiLabel=()=>data.ai?'已設定阿里雲 Qwen · 按需分析':'阿里雲 AI 尚未設定';
 const aiButton=(kind:string,title:string,id='',active=data.ai)=>active?`<button type="button" data-ix="${kind}" data-id="${e(id)}">✧ ${title}</button>`:'';
 function search(review:boolean){
  const members=Object.fromEntries(h.staff().filter(s=>s.role!=='platform_admin'&&(review||['operator_owner','operator_sales'].includes(s.role))).map(s=>[s.id,s.name]));
  const count=Object.entries(filters).filter(([k,v])=>k!=='status'&&v).length;
  return `<details class="ix-filters" ${count?'open':''}><summary>篩選${count?'（已套用 '+count+' 項）':'日期、'+(review?'人員或類型':'區域或來源')}</summary>
   <form id="ix-filter"><label>${review?'發現':'填答'}起日<input type="date" name="start" value="${e(filters.start)}"></label><label>至<input type="date" name="end" value="${e(filters.end)}"></label>
   ${h.owner()?pick('owner',review?'相關人員':'承辦人',members,filters.owner,true):''}
   ${review?pick('category','疑點類型',types,filters.category,true)+field('q','企業、案件或人員',filters.q,false):
    pick('channel','詢問來源',sources,filters.channel,true)+field('industry','業種',filters.industry,false)+field('region','營業區域',filters.region,false)+field('desired','借址區域',filters.desired,false)}
   <button class="primary" type="submit">套用</button><button type="button" data-ix="reset">清除</button></form></details>`;
 }
 function paging(){
  return data.total>20?`<div class="ix-actions"><span>第 ${pages.length+1} 頁，共 ${data.total} 筆</span><button data-ix="prev" ${pages.length?'':'disabled'}>上一頁</button><button data-ix="next" ${data.next_cursor?'':'disabled'}>下一頁</button></div>`:'';
 }
 function visitors(){
  const r=data.report;
  const sum=(k:string)=>r.channels.reduce((n:number,c:Row)=>n+c[k],0);
  const stats=[['有效來客',r.total],['已聯繫',sum('contacted')],['已報價',sum('quoted')],['已成交',sum('won')]];
  const cost=(c:Row,n:number)=>c.cost==null||!n?'—':money(Math.round(c.cost/n));
  const cards=`<div class="ix-metrics">${stats.map(([label,n])=>`<div><span>${label}</span><b>${n}</b></div>`).join('')}</div>`;
  const table=`<div class="ix-chart">${r.channels.map((c:Row)=>`<div class="ix-channel"><b>${e(c.channel)}</b><meter min="0" max="${r.total}" value="${c.leads}" aria-label="${e(c.channel)}來客數"></meter><strong>${c.leads} 筆 · 成交 ${c.won} 筆（${Math.round(c.won*100/c.leads)}%）</strong>
    <small>已聯繫 ${c.contacted} · 已報價 ${c.quoted}${r.spendOk?'　／　費用 '+cost(c,1)+' · 每位來客 '+cost(c,c.leads)+' · 每筆成交 '+cost(c,c.won):''}</small></div>`).join('')}
    <p>每案計一次。聯繫與報價由承辦人登錄，成交依目前案件階段。${r.spendOk?'未登錄費用或無法計算時顯示「—」。':''}</p></div>`;
  const cross=`<div class="ix-chart">${r.cross.map((c:Row)=>`<div class="ix-cross"><b>${e(c.industry)}</b><span>${e(c.region)} → ${e(c.desired)} · ${e(c.channel)}</span><span>${c.leads} 筆 · 成交 ${c.won}</span></div>`).join('')}${r.more?'<p>僅顯示前 100 組，請縮小篩選範圍。</p>':''}
   <h3>未成交原因</h3>${r.lost.map((c:Row)=>`<p>${e(c.reason)} · ${c.n} 筆</p>`).join('')||'<p>範圍內沒有未成交案件。</p>'}</div>`;
  return `<div class="ix-actions"><button class="primary" data-ix="start">＋ 新增問卷</button>${h.owner()?'<button data-ix="cost">登錄來源費用</button>':''}${r.total?aiButton('summary','分析客情'):''}<small>${aiLabel()}</small></div>
   ${search(false)}${cards}
   ${panel('來客清單',data.items.length?flat(data.items)+paging():`<div class="ix-empty"><h3>${Object.values(filters).some(Boolean)?'沒有符合的問卷':'從一筆案件開始'}</h3><p>選擇已建立的案件，代填問卷或取得客戶專用連結。</p>
    <button data-action="new">建立案件</button></div>`)}
   ${r.total?panel('詢問來源與成交率',table)+panel('業種與區域交叉分析',cross):''}`;
 }
 function review(){
  const counts=Object.fromEntries(data.counts.map((c:Row)=>[c.status,c.n]));
  const list=data.items.map((f:Row)=>`<button class="insight-row" data-ix="flag" data-id="${e(f.id)}">
   <span><b>${e(f.reason)}</b><small>${e(f.business_name||'LINE 來客')} · ${e(f.actor_name||'未指派')}</small></span>
   <span>${types[f.category]}<small>${e(f.detected_by)} · ${date(f.occurred_at)}</small></span>
   <strong class="ix-${e(f.status)}">${states[f.status]} ›</strong></button>`).join('');
  return `<div class="ix-actions"><button class="primary" data-ix="scan">檢查案件與訊息</button>${aiButton('scanAI','AI 複查訊息')}<button data-ix="config">核查設定</button><small>${aiLabel()}</small></div>
   <p class="ix-explain">新回覆自動套用規則。按「檢查案件與訊息」可找出逾期、轉交、來源異動，並回查最近 250 則回覆。提醒由主管判斷，不會自動處分。</p>
   ${search(true)}<div class="ix-tabs">${Object.entries({...states,'':'全部'}).map(([k,s])=>`<button data-ix="state" data-value="${k}" aria-pressed="${(filters.status||'')===k}">${s} <b>${k?(counts[k]||0):data.counts.reduce((n:number,c:Row)=>n+c.n,0)}</b></button>`).join('')}</div>
   ${panel('核查清單',list?list+paging():'<div class="ix-empty"><h3>目前沒有符合的提醒</h3><p>可以重新檢查案件，或切換到「全部」查閱歷程。</p></div>')}`;
 }

 function visit(v:Row){
  const o=v.original;
  modal(`<h2>${e(v.business_name)}</h2><p>${e(v.title)} · ${e(v.owner_name)} · ${date(v.created_at)}</p>
   <div class="ix-note">${e(o.purpose)} · ${e(o.timing)} · 預算 ${e(o.budget||'未填')}<p>${e(o.detail)}</p>
    <p>原填 ${e(o.industry)}，${e(o.region)} → ${e(o.desired)}</p>
    <p>原填來源 ${e(o.channel)} ${e(o.source_detail)}　／　${v.link_channel?'連結來源 '+e(v.link_channel)+' '+e(v.campaign):'承辦代填'}</p></div>
   <div class="ix-actions"><button data-opp="${e(v.opportunity_id)}">查看案件</button>${aiButton('advice','AI 跟進建議',v.id,v.ai)}</div>
   <div id="ix-advice" role="status"></div>
   <form id="ix-edit" data-id="${e(v.id)}" data-version="${v.version}">
    <div class="form-grid">${field('industry','業種',v.industry)+pick('channel','詢問來源',sources,v.channel)+field('region','營業區域',v.region)+field('desired','借址區域',v.desired)}</div>
    <div class="ix-actions"><label><input type="checkbox" name="contacted" ${v.contacted?'checked':''}> 已聯繫</label><label><input type="checkbox" name="quoted" ${v.quoted?'checked':''}> 已報價</label></div>
    ${notes('comment','跟進備註',v.comment,false)+field('reason','修改說明')+submit('儲存跟進')}</form>
    <h3>修改紀錄</h3>${v.changes.map((c:Row)=>`<p>${date(c.created_at)} · ${e(c.name)}　${e(c.old_channel)} → ${e(c.new_channel)}　${e(c.reason)}</p>`).join('')||'<p>尚無修改</p>'}`);
 }
 function flag(f:Row){
  modal(`<h2>${e(f.reason)}</h2><p>${e(f.business_name||f.company_name||f.person||'LINE 來客')} · ${e(f.actor_name||'未指派')} · ${date(f.occurred_at)}</p>
    <div class="ix-note"><b>${e(f.detected_by)} · ${types[f.category]}</b>
     ${f.delivery?`<p>${f.context?'前一則訊息　'+e(f.context):''}</p><p>工作回覆　${e(f.evidence||'訊息已移除')}</p>`:''}
     ${f.correction?'<p>來源異動說明　'+e(f.correction)+'</p>':''}
     ${f.title?`<p>${e(f.title)} · ${e(h.stages[f.stage])}</p><p>下次跟進　${date(f.followup_at)}　${e(f.next_action)}</p>`:''}
     ${f.transfers.map((c:Row)=>`<p>${date(c.created_at)}　${e(c.previous)} → ${e(c.next)}</p>`).join('')}</div>
     ${f.opportunity_id?`<button data-opp="${e(f.opportunity_id)}">查看案件</button>`:f.person_id?`<button data-lw-person="${e(f.person_id)}">查看會員</button>`:''}
     <form id="ix-review" data-id="${e(f.id)}" data-version="${f.version}">${pick('status','核查狀態',states,f.status)+notes('note','處理說明與依據')+submit('儲存核查')}</form>
     <h3>核查歷程</h3>${f.history.map((c:Row)=>`<p>${date(c.created_at)} · ${e(c.name)} · ${states[c.status]}　${e(c.note)}</p>`).join('')||'<p>尚無處理紀錄</p>'}`);
 }
 async function choose(q=''){
  const g=generation,r=await api('/opportunities?paged=1&limit=50&q='+encodeURIComponent(q));
  if(g!==generation)return;
  modal(`<h2>選擇借址案件</h2><form id="ix-find" class="ix-actions"><input name="q" aria-label="企業或案件" placeholder="搜尋企業或案件" value="${e(q)}"><button type="submit">搜尋</button></form>
   <p>每案限一份問卷。${r.has_more?'顯示前 50 筆，請輸入關鍵字縮小範圍。':''}</p>
   ${r.items.map((o:Row)=>`<button class="ix-pick" data-ix="intake" data-id="${e(o.id)}" data-name="${e(o.business_name+' · '+o.title)}">${e(o.business_name)} · ${e(o.title)} ›</button>`).join('')||'<p>找不到案件</p>'}
   <button data-action="new">建立案件</button>`);
 }
 function intake(id:string,name:string){
  modal(`<h2>新增來客問卷</h2><p>${e(name)}</p>
   <details class="ix-note"><summary>讓客戶自己填寫</summary>
   <form id="ix-link" data-id="${e(id)}"><div class="form-grid">${pick('channel','連結來源',sources)+field('campaign','活動或轉介代碼（選填）','',false)}</div>
   <p>有效七天，限用一次。重新產生或更新案件後，舊連結即失效。</p>${submit('產生專用連結')}</form></details>
   <h3>承辦人代填</h3><form id="ix-create" data-id="${e(id)}">${inquiry()+submit('儲存問卷')}</form>`);
 }
 const result=(r:Row)=>`<div class="ix-note"><b>阿里雲 · ${e(r.model)}　建議供人工核對</b><p>${e(r.summary)}</p><p>下一步　${e(r.action)}</p><p>待確認　${e(r.missing)}</p></div>`;
 async function click(button:HTMLElement){
  const {ix,id='',name='',value=''}=button.dataset;
  if(!ix)return false;
  if(button.hasAttribute('disabled'))return true;
  button.setAttribute('disabled','');
  const g=generation;
  try{
   if(ix==='start')await choose();
   if(ix==='intake')intake(id,name);
   if(ix==='copy'){
    const input=dialog.querySelector<HTMLInputElement>('#ix-url')!;input.select();
    try{await navigator.clipboard.writeText(input.value);toast('已複製連結');}catch{toast('已選取連結，請手動複製');}
   }
   if(ix==='visit'||ix==='flag'){
    const detail=await api((ix==='visit'?'/visitors/':'/review/')+encodeURIComponent(id));
    if(g===generation)(ix==='visit'?visit:flag)(detail);
   }
   if(ix==='cost')modal(`<h2>登錄來源費用</h2><p>填寫當日總額，同日同來源會以本次金額取代。</p><form id="ix-cost"><label>費用日期<input type="date" name="day" required value="${today()}"></label>${pick('channel','詢問來源',sources)}<label>金額（NT$）<input required type="number" name="amount" min="0" max="1000000000"></label>${submit('儲存費用')}</form>`);
   if(ix==='config'){
    const c=data.config;
    modal(`<h2>核查設定</h2><p>每行填一項。設定套用於後續檢查，保留過往核查紀錄。</p>
     <form id="ix-config" data-version="${c.version}">
     <label>未追蹤、未建案天數<input required type="number" name="stale_days" min="1" max="90" value="${c.stale_days}"></label>
     ${notes('official','官方聯絡方式與指定收款帳號',c.official,false,1000)+notes('exclusions','直接排除的完整訊息',c.exclusions,false,1500)+submit('儲存設定')}</form>`);
   }
   if(['reset','next','prev','state'].includes(ix)){
    if(ix==='reset')reset(h.page());
    if(ix==='next'&&data.next_cursor)pages.push(data.next_cursor);
    if(ix==='prev')pages.pop();
    if(ix==='state'){filters.status=value;pages=[];}
    await h.refresh();
   }
   if(ix==='scanAI')modal('<h2>AI 複查訊息</h2><p>將最近 12 則尚未複查的工作回覆及前文送至阿里雲新加坡區。系統遮蔽常見電話、信箱與帳號，文字仍可能含個資。按模型用量計費。</p><button class="primary" data-ix="runAI">開始複查</button>');
   if(ix==='scan'||ix==='runAI'){
    const r=await api('/review/'+(ix==='scan'?'scan':'analysis'),'POST',{});
    if(g!==generation)return true;
    dialog.close();filters={status:'pending'};pages=[];await h.refresh();toast('檢查 '+r.checked+' 則訊息，新增 '+r.added+' 筆核查');
   }
   if(ix==='summary'||ix==='advice'){
    const single=ix==='advice';
    if(!confirm(single?'送出遮蔽常見聯絡資訊後的問卷內容至阿里雲分析？文字仍可能含個資，按用量計費。':'送出目前篩選的來源與業種區域彙總至阿里雲分析？按用量計費。'))return true;
    const r=await api(single?'/visitors/'+encodeURIComponent(id)+'/analysis':path('visitors','/analysis'),'POST',{});
    if(g!==generation||!button.isConnected)return true;
    if(single){
     const el=dialog.querySelector<HTMLElement>('#ix-advice')!;
     el.innerHTML=result(r)+'<button type="button" data-ix="use">帶入跟進備註</button>';
     el.dataset.suggestion=r.summary+' '+r.action+' '+r.missing;
    }else modal('<h2>客情分析</h2>'+result(r));
   }
   if(ix==='use'){
    const field=dialog.querySelector<HTMLTextAreaElement>('[name="comment"]')!;
    const suggestion=dialog.querySelector<HTMLElement>('#ix-advice')!.dataset.suggestion!;
    field.value=(field.value+' '+suggestion).trim().slice(0,500);field.focus();
   }
   return true;
  }finally{button.removeAttribute('disabled');}
 }
 async function submitForm(form:HTMLFormElement){
  if(!form.id.startsWith('ix-'))return false;
  const d:Row=Object.fromEntries(new FormData(form)),id=form.dataset.id,version=Number(form.dataset.version),g=generation;
  if(form.id==='ix-filter'){filters={...(h.page()==='review'?{status:filters.status}:{}),...d};pages=[];await h.refresh();return true;}
  if(form.id==='ix-find'){await choose(d.q);return true;}
  if(form.id==='ix-link'){
   const r=await api('/visitors/links','POST',{...d,opportunity_id:id});
   if(g===generation&&form.isConnected)modal(`<h2>客戶專用連結</h2><p>請只交給本案客戶，有效至 ${date(r.expires)}。</p><label>問卷連結<input id="ix-url" readonly value="${e(location.origin+r.path)}"></label><button class="primary" data-ix="copy">複製連結</button>`);
   return true;
  }
  if(form.id==='ix-create')await api('/visitors','POST',{...d,opportunity_id:id});
  if(form.id==='ix-cost')await api('/visitors/spend','POST',{...d,amount:Number(d.amount)});
  if(form.id==='ix-edit')await api('/visitors/'+id,'PATCH',{...d,version,contacted:!!d.contacted,quoted:!!d.quoted});
  if(form.id==='ix-config')await api('/review/config','PATCH',{...d,version,stale_days:Number(d.stale_days)});
  if(form.id==='ix-review')await api('/review/'+id,'PATCH',{...d,version});
  if(g!==generation)return true;
  if(form.id==='ix-create'){filters={};pages=[];}
  dialog.close();await h.refresh();toast(form.id==='ix-create'?'已儲存問卷，可至來客問卷與分析查看':'已儲存');
  return true;
 }
 return {path,reset,click,submit:submitForm,render:(page:string,result:Row)=>{data=result;return '<div class="insights">'+(page==='visitors'?visitors():review())+'</div>';}};
}
