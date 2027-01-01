import {test,expect} from '@playwright/test';
import {database,seed} from '../../scripts/database.mjs';
import worker from '../../dist/worker.js';
for(const [width,height] of [[1536,960],[390,844]])test('P5 security center '+width,async({page})=>{
 const db=database();seed(db);db.sqlite.exec("INSERT INTO crm_v2_settings(operator_id,enabled) VALUES('op-a',1); INSERT INTO crm_audit_settings(operator_id,enabled) VALUES('op-a',1); INSERT INTO crm_security_rules(operator_id,enabled,export_enabled) VALUES('op-a',1,1)");
 const env={DB:db,APP_ENV:'local',DEMO_MODE:'on',LINE_SEND_ENABLED:'off',HTTP:()=>{throw Error('outbound');}};
 await page.route('**/api/**',async route=>{
  const request=route.request(),res=await worker.fetch(new Request(request.url(),{method:request.method(),headers:await request.allHeaders(),body:request.postData()}),env);
  await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
 });
 try{
  await page.setViewportSize({width,height});await page.goto('/');await page.getByLabel('示範身分').selectOption('owner-a');await page.getByRole('button',{name:'進入示範工作台'}).click();
  if(width<600)await page.locator('[data-action=menu]').first().click();await page.locator('[data-page=security]').click();
  await expect(page.locator('[data-alerts]')).toContainText('目前沒有待核查候選');
  await page.locator('[data-customers]').fill('crm-contact-contact-b1');await page.locator('[data-purpose]').fill('虛構用途');
  await page.getByRole('button',{name:'提出申請'}).click();await expect(page.locator('[data-exports]')).toContainText('虛構用途');
  await expect(page.locator('[data-exports] button[data-sec=approve]')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(process.env.P5_CAPTURE==='1')await page.screenshot({path:'docs/crm-v2/p5-'+width+'.png',fullPage:true});
 }finally{await page.unrouteAll({behavior:'wait'});db.close();}
});
