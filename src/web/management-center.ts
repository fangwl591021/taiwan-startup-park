type Row=Record<string,any>;
type API=(path:string,method?:string,data?:Row)=>Promise<any>;
const base='/crm/management';
const n=(v:any)=>v===null||v===undefined?'未有資料':Number(v).toLocaleString('zh-TW',{maximumFractionDigits:1});
const pct=(v:any)=>v===null||v===undefined?'樣本不足':(Number(v)*100).toFixed(1)+'%';
const day=(v:Date)=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(v);
const stage:Row={contact:'接觸',onboarding:'導入',billing:'收費',paused:'暫緩',won:'成交',lost:'未成交'};
export function mountManagement(host:Element,api:API,e:(v:any)=>string){
 const today=day(new Date());
 host.innerHTML='<section class="mg-center"><form class="mg-filters"><div><button type="button" data-period="day">今天</button><button type="button" data-period="week">本週</button><button type="button" data-period="month">本月</button></div><label>起日<input name="start" type="date" value="'+today.slice(0,7)+'-01"></label><label>迄日<input name="end" type="date" value="'+today+'"></label><button type="submit">查詢</button></form><p data-mg-message role="status"></p><div data-mg-data></div><div class="panel" data-mg-ai></div><dialog class="renew-dialog"><div class="panel-heading"><h2>數據明細</h2><button type="button" data-mg="close">關閉</button></div><div data-mg-drill></div></dialog></section>';
 const root=host.querySelector('.mg-center')!,form=root.querySelector('form')!,main=root.querySelector('[data-mg-data]')!,message=root.querySelector('[data-mg-message]')!,ai=root.querySelector('[data-mg-ai]')!,dialog=root.querySelector('dialog')!;
 let snapshot:Row={},seq=0,busy=false;
 const input=(s:string)=>form.elements.namedItem(s) as HTMLInputElement;
 const card=(title:string,value:string,desc:string,action='')=>'<article class="mg-card"><span>'+e(title)+'</span><strong>'+e(value)+'</strong><small>'+e(desc)+'</small>'+(action?'<button data-drill="'+action+'">查看明細</button>':'')+'</article>';
 function bars(rows:Row[],label:(x:Row)=>string){
  const max=Math.max(1,...rows.map(x=>Number(x.n||0)));
  return rows.length?rows.map(x=>'<div class="mg-bar"><span>'+e(label(x))+'</span><progress max="'+max+'" value="'+Number(x.n||0)+'"></progress><b>'+n(x.n)+'</b></div>').join(''):'<p class="muted">期間內沒有紀錄</p>';
 }
 async function load(){
  const request=++seq,start=input('start').value,end=input('end').value;
  message.textContent='讀取中…';
  const data=await api(base+'?'+new URLSearchParams({start,end}));if(!root.isConnected||request!==seq)return;
  snapshot=data;message.textContent='統計期間 '+data.start+' ～ '+data.end+' · '+({operator:'業者',team:'授權團隊',own:'個人'} as Row)[data.scope];
  const c=data.cohort,f=data.finance,r=data.renewals,i=data.inbox;
  main.innerHTML='<div class="mg-cards">'+card('新建檔客戶',n(data.customers.created),'依 CRM 建檔日及來源')+card('首次可見 LINE 加入',Array.isArray(data.customers.verified_follow_days)?n(data.customers.verified_follow_days.reduce((s:number,x:Row)=>s+Number(x.n),0)):'未取得','驗簽 follow 事件，依 OA 分開去重')+card('新增案件',n(c.total),'期間內建立的同一批案件','cases')+card('同批成交率',pct(c.rate),n(c.won)+' 件成交／'+n(c.total)+' 件案件','cases')+card('同批成交金額','NT$ '+n(c.won_amount),'已成交案件金額')+
   card('新觀察 LINE 對話',i?n(i.observed_new_threads):'未啟用','依首次匯入／收件建立時間')+card('待回覆',i?n(i.pending):'未啟用','目前共用客服中心')+card('待分派',i?n(i.unassigned):'未啟用','目前授權隊列')+card('待回覆逾期',i?n(i.overdue):'未啟用','目前 SLA 超時')+card('已受理回覆中位數',i&&i.median_observed_seconds!==null?n(i.median_observed_seconds/60)+' 分鐘':'樣本不足',i?'自最早可取得驗簽來訊至已受理 · '+n(i.response_samples)+' 筆':'共用客服未啟用')+
   card('到期案群續約率',pct(r.rate),n(r.renewed)+'／'+n(r.due)+' 份有效合約','renewals')+card('應收未結餘額','NT$ '+n(f.receivable-f.net_received),'所有未作廢借址應收')+card('期間淨收款','NT$ '+n(f.receipts-f.refunds),'實收 '+n(f.receipts)+' · 退款 '+n(f.refunds))+card('逾期未收','NT$ '+n(f.overdue),'依目前帳務')+'</div>'+
   '<div class="mg-charts"><section class="panel"><h3>案件階段</h3>'+bars(c.stages,x=>stage[x.stage]||x.stage)+'</section><section class="panel"><h3>詢問來源（案件）</h3>'+bars(c.sources,x=>x.source||'未知')+'</section><section class="panel"><h3>每日新增案件</h3>'+bars(c.trend.map((x:Row)=>({...x,n:x.created})),x=>x.day)+'</section><section class="panel"><h3>每日 LINE 加入</h3>'+(data.customers.verified_follow_days?bars(data.customers.verified_follow_days,x=>x.day):'<p>無可核對的加入紀錄或未開放範圍</p>')+'</section><section class="panel"><h3>每日新建檔客戶</h3>'+bars(data.customers.trend,x=>x.day)+'</section><section class="panel"><h3>客戶建檔來源</h3>'+bars(data.customers.sources,x=>x.source)+'</section><section class="panel"><h3>跟進紀錄</h3><p>期間約定跟進 '+n(data.followups.due)+' 件</p><p>其中目前已成交／失單 '+n(data.followups.closed)+' 件</p><p>跟進完成事件未知，完成率待補齊。</p></section><section class="panel"><h3>風險核查</h3>'+(data.risk?bars(data.risk,x=>({pending:'待核查',tracking:'追蹤中',confirmed:'已確認',false_positive:'誤判',closed:'已結案'} as Row)[x.status]||x.status):'<p>未啟用或無權查閱</p>')+'</section></div>';
  ai.innerHTML='<h3>AI 經營分析</h3><p>'+e(data.ai_enabled?'由主管或承辦人工要求產生建議草稿，AI 自動回覆關閉。':'AI 分析尚未核准啟用，仍可使用上述統計及人工跟進。')+'</p>'+(data.ai_enabled?'<button data-mg="analyze">取得期間分析草稿</button>':'')+'<div data-mg-drafts></div>';
  const drafts=await api(base+'/drafts');if(!root.isConnected||request!==seq)return;
  ai.querySelector('[data-mg-drafts]')!.innerHTML=drafts.items.map((d:Row)=>'<article class="renew-task"><strong>'+e(d.start_day)+' ～ '+e(d.end_day)+' · '+e(d.model)+' · '+e(d.status)+'</strong><p>'+e(d.summary)+'</p><p>'+e(d.action)+'</p><p>'+e(d.missing)+'</p>'+(d.status==='pending'?'<button data-mg="approve" data-id="'+e(d.id)+'">人工採納</button><button data-mg="dismiss" data-id="'+e(d.id)+'">捨棄</button>':'')+'</article>').join('');
 }
 form.onsubmit=event=>{event.preventDefault();void load().catch(err=>message.textContent=(err as Error).message);};
 root.addEventListener('click',async ev=>{
  const b=(ev.target as Element).closest<HTMLButtonElement>('button');if(!b||busy||b.type==='submit'&&form.contains(b))return;ev.preventDefault();busy=true;
  try{
   if(b.dataset.period){
    const date=new Date(),d=day(date),weekday=new Date(d+'T00:00:00Z').getUTCDay();
    input('start').value=b.dataset.period==='day'?d:b.dataset.period==='month'?d.slice(0,7)+'-01':day(new Date(date.getTime()-((weekday+6)%7)*86400000));input('end').value=d;await load();return;
   }
   if(b.dataset.drill){
    const data=await api(base+'/drill?'+new URLSearchParams({kind:b.dataset.drill,start:snapshot.start,end:snapshot.end}));
    dialog.querySelector('[data-mg-drill]')!.innerHTML=data.items.map((r:Row)=>'<p>'+e(r.id)+' · '+e(stage[r.stage]||r.status||'')+' · '+e(r.ends_on||r.created_at||'')+(r.amount!==undefined?' · NT$ '+n(r.amount):'')+'</p>').join('')||'<p>沒有明細</p>';dialog.showModal();return;
   }
   if(b.dataset.mg==='close'){dialog.close();return;}
   if(b.dataset.mg==='analyze'){await api(base+'/analyze','POST',{start:snapshot.start,end:snapshot.end});await load();}
   else if(['approve','dismiss'].includes(b.dataset.mg||'')){await api(base+'/drafts/'+b.dataset.id+'/review','POST',{decision:b.dataset.mg==='approve'?'approved':'dismissed'});await load();}
  }catch(err){message.textContent=(err as Error).message;}finally{busy=false;}
 });
 void load().catch(err=>message.textContent=(err as Error).message);
}
