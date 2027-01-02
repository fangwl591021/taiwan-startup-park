import {test,expect} from '@playwright/test';
import {database,seed} from '../../scripts/database.mjs';
import worker from '../../dist/worker.js';
for(const [width,height] of [[1536,960],[390,844]])test('P6 management dashboard '+width,async({page})=>{
 const db=database();seed(db);db.sqlite.exec("INSERT INTO crm_v2_settings(operator_id,enabled) VALUES('op-a',1); INSERT INTO crm_audit_settings(operator_id,enabled) VALUES('op-a',1); INSERT INTO crm_insight_settings(operator_id,enabled) VALUES('op-a',1)");
 const env={DB:db,APP_ENV:'local',DEMO_MODE:'on',LINE_SEND_ENABLED:'off',HTTP:()=>{throw Error('outbound');}};
 await page.route('**/api/**',async route=>{
  const request=route.request(),res=await worker.fetch(new Request(request.url(),{method:request.method(),headers:await request.allHeaders(),body:request.postData()}),env);
  await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
 });
 try{
  await page.setViewportSize({width,height});await page.goto('/');await page.getByLabel('示範身分').selectOption('owner-a');await page.getByRole('button',{name:'進入示範工作台'}).click();
  if(width<600)await page.locator('[data-action=menu]').first().click();await page.locator('[data-page=management]').click();
  await expect(page.locator('[data-mg-data]')).toContainText('同批成交率');
  await page.locator('input[name=start]').fill('2026-10-01');await page.locator('input[name=end]').fill('2026-10-31');
  await page.locator('.mg-filters').getByRole('button',{name:'查詢'}).click();
  await expect(page.locator('.mg-card').filter({hasText:'同批成交率'})).toContainText('25.0%');
  await expect(page.locator('[data-mg-ai]')).toContainText('AI 分析尚未核准啟用');
  await page.locator('[data-drill=cases]').first().click();await expect(page.locator('[data-mg-drill]')).toContainText('o1');
  await page.getByRole('button',{name:'關閉',exact:true}).click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(process.env.P6_CAPTURE==='1')await page.screenshot({path:'docs/crm-v2/p6-'+width+'.png',fullPage:true});
 }finally{await page.unrouteAll({behavior:'wait'});db.close();}
});
