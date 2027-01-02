type Row=Record<string,any>;
type Api=(path:string,method?:string,data?:Row)=>Promise<any>;
const base='/crm/v2/';
const labels:Record<string,string>={
 'customers/claimable':'可認領的 LINE 新客','customers/unassigned':'新客待派',customers:'客戶',cases:'案件',tenants:'維運租戶',
 'assignment-requests':'交接審核',teams:'團隊與職務'
};
const format=(value:string)=>new Date(value).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false});
export function mountGovernance(content:Element,api:Api,e:(v:unknown)=>string,me:Row){
 content.innerHTML='<section class="gov" aria-label="職務與歸屬"><div class="gov-head"></div><p class="gov-status" role="status"></p><div class="gov-list"></div></section>';
 const root=content.firstElementChild!,head=root.children[0],status=root.children[1],list=root.children[2];
 let role:Row,staff:Row[]=[],teams:Row[]=[],view='',q='',next='',generation=0;
 let cursors=[''];
 let focused=location.hash.match(/^#crm-ownership=([\w-]+)$/)?.[1]||'';
 if(focused)history.replaceState(null,'',location.pathname+location.search);
 const pool='customers/unassigned',requests='assignment-requests';
 const btn=(s:string)=>'<button class="primary" type="submit">'+s+'</button>';
 const field=(name:string,label:string,size:number,extra='required')=>'<label>'+label+'<input name="'+name+'" maxlength="'+size+'" '+extra+'></label>';
 const reason=field('reason','原因或用途',150);
 const opt=(id:string,label:string,selected?:boolean)=>'<option value="'+e(id)+'" '+(selected?'selected':'')+'>'+e(label)+'</option>';
 const form=(path:string,fields:string,action:string,version?:number,method='POST')=>
  '<form data-path="'+e(path)+'" data-method="'+method+'" data-key="'+crypto.randomUUID()+'" '+(version===undefined?'':'data-version="'+version+'"')+'>'+fields+btn(action)+'</form>';
 const fold=(title:string,body:string)=>'<details><summary>'+title+'</summary>'+body+'</details>';
 const message=(v:string,error=false)=>{status.textContent=v;status.classList.toggle('gov-error',error);};
 const error=(err:unknown)=>message((err as Error).message||'無法讀取，請再試一次',true);
 function permissions(){
  const j=role.job;
  return [
   ...(['desk','owner','lead'].includes(j)?[pool]:j==='sales'?['customers/claimable']:[]),
   ...(j==='desk'?[]:['customers']),
   ...(['sales','lead','owner'].includes(j)?['cases']:[]),
   ...(['owner','service'].includes(j)?['tenants']:[]),
   ...(['desk','finance'].includes(j)?[]:[requests]),...(role.manage?['teams']:[])
  ];
 }
 function people(){
  return form('teams',field('name','新增團隊',60),'建立團隊')+
   '<p>帳號由「操作人員」建立。變更職務會登出該員工，保留原帳號與經辦紀錄。</p>'+
   staff.map(u=>{
    const select='<label>職務<select name="job">'+['sales','desk','lead','suspended'].map(j=>opt(j,role.jobs[j],u.job===j)).join('')+'</select></label>'+
     '<label>所屬團隊<select name="team_id">'+opt('','未分組')+teams.map(t=>opt(t.id,t.name,u.team_id===t.id)).join('')+'</select></label>';
    return '<article><strong>'+e(u.name)+'</strong>'+(u.active&&u.role==='operator_sales'?
     form('staff/'+u.id+'/grants',select,'儲存職務',u.revision,'PATCH'):'<span>'+e(u.active?role.jobs[u.job]:'已停用')+'</span>')+'</article>';
   }).join('');
 }
 function review(r:Row){
  return '<article><div><strong>'+e(labels[r.kind])+' · '+e(r.previous_name)+' → '+e(r.owner_name)+'</strong>'+
   '<small>'+e(r.resource)+' · '+e(r.requester)+' · '+e(format(r.created_at))+'</small><p>'+e(r.reason)+'</p></div>'+
   (r.can_cancel||r.can_decide?form(requests+'/'+r.id+'/decision','<label>處理<select name="decision">'+
   (r.can_cancel?opt('cancelled','撤回申請'):opt('approved','核准交接')+opt('rejected','退回申請'))+'</select></label>'+reason,'確認決定',r.version):'<span>待其他主管審核</span>')+'</article>';
 }
 function record(p:Row){
  if(view==='customers/claimable')return '<article><div><strong>'+e(p.name)+'</strong><small>建檔 '+e(format(p.created_at))+' · 待認領</small></div>'+form('customers/'+p.id+'/claim','','認領並跟進',p.version)+'</article>';
  const kind=view===pool?'customers':view,path=kind+'/'+p.id,j=role.job;
  const assign=!p.assigned_id&&(view===pool||kind==='tenants'&&j==='owner');
  const transfer=p.assigned_id&&(['lead','owner'].includes(j)||p.assigned_id===me.id&&(j==='sales'||kind==='tenants'&&j==='service'));
  const choices=staff.filter(u=>u.active!==0&&u.id!==p.assigned_id&&(assign||u.id!==me.id)&&[kind==='tenants'?'service':'sales','owner'].includes(u.job));
  const select='<label>新負責人<select required name="owner_id"><option value="">請選擇</option>'+choices.map(u=>opt(u.id,u.name)).join('')+'</select></label>';
  const actions=[];
  if(assign||transfer){
   const hidden=assign?'':'<input type="hidden" name="kind" value="'+e(kind)+'"><input type="hidden" name="id" value="'+e(p.id)+'">';
   const title=assign?'指派':'申請交接';
   actions.push(fold(title,choices.length?form(assign?path+'/assign':requests,hidden+select+reason,title,p.version):'<p>無可選負責人</p>'));
  }
  if(!['desk','finance'].includes(j)){
   actions.push(fold('歸屬歷程','<div data-history="'+e(path)+'"></div>'));
   if(kind==='customers'&&(p.phone||j!=='service'&&p.email)&&(p.assigned_id||p.business_id||j==='owner')){
    const emergency=role.manage&&me.employee_login?'<label><input type="checkbox" name="emergency">緊急查閱</label><label>緊急查閱需再驗證密碼<input type="password" name="current" autocomplete="current-password"></label>':'';
    actions.push(fold('聯絡資料',form(path+'/reveal',reason+emergency,'限時查閱',p.version)+'<output></output>'));
   }
  }
  return '<article><div><strong>'+e(p.name)+'</strong> '+(p.reminder?'<span class="gov-reminder">請確認跟進</span>':'')+
   '<small>'+e([p.company_name,p.phone,p.email].filter(Boolean).join('　'))+'</small><small>'+e(p.assigned_name?'負責人 · '+p.assigned_name:view===pool?'待指派':'尚無直接指派')+'　'+e(format(p.created_at))+'</small></div><div class="gov-actions">'+actions.join('')+'</div></article>';
 }
 async function refresh(notice=''){
  const n=++generation;
  list.innerHTML='';message('正在更新…');
  try{
   const current=await api(base+'roles');
   if(n!==generation||!root.isConnected)return;
   role=current;
   if(role.job!==me.crm_job)throw Error('職務已異動，請重新登入');
   const tabs=permissions();
   if(!tabs.includes(view))view=tabs[0];
   const params=new URLSearchParams({limit:'25',q});
   if(focused)params.set('person',focused);
   if(cursors.length>1)params.set('cursor',cursors[cursors.length-1]);
   let [directory,result]=await Promise.all([api(base+'teams'),view==='teams'?null:api(base+view+'?'+params)]);
   if(n!==generation||!root.isConnected)return;
   if(focused&&!result?.total&&view!=='customers'&&tabs.includes('customers')){
    view='customers';result=await api(base+view+'?'+params);
    if(n!==generation||!root.isConnected)return;
   }
   staff=directory.staff;teams=directory.teams;
   head.innerHTML='<div class="gov-nav"><strong>'+e(role.jobs[role.job])+'</strong>'+tabs.map(k=>'<button type="button" data-view="'+k+'" aria-pressed="'+(view===k)+'">'+labels[k]+'</button>').join('')+'<button type="button" data-refresh>更新</button></div>';
   message(notice);
   if(view==='teams'){list.innerHTML=people();return;}
   next=result.next_cursor;
   const intake=view===pool&&['desk','owner'].includes(role.job)?fold('＋ 接待新客',form('customers',
    field('name','稱呼',100)+field('company_name','公司',150,'')+field('phone','電話',50,'type="tel"')+field('email','Email',200,'type="email"'),'加入待派')):'';
   const search=role.job!=='desk'&&view!==requests&&view!=='customers/claimable'?'<form data-query>'+field('q',view.startsWith('customers')?'搜尋姓名或公司':'搜尋名稱',100,'value="'+e(q)+'"')+btn('搜尋')+'</form>':'';
   list.innerHTML=intake+search+'<div class="gov-nav"><b>'+e(labels[view])+' · '+e(result.total)+' 筆</b><span>第 '+cursors.length+' 頁</span>'+
    (cursors.length>1?'<button data-prev>上一頁</button>':'')+(next?'<button data-next>下一頁</button>':'')+'</div>'+
    (result.items.length?result.items.map(view===requests?review:record).join(''):'<p class="gov-empty">目前沒有符合條件的資料</p>');
  }catch(err){if(n===generation){error(err);head.innerHTML='<button data-refresh>重新整理</button>';}}
 }
 root.addEventListener('click',evt=>{
  const b=(evt.target as Element).closest<HTMLButtonElement>('button');
  if(!b||b.type==='submit'&&b.form)return;
  if(b.dataset.view){view=b.dataset.view;focused='';q='';cursors=[''];}
  if(b.hasAttribute('data-prev'))cursors.pop();
  if(b.hasAttribute('data-next')&&next)cursors.push(next);
  void refresh();
 });
 root.addEventListener('toggle',async evt=>{
  const section=evt.target as HTMLDetailsElement;
  if(!section.open){section.querySelector('output')?.replaceChildren();return;}
  const place=section.querySelector<HTMLElement>('[data-history]');
  if(!place)return;
  place.textContent='載入中…';
  try{
   let cursor='';
   place.replaceChildren();
   const more=async()=>{
    const h=await api(base+place.dataset.history+'/assignment-history?limit=20'+(cursor?'&cursor='+encodeURIComponent(cursor):''));
    if(!place.isConnected)return;
    const ul=document.createElement('ul');
    ul.innerHTML=h.items.map((r:Row)=>'<li>'+e(format(r.started_at))+' · '+e(r.previous_name||'待派')+' → '+e(r.owner_name)+' · '+e(r.actor_name)+' · '+e(r.reason)+'</li>').join('')||'<li>尚無新制交接紀錄</li>';
    place.append(ul);cursor=h.next_cursor;
    if(cursor){
     const b=document.createElement('button');b.type='button';b.textContent='更早紀錄';
     b.onclick=ev=>{ev.stopPropagation();b.remove();void more().catch(error);};place.append(b);
    }
   };
   await more();
  }catch(err){error(err);}
 },true);
 root.addEventListener('submit',async evt=>{
  evt.preventDefault();evt.stopPropagation();
  const f=evt.target as HTMLFormElement,d:Row=Object.fromEntries(new FormData(f));
  if(f.hasAttribute('data-query')){q=d.q;focused='';cursors=[''];void refresh();return;}
  const {path,version,method}=f.dataset;
  if(!path||f.ariaBusy==='true')return;
  f.ariaBusy='true';
  const submit=f.querySelector('button')!;submit.disabled=true;
  if(version!==undefined)d.version=Number(version);
  if(d.team_id==='')d.team_id=null;
  if(d.emergency)d.emergency=true;else delete d.current;
  if(f.elements.namedItem('current'))(f.elements.namedItem('current') as HTMLInputElement).value='';
  try{
   const out=await api(base+path,method,{...d,request_key:f.dataset.key});
   if(!f.isConnected)return;
   if(path.endsWith('/reveal')){
    f.dataset.key=crypto.randomUUID();
    const o=f.parentElement!.querySelector('output')!;
    const val=document.createTextNode([out.phone,out.email].filter(Boolean).join('　')+' · 到期自動隱藏');
    const remaining=Date.parse(out.expires_at)-Date.now();
    if(remaining>0&&f.closest('details')?.open){
     o.replaceChildren(val);
     setTimeout(()=>val.remove(),remaining);
    }
   }else{cursors=[''];await refresh('已儲存');}
  }catch(err){error(err);status.scrollIntoView({block:'nearest'});}
  finally{f.ariaBusy='false';submit.disabled=false;}
 });
 void refresh();
}
