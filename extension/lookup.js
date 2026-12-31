'use strict';
(async()=>{
 const get=id=>document.getElementById(id);
 get('version').textContent='v'+chrome.runtime.getManifest().version;
 const kb=await fetch(chrome.runtime.getURL('reference.json')).then(r=>r.json());
 const q=get('kb-query'),cat=get('kb-category'),box=get('kb-results');
 const rows=kb.topics.concat(kb.locations.map(l=>({category:'據點明細',title:l.area+' · '+l.road,answer:l.landmark,review:'名額請另洽專員',sources:[66]})));
 for(const name of new Set(rows.map(r=>r.category)))cat.add(new Option(name,name));
 const norm=s=>s.toLowerCase().replace(/臺/g,'台').replace(/[,，\s]/g,'');
 function render(){
  const keys=q.value.trim().split(/\s+/).map(norm);
  const result=rows.filter(r=>(!cat.value||r.category===cat.value)&&keys.every(k=>norm(r.category+r.title+r.answer).includes(k)));
  box.replaceChildren();
  get('kb-count').textContent='共 '+result.length+' 筆 · '+kb.asOf+' 官網資料';
  for(const r of result){
   const entry=document.createElement('details');
   const label=document.createElement('summary');label.textContent=r.title;entry.append(label);
   const note=document.createElement('small');note.textContent=[r.category,r.review].filter(Boolean).join(' · ');entry.append(note);
   const p=document.createElement('p');p.textContent=r.answer;entry.append(p);
   const copy=document.createElement('button');copy.textContent='複製參考內容';
   copy.onclick=async()=>{
    try{await navigator.clipboard.writeText((r.review?'【'+r.review+'】':'')+r.title+'\n'+r.answer);copy.textContent='已複製，未發送';}
    catch{copy.textContent='請選取上方文字複製';}
   };
   entry.append(copy);
   for(const n of r.sources){
    const a=document.createElement('a');a.href=kb.sources[n].url;a.target='_blank';a.rel='noopener noreferrer';a.textContent=kb.sources[n].title+' ↗';entry.append(a);
   }
   box.append(entry);
  }
  if(!result.length)box.textContent='找不到資料，請換個關鍵字或清除篩選。';
  box.scrollTop=0;
 }
 q.oninput=cat.onchange=render;
 get('kb-clear').onclick=()=>{q.value=cat.value='';render();q.focus();};
 render();
})().catch(()=>document.getElementById('kb-count').textContent='知識庫檔案缺失，請確認擴充功能資料夾完整。');