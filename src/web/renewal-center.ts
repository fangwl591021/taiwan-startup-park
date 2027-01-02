type Row=Record<string,any>;
type API=(path:string,method?:string,data?:Row)=>Promise<any>;
const base='/crm/renewals';
const stages:Row={pending:'待聯繫',contacted:'已聯繫',interested:'意願續約',quoted:'報價中',signing:'待簽',payment:'待付款',deferred:'暫緩',declined:'不續約',completed:'已完成',cancelled:'已取消',draft:'草稿',submitted:'待核准',approved:'已核准',confirmed:'客戶確認',pending_review:'待文件核查',rejected:'已退回'};
const currency=(n:number)=>Number(n||0).toLocaleString('zh-TW');
export function mountRenewal(host:Element,api:API,e:(v:any)=>string,me:Row){
 host.innerHTML='<section class="panel"><div class="panel-heading"><h2>合約清單</h2><div class="si-actions">'+(me.crm_job==='owner'?'<button data-renew="preview">試算任務</button><button data-renew="generate">建立已啟用的內部任務</button>':'')+'<button data-renew="reload">更新</button></div></div><p data-renew-msg aria-live="polite"></p><div class="renew-list"></div><dialog class="renew-dialog"><div class="panel-heading"><h2>合約詳情</h2><button type="button" data-renew="close">關閉</button></div><div data-renew-detail></div></dialog></section>';
 const root=host.querySelector('section')!,list=root.querySelector('.renew-list')!,dialog=root.querySelector('dialog')!,detail=root.querySelector('[data-renew-detail]')!,msg=root.querySelector('[data-renew-msg]')!;
 let data:Row={},selected='',revision=0,busy=false;
 const say=(v:string)=>msg.textContent=v;
 async function load(){
  const result=await api(base);if(!root.isConnected)return;
  list.innerHTML='<p class="muted">'+(result.private_storage?'私有文件儲存已配置':'私有文件儲存尚未配置')+' · 續約通知為內部預覽</p><div class="renew-grid">'+result.items.map((x:Row)=>'<article><strong>'+e(x.business_name)+'</strong><span>'+e(x.starts_on)+' ～ '+e(x.ends_on)+'</span><span>合約 '+e(x.status==='active'?'已確認':x.status==='ended'?'已終止':'草稿')+' · '+e(x.signature_state==='recorded'?'人工簽署已補登':'簽署未確認')+'</span><span>合約款 NT$ '+currency(x.amount)+'　實收 NT$ '+currency(x.received)+'</span><button data-contract="'+e(x.id)+'">詳情 · '+e(x.tasks)+' 項續約</button></article>').join('')+'</div>';
 }
 async function open(id:string){
  selected=id;const n=++revision;if(!dialog.open)dialog.showModal();detail.textContent='讀取中…';
  const d=await api(base+'/'+id+'/detail');if(!root.isConnected||n!==revision)return;data=d;
  detail.innerHTML='<h3>'+e(d.contract.business_name)+'</h3><p>'+e(d.contract.starts_on)+' 至 '+e(d.contract.ends_on)+'</p><div class="renew-section"><h3>續約任務</h3>'+
   d.tasks.map((t:Row)=>'<div class="renew-task"><strong>T-'+e(t.offset_days)+' · '+e(t.due_on)+'</strong><p>'+e(stages[t.stage]||t.stage)+'</p>'+(!['cancelled','completed'].includes(t.stage)?'<select data-stage>'+Object.entries(stages).filter(([k])=>['pending','contacted','interested','quoted','signing','payment','deferred','declined'].includes(k)).map(([k,v])=>'<option value="'+k+'" '+(k===t.stage?'selected':'')+'>'+v+'</option>').join('')+'</select><input data-next type="datetime-local" aria-label="下次跟進"><input data-reason placeholder="跟進備註"><button data-renew="task" data-id="'+e(t.id)+'" data-version="'+e(t.version)+'">儲存進度</button>'+(t.notification?'<span>內部通知 '+e(stages[JSON.parse(t.notification).state]||JSON.parse(t.notification).state)+'</span>'+(JSON.parse(t.notification).state==='draft'&&['owner','lead'].includes(me.crm_job)?'<button data-renew="notify-approve" data-id="'+e(t.id)+'" data-version="'+e(JSON.parse(t.notification).version)+'">核准內部通知</button>':''):'<button data-renew="notify" data-id="'+e(t.id)+'">建立內部通知草稿</button>')+'':'')+'</div>').join('')+
   '</div><div class="renew-section"><h3>報價</h3>'+d.quotes.map((q:Row)=>'<div class="renew-task"><strong>NT$ '+currency(q.amount)+' · '+e(stages[q.status]||q.status)+'</strong><p>'+e(q.service)+'</p>'+
    (q.status==='draft'?'<button data-renew="quote-status" data-status="submitted" data-id="'+e(q.id)+'" data-version="'+e(q.version)+'">送審</button>':q.status==='submitted'&&['owner','lead'].includes(me.crm_job)?'<button data-renew="quote-status" data-status="approved" data-id="'+e(q.id)+'" data-version="'+e(q.version)+'">核准</button>':q.status==='approved'?'<button data-renew="quote-status" data-status="confirmed" data-id="'+e(q.id)+'" data-version="'+e(q.version)+'">客戶確認</button>':'')+'</div>').join('')+
   '<label>金額<input data-amount type="number" min="0" value="'+e(d.contract.amount)+'"></label><label>服務內容<input data-service></label><button data-renew="quote">建立報價草稿</button></div>'+
   '<div class="renew-section"><h3>文件及人工簽署</h3>'+d.documents.map((f:Row)=>'<div class="renew-task"><strong>'+e(f.kind)+' · v'+e(f.version)+' · '+e(stages[f.status]||f.status)+'</strong><small>'+e(f.sha256)+'</small>'+(f.status==='approved'?'<a download href="/api'+base+'/'+e(id)+'/document/'+e(f.id)+'">下載核准文件</a>':'')+
    (f.status==='pending_review'&&['owner','lead'].includes(me.crm_job)?'<label><input type="checkbox" data-scan>已完成安全檢查</label><input data-review placeholder="核查依據"><button data-renew="doc-approve" data-id="'+e(f.id)+'" data-version="'+e(f.version)+'">核准</button>':'')+
    (f.status==='approved'&&f.kind==='signature_proof'&&['owner','lead'].includes(me.crm_job)?'<input data-review placeholder="人工簽署依據"><button data-renew="signature" data-id="'+e(f.id)+'" data-version="'+e(f.version)+'">登記人工簽署</button>':'')+'</div>').join('')+
   (d.private_storage?'<select data-kind><option value="contract">合約</option><option value="quote">報價</option><option value="signature_proof">簽署證明</option></select><input data-file type="file" accept=".pdf,.png,.jpg,.jpeg"><button data-renew="upload">上傳待核查文件</button>':'<p>待配置私有文件儲存後可上傳。</p>')+'</div>';
 }
 root.addEventListener('click',async event=>{
  const b=(event.target as Element).closest<HTMLButtonElement>('button');if(!b||busy)return;
  event.preventDefault();busy=true;
  try{
   if(b.dataset.contract){await open(b.dataset.contract);return;}
   const a=b.dataset.renew;
   if(a==='close'){revision++;dialog.close();selected='';return;}
   if(a==='reload'){await load();return;}
   if(a==='preview'||a==='generate'){const r=await api(base+'/'+a,'POST',{});say('預計 '+r.planned+' 筆 · 已建立 '+r.created+' 筆 · 失效 '+r.cancelled+' 筆');await load();return;}
   const local=b.closest('.renew-task'),value=(sel:string,scope:Element=detail)=>(scope.querySelector(sel) as HTMLInputElement)?.value||'';
   if(a==='task'){const next=value('[data-next]',local!);await api(base+'/'+b.dataset.id+'/task','POST',{version:Number(b.dataset.version),stage:value('[data-stage]',local!),reason:value('[data-reason]',local!),next_action_at:next?new Date(next+'+08:00').toISOString():''});}
   else if(a==='notify-approve')await api(base+'/'+b.dataset.id+'/notification','POST',{operation:'approve',version:Number(b.dataset.version)});
   else if(a==='notify')await api(base+'/'+b.dataset.id+'/notification','POST',{operation:'draft',scheduled_at:new Date().toISOString()});
   else if(a==='quote')await api(base+'/'+selected+'/quote','POST',{request_key:crypto.randomUUID(),amount:Number(value('[data-amount]')),service:value('[data-service]')});
   else if(a==='quote-status')await api(base+'/'+selected+'/quote-update/'+b.dataset.id,'POST',{version:Number(b.dataset.version),status:b.dataset.status});
   else if(a==='upload'){
    const file=(detail.querySelector('[data-file]') as HTMLInputElement).files?.[0];if(!file||file.size>2*1024*1024)throw Error('請選擇 2 MB 以下文件');
    const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.slice(i,i+8192));
    await api(base+'/'+selected+'/document','POST',{kind:value('[data-kind]'),mime:file.type,base64:btoa(binary)});
   }else if(a==='doc-approve'||a==='signature')await api(base+'/'+selected+'/'+(a==='signature'?'signature':'document-decision')+'/'+b.dataset.id,'POST',{version:Number(b.dataset.version),reference:value('[data-review]',local!),...(a==='doc-approve'?{decision:'approve',scan_confirmed:!!local?.querySelector<HTMLInputElement>('[data-scan]')?.checked}:{})});
   await open(selected);await load();
  }catch(err){say((err as Error).message);if(dialog.open){const alert=document.createElement('p');alert.setAttribute('role','alert');alert.textContent=(err as Error).message;detail.prepend(alert);}}finally{busy=false;}
 });
 void load().catch(err=>say((err as Error).message));
}
