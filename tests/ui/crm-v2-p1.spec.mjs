import {test,expect} from '@playwright/test';
import {database,seed} from '../../scripts/database.mjs';
import worker from '../../dist/worker.js';

// Run the compiled browser and API together, with a fresh in-memory database per test.
async function withWorkspace(page,user,run){
 const db=database();seed(db);
 const env={DB:db,DEMO_MODE:'on',APP_ENV:'local',LINE_SEND_ENABLED:'off',HTTP:()=>{throw Error('unexpected outbound');}};
 db.sqlite.exec(`INSERT INTO crm_v2_settings(operator_id,enabled) VALUES('op-a',1);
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
  if(user!=='desk')await page.locator('[data-page=governance]').click();
  await expect(page.locator('.gov article').first()).toBeVisible();
  await run(db.sqlite);
  expect(errors).toEqual([]);
 }finally{await page.unrouteAll({behavior:'wait'});db.close();}
}
const button=(p,name)=>p.getByRole('button',{name,exact:true});
async function fits(page,name){
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 if(process.env.P1_CAPTURE==='1')await page.screenshot({fullPage:name==='p1-mobile',path:'docs/crm-v2/'+name+'.png'});
}
test('P1 desktop manages teams and retains masked contacts until audited reveal',async({page})=>{
 await page.setViewportSize({width:1360,height:860});
 await withWorkspace(page,'owner-a',async s=>{
  await button(page,'團隊與職務').click();
  await page.getByLabel('新增團隊').fill('台北業務組');
  await button(page,'建立團隊').click();
  const row=page.locator('.gov article').filter({hasText:'陳安'});
  const team=row.locator('[name=team_id]');
  await expect(team).toContainText('台北業務組');
  await team.selectOption({label:'台北業務組'});
  await row.locator('[name=job]').selectOption('lead');
  await button(row,'儲存職務').click();
  await expect.poll(()=>s.prepare("SELECT job FROM crm_current_jobs WHERE user_id='sales-a1'").get()?.job).toBe('lead');
  await expect(row.locator('[name=job]')).toHaveValue('lead');
  await fits(page,'p1-desktop');
  await button(page,'新客待派').click();
  const contact=page.locator('.gov article').filter({hasText:'範例企業'});
  await expect(contact).not.toContainText('0900000000');
  await contact.getByText('聯絡資料',{exact:true}).click();
  await contact.getByRole('textbox',{name:'原因或用途'}).fill('驗證接待需求');
  await button(contact,'限時查閱').click();
  await expect(contact.locator('output')).toContainText('0900000000');
  await contact.getByText('聯絡資料',{exact:true}).click();
  await expect(contact.locator('output')).toBeEmpty();
 });
});
test('P1 mobile reception, masked pool, intake and direct assignment',async({page})=>{
 await page.setViewportSize({width:375,height:812});
 await withWorkspace(page,'desk',async s=>{
  await expect(page.locator('.gov')).not.toContainText('林小姐');
  await expect(page.locator('.gov')).not.toContainText('0900000000');
  await expect(page.locator('[data-page=staff]')).toHaveCount(0);
  await page.getByText('＋ 接待新客',{exact:true}).click();
  await page.getByLabel('稱呼').fill('測試新客');
  await button(page,'加入待派').click();
  await expect(page.locator('.gov article')).toHaveCount(2);
  const row=page.locator('.gov article').filter({hasText:'測＊＊'});
  await row.locator('summary').click();
  await row.getByLabel('新負責人').selectOption('sales-a1');
  await row.getByLabel('原因或用途').fill('接洽借址登記');
  await fits(page,'p1-mobile');
  await button(row,'指派').click();
  await expect(page.locator('.gov article')).toHaveCount(1);
  expect(s.prepare("SELECT assigned_id FROM crm_people WHERE name='測試新客'").get().assigned_id).toBe('sales-a1');
 });
});

test('P1 operator owner approves handoff, history shows old and new owners',async({page})=>{
 await page.setViewportSize({width:1360,height:860});
 await withWorkspace(page,'owner-a',async s=>{
  s.exec(`UPDATE crm_people SET assigned_id='sales-a1' WHERE id='new';
   INSERT INTO crm_assignment_requests(operator_id,id,person_id,previous_id,owner_id,reason,requested_by,requested_at,resource_version)
   VALUES('op-a','pending','new','sales-a1','sales-a2','接續處理','sales-a1','2026-01-02',1);`);
  await button(page,'交接審核').click();
  const row=page.locator('.gov article').filter({hasText:'接續處理'});
  await row.locator('[name=decision]').selectOption('approved');
  await row.getByLabel('原因或用途').fill('已確認交接');
  await button(row,'確認決定').click();
  await expect(page.locator('.gov-list')).toContainText('目前沒有符合條件的資料');
  await button(page,'客戶').click();
  const customer=page.locator('.gov article').filter({hasText:'範例企業'});
  await customer.getByText('歸屬歷程').click();
  await expect(customer.locator('li')).toContainText('陳安 → 業務 S2 · 李晴');
  expect(s.prepare("SELECT status FROM crm_assignment_requests WHERE id='pending'").get().status).toBe('approved');
 });
});
