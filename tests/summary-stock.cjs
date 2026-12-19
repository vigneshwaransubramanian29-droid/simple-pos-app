const {chromium}=require('@playwright/test'); const path=require('path');
(async()=>{const b=await chromium.launch(); try{const ctx=await b.newContext({viewport:{width:1360,height:900}});await ctx.route('**/*',r=>{const u=new URL(r.request().url());const file=u.pathname.slice(1)||'index.html';return u.hostname==='local.test'&&['index.html','app.js','style.css'].includes(file)?r.fulfill({path:path.resolve(__dirname,'..',file)}):r.abort()});
const page=async()=>{let p=await ctx.newPage();p.setDefaultTimeout(4500);await p.goto('https://local.test/');return p}; const p=await page();
const state=async p=>p.evaluate(()=>({sales:JSON.parse(localStorage.pos_sales||'[]').length,stock:JSON.parse(localStorage.pos_items).find(x=>x.id==='1').stock}));
const assert=require('node:assert/strict');
await p.evaluate(()=>{const rows=JSON.parse(localStorage.pos_items);rows.find(x=>x.id==='1').stock=6;localStorage.pos_items=JSON.stringify(rows)});
await p.reload();const q=await page();
await q.click('#btnSummary');assert.match(await q.innerText('#summaryContent'),/All good/);await q.click('#closeSummary');
for (const left of [5,4]) {
  await p.click('.item-card[data-id="1"]');await p.click('#btnCheckout');await p.fill('#cashReceived','100');await p.click('#confirmPayment');await p.waitForSelector('#receiptContent');
  const actual=await state(p);assert.equal(actual.stock,left);
  await q.click('#btnSummary');await q.waitForSelector('#summaryContent');
  const text=await q.innerText('#summaryContent');
  console.log({actual,summary:text.split(/low stock/i).pop()});
  assert.match(text,new RegExp('Sales count\\s+'+actual.sales));
  assert.match(text.split(/low stock/i).pop(),new RegExp('Coffee\\s+'+left+' left'));
  await q.click('#closeSummary');await p.reload();
}
} finally {await b.close()}})();