import {test,expect} from '@playwright/test';
const base='http://127.0.0.1:8789';
for(const [key,width,height,id] of [['desktop',1440,980,'o1'],['mobile',390,844,'o2']]){
 test(key+' visitor collection, corrections and private review',async({page,browser})=>{
  const mobile=width<760,viewport={width,height};
  await page.setViewportSize(viewport);
  const shot=async name=>{
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await page.mouse.move(0,0);await page.locator('#toast').evaluate(el=>el.classList.remove('show'));
   await page.screenshot({path:'reports/'+key+'-'+name+'.png',fullPage:true,mask:[],animations:'disabled'});
  };
  const btn=(name,p=page)=>p.getByRole('button',{name,exact:true});
  async function go(name){if(mobile)await btn('開啟導覽').click();await btn(name).click();await expect(page.locator('h1')).toHaveText(name);}
  await page.goto(base);await page.getByLabel('示範身分').selectOption('owner-a');await btn('進入示範工作台').click();
  await expect(page.locator('.today-grid')).toBeVisible();await shot('dashboard');
  await page.locator('.priority.jade').click();
  await expect(page.locator('[data-filter="open"]')).toHaveClass(/selected/);
  await go('來客問卷與分析');await btn('＋ 新增問卷').click();
  await page.locator('[data-ix=intake][data-id='+id+']').click();
  let form=page.locator('#ix-create');
  if(mobile){
   await page.getByText('讓客戶自己填寫',{exact:true}).click();
   await btn('產生專用連結').click();
   const url=await page.locator('#ix-url').inputValue();await btn('關閉').click();
   const guest=await browser.newPage({viewport});
   await guest.goto(url);await expect(guest.locator('form')).toBeVisible();
   await guest.screenshot({path:'reports/mobile-survey.png',fullPage:true});form=guest.locator('form');
  }
  for(const [name,value] of Object.entries({industry:'設計',region:'台中市',desired:'西屯區',purpose:'新設公司'}))await form.locator('[name='+name+']').fill(value);
  await form.locator('[name=channel]').selectOption('社群');await form.locator('[name=timing]').selectOption('一週內');
  await form.locator('[type=submit]').click();
  if(mobile){
   const guest=form.page();await expect(guest.getByText('已收到您的問卷')).toBeVisible();await guest.close();
   await page.reload();await go('來客問卷與分析');
  }
  await page.locator('[data-ix=visit]').first().click();
  await page.locator('#ix-edit select[name=channel]').selectOption('轉介');
  await page.getByLabel('修改說明').fill('來客補充來源');await page.getByLabel('已聯繫',{exact:true}).check();await btn('儲存跟進').click();
  await expect(page.locator('#modal')).not.toBeVisible();await expect(page.locator('.ix-channel').first()).toBeVisible();await shot('visitors');
  await go('防弊核查');await btn('檢查案件與訊息').click();
  await expect(page.getByText('詢問來源從「社群」改為「轉介」',{exact:true}).first()).toBeVisible();
  await shot('review');await page.getByText('詢問來源從「社群」改為「轉介」',{exact:true}).first().click();
  await expect(page.locator('#modal')).toContainText('來客補充來源');
  await page.locator('#ix-review select').selectOption('false_positive');
  await page.getByLabel('處理說明與依據').fill('已核對客戶記錄');await btn('儲存核查').click();
  await expect(page.locator('#modal')).not.toBeVisible();
  await page.locator('[data-ix=state][data-value=false_positive]').click();
  await page.locator('[data-ix=flag]').first().click();await expect(page.locator('#modal')).toContainText('已核對客戶記錄');
 });
}
