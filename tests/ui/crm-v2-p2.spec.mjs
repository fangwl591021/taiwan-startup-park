import {test,expect} from '@playwright/test';
import {database,seed} from '../../scripts/database.mjs';
import worker from '../../dist/worker.js';

// Run the compiled browser and API together, with a fresh in-memory database per test.
async function withWorkspace(page,user,run){
 const db=database();seed(db);
 const env={DB:db,DEMO_MODE:'on',APP_ENV:'local',LINE_SEND_ENABLED:'off',HTTP:()=>{throw Error('unexpected outbound');}};
 db.sqlite.exec(`INSERT INTO crm_audit_settings(operator_id,enabled) VALUES('op-a',1);
  INSERT INTO crm_v2_settings(operator_id,enabled) VALUES('op-a',1);
  INSERT INTO staff_users VALUES('desk','op-a','接待測試','operator_sales',1);
  INSERT INTO crm_staff_role_grants VALUES('op-a','desk',1,'desk',NULL,'owner-a','2026-01-01');
  INSERT INTO crm_people(id,operator_id,name,company_name,phone,source,created_at,updated_at)
   VALUES('new','op-a','林小姐','範例企業','0900000000','manual_crm','2026-01-01','2026-01-01');`);
 const errors=[];page.on('pageerror',err=>errors.push(err.message));
 await page.route('**/api/**',async route=>{
  const request=route.request();
  const res=await worker.fetch(new Request(request.url(),{method:request.method(),headers:await request.allHeaders(),body:request.postData()}),env);
  await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});
 });
 try{
  await page.goto('/');await page.getByLabel('示範身分').selectOption(user);
  await page.getByRole('button',{name:'進入示範工作台'}).click();
  await expect(page.locator('[data-page=governance]')).toHaveCount(1);
  await run(db.sqlite);
  expect(errors).toEqual([]);
 }finally{await page.unrouteAll({behavior:'wait'});db.close();}
}
const button=(p,name)=>p.getByRole('button',{name,exact:true});
async function fits(page,name){
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 if(process.env.P2_CAPTURE==='1')await page.screenshot({fullPage:name==='p2-mobile',path:'docs/crm-v2/'+name+'.png'});
}

for(const [device,width,height] of [['desktop',1536,960],['mobile',390,844]]){
 test('P2 '+device+' integrated center, audit self-access, status and filter',async({page})=>{
  await page.setViewportSize({width,height});
  await withWorkspace(page,'owner-a',async s=>{
   if(width<600)await page.locator('[data-action=menu]').first().click();
   await page.locator('[data-page=audit]').click();
   const root=page.locator('.audit-view');
   await expect(root.locator('[data-detail]').first()).toBeVisible();
   await fits(page,'p2-'+device);
   await button(page,'稽核狀態').click();
   await expect(root.locator('dialog')).toContainText('異常待補送');
   await button(page,'關閉').click();
   await root.locator('select[name=action]').selectOption('audit_access');
   await root.locator('input[name=actor]').fill('owner-a');
   await button(page,'查詢').click();
   await expect(root.locator('[data-detail]').first()).toBeVisible();
   await root.locator('[data-detail]').first().click();
   await expect(root.locator('dialog')).toContainText('請求 ID');
   await expect(root.locator('dialog')).not.toContainText('0900000000');
   await fits(page,'p2-detail-'+device);
   await page.keyboard.press('Escape');
   await expect(root.locator('dialog')).not.toBeVisible();
   expect(s.prepare("SELECT count(*) n FROM crm_audit_events WHERE action='audit_access' AND result='success'").get().n).toBeGreaterThanOrEqual(4);
  });
 });
}
test('P2 no center for ordinary staff',async({page})=>{
 await withWorkspace(page,'sales-a1',async()=>{await expect(page.locator('[data-page=audit]')).toHaveCount(0);});
});
