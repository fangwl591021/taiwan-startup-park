import {test,expect} from '@playwright/test';
import {database,seed} from '../../scripts/database.mjs';
import worker from '../../dist/worker.js';

for(const [width,height] of [[1536,960],[390,844]])test('P3 shared inbox '+width+' list, scoped conversation, note and no send',async({page})=>{
 const db=database();seed(db);const s=db.sqlite;
 const env={DB:db,APP_ENV:'local',DEMO_MODE:'on',LINE_SEND_ENABLED:'off',LINE_CHANNELS_JSON:JSON.stringify({la:{channelSecret:'fixture'}}),HTTP:()=>{throw Error('unexpected external request')}};
 s.exec(`INSERT INTO crm_v2_settings(operator_id,enabled) VALUES('op-a',1);
 INSERT INTO crm_audit_settings(operator_id,enabled) VALUES('op-a',1);
 INSERT INTO crm_inbox_settings(operator_id,enabled) VALUES('op-a',1);
 INSERT INTO line_connections(id,operator_id,provider_id,channel_id,destination,enabled) VALUES('la','op-a','provider','channel','dest',1);
 INSERT INTO staff_users VALUES('desk','op-a','接待測試','operator_sales',1);
 INSERT INTO crm_staff_role_grants VALUES('op-a','desk',1,'desk',NULL,'owner-a','2026-01-01');`);
 s.exec(`INSERT INTO crm_people(id,operator_id,name,source,created_at,updated_at) VALUES('clue','op-a','跟進測試客戶','line','2027-01-01','2027-01-01');
 INSERT INTO panel_links VALUES('op-a','test-room','clue','owner-a','2027-01-01');
 INSERT INTO crm_panel_uids VALUES('op-a','test-room','U49da51a4939ff030504d002cd688dd0b','Ubbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
 INSERT INTO crm_line_signals VALUES('op-a','clue','test-room','followup','客戶已傳附件','h','','2027-01-01');`);
 const raw=JSON.stringify({destination:'dest',events:[{type:'message',webhookEventId:'e1',timestamp:Date.now(),source:{type:'user',userId:'U'+'a'.repeat(32)},message:{type:'text',id:'12345678901234',text:'您好，請問台北借址登記的方案？'}}]});
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode('fixture'),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sign=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(raw))).toString('base64');
 assertResponse(await worker.fetch(new Request('http://127.0.0.1:8787/api/line/webhook/la',{method:'POST',headers:{'x-line-signature':sign},body:raw}),env));
 await page.route('**/api/**',async route=>{
  const request=route.request();
  const res=await worker.fetch(new Request(request.url(),{method:request.method(),headers:await request.allHeaders(),body:request.postData()}),env);
  await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
 });
 try{
  await page.setViewportSize({width,height});await page.goto('/');
  await page.getByLabel('示範身分').selectOption('owner-a');await page.getByRole('button',{name:'進入示範工作台'}).click();
  if(width<600)await page.locator('[data-action=menu]').first().click();
  await page.locator('[data-page="daily"]').click();
  const daily=page.locator('.service-daily');await expect(daily).toContainText('今天要跟進');
  await expect(daily.locator('summary').filter({hasText:'已接待客戶的新來訊'})).toBeVisible();
  const unplanned=daily.locator('article').filter({has:page.getByRole('heading',{name:'待安排跟進'})});
  const due=daily.locator('article').filter({has:page.getByRole('heading',{name:'今天要跟進'})});
  await expect(unplanned).toContainText('待安排跟進 · 1 位');await expect(unplanned).toContainText('客戶已傳附件');await expect(unplanned).toContainText('主責人');
  await unplanned.getByLabel('跟進日期').fill(new Date(Date.now()+8*3600000).toISOString().slice(0,10));
  await unplanned.getByRole('button',{name:'排定跟進'}).click();
  await expect(due).toContainText('跟進測試客戶');await expect(unplanned).not.toContainText('跟進測試客戶');
  await daily.getByRole('button',{name:/查看詢問/}).click();
  await expect(daily).toContainText('台北借址登記');
  await expect(daily.locator('details')).not.toHaveAttribute('open','');
  await daily.getByLabel('下一步行動').fill('確認借址方案');
  await daily.getByLabel('本次跟進紀錄').fill('已核對客戶問題');
  await daily.getByRole('button',{name:'儲存跟進'}).click();
  await expect(daily).toContainText('已儲存跟進紀錄');
  if(width<600)await page.locator('[data-action=menu]').first().click();
  await page.locator('[data-page="shared-inbox"]').click();
  const root=page.locator('.shared-inbox');await expect(root.locator('[data-room]')).toHaveCount(1);
  await root.locator('[data-room]').click();await expect(root.locator('[data-si-messages]')).toContainText('台北借址登記');
  await root.locator('[data-agent]').selectOption('owner-a');await root.locator('[data-reason]').fill('測試分派');
  await root.getByRole('button',{name:'派案',exact:true}).click();
  await expect(root.getByRole('button',{name:'接手',exact:true})).toBeVisible();
  await root.getByRole('button',{name:'接手',exact:true}).click();
  await expect(root.getByRole('button',{name:'確認送出'})).toBeDisabled();
  await root.getByLabel('內部備註').fill('虛構內部跟進');await root.getByRole('button',{name:'儲存備註'}).click();
  await expect(root.locator('.si-note').filter({hasText:'虛構內部跟進'})).toHaveCount(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(process.env.P3_CAPTURE==='1')await page.screenshot({path:'docs/crm-v2/p3-'+width+'.png',fullPage:true});
 }finally{await page.unrouteAll({behavior:'wait'});db.close();}
});
function assertResponse(res){expect(res.status).toBe(200);}
