import {test,expect} from '@playwright/test';
test('owner records and reviews an output change before LINE setup',async({page})=>{
 await page.goto('http://127.0.0.1:8789/');
 await page.getByLabel('示範身分').selectOption('owner-a');
 await page.getByRole('button',{name:'進入示範工作台'}).click();
 await page.getByRole('button',{name:'半代理群組'}).click();
 await page.locator('[data-change=add] textarea').fill('測試報表增加到期日');
 await page.getByRole('button',{name:'新增調整需求'}).click();
 const card=page.locator('.change-board article').filter({hasText:'測試報表增加到期日'}).first();
 await card.locator('textarea').fill('日期格式 YYYY-MM-DD');
 await card.getByRole('button',{name:'儲存審核結果'}).click();
 await expect(card).toContainText('待開發');
 await card.locator('textarea').fill('示範 v2');
 await card.getByRole('button',{name:'標記已交付'}).click();
 await expect(card).toContainText('已交付');
 await expect(card).toContainText('日期格式 YYYY-MM-DD');
});