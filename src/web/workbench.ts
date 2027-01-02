// Shared workbench navigation. Visibility and counts come from the current session.
type Row = Record<string,any>;
const icons:Record<string,string>={
 dashboard:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 pipeline:'M3 18l6-7 4 4 8-10m-7 0h7v7',
 chat:'M21 14a4 4 0 0 1-4 4H9l-6 4V6a3 3 0 0 1 3-3h11a4 4 0 0 1 4 4zM8 9h8M8 13h5',
 crm:'M16 21v-2a5 5 0 0 0-5-5H8a5 5 0 0 0-5 5v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4q6 3 0 6M18 14q4 1 3 7',
 tenants:'M3 21h18m-16 0V3h10v18M15 9h5v12M9 7h2m-2 4h2m-2 4h2',
 catalog:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 templates:'M3 4h18v16H3zM3 10h18m-12 0v10',
 'line-hub':'M3 4h18v13H12l-5 4v-4H3zM8 8h8M8 12h5',
 'line-settings':'M8 4h13M3 4h1M4 2v4M3 12h10m4 0h4m-6-2v4M3 20h2m5 0h11M8 18v4',
 integrations:'M10 14a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 10a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2',
 risk:'M12 2l8 3v7q0 6-8 10-8-4-8-10V5zM12 7v6m0 3v.1',
 staff:'M3 4h18v16H3zM14 10h4m-4 4h4M5 16q3-5 6 0M10 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
 activity:'M3 12a9 9 0 1 0 3-7l-3 3m0-5v5h5m4-1v6l4 2',
 modules:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 17h7m-3.5-3.5v7',
 'platform-workspaces':'M3 6h18v14H3zM8 6V3h8v3M3 12h18m-9-2v4',
 visitors:'M5 4h14v17H5zM9 2h6v4H9zM9 11h6M9 15h4',
 knowledge:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
 changes:'M4 4h16v13H9l-5 4zM8 9h8M8 13h5',
 review:'M12 2l8 3v7q0 6-8 10-8-4-8-10V5zM8 12l3 3 5-6',
 invoices:'M5 3h14v18l-4-2-3 2-3-2-4 2zM9 8h6m-6 4h6',
 contracts:'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M8 15h3',
};
export function icon(key:string){
 return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="'+icons[key==='management'?'dashboard':key==='security'?'activity':key==='renewal'?'contracts':key==='shared-inbox'?'chat':key==='audit'?'activity':key==='governance'?'staff':key]+'"/></svg>';
}
const sections=[
 ['日常工作','daily','dashboard','management','governance','visitors','pipeline','shared-inbox','chat','crm','knowledge'],
 ['借址服務','tenants','renewal','catalog'],
 ['主管核查','changes','review','risk','activity','audit','security'],
 ['工具與設定','templates','line-hub','platform-workspaces','staff','modules','line-settings','integrations']
];
export function navigation(nav:string[][],page:string){
 return sections.map(([label,...keys])=>{
  const buttons=keys.map(key=>{
   const item=nav.find(n=>n[0]===key);
   if(!item)return '';
   const active=page===key||page==='operations'&&key==='tenants';
   return '<button data-page="'+key+'" class="nav-item '+(active?'active':'')+'" '+(active?'aria-current="page"':'')+' aria-label="'+item[2]+'" title="'+item[2]+'">'+icon(key)+'<b class="nav-label">'+item[2]+'</b></button>';
  }).join('');
  return buttons?'<section aria-label="'+label+'"><h2 class="nav-group">'+label+'</h2>'+buttons+'</section>':'';
 }).join('');
}
export function priorities(stats:Row,attention:Row|undefined,withCases:boolean){
 const metric=(key:string,label:string,count:number,unit:string,action:string,tone:string)=>
  '<button class="priority '+tone+'" '+action+'><span>'+icon(key)+label+'</span><strong>'+Number(count||0).toLocaleString('zh-TW')+'<small>'+unit+'</small></strong><span class="go" aria-hidden="true">↗</span></button>';
 const g=attention?.groups;
 return '<div class="metrics task-metrics">'+(withCases?metric('pipeline','進行中案件',stats.open_count,'件','data-page="pipeline" data-stage="open"','jade'):'')+
 (g?.contracts?metric('contracts','到期合約',g.contracts.total,'份','data-jump="contracts"','gold'):'')+
 (g?.invoices?metric('invoices','逾期地址款',g.invoices.total,'筆','data-jump="invoices"','rose'):'')+
 metric('tenants','已建檔租戶',stats.tenant_count,'家','data-page="tenants"','slate')+'</div>';
}
