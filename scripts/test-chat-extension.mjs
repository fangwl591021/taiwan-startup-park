import {chromium,expect} from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tsp-test-'));
const oa='U49da51a4939ff030504d002cd688dd0b',a='U'+'1'.repeat(32),b='C'+'2'.repeat(32);
const marks=new Map();
let saturate=false,cutoff=null;
const learned=[],hints=[],vision=[],events=[],saved=[],creates=[],automatic=[];
const syncMetrics=[];
// One second of synthetic VP9 frames, independent of headless tab throttling.
const playableVideo=fs.readFileSync('tests/fixtures/line-media.webm');
const speech=Buffer.alloc(44+16000);
speech.write('RIFF');speech.writeUInt32LE(speech.length-8,4);speech.write('WAVEfmt ',8);
speech.writeUInt32LE(16,16);speech.writeUInt16LE(1,20);speech.writeUInt16LE(1,22);
speech.writeUInt32LE(8000,24);speech.writeUInt32LE(16000,28);speech.writeUInt16LE(2,32);
speech.writeUInt16LE(16,34);speech.write('data',36);speech.writeUInt32LE(speech.length-44,40);
let overviewOffline=false,slow=false,backgroundHTML='',firstPage='';
const server=http.createServer(async(req,res)=>{
 if(req.method==='GET'&&req.url.endsWith('/chat/U'+'3'.repeat(32))&&backgroundHTML===firstPage){
  res.setHeader('Content-Type','text/html; charset=utf-8');
  return res.end(`<body><div class="chatroom"><div class="chat"><div class="chat-avatar"><img></div><div class="chat-body" data-id="remote1"><div class="chat-item">遠端借址費用？</div></div></div>
  <div class="chat chat-reverse"><div class="chat-body" data-id="remote2"><div class="chat-item">已提供報價</div></div></div></div>
  <script>setTimeout(()=>{const c=document.createElement('canvas');c.width=c.height=48;const p=c.getContext('2d');p.fillStyle='#6a45a1';p.fillRect(0,0,48,48);document.querySelector('img').src=c.toDataURL();},550)</script></body>`);
 }
 if(req.method==='GET'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(backgroundHTML);return;}
 let raw='';for await(const chunk of req)raw+=chunk;
 const d=JSON.parse(raw);
 if(req.headers.cookie!=='staff=fixture'){res.writeHead(401);res.end('{}');return;}
 events.push([req.headers.origin,d.action||'login',req.url]);
 if(d.action==='lineThread'){
  const items=d.room===a?[{id:'223456789012345670',text:'公司甲的來訊',at:1798787746000}]:
   d.room==='U'+'9'.repeat(32)&&d.entries.ids.includes('123456789012345671')?[
   {id:'123456789012345671',text:'https://example.test/API-unique'},
   {id:'123456789012345672',removed:true},
   {id:'123456789012345673',detail:{type:'image'}},
   {id:'123456789012345674',detail:{type:'file',fileName:'測試.docx',fileSize:2048}},
   {id:'123456789012345675',detail:{type:'audio',duration:73000}},
   {id:'123456789012345676',detail:{type:'video',duration:78000}},
   {id:'123456789012345677',detail:{type:'sticker',stickerId:'102'}},
   {id:'123456789012345678',text:'測試原文 <b>測試</b>'},
   {id:'123456789012345679',text:'https://media.nownews.com/test.webp?x=2'}
  ].map((m,i)=>({...m,at:1798787746000+i})):[];
  return res.end(JSON.stringify({room:d.room,linked:!!items.length,items:d.entries.linkOnly?[]:items}));
 }
 if(d.action==='lineContent'){
  res.setHeader('content-type',d.entries.endsWith('5')?'audio/wav':d.entries.endsWith('6')?'video/webm':'application/octet-stream');
  return res.end(d.entries.endsWith('5')?speech:d.entries.endsWith('6')?playableVideo:'test-fixture');
 }
 if(d.action==='linePreview')return res.end(JSON.stringify({id:d.entries,thumb:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4AWNgAAAAAgABc3UBGAAAAABJRU5ErkJggg=='}));
 if(d.action==='me')return res.end('{"admin":true}');
 if(d.action==='crmSyncStatus'){syncMetrics.push(d.entries);return res.end('{"ok":true}');}
 if(d.action==='signals')return res.end('{"ok":true,"added":1}');
 if(d.action==='campaigns')return res.end('{"items":[],"enabled":false}');
 if(d.action==='activityStamp')return res.end('{"stamp":"initial"}');
 if(d.action==='rememberGroup')return res.end(JSON.stringify({ok:true}));
 if(d.action==='groupList'){
  const other='R'+'2'.repeat(32);
  const items=d.query?[{uid:other,name:'公司甲',last_event:1798787746000}]:[{uid:b,name:'顧問群組',last_event:1798787100000}];
  return res.end(JSON.stringify({items,more:!d.query}));
 }
 if(d.action==='leadList'){
  const items=[{name:'測試商行',joined:1798787000000,last_in:1798787746000,messages:1,line_uid:a,stage:'won',needs:'借址登記',origin:'轉介',owner:'測試專員'},
   {joined:1798789000000,messages:0}];
  return res.end(JSON.stringify({counts:{all:2,waiting:1,reply:1,followup:0,billing:0,silent:1,won:1},items:d.query==='all'?items:items.slice(0,1)}));
 }
 if(d.action==='officialProfile')return res.end(JSON.stringify({ok:true,notes:d.entries.notes.length}));
 if(d.action==='serviceReview')return res.end(JSON.stringify({items:[{label:'首接甲',rooms:1,replies:2}],unknown:{rooms:1,replies:1},customers:[{name:'公司甲',replies:1}]}));
 if(d.action==='crmFollowup')return res.end(JSON.stringify({ok:true,created_at:'2027-01-01T09:30:00.000Z',actor:'測試人員'}));
 if(d.action==='dailyWork'){
  if(d.entries.mode==='current')return res.end(JSON.stringify({id:d.entries.room===a?'test-daily':null}));
  if(d.entries.mode==='brief')return res.end(JSON.stringify({status:'待客服處理',action:'確認報價',evidence:[{role:'customer',text:'借址年費？'}]}));
  const row={id:'test-daily',name:'待辦測試客戶',version:1,responsible:'客服甲',next_action:'確認報價',day:'',edit:true};
  return res.end(JSON.stringify(d.entries.mode==='detail'?{item:row,question:'借址年費？',notes:[],tags:[]}:{manager:true,items:d.entries.mode==='pending'?[row]:[],more:false}));
 }
 if(d.action==='overview'){
  const days=Array.from({length:60},(_,i)=>({date:new Date(Date.UTC(2026,10,3+i)).toISOString().slice(0,10),joined:i%13+4,first_in:i%7+1,purchased:i%2,registered:i%9+3,opened:i%6+1,won:i%3+1,lost:i%2,amount:10000*(i%3+1)}));
  if(overviewOffline)for(const v of days){v.joined=v.first_in=null;v.won=v.lost=v.amount=0;}
  return res.end(JSON.stringify({days,at:Date.UTC(2027,0,1,4,12),connected:!overviewOffline,stages:{won:38,open:42,lost:9,idle:31,total:120},
   tags:[['source','廣告',40],['need','借址登記',39],['need','公司設立',31],['source','社群',25],['need','續約',15],['source','轉介',11],['need','詢價',7],['source','自然搜尋',3]].map(([kind,value,n])=>({kind,value,n}))}));
 }
 if(d.action==='insights')return res.end('{"summary":[{"stage":"成交","n":1}],"factors":[{"stage":"成交","value":"據點便利","n":1}],"risks":[{"name":"公司甲","value":"客服疑似引導私聯"}]}');
 if(['crmList','audience'].includes(d.action))return res.end(JSON.stringify({total:2,eligible:1,options:[{tag:'借址'}],items:[{name:'公司甲',line_uid:a,line_incoming:1,labels:'["借址"]',allowed:1},{name:'公司丙',line_uid:'U'+'3'.repeat(32),blocked:1}]}));
 if(d.action==='learn'){
  learned.push(d);
  return res.end(JSON.stringify({state:'ready',question:'【流程案例】借址流程',answer:'1. 核對資料\n待核對：文件是否齊備',approved:false}));
 }
 if(d.action==='hint'){
  hints.push(d.entries);
  if(d.entries.at(-1).text==='費用？'){await new Promise(r=>setTimeout(r,1200));return res.end(JSON.stringify({hint:'前一位客戶的延遲建議'}));}
  return res.end(JSON.stringify({hint:'您好，請問您想在哪一區登記？',sources:['如何線上申請？'],examples:1}));
 }
 if(d.action==='documents'){
  const hash=async s=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))).toString('hex');
  return res.end(JSON.stringify({items:[{message_key:await hash(await hash(oa+'|'+a)+'|img0'),page:1,state:'ready',fields:{'統一編號':'01234567'}}]}));
 }
 if(d.action==='vision'){vision.push([d.message,d.page,d.image.startsWith('data:image/jpeg;base64,'),req.headers['x-tsp-document']]);return res.end('{"state":"ready"}');}
 if(d.action==='autoCreate'){automatic.push(d);return res.end(JSON.stringify({ok:true,existing:d.room===a}));}
 if(d.action==='create'){creates.push(d);return res.end('{"ok":true}');}
 if(d.action==='lookup'&&d.room===a&&!creates.length)return res.end('{"available":false,"canLink":true,"canCreate":true}');
 if(d.action==='checkpoint'){marks.set(d.room,d.entries[0]);if(saturate)cutoff='2026-01-01T00:00:00Z';return res.end(JSON.stringify({ok:true,cutoff,samples:300}));}
 if(d.action==='library')return res.end(JSON.stringify({policy:{cursor:marks.get(d.room),cutoff},coverage:[{category:'續約與解約',n:0}],labels:['測試客服',...Array.from({length:39},(_,i)=>'員工'+i)],cases:[],counts:[],total:0}));
 if(d.action==='history'){saved.push(...d.entries);return res.end('{"ok":true}');}
 if(slow&&d.room===a)await new Promise(resolve=>setTimeout(resolve,1200));
 res.end(JSON.stringify(d.action?{admin:true,person:{id:'fixture',first_service:'首接甲',service_history:[{day:'2026-08-10',from:'09:30',to:'10:30',speakers:['首接甲'],replies:2}],assigned:'主責乙',last_service:'最近丙',name:d.room===a?'公司甲':'群組乙'},contracts:[],canNote:d.room===a,activity:{joined:1798787000000,first_in:1798787746000,last_in:1798787746000,messages:1},cases:d.room===a?[{title:'借址年約',stage:'won',amount:12000,payment_status:'unpaid',owner:'測試專員'}]:[],purchases:d.room===a?[{name:'示例據點',amount:12000,starts_on:'2027-01-01',ends_on:'2027-12-31',status:'active'}]:[]}:{token:'fixture',name:'測試人員'}));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let ctx;
try{
 fs.cpSync(process.env.TSP_EXTENSION||'extension',dir,{recursive:true});
 const manifest=JSON.parse(fs.readFileSync(dir+'/manifest.json'));
 manifest.host_permissions.push('http://127.0.0.1/*');manifest.content_scripts[0].matches.push('http://127.0.0.1/*');manifest.web_accessible_resources[0].matches.push('http://127.0.0.1/*');
 fs.writeFileSync(dir+'/manifest.json',JSON.stringify(manifest));
 fs.writeFileSync(dir+'/worker.js',fs.readFileSync(dir+'/worker.js','utf8').replace('https://taiwan-startup-park-staff.fangwl591021.workers.dev','http://127.0.0.1:'+server.address().port));
 const local='http://127.0.0.1:'+server.address().port;
 for(const file of ['worker.js','bridge.js','panel.js']){
  const path=dir+'/'+file;
  fs.writeFileSync(path,fs.readFileSync(path,'utf8').replaceAll('https://chat.line.biz',local).replace('/^https:' + String.raw`\/\/chat\.line\.biz\/`,'/^http:'+String.raw`\/\/127\.0\.0\.1:`+server.address().port+String.raw`\/`));
 }
 ctx=await chromium.launchPersistentContext('',{headless:true,...(process.env.TSP_CHROMIUM?{executablePath:process.env.TSP_CHROMIUM}:{channel:'chromium'}),args:['--disable-extensions-except='+dir,'--load-extension='+dir]});
 await ctx.addCookies([{name:'staff',value:'fixture',url:'http://127.0.0.1:'+server.address().port+'/',sameSite:'Strict',httpOnly:true}]);
 const initial='<body><a href="/'+oa+'/chat/'+a+'">公司甲</a><div class="chatroom"><div class="chat-body" data-id="1" data-sender-role="customer"><div class="chat-item">登記流程 0912345678</div></div><div class="chat chat-reverse"><div class="chat-content"><div class="chat-header"><span>測試客服</span></div><div class="chat-body" data-id="2"><div class="chat-item">請核對資料</div></div></div></div></div><script>const room=document.querySelector(".chatroom");room.addEventListener("scroll",()=>{room.insertAdjacentHTML("afterbegin",`<div class="chat-body" data-id="3" data-sender-role="customer"><div class="chat-item">費用？</div></div><div class="chat-body" data-id="4" data-sender-role="agent"><span class="chat-name">測試客服</span><div class="chat-item">依據點</div></div>`)},{once:true})</script></body>';
 await ctx.route(/^https:\/\/(media\.nownews\.com|stickershop\.line-scdn\.net)\//,route=>route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4AWNgAAAAAgABc3UBGAAAAABJRU5ErkJggg==','base64')}));
 const page=ctx.pages()[0];
 const errors=[];
 page.on('console',m=>{if(/Blocked autofocusing/i.test(m.text()))errors.push(m.text());});
 page.on('pageerror',e=>errors.push(e.message));
 firstPage=initial; backgroundHTML=initial;await page.goto(local+'/'+oa+'/chat/'+a);
 await page.waitForTimeout(900);
 const before=await page.evaluate(()=>document.body.clientWidth);
 expect(page.frames().length).toBe(1);
 const view=page.viewportSize();
 await page.mouse.click(view.width-60,view.height-100);
 const frame=()=>page.frames().find(f=>f.url().endsWith('/panel.html'));
 await expect.poll(()=>!!frame()).toBe(true);
 const el=s=>frame().locator(s);
 await expect(el('#kb-count')).toContainText('筆');
 expect(await page.evaluate(()=>document.body.clientWidth)).toBe(before);
 await expect(el('[name=password]')).toHaveCount(0);
 await expect(el('#signatures')).toContainText('測試客服');
 await expect(el('#current-task')).toContainText('待客服處理 · 確認報價');
 await expect(el('#current-task form')).toBeHidden();
 await expect(el('[autofocus]')).toHaveCount(0);
 await expect(el('#sync-all')).toBeVisible();
 await expect(el('#batch-progress')).toContainText('同步全部聊天室');
 await expect(el('#dialogues')).not.toContainText('0912345678');
 await expect(el('#status')).toHaveText('新客戶');
 await expect(el('#status')).toHaveCSS('color','rgb(66, 84, 102)');
 if(process.env.TSP_PREVIEW)await page.screenshot({path:'reports/new241.png'});
 await el('#create-customer').click();
 await expect(el('#status')).toHaveText('已建檔');
 await expect(el('#status')).toHaveCSS('color','rgb(7, 101, 67)');
 expect(creates.length).toBe(1);expect(creates[0].room).toBe(a);expect(creates[0].oa).toBe(oa);
 expect(creates[0].displayName).toBe('公司甲');
 await expect(el('#customer')).toContainText('公司甲');
 await expect(el('#analysis-body')).toContainText('文件是否齊備');
 if(process.env.TSP_PREVIEW)await page.screenshot({path:'reports/analysis28.png'});
 await expect(el('#analysis-body')).toContainText('待總管理員核對');
 expect(JSON.stringify(learned)).not.toContain('0912345678');
 expect(await el('#analysis').evaluate(n=>n.getBoundingClientRect().top>document.querySelector('#copy').getBoundingClientRect().top)).toBe(true);
 await expect(el('#subject,#hint')).toHaveCount(0);
 expect(await el('#guidance').evaluate(n=>n.getBoundingClientRect().top<document.querySelector('#draft textarea').getBoundingClientRect().top&&n.parentNode===document.querySelector('main section'))).toBe(true);
 expect(hints.length).toBe(0);
 await page.evaluate(()=>document.querySelector('.chatroom').insertAdjacentHTML('beforeend','<div class="chat-body" data-id="40" data-sender-role="customer"><div class="chat-item">好</div></div><div class="chat-body" data-id="41" data-sender-role="customer"><div class="chat-item">謝謝</div></div>'));
 await el('#refresh').click();
 await expect(el('#tip')).toContainText('暫無需回覆');
 await page.waitForTimeout(800);
 expect(hints.length).toBe(0);
 await page.evaluate(()=>document.querySelector('.chatroom').insertAdjacentHTML('beforeend','<div class="chat-body" data-id="5" data-sender-role="customer"><div class="chat-item">借址流程？</div></div>'));
 await el('#refresh').click();
 await expect(el('#tip')).toContainText('您好，請問您想在哪一區登記？');
 await expect(el('#sources')).toContainText('如何線上申請');
 await expect(el('#draft textarea')).toHaveValue('您好，請問您想在哪一區登記？');
 expect(JSON.stringify(hints)).not.toContain('0912345678');
 await el('#draft textarea').fill('private');
 await el('#refresh').click();
 await page.waitForTimeout(850);
 expect(hints.length).toBe(1);
 await expect(el('#draft textarea')).toHaveValue('private');
 expect(saved.length).toBe(0);
 await el('#expand').click();
 await expect(el('#expand')).toHaveText('縮小');
 await expect.poll(()=>frame().evaluate(()=>innerWidth)).toBe(view.width);
 await expect(el('#daily')).toContainText('新客待回覆');
 await el('#daily .daily-row').first().click();
 await expect(el('#daily')).toContainText('借址年費？');
 await expect(el('#daily details')).not.toHaveAttribute('open','');
 await expect(el('#daily')).toContainText('客服甲');
 await expect(el('#daily')).toContainText('待客服處理 · 確認報價');
 await expect(el('#daily form')).toBeHidden();
 await el('[data-view=monitor]').click();
 await expect(el('#desk')).toBeVisible();
 await expect(el('#timeline .bubble')).toHaveCount(6);
 await expect(el('#timeline .bubble').filter({hasText:'公司甲的來訊'})).toHaveCount(1);
 const checkLayout=async()=>{
  const rect=await frame().evaluate(()=>['#desk aside','#timeline','#desk-draft','#guidance','#draft textarea','#analysis'].map(s=>document.querySelector(s).getBoundingClientRect().toJSON()));
  const [left,chat,right,guide,draft,analysis]=rect;
  expect(left.right).toBeLessThanOrEqual(chat.left+1);
  expect(chat.right).toBeLessThanOrEqual(right.left+1);
  expect(Math.abs(left.top-right.top)).toBeLessThan(2);
  expect(Math.abs(chat.bottom-right.bottom)).toBeLessThan(2);
  expect(guide.bottom).toBeLessThanOrEqual(draft.top);
  expect(draft.bottom).toBeLessThanOrEqual(analysis.top);
  expect(chat.height).toBeGreaterThan(300);
  const search=await el('#room-filter').boundingBox(),rooms=await el('#rooms').boundingBox();
  expect(search.height).toBe(40);
  expect(rooms.height).toBeGreaterThan(left.height/2);
  console.log('CRM search / list height',search.height,rooms.height);
 };
 await checkLayout();
 await page.setViewportSize({width:1504,height:800});await page.waitForTimeout(200);
 await checkLayout();
 await el('#draft textarea').fill('您好，請問您想在哪一區登記？');
 await page.screenshot({path:'reports/monitor212.png'});
 await page.setViewportSize({width:1920,height:1080});await page.waitForTimeout(200);
 await checkLayout();
 await el('#room-filter').focus();
 await el('#desk aside').screenshot({path:'reports/room-filter.png'});
 await el('#draft textarea').fill('private');
 await page.setViewportSize(view);
 console.log('PASS three independent columns and full height conversation');
 await expect(el('.crm-divider')).toBeVisible();
 await expect(el('#room-count')).toHaveText('1 / 1 間');
 const personal=el('#rooms .room-card').filter({hasText:'公司丙'});
 await personal.click();
 await expect.poll(()=>ctx.pages().length,{intervals:[50,100]}).toBe(2);
 await el('#rooms .room-card').filter({hasText:'公司甲'}).click();
 await expect.poll(()=>ctx.pages().length).toBe(1);
 await expect(el('#timeline')).toContainText('請核對資料');
 await expect(el('#timeline')).not.toContainText('遠端借址費用');
 await personal.click();
 await expect(el('#timeline')).toContainText('遠端借址費用',{timeout:12000});
 await expect(el('#timeline')).toContainText('已提供報價');
 await expect(el('#timeline')).not.toContainText('請核對資料');
 await expect.poll(()=>el('#thread-face img').evaluate(n=>n.naturalWidth)).toBe(96);
 await expect.poll(()=>personal.locator('.face img').evaluate(n=>n.naturalWidth)).toBe(96);
 await expect.poll(()=>ctx.pages().length).toBe(1);
 expect(page.url()).toContain('/chat/'+a);
 if(process.env.TSP_PREVIEW)await page.screenshot({path:'reports/remote234.png'});
 await el('#rooms .room-card').filter({hasText:'公司甲'}).click();
 await expect(el('#timeline')).toContainText('請核對資料');
 await expect(el('#timeline')).not.toContainText('遠端借址費用');
 await el('#draft textarea').fill('private');
 console.log('PASS CRM-only UID absent from visible LINE list, delayed avatar in both locations, correct bubbles, no foreground navigation');
 await el('#go-stats').click();
 await expect(el('#totals .row')).toHaveCount(41);
 await el('[data-view=crm]').click();
 await expect(el('#crm-list button')).toHaveCount(2);
 await expect(el('#client-drawer')).not.toBeVisible();
 await expect(el('#crm-list .incoming-count')).toHaveText('來訊 1 則');
 await expect(el('#crm-list strong').first()).toHaveCSS('color','rgb(255, 255, 255)');
 await expect(el('#crm-list strong').first()).toHaveCSS('background-color','rgb(8, 116, 81)');
 await expect(el('#crm-list .face img').last()).toHaveJSProperty('naturalWidth',96);
 if(process.env.TSP_PREVIEW)await page.screenshot({path:'reports/crm214.png'});
 await el('#crm-list button').first().click();
 await expect(el('#crm-info')).toContainText('借址');
 await expect(el('#client-drawer')).toBeVisible();
 await expect(el('#crm-info .crm-thread')).toContainText('公司甲的來訊');
 await expect(el('#crm-info')).toContainText('示例據點');
 await expect(el('#crm-info')).toContainText('待收款');
 for(const label of ['首接甲','主責乙','最近丙'])await expect(el('#crm-info')).toContainText(label);
 await expect(el('#crm-info a').filter({hasText:'交接紀錄'})).toHaveAttribute('href',/#crm-ownership=fixture$/);
 await el('#crm-info textarea').fill('來電後安排跟進');
 // An event notification and an intermittent network failure must not replace the
 // directory, close an in-progress form or auto-start a second historical job.
 const listCalls=events.filter(([,action])=>action==='crmList').length;
 const stable=await frame().evaluate(async()=>{
  const row=document.querySelector('#crm-list button'),original=send;
  try{
   activityVersion='previous';activityAt=0;
   await checkActivity();
   send=m=>m.action==='activityStamp'?Promise.resolve({error:'暫時離線'}):original(m);
   activityAt=0;await checkActivity();
   return row.isConnected&&row===document.querySelector('#crm-list button');
  }finally{send=original;}
 });
 expect(stable).toBe(true);
 await expect(el('#activity-update')).toBeVisible();
 await expect(el('#crm-info textarea')).toHaveValue('來電後安排跟進');
 expect(events.filter(([,action])=>action==='crmList').length).toBe(listCalls);
 await el('#crm-info button').filter({hasText:'加入紀錄'}).click();
 await expect(el('#crm-info .order').last()).toContainText('來電後安排跟進');
 await expect.poll(()=>el('#client-drawer').evaluate(n=>Math.round(n.getBoundingClientRect().right)===innerWidth)).toBe(true);
 await el('#drawer-close').click();
 await expect(el('#client-drawer')).not.toBeVisible();
 await el('#crm-service-review').click();
 await expect(el('#crm-info')).toContainText('已核對署名（1）');
 await expect(el('#crm-info')).toContainText('公司甲 · 1 則');
 await el('#drawer-close').click();
 await el('#crm-list button').last().click();
 await el('#crm-info summary').filter({hasText:'服務接續紀錄'}).click();
 await expect(el('#crm-info')).toContainText('09:30 至 10:30 · 首接甲 · 2 則');
 await expect(el('#crm-info .crm-thread')).not.toContainText('公司甲的來訊');
 await expect(el('#crm-info')).not.toContainText('示例據點');
 await expect(el('#crm-info')).not.toContainText('來電後安排跟進');
 await el('#drawer-close').press('Escape');
 await expect(el('#client-drawer')).not.toBeVisible();
 await el('#activity-update').click();
 await expect(el('#crm-leads .lead-item')).toHaveCount(2);
 await el('#crm-everyone').click();
 await expect(el('#crm-list button')).toHaveCount(2);
 console.log('PASS event-only refresh, stable list, preserved notes on offline poll and CRM event tab');
 await frame().evaluate(()=>display('all')); // retained aggregate renderer
 await expect(el('#ov-data')).toBeVisible();
 await expect(el('#lead-rows .lead-item')).toHaveCount(2);
 await expect(el('#lead-rows')).toContainText('待核對身分');
 await el('#lead-rows button').first().click();
 await expect(el('#crm-info')).toContainText('借址年約');
 await el('#drawer-close').click();
 await expect(el('main section:visible')).toHaveCount(0);
 await expect(el('#ov-kpis .ov-card')).toHaveCount(4);
 await expect(el('#ov-plot .ov-day')).toHaveCount(7);
 await expect(el('#ov-plot .ov-day i')).toHaveCount(28);
 await expect(el('#ov-ring b')).toHaveText('120');
 await expect(el('#ov-refresh')).toHaveCSS('color','rgb(255, 255, 255)');
 const fit=async()=>expect(await frame().evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.setViewportSize({width:1610,height:1040});
 await fit();
 if(process.env.TSP_PREVIEW)await frame().locator('#overview').screenshot({path:'reports/work-overview2171.png'});
 await el('#ov-plot button').first().click();
 await expect(el('#ov-focus')).toContainText('12/26');
 await el('#ov-plot button').first().press('ArrowRight');
 await expect(el('#ov-focus')).toContainText('12/27');
 await el('[data-days="14"]').click();
 await expect(el('#ov-breakdown tbody tr')).toHaveCount(14);
 await el('[data-days="30"]').click();
 await expect(el('#ov-plot .ov-day')).toHaveCount(30);
 await el('#ov-breakdown summary').click();
 await expect(el('#ov-breakdown tbody tr').first()).toBeVisible();
 await expect(el('#ov-breakdown tbody tr').first()).toContainText('2027-01-01');
 await el('#ov-breakdown summary').click();
 await page.setViewportSize({width:390,height:844});
 await fit();
 if(process.env.TSP_PREVIEW)await page.screenshot({path:'reports/work-narrow215.png',fullPage:true});
 await page.setViewportSize(view);
 overviewOffline=true;
 await el('#ov-refresh').click();
 await expect(el('.ov-card.ov-joined')).toContainText('尚未串接');
 await expect(el('#ov-close>b')).toHaveText('—');
 await expect(el('#ov-plot .ov-day i')).toHaveCount(60);
 await el('[data-days="7"]').click();
 if(process.env.TSP_PREVIEW)await page.screenshot({path:'reports/work-offline215.png'});
 await el('[data-view=current]').click();
 await expect(el('#crm')).toBeVisible();
 await expect(el('#overview')).not.toBeVisible();
 console.log('PASS daily overview, range, keyboard, responsive, no false zero, current conversation');
 await el('[data-view=outcomes]').click();
 await expect(el('#outcome-data')).toContainText('據點便利');
 await expect(el('#outcome-data')).toContainText('疑似引導私聯');
 await expect(el('.stage-grid>div')).toHaveCount(4);
 await expect(el('#reload-outcomes')).toHaveCSS('color','rgb(255, 255, 255)');
 if(process.env.TSP_PREVIEW)await page.screenshot({path:'reports/outcomes214.png'});
 await el('[data-view=campaign]').click();
 await expect(el('#delivery')).toContainText('外送關閉');
 await el('#pick-page').click();
 await expect(el('#audience-count')).toContainText('已選 1');
 await el('#campaign-text').fill('借址服務');
 await expect(el('#campaign-preview')).toHaveText('借址服務');
 await el('[data-view=daily]').click();
 await el('#expand').click();
 await expect.poll(()=>frame().evaluate(()=>innerWidth)).toBe(390);
 await expect(el('#draft textarea')).toHaveValue('private');
 await page.evaluate(()=>document.querySelector('.chatroom').insertAdjacentHTML('beforeend','<div class="chat-body" data-id="6" data-sender-role="customer"><div class="chat-item">費用？</div></div>'));
 await el('#refresh').click();
 await expect.poll(()=>hints.length).toBe(2);
 await expect(el('#draft textarea')).toHaveValue('private');
 slow=true;
 const count=events.length;
 await el('#refresh').click();
 await expect.poll(()=>events.length).toBeGreaterThan(count);
 const go=id=>page.evaluate(p=>{history.pushState({},'',p);document.body.append(document.createElement('div'));},'/'+oa+'/chat/'+id);
 await go(b);
 await expect(el('#customer')).toContainText('群組乙');
 await expect(el('#draft textarea')).toHaveValue('');
 await expect(el('#tip')).not.toContainText('您好，請問您想在哪一區登記？');
 await page.waitForTimeout(1400);
 await expect(el('#tip')).not.toContainText('前一位客戶的延遲建議');
 await expect(el('#draft textarea')).toHaveValue('');
 await expect(el('#customer')).not.toContainText('公司甲');
 slow=false;
 await go(a);
 await expect(el('#customer')).toContainText('公司甲');
 await expect(el('#signatures')).not.toContainText('測試客服');
 expect(ctx.pages().length).toBe(1);
 expect(events.every(([origin,action,url])=>/^chrome-extension:\/\/[a-p]{32}$/.test(origin)&&['lookup','library','history','create','hint','learn','signals','crmList','groupList','rememberGroup','insights','overview','campaigns','audience','lineThread','linePreview','lineContent','leadList','activityStamp','crmFollowup','serviceReview','officialProfile','dailyWork'].includes(action)&&url==='/api/staff-panel-session')).toBe(true);
 expect(ctx.pages().length).toBe(1);
 await el('#close').click();
 await expect.poll(()=>!!frame()).toBe(false);
 // The entire list must be visited without any user click on a LINE conversation.
 const third='U'+'3'.repeat(32);
 const fixture=({oa,ids,stream=false})=>{
  document.body.replaceChildren();
  const list=document.createElement('div');list.style.cssText='overflow-y:auto;height:110px;width:330px';
  const chat=document.createElement('div');chat.className='chatroom';
  document.body.append(list,chat);
  const profile=document.createElement('aside');document.body.append(profile);
  function show(i){
   const id=ids[i];
   profile.dataset.userId=id;
   profile.innerHTML='<div><span class="badge">代辦</span></div><p><span>負責人員</span> 測試專員</p><h3>記事本 1/1000</h3><article><p>測試專用記事，已簽約，借址登記，合計$1,200元</p><small>2026/12/31 9:20 測試作者</small></article>';
   history.pushState({},'','/'+oa+'/chat/'+id);
   chat.innerHTML='<div class="chat-body" data-id="'+i+'00" data-sender-role="customer"><div class="chat-item">0:38</div></div><div class="chat-body" data-id="'+i+'01" data-sender-role="customer"><div class="chat-item">登記申請 '+i+'</div></div><div class="chat chat-reverse"><div class="chat-content"><div class="chat-header"><span>測試客服</span></div><div class="chat-body" data-id="'+i+'02"><div class="chat-item">回覆 '+i+'</div></div></div></div>';
   if(i===1){
    chat.insertAdjacentHTML('beforeend','<div class="chat-body" data-id="link102" data-sender-role="customer"><div class="chat-item"><a href="https://example.test/hidden">https://example.test/personal</a></div></div>');
    chat.addEventListener('scroll',()=>{
     if(location.pathname.endsWith(id)&&!chat.querySelector('[data-id="old02"]')){
      chat.insertAdjacentHTML('afterbegin','<div class="chat-body" data-id="old01" data-sender-role="customer"><div class="chat-item">公司名稱：範例企業社，想續租 test@example.com</div></div><div class="chat-body" data-id="old02" data-sender-role="agent"><div class="chat-item">確認租期</div></div><div class="chat-body" data-id="old03" data-sender-role="customer"><div class="chat-item">另外發票怎麼開？</div></div><div class="chat-body" data-id="old04" data-sender-role="agent"><div class="chat-item">核對發票抬頭</div></div>');
     }
    },{once:true});
   }
   if(i===0){
    const url=document.createElement('canvas').toDataURL();
    let pdf='%PDF-1.4\n',xref='0000000000 65535 f \n';
    ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << >> >>'].forEach((o,j)=>{
     xref+=String(pdf.length).padStart(10,'0')+' 00000 n \n';pdf+=(j+1)+' 0 obj\n'+o+'\nendobj\n';
    });
    pdf+='xref\n0 4\n'+xref+'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF';
    ['<img src="'+url+'">','<img alt="貼圖" src="'+url+'">','<video poster="'+url+'"></video>','<a download="營登.pdf" href="data:application/pdf;base64,'+btoa(pdf)+'">下載</a>'].forEach((inner,k)=>chat.insertAdjacentHTML('beforeend','<div class="chat-body" data-id="img'+k+'" data-sender-role="customer"><div class="chat-item">'+inner+'</div></div>'));
   }
  }
  ids.forEach((id,i)=>{
   const n=document.createElement('a');n.href='/'+oa+'/chat/'+id;n.textContent=['創業公司','顧問群組','測試企業'][i];
   if(i<2){
    const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
    const paint=canvas.getContext('2d');
    paint.fillStyle=i?'#7052bd':'#077860';paint.fillRect(0,0,64,64);
    paint.fillStyle='#fff';paint.beginPath();paint.arc(32,24,12,0,Math.PI*2);paint.fill();
    paint.beginPath();paint.arc(32,62,22,0,Math.PI*2);paint.fill();
    const photo=document.createElement('img');photo.className='avatar';
    photo.src=i?URL.createObjectURL(new Blob([Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),c=>c.charCodeAt(0))],{type:'image/png'})):canvas.toDataURL();
    n.prepend(photo);
   }
   n.style.cssText='display:block;height:80px;width:240px';
   n.onclick=e=>{e.preventDefault();show(i);};
   if(stream){
    n.textContent='測試室'+i;
    const preview=document.createElement('div');preview.className='chat-preview';
    preview.textContent=i===4?'請問續約期限':'安排簽約';n.append(preview);
    if(i<5)list.append(n);
    else list.addEventListener('scroll',()=>{if(list.scrollTop>0&&!n.isConnected)list.append(n);});
   }else if(i<2)list.append(n);
   else list.addEventListener('scroll',()=>{if(list.scrollTop>0&&!n.isConnected)list.append(n);});
  });show(0);
 };
 const args={oa,ids:[a,b,third]};
 await page.evaluate(fixture,args);
 backgroundHTML='<body><script>('+fixture.toString()+')('+JSON.stringify(args)+')</script></body>';
 await page.evaluate(()=>{window.foregroundClicks=0;document.body.addEventListener('click',()=>window.foregroundClicks++);});

 saved.length=0;
 await page.mouse.click(view.width-60,view.height-100);
 await expect.poll(()=>!!frame()).toBe(true);
 await el('#expand').click();
 await expect.poll(()=>frame().evaluate(()=>innerWidth)).toBe(view.width);
 await el('[data-view=monitor]').click();
 await expect(el('#sync-all')).toBeEnabled();
 await el('#sync-all').click();
 await expect.poll(()=>ctx.pages().length,{timeout:12000}).toBe(2);
 const bg=ctx.pages().find(p=>p!==page);
 bg.on('pageerror',e=>errors.push(e.message));
 await page.waitForTimeout(1000);
 await expect(el('#rooms .room-card')).toHaveCount(3,{timeout:13000});
 await expect(el('#rooms')).toContainText('顧問群組');
 await expect(el('#timeline .attachment')).toHaveCount(3,{timeout:10000});
 await expect.poll(()=>el('#timeline .attachment').evaluateAll(nodes=>nodes.every(n=>n.naturalWidth>0))).toBe(true);
 expect(vision.length).toBe(0);
 await el('#timeline .attachment').first().click();
 await expect(el('dialog.private-page img')).toBeVisible();
 await el('dialog.private-page button').click();
 console.log('PASS immediate images before AI and clickable preview');
 await expect(el('#rooms')).toContainText('測試企業');
 await expect.poll(()=>saved.length,{timeout:35000}).toBeGreaterThan(0);
 await el('#close').click();
 await expect.poll(()=>!!frame()).toBe(false);
 await expect.poll(()=>ctx.pages().length,{timeout:55000}).toBe(1);
 expect(await page.evaluate(()=>[window.foregroundClicks,document.body.firstChild.scrollTop])).toEqual([0,0]);
 await page.mouse.click(view.width-60,view.height-100);
 await expect.poll(()=>!!frame()).toBe(true);
 await el('#expand').click();
 await el('[data-view=monitor]').click();
 await expect(el('#batch-note')).toContainText('已掃描 3 / 3',{timeout:9000});
 expect(marks.size).toBe(3);
 expect(syncMetrics.some(r=>r.phase==='contacts'&&r.threads===3&&r.avatars===2&&r.groups===1&&r.checked===2&&r.scanned===0)).toBe(true);
 expect(syncMetrics.at(-1).messages).toBeGreaterThan(6);
 expect(syncMetrics.at(-1).threads).toBe(3);
 expect(syncMetrics.at(-1).avatars).toBe(2);
 expect(events.findLastIndex(e=>e[1]==='autoCreate')).toBeLessThan(events.findIndex(e=>e[1]==='history'));
 console.log('PASS contact pass before deep analysis, verified room, message and avatar counts');
 expect(new Set(learned.map(x=>x.room)).size).toBe(3);
 expect(automatic.map(d=>[d.room,d.displayName])).toEqual([[a,'創業公司'],[third,'測試企業']]);
 await expect(el('#batch-note')).toContainText('CRM 新增 1、已有 1');
 expect(saved.every(x=>!x.query&&!x.answer)).toBe(true);
 expect(saved.map(x=>x.id)).toContain('old02');
 expect(learned.filter(x=>x.room===b).map(x=>x.entries.at(-1).id)).toEqual(expect.arrayContaining(['old02','old04','102']));
 expect(JSON.stringify(learned)).not.toMatch(/範例企業社|test@example|0912345678/);
 await expect(el('#batch-note')).toContainText('案例新增 5');
 expect(page.url()).toContain('/chat/'+a);
 await expect(el('#rooms .room-card')).toHaveCount(3);
 const photos=el('#rooms .face img');
 await expect(photos).toHaveCount(2);
 await expect.poll(()=>photos.evaluateAll(nodes=>nodes.every(n=>n.complete&&n.naturalWidth>0))).toBe(true);
 await expect(el('#rooms .room-card').last().locator('.face')).toHaveText('測');
 await expect(el('#thread-name')).toHaveText('創業公司');
 for(const type of ['語音','影片','圖片','貼圖','營登.pdf'])await expect(el('#timeline')).toContainText(type);
 expect(vision).toEqual([['img0',1,true,'1'],['img3',1,true,'1']]);
 await expect(el('#timeline .attachment')).toHaveCount(3);
 await el('#timeline .attachment').first().click();
 await expect(el('dialog.private-page')).toBeVisible();
 await expect(el('dialog.private-page')).toContainText('01234567');
 expect(JSON.stringify(saved)).not.toMatch(/01234567|營登.pdf|data:image/);
 await el('dialog.private-page button').click();
 const firstPhoto=await el('#thread-face img').getAttribute('src');
 expect(firstPhoto.startsWith('data:image/')).toBe(true);
 await el('#room-kind').selectOption('person');
 await expect(el('#rooms .room-card')).toHaveCount(2);
 await expect(el('#rooms')).not.toContainText('顧問群組');
 await el('#room-kind').selectOption('group');
 await expect(el('#rooms .room-card')).toHaveCount(1);
 await expect(el('#rooms .room-badge')).toHaveText('群組');
 await el('#room-kind').selectOption('all');
 await el('#room-filter').fill('顧問');
 await expect(el('#rooms .room-card')).toHaveCount(1);
 await el('#rooms .room-card').click();
 await expect(el('#thread-face img')).toHaveCount(1);
 await expect.poll(()=>el('#thread-face img').evaluate(n=>n.naturalWidth)).toBe(96);
 expect(await el('#thread-face img').getAttribute('src')).not.toEqual(firstPhoto);
 await expect(el('#timeline')).toContainText('回覆 1');
 await expect(el('#timeline')).toContainText('https://example.test/personal');
 await expect(el('#rooms .picked p')).toContainText('https://example.test/personal');
 await expect(el('#timeline')).not.toContainText('回覆 0');
 await el('#room-filter').fill('');
 if(process.env.TSP_PREVIEW)await page.screenshot({path:'reports/avatar251.png'});
 console.log('PASS foreground and background LINE avatars, blob thumbnail after tab close, missing avatar fallback and header switch');
 await el('#home').click();
 await el('[data-view=crm]').click();
 await expect(el('#crm-count')).toContainText('2 位 LINE 個人客戶');
 await expect(el('#crm-list')).not.toContainText('顧問群組');
 await el('#crm-search input').fill('個人篩選');
 await el('#crm-groups').hover();
 await expect(el('#crm-everyone')).toHaveAttribute('aria-pressed','true');
 await expect(el('#crm-groups')).toHaveAttribute('aria-pressed','false');
 await expect(el('#crm-groups')).toHaveCSS('color','rgb(49, 92, 76)');
 await el('#crm-groups').click();
 await expect(el('#crm-groups')).toHaveAttribute('aria-pressed','true');
 await expect(el('#crm-everyone')).toHaveAttribute('aria-pressed','false');
 await el('#crm-everyone').hover();
 await expect(el('#crm-everyone')).toHaveCSS('color','rgb(49, 92, 76)');
 await expect(el('#group-count')).toHaveText('共 2 個群組');
 await expect(el('#group-list button')).toHaveCount(2);
 await expect(el('#crm-list')).toBeHidden();
 await expect(el('#crm-sync')).toBeHidden();
 expect(events.some(([,action])=>action==='rememberGroup')).toBe(true);
 await expect(el('#group-list .face img')).toHaveCount(1);
 await expect(el('#group-list strong').first()).toHaveCSS('color','rgb(255, 255, 255)');
 await expect(el('#group-list button').first()).toHaveCSS('background-color','rgb(255, 255, 255)');
 await expect(el('#sync-metrics')).toBeHidden();
 if(process.env.TSP_PREVIEW)await page.screenshot({path:'reports/groups218.png',animations:'disabled'});
 await el('#group-search input').fill('顧問');
 await el('#group-search input').press('Enter');
 await expect(el('#group-list button')).toHaveCount(1);
 await el('#group-list button').click();
 await expect(el('#drawer-title')).toHaveText('群組詳情');
 await expect(el('#crm-info .crm-thread')).toContainText('回覆 1');
 await expect(el('#crm-info')).not.toContainText('回覆 0');
 await expect(el('#crm-info')).not.toContainText('管理人工標籤');
 await expect(el('#crm-info textarea')).toHaveCount(0);
 if(process.env.TSP_PREVIEW)await page.screenshot({path:'reports/group-drawer218.png',animations:'disabled'});
 await el('#drawer-close').click();
 await el('#group-reset').click();
 await el('#group-list button').filter({hasText:'公司甲'}).click();
 await expect(el('#crm-info')).toContainText('尚未載入對話');
 await expect(el('#crm-info')).not.toContainText('公司甲的來訊');
 await el('#drawer-close').click();
 await frame().evaluate(()=>{
  for(let i=0;i<25;i++){
   const uid='C'+String(i).padStart(32,'0');
   addCard({uid,key:uid,name:'範例群組 '+i});
  }
  addCard({key:'row:unknown',name:'未辨識群組'});
  renderGroups();
 });
 await expect(el('#group-count')).toHaveText('共 27 個群組');
 await expect(el('#group-list button')).toHaveCount(25);
 await el('#group-next').click();
 await expect(el('#group-list button')).toHaveCount(2);
 await el('#group-refresh').click();
 await expect(el('#group-page')).toHaveText('第 2 / 2 頁');
 await frame().evaluate(()=>{
  for(const [id,g] of directory)if(g.name.startsWith('範例群組')||id==='row:unknown')directory.delete(id);
  renderGroups();
 });
 await expect(el('#group-pages')).toBeHidden();
 await el('#crm-everyone').click();
 await expect(el('#crm-search input')).toHaveValue('個人篩選');
 await expect(el('#crm-list button')).toHaveCount(2);
 await expect(el('#group-list')).toBeHidden();
 await expect(el('#crm-sync')).toBeVisible();
 await el('#crm-list button').first().click();
 await expect(el('#drawer-title')).toHaveText('客戶詳情');
 await expect(el('#crm-info')).not.toContainText('回覆 1');
 await el('#drawer-close').click();
 await el('[data-view=monitor]').click();
 console.log('PASS separate group and personal lists, exact ID, same name, C/R, drawer, avatars and no personal actions');
 // A LINE row without a direct UID may arrive before or after its verified transcript.
 // Keep distinct same-name contacts visible, but retire the exact resolved row alias.
 await frame().evaluate(()=>{
  const uid='U'+'d'.repeat(32),other='U'+'e'.repeat(32),key='temporary-row-test';
  addCard({key,name:'重名測試',avatar:'data:image/png;base64,AA=='});
  rememberThread({key,uid,name:'重名測試',messages:[],pending:false});
  addCard({key,name:'重名測試',avatar:'data:image/png;base64,AA=='});
  addCard({key:other,uid:other,name:'重名測試'});
  renderList();
 });
 await expect(el('#rooms .room-card').filter({hasText:'重名測試'})).toHaveCount(2);
 expect(await frame().evaluate(()=>threads.get('U'+'d'.repeat(32)).avatar)).toBe('data:image/png;base64,AA==');
 await frame().evaluate(()=>{
  threads.delete('U'+'d'.repeat(32));directory.delete('U'+'e'.repeat(32));rowAliases.delete('temporary-row-test');renderList();
 });
 console.log('PASS exact row alias merges with verified UID, preserves avatar and distinct same-name CRM');
 await el('#back-panel').click();
 await expect.poll(()=>frame().evaluate(()=>innerWidth)).toBe(390);
 expect(ctx.pages().length).toBe(1);
 const priorCount=saved.length;
 await el('#batch').click();
 await expect.poll(()=>ctx.pages().length,{timeout:5000}).toBe(2);
 await expect(el('#batch')).toHaveText('停止背景掃描');
 await el('#batch').click();
 await expect.poll(()=>ctx.pages().length).toBe(1);
 await page.waitForTimeout(1300);
 expect(saved.length).toBe(priorCount);
 expect(creates.length).toBe(1);
 console.log('PASS one-click personal UID, CRM name, neutral and green badges, automatic UID + name, group excluded');
 console.log('PASS explicit stop closes only the inactive scan tab');
 // A sixth room can only appear after discovery scrolls past the first five.
 const ids=[a,b,third,...['4','5','6','7'].map(x=>'U'+x.repeat(32))];
 const originalFixture=backgroundHTML;
 backgroundHTML='<body><script>('+fixture.toString()+')('+JSON.stringify({oa,ids,stream:true})+')</script></body>';
 const start=automatic.length;
 saturate=true;
 await el('#batch').click();
 await expect(el('#batch-note')).toContainText('知識庫已飽和',{timeout:50000});
 await expect(el('#batch-note')).toContainText('已掃描 1 / 7');
 expect(new Set(automatic.slice(start).map(d=>d.room))).toEqual(new Set(ids.filter(x=>x!==b)));
 expect(marks.has(ids[4])).toBe(true);
 expect(marks.has(ids[5])).toBe(false);
 console.log('PASS first five start before list scroll, low coverage first, saved and stopped mid-batch');
 cutoff=null;saturate=false;
 await el('#batch').click();
 await expect(el('#batch-note')).toContainText('已掃描 7 / 7',{timeout:70000});
 expect(ids.every(id=>marks.has(id))).toBe(true);
 console.log('PASS resume, next page, and final two rooms');
 backgroundHTML=originalFixture;
 // An unchanged room must not be re-analysed. Stop at the first saturation response.
 const beforeVision=vision.length;
 marks.delete(b);saturate=true;
 await el('#batch').click();
 await expect(el('#batch-note')).toContainText('知識庫已飽和',{timeout:50000});
 await expect(el('#batch-note')).toContainText('已掃描 2 / 3');
 expect(vision.length).toBe(beforeVision);
 await expect(el('#batch')).toHaveText('更新新對話',{timeout:8000});
 const delta=await frame().evaluate(async()=>{
  const cutoff='2026-01-01T00:00:00Z';
  const list=[{id:'old',time:'2025-12-31 23:00'},{id:'current',time:'2026-01-01 08:05'},{id:'next',time:'2026-01-01 08:07'}];
  return [(await freshRows(list,await mediaHash('current'),cutoff)).items.map(x=>x.id),(await freshRows(list,null,cutoff)).items.map(x=>x.id)];
 });
 expect(delta).toEqual([['next'],['current','next']]);
 console.log('PASS saturation stop, skipped unchanged room and incremental message boundary');
 await el('#expand').click();
 await el('[data-view=monitor]').click();
 await page.evaluate(()=>{
  const a=document.createElement('a');
  a.href=location.pathname.split('/chat/')[0]+'/chat/U'+'9'.repeat(32);
  a.textContent='待載入測試客戶';
  a.onclick=e=>{
   e.preventDefault();history.pushState({},'',a.href);
   document.querySelector('.chatroom').innerHTML='<div class="chat-body" data-id="new900" data-sender-role="customer"><div class="chat-item">新客戶測試對話</div></div>';
  };
  document.body.firstChild.append(a);
 });
 await frame().evaluate(()=>showVisible());
 await el('#rooms .room-card').filter({hasText:'待載入測試客戶'}).click();
 await expect(el('#timeline')).toContainText('新客戶測試對話',{timeout:8000});
 await page.evaluate(()=>{
  const c=document.createElement('canvas');c.width=140;c.height=100;
  const ctx=c.getContext('2d');ctx.fillStyle='#199965';ctx.fillRect(0,0,140,100);
  document.querySelector('.chatroom').insertAdjacentHTML('beforeend','<div class="chat-body" data-id="p100" data-sender-role="customer"><div class="chat-item"><img></div></div><div class="chat-body" data-id="p101" data-sender-role="agent"><div class="chat-item" style="width:140px;height:100px"></div></div>');
  document.querySelector('[data-id=p101] .chat-item').style.backgroundImage='url('+c.toDataURL()+')';
 });
 await expect(el('#timeline .retry-image')).toHaveCount(1,{timeout:10000});
 await expect(el('#timeline .attachment')).toHaveCount(1);
 await page.evaluate(()=>{
  const item=document.querySelector('[data-id=p100] img');
  item.src=URL.createObjectURL(new Blob([Uint8Array.from(atob(document.createElement('canvas').toDataURL().split(',')[1]),c=>c.charCodeAt(0))],{type:'image/png'}));
 });
 await expect(el('#timeline .attachment')).toHaveCount(2,{timeout:9000});
 await expect(el('#timeline .retry-image')).toHaveCount(0);
 console.log('PASS inline CSS background, missing and delayed blob image refresh');
 await page.evaluate(()=>{
  const room=document.querySelector('.chatroom');
  const add=(id,html)=>room.insertAdjacentHTML('beforeend','<div class="chat-body" data-id="'+id+'" data-sender-role="customer"><div class="chat-item" style="min-height:10px">'+html+'</div></div>');
  add('lazy101','');
  add('call101','<button>未接來電</button>');
  add('document101','<a download="試算表.xlsx">下載</a>');
  add('line101','請看<br><a href="https://example.test/secret">這裡</a><span hidden>隱藏內容</span><blockquote>引用舊對話</blockquote>');
  add('123456789012345672','已撤回的測試');
  add('123456789012345673','');
  add('123456789012345671','');
  add('emoji101','<img class="emoji" alt="😊">');
  add('link101','<a href="https://example.test/secret">https://example.test/visible</a>');
 });
 await expect(el('#timeline')).toContainText('https://example.test/visible',{timeout:9000});
 await expect(el('#rooms .picked p')).toContainText('media.nownews.com');
 await expect(el('#timeline')).toContainText('未接來電');
 await expect(el('#timeline')).toContainText('試算表.xlsx');
 await expect(el('#timeline')).toContainText('😊');
 await expect(el('#timeline')).toContainText('https://example.test/API-unique');
 await expect(el('#timeline')).toContainText('訊息已收回');
 await expect(el('#timeline img[alt="LINE 預覽"]')).toHaveCount(2);
 await el('#timeline img[alt="連結圖片"]').scrollIntoViewIfNeeded();
 await expect(el('#timeline img[alt="連結圖片"]')).toHaveJSProperty('naturalWidth',1);
 await el('#timeline img[alt="貼圖"]').last().scrollIntoViewIfNeeded();
 await expect(el('#timeline img[alt="貼圖"]').last()).toHaveJSProperty('naturalWidth',1);
 await expect(el('#timeline')).toContainText('測試原文 <b>測試</b>');
 await expect(el('#timeline .bubble b')).toHaveCount(0);
 await expect(el('#timeline')).toContainText('測試.docx');
 await expect(el('#timeline')).toContainText('語音 · 1:13');
 await expect(el('#timeline')).toContainText('影片 · 1:18');
 await expect(el('#timeline .bubble').filter({hasText:'API-unique'})).toHaveCount(1);
 await expect(el('#timeline')).not.toContainText('公司甲的來訊');
 const attached=el('#timeline .bubble').filter({hasText:'測試.docx'});
 const downloaded=page.waitForEvent('download',{timeout:5000});
 await attached.getByText('下載附件',{exact:true}).click();
 const savedFile=await downloaded;
 expect(savedFile.suggestedFilename()).toBe('測試.docx');
 expect(fs.readFileSync(await savedFile.path(),'utf8')).toBe('test-fixture');
 await expect(attached.locator('a[download]')).toHaveAttribute('download','測試.docx');
 for(const [name,control] of [['語音 · 1:13','載入語音'],['影片 · 1:18','載入影片']]){
  const media=el('#timeline .bubble').filter({hasText:name});
  await media.getByText(control,{exact:true}).click();
  await expect(media.locator('a[download]')).toHaveAttribute('href',/^blob:/);
  const player=media.locator('video,audio');
  await expect(player).toHaveCount(1);
  await player.evaluate(async p=>{p.muted=true;await p.play();});
  await expect.poll(()=>player.evaluate(p=>p.currentTime)).toBeGreaterThan(0);
  await player.evaluate(p=>p.pause());
 }
 expect(await el('#timeline').textContent()).toContain('請看\n這裡');
 expect(await el('#timeline').textContent()).not.toMatch(/〔非文字訊息〕|引用舊對話|隱藏內容|已撤回的測試|不應該出現的其他客戶|example.test\/secret/);
 await page.evaluate(()=>document.querySelector('[data-id=lazy101] .chat-item').textContent='稍後載入的內容');
 await expect(el('#timeline')).toContainText('稍後載入的內容',{timeout:8000});
 await expect(el('#timeline')).not.toContainText('LINE 尚未載入內容');
 expect(JSON.stringify([hints,saved,learned])).not.toMatch(/example.test|試算表.xlsx|API-unique/);
 if(process.env.TSP_PREVIEW){
  await el('#timeline video').scrollIntoViewIfNeeded();
  await page.screenshot({path:'reports/faithful216.png'});
 }
 const removedAfterSwitch=await frame().evaluate(()=>{
  const id=selected,msg=threads.get(id).messages.find(v=>v.id==='123456789012345672');
  resetLineView();
  return [displayText(msg,id),msg.display,msg.text,displayText({...msg,media:null,display:'其他對話',text:'其他對話'},'U'+'6'.repeat(32))];
 });
 expect(removedAfterSwitch).toEqual(['訊息已收回','','','其他對話']);
 await expect(el('#line-inbox,.line-inbox')).toHaveCount(0);
 console.log('PASS per-room LINE messages in CRM and chat, deduplication, files, audio, video, links, stickers, previews and unsends');
 await expect(el('#thread-name')).toHaveText('待載入測試客戶');
 await expect(el('#timeline')).not.toContainText('回覆 1');
 await el('#expand').click();
 // Resizing the LINE overlay crosses the iframe boundary via postMessage.
 await expect.poll(()=>frame().evaluate(()=>innerWidth)).toBe(390);
 console.log('PASS select unscanned customer in same page');
 await el('#expand').click();
 await expect.poll(()=>frame().evaluate(()=>innerWidth)).toBe(view.width);
 await expect(el('#daily')).toBeVisible();
 await expect(el('nav')).toBeVisible();
 await el('[data-view=crm]').click();
 await page.evaluate(()=>{history.pushState({},'',location.pathname.replace(/U9{32}$/,'U'+'8'.repeat(32)));});
 await expect.poll(()=>frame().evaluate(()=>room)).toBe('U'+'8'.repeat(32));
 const beforeCRM=automatic.length;
 await frame().evaluate(()=>{threads.clear();directory.clear();});
 await expect(el('#crm-list button')).toHaveCount(2);
 await expect(el('#crm-sync')).toBeVisible();
 await frame().evaluate(()=>{polling=true;setTimeout(()=>{polling=false;},1000);});
 await el('#crm-sync').click();
 await expect(el('#crm-progress')).toContainText('CRM 同步結束',{timeout:55000});
 expect(new Set(automatic.slice(beforeCRM).map(d=>d.room))).toEqual(new Set([a,third]));
 await el('#expand').click();
 await expect.poll(()=>syncMetrics.at(-1)?.state).toBe('completed');
 expect(syncMetrics.at(-1).checked).toBe(2);
 expect(syncMetrics[0].state).toBe('started');
 expect(syncMetrics.some(v=>v.mode==='history'&&v.state==='running')).toBe(true);
 expect(syncMetrics.at(-1).mode).toBe('crm');
 expect(syncMetrics.at(-1).oaProfiles).toBe(2);
 expect(syncMetrics.at(-1).oaNotes).toBe(2);
 expect(syncMetrics.at(-1).oaIncomplete).toBe(0);
 expect(JSON.stringify([...learned,...hints])).not.toContain('測試專用記事');
 expect(syncMetrics.at(-1).avatars).toBe(1);
 expect(syncMetrics.at(-1).images).toBe(1);
 expect(syncMetrics.at(-1).previews).toBe(1);
 expect(syncMetrics.at(-1).threads).toBe(2);
 expect(syncMetrics.at(-1).scanned).toBe(2);
 expect(syncMetrics.at(-1).groups).toBe(1);
 await expect.poll(()=>frame().evaluate(()=>[...threads.values()].filter(t=>t.messages.length).length)).toBeGreaterThanOrEqual(2);
 console.log('PASS CRM sync click while polling, all personal rooms, no groups');
 // Sign in at the LINE list root without selecting an individual customer.
 await page.evaluate(()=>{history.pushState({},'',location.pathname.split('/chat/')[0]+'/chat');document.body.append(document.createElement('div'));});
 await expect.poll(()=>frame().evaluate(()=>room)).toBe('');
 const previousRun=syncMetrics.at(-1).run;
 backgroundHTML=originalFixture.replace('});show(0);','});');
 await el('#sync-all').click();
 await expect.poll(()=>syncMetrics.at(-1)?.run).not.toBe(previousRun);
 await expect.poll(()=>syncMetrics.at(-1)?.state,{timeout:50000}).toBe('completed');
 expect(syncMetrics.at(-1).checked).toBe(2);
 expect(syncMetrics.at(-1).threads).toBe(3);
 await expect.poll(()=>ctx.pages().length).toBe(1);
 expect(page.url()).toBe(local+'/'+oa+'/chat');
 console.log('PASS start all rooms from list root without selecting a customer');
 {
 // A virtual list removes its mounted rows briefly while repositioning. Dispatching
 // unnecessary scrolls for each customer can keep a whole page unmounted.
 const churn=({oa,ids})=>{
  document.body.replaceChildren();
  const list=document.createElement('div'),chat=document.createElement('div');
  list.style.cssText='overflow-y:auto;height:170px;width:330px';
  chat.className='chatroom';document.body.append(list,chat);
  const pad=document.createElement('div');pad.style.height='530px';list.append(pad);
  const profile=document.createElement('aside');document.body.append(profile);
  const show=i=>{
   profile.dataset.userId=ids[i];profile.innerHTML='<span class="badge">代辦</span><p><span>負責人員</span> 未指派</p><h3>記事本 0/1000</h3>';
   history.pushState({},'','/'+oa+'/chat/'+ids[i]);
   chat.innerHTML='<div class="chat-body" data-id="r'+i+'" data-sender-role="customer"><div class="chat-item">詢問 '+i+'</div></div>';
  };
  function mount(){
   pad.replaceChildren();
   for(let i=0;i<ids.length;i++){
    const a=document.createElement('a');a.href='/'+oa+'/chat/'+ids[i];a.style.cssText='display:block;height:80px;width:230px';
    a.textContent='分頁測試 '+i;
    a.onclick=e=>{e.preventDefault();show(i);};pad.append(a);
   }
  }
  let pending;
  list.onscroll=()=>{pad.replaceChildren();clearTimeout(pending);pending=setTimeout(mount,920);};
  mount();show(0);
 };
 const churnIDs=['1','2','3','4','5','6'].map(x=>'U'+x.repeat(32));
 const priorRun=syncMetrics.at(-1)?.run;
 backgroundHTML='<body><script>('+churn.toString()+')('+JSON.stringify({oa,ids:churnIDs})+')</script></body>';
 await expect(el('#sync-all')).toBeEnabled();
 await frame().evaluate(()=>startSync(true));
 await expect.poll(()=>syncMetrics.at(-1)?.run).not.toBe(priorRun);
 await expect.poll(()=>syncMetrics.at(-1)?.state,{timeout:62000}).toMatch(/^(completed|partial|stopped)$/);
 const completed=syncMetrics.at(-1);
 expect(completed.found).toBe(6);
 expect(completed.state).toBe('completed');
 expect(completed.processed).toBe(6);
 expect(completed.errors).toBe(0);
 await expect.poll(()=>ctx.pages().length).toBe(1);
 console.log('PASS delayed virtual list remount and no lost CRM page');
 }
 backgroundHTML=originalFixture;
 // Interrupt pending history reads with synchronous and asynchronous invalidation.
 for(const kind of ['throw','reject']){
  await frame().evaluate(kind=>{
   const original=chrome.runtime.sendMessage.bind(chrome.runtime);
   chrome.runtime.sendMessage=(m,...args)=>{
    if(m.action!=='context')return original(m,...args);
    const error=new Error('Extension context invalidated.');
    if(kind==='throw')throw error;
    return Promise.reject(error);
   };
  },kind);
  // The next periodic context check runs even during history backfill.
  await expect.poll(()=>!!frame(),{timeout:6000}).toBe(false);
  await page.mouse.click(view.width-60,view.height-100);
  await expect.poll(()=>!!frame()).toBe(true);
  await expect(el('#kb-count')).toContainText('筆');
 }
 page.once('dialog',d=>d.accept());
 const refreshed=page.waitForEvent('framenavigated',{predicate:f=>f.url().endsWith('/panel.html'),timeout:6500});
 await el('#reload').click();
 await refreshed;
 await expect(el('#kb-count')).toContainText('筆');
 await expect(el('#kb-count')).toContainText('筆');
 const current=ctx.serviceWorkers()[0];
 expect(current).toBeTruthy();
 await current.evaluate(()=>{setTimeout(()=>chrome.runtime.reload(),100);});
 await expect.poll(()=>!!frame(),{timeout:8000}).toBe(false);
 await page.waitForTimeout(1300);
 expect(errors).toEqual([]);
 expect(ctx.pages().length).toBe(1);
 console.log('PASS invalidation during scan, extension reload, fresh panel');
 console.log('PASS background after close and one-click all-room scan, roster, original room, no duration-only QA, monitor search and bubbles');
 console.log('PASS floating launch, unchanged width, signature, masking, room switch, delayed response, expand, close, no outbound actions');
} finally{
 await ctx?.close();server.close();fs.rmSync(dir,{recursive:true,force:true});
}
