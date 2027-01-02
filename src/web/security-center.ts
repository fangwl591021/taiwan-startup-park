type Row=Record<string,any>;
type API=(path:string,method?:string,data?:Row)=>Promise<any>;
const base='/crm/security';
const labels:Row={reply_private:'疑似私人聯絡',reply_payment:'疑似非官方收款',reply_bypass:'疑似繞過公司流程',many_customers:'短時間大量客戶資料查閱',denials:'多次拒絕存取',downloads:'大量附件下載',off_hours:'非一般營業時間大量讀取',transfers:'大量客戶歸屬異動',pending:'待核查',tracking:'追蹤中',confirmed:'已確認',false_positive:'誤判',closed:'已結案',approved:'核准',denied:'拒絕',generated:'可下載',downloaded:'已下載',revoked:'撤銷'};
export function mountSecurity(host:Element,api:API,e:(v:any)=>string,me:Row){
 const owner=me.crm_job==='owner',supervisor=owner||me.crm_job==='lead';
 host.innerHTML='<section class="panel"><div class="panel-heading"><h2>資料治理</h2>'+(owner?'<button data-sec="scan">掃描最近完整十分鐘</button>':'')+'</div><p data-sec-msg role="status"></p>'+
 (supervisor?'<section class="renew-section"><h3>異常存取核查</h3><div data-alerts></div></section><section class="renew-section"><h3>匯出申請</h3><p>須指定客戶 ID，最多 100 位，姓名與公司遮罩。</p><textarea data-customers aria-label="客戶 ID" placeholder="客戶 ID，每行一筆"></textarea><input data-purpose placeholder="匯出用途"><button data-sec="request">提出申請</button><div data-exports></div></section>':'')+
 '<section class="renew-section"><h3>資料處置申請</h3><input data-person placeholder="客戶 ID"><input data-purpose-retention placeholder="處置原因"><button data-sec="retention">申請人工核查</button>'+(owner?'<div data-retention></div>':'')+'</section>'+
 (owner?'<section class="renew-section"><h3>停權員工待交接盤點</h3><input data-employee placeholder="已停權的員工 ID"><button data-sec="handover">建立交接盤點</button></section>':'')+'</section>';
 const root=host.querySelector('section')!,msg=root.querySelector('[data-sec-msg]')!;
 let busy=false;
 const say=(s:string)=>{msg.textContent=s;};
 const value=(s:string,container:Element=root)=>(container.querySelector<HTMLInputElement>(s)?.value||'').trim();
 async function refresh(){
  if(supervisor){
   const list=root.querySelector('[data-alerts]')!;
   const a=await api(base+'/alerts');if(!root.isConnected)return;
   list.innerHTML=a.items.map((r:Row)=>'<div class="renew-task"><strong>'+e(labels[r.kind]||r.kind)+' · '+e(r.quantity)+' 次</strong><p>'+e(r.actor_id||'未知')+' · '+e(r.window_start)+' · '+e(labels[r.status]||r.status)+'</p><select data-review-state><option value="tracking">追蹤</option><option value="confirmed">確認</option><option value="false_positive">誤判</option><option value="closed">結案</option></select><input data-review-reason placeholder="核查依據"><button data-sec="evidence" data-id="'+e(r.id)+'">查閱證據</button><div data-evidence></div><button data-sec="review" data-id="'+e(r.id)+'" data-version="'+e(r.version)+'">登記結果</button></div>').join('')||'<p>目前沒有待核查候選</p>';
   const exports=root.querySelector('[data-exports]')!;
   try{const x=await api(base+'/exports');exports.innerHTML=x.items.map((r:Row)=>'<div class="renew-task"><strong>'+e(r.reason)+' · '+e(labels[r.status]||r.status)+'</strong><small>'+e(r.requested_by)+' · '+e(r.id)+'</small>'+
    (owner&&r.status==='pending'&&r.requested_by!==me.id?'<button data-sec="approve" data-id="'+e(r.id)+'" data-version="'+e(r.version)+'">核准</button><button data-sec="deny" data-id="'+e(r.id)+'" data-version="'+e(r.version)+'">拒絕</button>':'')+
    (r.requested_by===me.id&&r.status==='approved'?'<button data-sec="generate" data-id="'+e(r.id)+'" data-version="'+e(r.version)+'">產生遮罩匯出</button>':'')+
    (r.requested_by===me.id&&r.status==='generated'?'<button data-sec="download" data-id="'+e(r.id)+'" data-version="'+e(r.version)+'">一次性下載</button>':'')+
    (!['downloaded','revoked','denied'].includes(r.status)?'<button data-sec="revoke" data-id="'+e(r.id)+'" data-version="'+e(r.version)+'">撤銷</button>':'')+'</div>').join('');}
   catch(err){exports.textContent=(err as Error).message;}
  }
  if(owner){const r=await api(base+'/retention');root.querySelector('[data-retention]')!.innerHTML=r.items.map((x:Row)=>'<div class="renew-task">'+e(x.person_id)+' · '+e(x.reason)+' · '+e(labels[x.status]||x.status)+(x.status==='pending'&&x.requested_by!==me.id?'<button data-sec="retention-approve" data-id="'+e(x.id)+'">核准處置規劃</button><button data-sec="retention-deny" data-id="'+e(x.id)+'">退回</button>':'')+'</div>').join('');}
 }
 root.addEventListener('click',async ev=>{
  const b=(ev.target as Element).closest<HTMLButtonElement>('button');if(!b||busy)return;ev.preventDefault();busy=true;
  try{
   const a=b.dataset.sec,id=b.dataset.id,v=Number(b.dataset.version),row=b.closest('.renew-task')||root;
   if(a==='scan'){const r=await api(base+'/scan','POST',{});say('新增 '+r.created+' 筆核查候選');}
   else if(a==='evidence'){const r=await api(base+'/alerts/'+id+'/evidence');const target=row.querySelector('[data-evidence]')!;target.innerHTML=r.message?'<p>已驗證 CRM 訊息 '+e(r.message.id)+' · '+e(r.message.created_at)+'</p>':r.items.map((x:Row)=>'<small>'+e(x.occurred_at_utc)+' · '+e(x.action)+' · '+e(x.result)+' · '+e(x.event_id)+'</small><br>').join('');return;}
   else if(a==='review')await api(base+'/alerts/'+id+'/review','POST',{version:v,status:value('[data-review-state]',row),reason:value('[data-review-reason]',row)});
   else if(a==='request'){await api(base+'/exports','POST',{request_key:crypto.randomUUID(),customer_ids:value('[data-customers]').split(/\s+/).filter(Boolean),reason:value('[data-purpose]')});say('已提出匯出申請');}
   else if(a==='approve'||a==='deny')await api(base+'/exports/'+id+'/decision','POST',{version:v,decision:a==='approve'?'approved':'denied'});
   else if(a==='generate'||a==='revoke')await api(base+'/exports/'+id+'/'+a,'POST',{version:v});
   else if(a==='download'){
    const r=await fetch('/api'+base+'/exports/'+id+'/download',{method:'POST',headers:{'Content-Type':'application/json','X-Requested-With':'tsp'},body:JSON.stringify({version:v}),cache:'no-store'});
    if(!r.ok)throw Error((await r.json()).error||'下載失敗');
    const url=URL.createObjectURL(await r.blob()),a=document.createElement('a');a.href=url;a.download='crm-'+id+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
   }else if(a==='retention'){await api(base+'/retention','POST',{person_id:value('[data-person]'),reason:value('[data-purpose-retention]')});say('已建立處置申請');}
   else if(a==='retention-approve'||a==='retention-deny')await api(base+'/retention/'+id,'POST',{decision:a.endsWith('approve')?'approved':'denied'});
   else if(a==='handover'){const r=await api(base+'/handover','POST',{user_id:value('[data-employee]')});say('待交接客戶 '+r.summary.customers+' 位，案件 '+r.summary.cases+' 件，對話 '+r.summary.threads+' 間，續約 '+r.summary.renewals+' 項');}
   await refresh();
  }catch(err){say((err as Error).message);}finally{busy=false;}
 });
 void refresh().catch(err=>say((err as Error).message));
}
