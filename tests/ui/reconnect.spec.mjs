import {test,expect} from '@playwright/test';
const base='http://127.0.0.1:8789';
const conversations='**/api/conversations?*';
const button=(page,name)=>page.getByRole('button',{name,exact:true});
async function login(page){
 await page.goto(base);
 await page.getByLabel('示範身分').selectOption('owner-a');
 await button(page,'進入示範工作台').click();
 await expect(button(page,'工作聊天室')).toBeVisible();
}
test('Access redirect locks old view and top-level reload restores the workbench',async({page})=>{
 await login(page);
 await page.route(conversations,r=>r.fulfill({status:302,headers:{location:'/login-mock'}}),{times:1});
 await button(page,'工作聊天室').click();
 await expect(button(page,'重新登入工作台')).toBeVisible();
 await expect(page.locator('.sidebar')).toHaveCount(0);
 await button(page,'重新登入工作台').click();
 await expect(button(page,'防弊核查')).toBeVisible();
 await button(page,'工作聊天室').click();
 await expect(page.locator('#chat-detail h2')).toBeVisible();
});
test('read retries once then offers recovery without replaying submissions',async({page})=>{
 await login(page);
 let calls=0;
 await page.route(conversations,r=>++calls<=2?r.abort('failed'):r.continue());
 await button(page,'工作聊天室').click();
 await expect(button(page,'重試載入')).toBeVisible();
 expect(calls).toBe(2);
 await button(page,'重試載入').click();
 await expect(page.locator('#chat-detail h2')).toBeVisible();
 let writes=0;
 await page.route('**/api/logout',r=>{writes++;return r.abort('failed');});
 await button(page,'登出').click();
 await expect(page.locator('#toast')).toContainText('避免重複送出');
 expect(writes).toBe(1);
});
test('permissions stay distinct from session expiry across menus',async({page})=>{
 await login(page);
 await page.route('**/api/tenants?*',r=>r.fulfill({status:403,json:{error:'沒有權限'}}));
 await button(page,'租戶管理').click();
 await expect(page.locator('#content')).toContainText('沒有權限');
 await page.route('**/api/visitors*',r=>r.fulfill({status:401,json:{error:'登入失效'}}));
 await button(page,'來客問卷與分析').click();
 await expect(button(page,'重新登入工作台')).toBeVisible();
});
test('a late failed read cannot replace a newer page',async({page})=>{
 await login(page);
 let finish;
 const hold=new Promise(resolve=>{finish=resolve;});
 await page.route(conversations,async r=>{await hold;await r.fulfill({status:500,json:{error:'晚到的錯誤'}});});
 const request=page.waitForRequest(conversations);
 await button(page,'工作聊天室').click();
 await request;
 await button(page,'租戶管理').click();
 await expect(page.locator('#content')).toContainText('租戶');
 const response=page.waitForResponse(conversations);
 finish();await (await response).finished();
 await expect(page.locator('#content')).toContainText('租戶');
});
test('mobile transient disconnection recovers without interaction',async({page})=>{
 await login(page);
 await page.setViewportSize({width:390,height:844});
 let calls=0;
 await page.route(conversations,r=>++calls===1?r.abort('failed'):r.continue());
 await button(page,'開啟導覽').click();
 await button(page,'工作聊天室').click();
 await expect(page.locator('#chat-detail h2')).toBeVisible();
 expect(calls).toBe(2);
});
