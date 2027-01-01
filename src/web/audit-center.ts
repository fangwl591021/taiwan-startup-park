type Row=Record<string,any>;
const actions:Row={
 customer_search:'搜尋客戶',list_view:'查看清單',detail_view:'查看詳情',line_thread_read:'讀取對話',attachment_preview:'預覽附件',download:'下載附件',
 pii_reveal:'揭露聯絡資料',billing_view:'查看帳務',contract_view:'查看合約',report_view:'查看報表',create:'建立資料',update:'修改資料',archive:'封存客戶',restore:'恢復客戶',
 login_success:'登入',login_failure:'登入失敗',logout:'登出',permission_denied:'拒絕存取',session_revoked:'撤銷登入',assignment_requested:'申請交接',
 assignment_approved:'核准派案',assignment_rejected:'退回交接',assignment_cancelled:'撤回交接',staff_grant_changed:'調整授權',role_changed:'調整職務',
 credential_reset:'重設憑證',risk_reviewed:'風險核查',audit_access:'查閱紀錄',audit_export:'匯出稽核',export_request:'申請匯出',export_denied:'拒絕匯出',
 export_failed:'匯出失敗',integrity_check:'完整性檢查',worker_delivery:'訊息投遞',inbox_processing:'處理來訊',webhook_received:'接收事件',
 review_scan:'背景核查',backfill:'歷史補齊',survey_submission:'問卷填寫'
};
const results:Row={success:'成功',denied:'拒絕',failed:'失敗',conflict:'版本衝突',replay:'未重複寫入',pending:'處理中'};
const sources:Row={web:'工作台',panel:'客服外掛',worker:'背景作業'};
const resources:Row={customer:'客戶',panel:'客服面板',session:'登入階段',businesses:'企業',tenants:'租戶',opportunities:'案件',staff:'人員',
 conversations:'聊天室',attachment:'附件',audit:'稽核紀錄',activity:'業務歷程',me:'帳號',dashboard:'總覽',job:'排程',workspace:'工作區',cases:'案件',contracts:'合約',invoices:'帳款'};
const time=(s:string)=>new Date(s).toLocaleString('sv-SE',{timeZone:'Asia/Taipei'});
export function mountAudit(content:Element,api:(path:string)=>Promise<Row>,e:(v:unknown)=>string,me:Row){
 const owner=me.role==='operator_owner';
 const select=(key:string,label:string,map:Row)=>'<label>'+label+'<select name="'+key+'"><option value="">全部</option>'+Object.entries(map).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label>';
 const field=(key:string,label:string,kind='text')=>'<label>'+label+'<input type="'+kind+'" name="'+key+'" maxlength="100"></label>';
 content.innerHTML='<section class="audit-view"><div class="au-bar"><strong>'+(owner?'本業者':'我的團隊')+' · 操作紀錄</strong><span id="au-denied"></span>'+
  (owner?'<button type="button" id="au-status">稽核狀態</button>':'')+'</div><form class="au-filters">'+
  field('actor','人員 ID')+field('customer','客戶 ID')+field('resource','資源 ID')+select('action','事件',actions)+
  field('from','開始時間','datetime-local')+field('to','結束時間之前','datetime-local')+select('source','來源',sources)+select('result','結果',results)+
  '<div><button type="submit">查詢</button><button type="reset">清除條件</button></div></form>'+
  '<div class="au-list" aria-live="polite"></div><p class="muted">查閱紀錄代表系統已回傳資料，無法確認使用者是否讀完。查詢稽核本身也會留存。</p>'+
  '<dialog aria-labelledby="au-title"><div class="au-bar"><strong id="au-title">事件詳情</strong><button type="button">關閉</button></div><div class="au-body"></div></dialog></section>';
 const root=content.querySelector('.audit-view')!,form=root.querySelector('form')!,list=root.querySelector('.au-list')!;
 const dialog=root.querySelector('dialog')!,body=dialog.querySelector('.au-body')!;
 let cursor='',stack:string[]=[],params=new URLSearchParams(),generation=0,version=0;
 const pair=(label:string,value:unknown)=>'<dt>'+label+'</dt><dd>'+e(value??'—')+'</dd>';
 const format=(s:string)=>s?time(s):'尚未執行';
 async function inspect(id:string){
  const seq=++version;
  dialog.querySelector('strong')!.textContent=id?'事件詳情':'稽核狀態';
  body.textContent='讀取中…';
  if(!dialog.open)dialog.showModal();
  try{
   const d=await api('/audit/'+(id?'events/'+encodeURIComponent(id):'coverage'));
   if(seq!==version||!dialog.open)return;
   const change=d.diff;
   const summary=[change?.before!=null?'版本 '+change.before+' → '+change.after:'',change?.changed?.length?'異動欄位 '+change.changed.join('、'):'',
    change?.credential_changed?'憑證已變更':'',change?.activity_ref?'歷程編號 '+change.activity_ref:''].filter(Boolean).join(' · ');
   body.innerHTML='<dl>'+(id?pair('事件',actions[d.action]??d.action)+pair('發生時間',time(d.occurred_at_utc))+pair('人員',d.actor_id)+
    pair('當時職務',d.actor_role_snapshot)+pair('來源',sources[d.source])+pair('操作',d.operation)+pair('資源',resources[d.resource_type]??d.resource_type)+
    pair('資源 ID',d.resource_id)+pair('客戶 ID',d.customer_id)+pair('結果',results[d.result])+pair('原因代碼',d.reason_code)+
    pair('異動摘要',summary||'無欄位變更紀錄')+pair('查詢欄位',d.conditions)+pair('回傳筆數',d.count)+pair('請求 ID',d.request_id)+pair('事件 ID',d.event_id):
    pair('最近核對',format(d.status.checked_at))+pair('筆數與觸發器',d.status.verified==null?'待檢查':d.status.verified?'通過':'異常，請通知管理員')+
    pair('異常待補送',d.status.pending)+pair('已補記失敗',d.status.recovered)+pair('稽核匯出','未開放'))+'</dl>'+
    (id?'':'<h3>近 24 小時已記錄的事件</h3>'+d.observed.map((r:Row)=>'<p>'+e(sources[r.source])+' · '+e(actions[r.action]??r.action)+'　'+e(r.n)+' 筆</p>').join(''));
  }catch{if(seq===version)body.innerHTML='<p role="alert">無法取得紀錄。請核對權限或稍後重試。</p><button data-retry>重試</button>';body.querySelector('button')?.addEventListener('click',()=>inspect(id));}
 }
 dialog.querySelector('button')!.onclick=()=>dialog.close();
 root.querySelector('#au-status')?.addEventListener('click',()=>inspect(''));
 async function load(){
  const seq=++generation;
  const p=new URLSearchParams(params);if(cursor)p.set('cursor',cursor);
  list.textContent='正在讀取稽核紀錄…';root.querySelector('#au-denied')!.textContent='';
  try{
   const data=await api('/audit/events?'+p);
   if(seq!==generation||!root.isConnected)return;
   root.querySelector('#au-denied')!.textContent='符合條件的拒絕請求 '+data.denied+' 筆';
   list.innerHTML='<div class="au-line au-titles"><span>發生時間</span><span>人員</span><span>事件</span><span>資源</span><span>來源</span><span>結果</span><span>操作</span></div>'+
    (data.items.map((r:Row)=>'<div class="au-line"><time>'+e(time(r.occurred_at_utc))+'</time><b>'+e(r.actor_id??'未驗證')+'</b><span>'+e(actions[r.action]??r.action)+'</span><span>'+e(resources[r.resource_type]??r.resource_type)+'</span><span>'+e(sources[r.source])+'</span><span class="au-result '+e(r.result)+'">'+e(results[r.result])+'</span><button data-detail="'+e(r.event_id)+'">詳情</button></div>').join('')||'<p>沒有符合條件的紀錄。</p>')+
    '<div class="au-pages"><button id="au-prev" '+(!stack.length?'disabled':'')+'>上一頁</button><span>第 '+(stack.length+1)+' 頁</span><button id="au-next" '+(!data.cursor?'disabled':'')+'>下一頁</button></div>';
   list.querySelectorAll<HTMLButtonElement>('[data-detail]').forEach(b=>b.onclick=()=>inspect(b.dataset.detail!));
   const changePage=()=>{void load();root.scrollIntoView({block:'start'});};
   list.querySelector('#au-prev')!.addEventListener('click',()=>{cursor=stack.pop()??'';changePage();});
   list.querySelector('#au-next')!.addEventListener('click',()=>{stack.push(cursor);cursor=data.cursor;changePage();});
  }catch(err){
   if(seq!==generation)return;
   list.innerHTML='<p role="alert">'+e(err instanceof Error?err.message:'查詢失敗')+'</p><button>重試</button>';
   list.querySelector('button')!.onclick=load;
  }
 }
 form.onsubmit=event=>{
  event.preventDefault();params=new URLSearchParams();
  for(const [k,value] of new FormData(form)){
   const v=String(value).trim();
   if(v)params.set(k,['from','to'].includes(k)?new Date(v+'+08:00').toISOString():v);
  }
  cursor='';stack=[];void load();
 };
 form.onreset=()=>{cursor='';stack=[];params=new URLSearchParams();void load();};
 void load();
}
