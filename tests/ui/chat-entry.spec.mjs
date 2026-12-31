import {test,expect} from '@playwright/test';
test('extension opens the matching work conversation and case form',async({page})=>{
 const base='http://127.0.0.1:8789/';
 await page.goto(base);
 await page.getByLabel('示範身分').selectOption('owner-a');
 await page.getByRole('button',{name:'進入示範工作台'}).click();
 await page.getByRole('button',{name:'工作聊天室',exact:true}).click();
 const target=page.locator('[data-chat]').last();
 await expect(target).toBeVisible();
 const id=await target.getAttribute('data-chat');
 await page.goto(base+'#chat='+id+'&cursor=');
 await page.reload();
 await expect(page.locator('[data-chat].selected')).toHaveAttribute('data-chat',id);
 await expect(page.locator('#chat-detail h2')).toBeVisible();
 await page.goto(base+'#chat-new');await page.reload();
 await expect(page.locator('dialog[open], [role=dialog]').first()).toBeVisible();
});