// Aggregate-only dashboard. Never derive sales from messages or scan progress.
let overviewData=null,overviewRequest=0,overviewDays=7;
const overviewNumber=n=>n==null?'—':n.toLocaleString('zh-TW');
const overviewRate=d=>d.won+d.lost?(100*d.won/(d.won+d.lost)).toFixed(1).replace(/\.0$/,'')+'%':'—';
const overviewDate=d=>d.date.slice(5).replace('-','/');
const ovShortLabel={joined:'加入好友',first_in:'首次來訊',purchased:'購買服務',won:'成交'};
const overviewFields=[
 ['joined','加入好友','人','M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M12.5 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M19 7v6M16 10h6'],
 ['first_in','首次來訊','人','M5 3h15v18H5zM2 7h4M2 12h4M2 17h4M15 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M9 17q3.5-6 7 0'],
 ['purchased','購買服務','項','M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2zM12 11v6M9 14h6'],
 ['won','成交案件','件','M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M8 12l3 3 5-6']
];
function ovNode(parent,tag,cls='',text=''){
 const n=line(parent,tag,text);
 if(cls)n.className=cls;
 return n;
}
function ovIcon(parent,path){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
 const p=document.createElementNS(svg.namespaceURI,'path');
 p.setAttribute('d',path);svg.append(p);parent.append(svg);
}
function clearOverview(){
 overviewRequest++;overviewData=null;
 $('#ov-data').hidden=true;$('#ov-clock').textContent='';$('#ov-notice').textContent='';
 $('#ov-refresh').disabled=false;
 for(const id of ['kpis','legend','plot','focus','progress','ring','close','needs','sources'])$('#ov-'+id).replaceChildren();
 $('#ov-breakdown tbody').replaceChildren();
}
function invalidateOverview(){
 if($('#overview').hidden)return;
 clearOverview();$('#ov-notice').textContent='請以總管理員登入後更新統計。';
}
async function loadOverview(){
 if(disposed||!full||view!=='all'||runner)return;
 clearOverview();
 const token=overviewRequest,notice=$('#ov-notice');
 $('#ov-refresh').disabled=true;notice.textContent='正在讀取營運統計…';
 try{
  const r=await send({action:'overview',room});
  if(token!==overviewRequest||disposed)return;
  if(!r?.days||r.days.length!==60||!r.stages||!Array.isArray(r.tags)){
   notice.textContent=r?.expired?'請登入總管理員帳號後更新統計。':r?.error||'統計暫時無法載入，請按「更新統計」再試。';
   return;
  }
  overviewData=r;
  renderOverview();
  $('#ov-data').hidden=false;notice.textContent='';
 }catch{
  if(token===overviewRequest){clearOverview();notice.textContent='統計讀取失敗，請稍後再試。';}
 }finally{if(token===overviewRequest)$('#ov-refresh').disabled=false;}
}
function ovSum(days,k){
 const values=days.filter(d=>d[k]!=null);
 return values.length?values.reduce((a,d)=>a+d[k],0):null;
}
function ovCards(days,prior){
 const box=$('#ov-kpis');box.replaceChildren();
 for(const [k,title,unit,path] of overviewFields){
  const card=ovNode(box,'div','ov-box ov-card ov-'+k);
  const heading=ovNode(card,'div','ov-title');
  ovNode(heading,'span','',title);
  ovIcon(ovNode(heading,'i'),path);
  const n=ovSum(days,k),prev=ovSum(prior,k);
  const total=ovNode(card,'b','',overviewNumber(n));
  if(n!==null)line(total,'span',unit);
  const foot=ovNode(card,'small');
  const known=days.filter(d=>d[k]!=null).length;
  if(!known){foot.textContent=k==='first_in'?'本期尚無個人來訊資料':overviewData.connected?'本期未收到好友事件資料':'尚未串接 LINE 好友事件';continue;}
  if(known<days.length){foot.textContent='今日 '+overviewNumber(days.at(-1)[k])+' · 有 '+known+' 天紀錄';continue;}
  const diff=n-prev;
  ovNode(foot,'span','','今日 '+overviewNumber(days.at(-1)[k])+unit);
  if(!prior.some(d=>d[k]==null)){
   ovNode(foot,'span',diff>0?'ov-up':'',diff===0?'與上期持平':'較上期 '+(diff>0?'+':'')+overviewNumber(diff));
  }
 }
}
function ovChart(days){
 const legend=$('#ov-legend'),plot=$('#ov-plot'),readout=$('#ov-focus');
 legend.replaceChildren();plot.replaceChildren();
 const fields=overviewFields.filter(([k])=>days.some(d=>d[k]!=null));
 const peak=Math.max(1,...days.flatMap(d=>fields.map(([k])=>d[k]||0)));
 const unit=Math.pow(10,Math.floor(Math.log10(peak/4)));
 const step=Math.max(1,[1,2,2.5,5,10].map(n=>Math.ceil(n*unit)).find(n=>4*n>=peak));
 const max=step*4;
 for(const [k] of fields)ovNode(legend,'span','ov-key ov-'+k,ovShortLabel[k]);
 for(let i=0;i<=4;i++){
  const tick=ovNode(plot,'div','ov-tick',overviewNumber(i*step));
  tick.style.bottom=i*25+'%';
 }
 const daysRow=ovNode(plot,'div','ov-day-row');
 function select(i){
  const d=days[i];
  for(const [j,b] of Array.from(daysRow.children).entries())b.setAttribute('aria-pressed',String(i===j));
  readout.replaceChildren();
  line(readout,'b',overviewDate(d));
  for(const [k] of fields)ovNode(readout,'span','ov-key ov-'+k,ovShortLabel[k]+' '+overviewNumber(d[k]));
  line(readout,'span','未成交 '+overviewNumber(d.lost));
  line(readout,'span','成交額 NT$ '+overviewNumber(d.amount));
 }
 days.forEach((day,i)=>{
  const b=ovNode(daysRow,'button','ov-day');
  const description=day.date+' '+overviewFields.map(([k,title,u])=>title+(day[k]==null?'未提供':day[k]+u)).join('，');
  b.setAttribute('aria-label',description);
  for(const [k] of fields){
   const bar=ovNode(b,'i','ov-'+k);
   bar.style.height=day[k]?'max(2px,'+(100*day[k]/max)+'%)':'0';
  }
  const label=line(b,'span',overviewDate(day));
  if(i===0||i===days.length-1)label.className='ov-edge';
  else if(i%(days.length===30?5:days.length===14?2:1)===0&&i<days.length-(days.length===14?2:1))label.className='ov-major';
  b.onpointerenter=b.onfocus=b.onclick=()=>select(i);
  b.onkeydown=e=>{
   if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
   e.preventDefault();daysRow.children[i+(e.key==='ArrowLeft'?-1:1)]?.focus();
  };
 });
 if(!days.some(d=>fields.some(([k])=>d[k])))ovNode(plot,'small','ov-empty','這段期間尚無新增紀錄');
 select(days.length-1);
}
function ovStages(data){
 const ring=$('#ov-ring'),list=$('#ov-progress');
 ring.replaceChildren();list.replaceChildren();
 const colors=[];let from=0;
 for(const [k,label,color] of [['won','已成交','#087957'],['open','洽談中','#3973cc'],['lost','未成交','#cf6a39'],['idle','未建案','#c5d3dd']]){
  const row=ovNode(list,'div','ov-key',label);
  row.style.setProperty('--tone',color);
  line(row,'b',overviewNumber(data[k])+' 位');
  const to=from+(data.total?100*data[k]/data.total:0);
  if(to>from)colors.push(color+' '+from+'% '+to+'%');
  from=to;
 }
 ring.style.background=colors.length?'conic-gradient('+colors.join(',')+')':'#e4eee9';
 const center=ovNode(ring,'div');
 line(center,'b',overviewNumber(data.total));line(center,'small','LINE 客戶');
}
function ovTags(id,kind){
 const root=$(id);root.replaceChildren();
 const tags=overviewData.tags.filter(v=>v.kind===kind).slice(0,5);
 if(!tags.length){line(root,'p',kind==='need'?'尚未收集到需求標籤。':'尚未收集到詢問來源。');return;}
 for(const t of tags){
  const row=ovNode(root,'div','ov-rank');
  line(row,'span',t.value);
  const bar=ovNode(row,'div');
  line(bar,'i','').style.width=(t.n/tags[0].n*100)+'%';
  line(row,'b',overviewNumber(t.n)+' 人');
 }
}
function renderOverview(){
 const days=overviewData.days.slice(-overviewDays);
 const prev=overviewData.days.slice(-2*overviewDays,-overviewDays);
 const time=new Date(overviewData.at+28800000).toISOString().slice(11,16);
 $('#ov-clock').textContent=days[0].date.replaceAll('-','/')+' – '+days.at(-1).date.replaceAll('-','/')+'　台北時間 '+time+' 更新';
 ovCards(days,prev);ovChart(days);ovStages(overviewData.stages);
 ovTags('#ov-needs','need');ovTags('#ov-sources','source');
 $('#ov-period').textContent='近 '+overviewDays+' 天';
 const close=$('#ov-close');close.replaceChildren();
 const won=ovSum(days,'won'),lost=ovSum(days,'lost');
 line(close,'small','成交率');
 line(close,'b',overviewRate({won,lost}));
 line(close,'small','成交 '+overviewNumber(won)+' 件　未成交 '+overviewNumber(lost)+' 件');
 const amount=ovNode(close,'div');
 line(amount,'small','成交金額');line(amount,'b','NT$ '+overviewNumber(ovSum(days,'amount')));
 const body=$('#ov-breakdown tbody');body.replaceChildren();
 for(const d of [...days].reverse()){
  const row=line(body,'tr','');
  for(const cell of [d.date,...['joined','first_in','purchased','registered','opened','won','lost'].map(k=>overviewNumber(d[k])),overviewRate(d),'NT$ '+overviewNumber(d.amount)])line(row,'td',cell);
 }
}
$('#ov-refresh').onclick=()=>loadOverview();
for(const b of document.querySelectorAll('#ov-ranges button'))b.onclick=()=>{
 overviewDays=Number(b.dataset.days);
 for(const v of document.querySelectorAll('#ov-ranges button'))v.setAttribute('aria-pressed',String(v===b));
 if(overviewData)renderOverview();
};
