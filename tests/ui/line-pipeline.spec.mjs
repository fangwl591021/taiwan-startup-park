import {test,expect} from '@playwright/test';
import {database,seed} from '../../scripts/database.mjs';
import worker from '../../dist/worker.js';

test('LINE customer history shows unregistered cases and opens customer detail',async({page})=>{
 const db=database();seed(db);
 const op='tsp-primary-operator',owner='tsp-primary-owner';
 db.sqlite.prepare('INSERT INTO operators VALUES(?,?)').run(op,'台灣創業園測試');
 db.sqlite.prepare('INSERT INTO staff_users VALUES(?,?,?,?,1)').run(owner,op,'測試管理員','operator_owner');
 db.sqlite.prepare("INSERT INTO crm_people(id,operator_id,name,source,created_at,updated_at) VALUES('lead-one',?,'測試來客','line_panel','2026-12-01','2026-12-01')").run(op);
 db.sqlite.prepare("INSERT INTO panel_links VALUES(?,'room-one','lead-one',?,'2026-12-01')").run(op,owner);
 db.sqlite.prepare("INSERT INTO crm_panel_uids VALUES(?,'room-one',?,?)").run(op,'U49da51a4939ff030504d002cd688dd0b','U'+'1'.repeat(32));
 db.sqlite.prepare("INSERT INTO crm_line_signals VALUES(?,'lead-one','room-one','followup','待核對成交','hash','2026-12-01','2026-12-01')").run(op);
 db.sqlite.prepare('INSERT INTO crm_v2_settings(operator_id,enabled) VALUES(?,1)').run(op);
 const env={DB:db,APP_ENV:'local',DEMO_MODE:'on',LINE_SEND_ENABLED:'off',HTTP:()=>{throw Error('unexpected outbound');}};
 await page.route('**/api/**',async route=>{const req=route.request(),res=await worker.fetch(new Request(req.url(),{method:req.method(),headers:await req.allHeaders(),body:req.postData()}),env);await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:await res.text()});});
 try{
  await page.setViewportSize({width:1440,height:900});await page.goto('/');await page.getByLabel('示範身分').selectOption(owner);await page.getByRole('button',{name:'進入示範工作台'}).click();
  await page.getByRole('button',{name:'成交追蹤',exact:true}).click();
  await expect(page.getByRole('heading',{name:'LINE 客戶成交歷程'})).toBeVisible();
  await expect(page.locator('[data-line-stage=verify]')).toContainText('1');
  await page.locator('[data-line-stage=verify]').click();
  await page.locator('[data-line-person=lead-one]').click();
  await expect(page.getByRole('dialog')).toContainText('待核對成交');
  await page.locator('[data-line-create=lead-one]').click();
  await page.getByLabel('企業名稱',{exact:true}).fill('測試公司');
  await page.getByRole('button',{name:'建立案件並沿用會員'}).click();
  await expect(page.locator('#edit-form')).toBeVisible();
  expect(db.sqlite.prepare('SELECT count(*) n FROM opportunities WHERE operator_id=?').get(op).n).toBe(1);
  await page.getByRole('button',{name:'關閉',exact:true}).click();
  await page.locator('[data-line-stage=case]').click();
  await expect(page.locator('[data-line-person=lead-one]')).toContainText('接觸');
 }finally{await page.unrouteAll({behavior:'wait'});db.close();}
});
