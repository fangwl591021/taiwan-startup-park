import {test,expect} from '@playwright/test';
for(const width of [1360,375])test('employee sign in and logout '+width,async({page})=>{
 await page.setViewportSize({width,height:810});
 await page.route('**/api/bootstrap',r=>r.fulfill({json:{auth:'employee',demo:false}}));
 let count=0;
 await page.route('**/api/auth/employee',async r=>{
  if(!count++)return r.fulfill({status:401,json:{error:'員工帳號或密碼不正確，請重新輸入。'}});
  const res=await r.fetch({url:'http://127.0.0.1:8789/api/demo/login',method:'POST',data:{user_id:'owner-a'}});
  await r.fulfill({response:res});
 });
 await page.goto('http://127.0.0.1:8789/');
 await expect(page.getByRole('heading',{name:'員工登入'})).toBeVisible();
 await expect(page.locator('body')).not.toContainText('Cloudflare');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:'reports/login-'+width+'.png'});
 await page.getByLabel('員工帳號').fill('staff.example');
 await page.locator('input[name=password]').fill('fictional-passphrase-only');
 await page.getByRole('button',{name:'顯示密碼'}).click();
 await expect(page.locator('input[name=password]')).toHaveAttribute('type','text');
 await page.getByRole('button',{name:'登入工作台'}).click();
 await expect(page.locator('.form-error')).toContainText('帳號或密碼不正確');
 await page.getByRole('button',{name:'登入工作台'}).click();
 await expect(page.locator('h1').first()).toHaveText('總覽');
 if(width>760){await page.getByRole('button',{name:'登出',exact:true}).click();await expect(page.locator('#employee-login')).toBeVisible();}
});
