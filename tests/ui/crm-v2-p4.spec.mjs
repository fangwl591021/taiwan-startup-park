import {test,expect} from '@playwright/test';
import {database,seed} from '../../scripts/database.mjs';
import worker from '../../dist/worker.js';
for(const [width,height] of [[1536,960],[390,844]])test('P4 contract and renewal workspace '+width,async({page})=>{
 const db=database();seed(db);db.sqlite.exec("INSERT INTO crm_v2_settings(operator_id,enabled) VALUES('op-a',1); INSERT INTO crm_audit_settings(operator_id,enabled) VALUES('op-a',1); INSERT INTO crm_renewal_settings(operator_id,enabled) VALUES('op-a',1)");
 const env={DB:db,APP_ENV:'local',DEMO_MODE:'on',LINE_SEND_ENABLED:'off',HTTP:()=>{throw Error('external request');}};
 await page.route('**/api/**',async route=>{
  const request=route.request(),res=await worker.fetch(new Request(request.url(),{method:request.method(),headers:await request.allHeaders(),body:request.postData()}),env);
  await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
 });
 try{
  await page.setViewportSize({width,height});await page.goto('/');await page.getByLabel('示範身分').selectOption('owner-a');await page.getByRole('button',{name:'進入示範工作台'}).click();
  if(width<600)await page.locator('[data-action=menu]').first().click();await page.locator('[data-page=renewal]').click();
  await expect(page.locator('.renew-list')).toContainText('簽署未確認');
  await page.locator('[data-contract]').first().click();await expect(page.locator('.renew-dialog')).toContainText('待配置私有文件儲存');
  await page.locator('[data-service]').fill('虛構年度續約');await page.getByRole('button',{name:'建立報價草稿'}).click();
  await expect(page.locator('.renew-dialog')).toContainText('虛構年度續約');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(process.env.P4_CAPTURE==='1')await page.screenshot({path:'docs/crm-v2/p4-'+width+'.png'});
  await page.getByRole('button',{name:'關閉',exact:true}).click();
 }finally{await page.unrouteAll({behavior:'wait'});db.close();}
});
