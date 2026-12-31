import {chromium,expect} from '@playwright/test';
import path from 'node:path';
const dir=path.resolve('extension'),site='https://taiwan-startup-park-staff.fangwl591021.workers.dev';
const ctx=await chromium.launchPersistentContext('',{headless:true,channel:'chromium',args:['--disable-extensions-except='+dir,'--load-extension='+dir]});
try{
 const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:6000});
 let user='demo',reply='測試內容';
 await ctx.route(site+'/**',r=>{
 const url=new URL(r.request().url());
 if(url.pathname==='/')return r.fulfill({contentType:'text/html',body:'<title>測試</title>'});
 const json=url.pathname==='/api/me'?{id:user,operator_id:'op',role:'operator_owner',name:'管理員',operator_name:'示範'}:url.pathname==='/api/conversations'?{items:[{id:'demo-1',business_name:'測試公司',owner_name:'測試人員'}]}:[{body:reply,direction:'in',created_at:new Date().toISOString()}];
 return r.fulfill({json});
 });
 const page=await ctx.newPage();await page.goto(site+'/');
 const panel=await ctx.newPage();await panel.setViewportSize({width:340,height:780});await panel.goto('chrome-extension://'+new URL(sw.url()).host+'/panel.html');
 panel.setDefaultTimeout(4500);
 await panel.locator('#threads button').click();
 await expect(panel.locator('#messages')).toContainText(reply);
 reply='已更新';await panel.locator('#connect').click();await expect(panel.locator('#messages')).toContainText(reply);
 const next=ctx.waitForEvent('page',{timeout:4000});await panel.locator('#reply').click();const target=await next;await target.waitForLoadState();await expect(target).toHaveURL(site+'/#chat=demo-1&cursor=');
 user='other';await panel.locator('#connect').click();await expect(panel.locator('#tools')).toBeHidden();await expect(panel.locator('#messages')).toBeEmpty();
 await panel.locator('#connect').click();await expect(panel.locator('#threads button')).toBeVisible();
 await page.evaluate(()=>document.dispatchEvent(new Event('tsp-session-end')));await expect(panel.locator('#tools')).toBeHidden();
 const demo=await ctx.newPage();await demo.goto('chrome-extension://'+new URL(sw.url()).host+'/chat-demo.html');
 await demo.locator('textarea').fill('模擬資料');await demo.locator('form button').click();
 await expect(demo.locator('#messages')).toContainText('模擬資料');
 await demo.locator('#reset').click();await expect(demo.locator('#messages')).not.toContainText('模擬資料');
 console.log('EXTENSION PASS');
}finally{await ctx.close()}