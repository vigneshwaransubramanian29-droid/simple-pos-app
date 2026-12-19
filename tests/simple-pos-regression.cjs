#!/usr/bin/env node
'use strict';

// Standalone browser regression suite for Simple POS.
// Run with @playwright/test resolvable through NODE_PATH and a Chromium browser
// available through PLAYWRIGHT_BROWSERS_PATH. No local absolute paths are used.

const { chromium } = require('@playwright/test');
const path = require('node:path');
const assert = require('node:assert/strict');

const APP_ROOT = path.resolve(__dirname, '..');
const APP_URL = 'https://local.test/';
const APP_FILES = new Set(['index.html', 'app.js', 'style.css']);
const DEFAULT_TIMEOUT = 5000;

// Synthetic inventory; every test starts in a fresh browser context with these rows.
const ITEMS = [
  { id: 'nb', name: 'Notebook', price: 45, category: 'Stationery', stock: 5 },
  { id: 'last', name: 'Last Unit', price: 50, category: 'Test', stock: 1 },
  { id: 'two', name: 'Two Unit', price: 50, category: 'Test', stock: 2 },
  { id: 'fifty', name: 'Fifty', price: 10, category: 'Test', stock: 50 },
];

async function openContext(browser) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = url.pathname.slice(1) || 'index.html';
    if (url.protocol === 'https:' && url.hostname === 'local.test' && APP_FILES.has(file)) {
      return route.fulfill({ path: path.join(APP_ROOT, file) });
    }
    return route.abort();
  });
  await context.addInitScript(seed => {
    if (!localStorage.getItem('pos_items')) {
      localStorage.clear();
      localStorage.setItem('pos_items', JSON.stringify(seed));
    }
  }, ITEMS);
  return context;
}

async function openPage(context) {
  const page = await context.newPage();
  page.setDefaultTimeout(DEFAULT_TIMEOUT);
  await page.goto(APP_URL);
  await page.locator('.item-card').first().waitFor();
  return page;
}

async function hasReceipt(page) {
  const receipt = page.locator('#receiptContent');
  return (await receipt.isVisible()) && (await receipt.innerText()).trim().length > 0;
}

async function readState(page) {
  const data = await page.evaluate(() => {
    const items = JSON.parse(localStorage.getItem('pos_items') || '[]');
    const sales = JSON.parse(localStorage.getItem('pos_sales') || '[]');
    const receipt = document.querySelector('#receiptContent');
    return {
      items: Object.fromEntries(items.map(item => [item.id, item.stock])),
      sales,
      receiptText: receipt ? receipt.innerText.trim() : '',
      bodyText: document.body.innerText,
    };
  });
  data.receiptVisible = await hasReceipt(page);
  return data;
}

async function addItem(page, id, qty = 1) {
  for (let i = 0; i < qty; i += 1) {
    await page.click(`.item-card[data-id="${id}"]`);
  }
}

async function openNotebookPayment(page) {
  await addItem(page, 'nb');
  await page.fill('#discountInput', '3');
  await page.fill('#taxInput', '5');
  await page.click('#btnCheckout');
  await page.locator('#payDue').waitFor();
}

async function openPayment(page, id, { qty = 1, cash = 100 } = {}) {
  await addItem(page, id, qty);
  await page.click('#btnCheckout');
  await page.locator('#payDue').waitFor();
  await page.fill('#cashReceived', String(cash));
}

async function confirm(page, waitMs = 350) {
  await page.click('#confirmPayment');
  await page.waitForTimeout(waitMs);
}

async function confirmBoth(first, second) {
  await Promise.all([first.click('#confirmPayment'), second.click('#confirmPayment')]);
  await first.waitForTimeout(450);
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('exact ₹45.83 cash (₹45 notebook, 3% discount, 5% tax) completes and persists', async browser => {
  const context = await openContext(browser);
  try {
    const page = await openPage(context);
    await openNotebookPayment(page);

    assert.equal(await page.locator('#subtotal').innerText(), '₹45.00');
    assert.equal(await page.locator('#discountAmt').innerText(), '₹1.35');
    assert.equal(await page.locator('#taxAmt').innerText(), '₹2.18');
    assert.equal(await page.locator('#total').innerText(), '₹45.83');
    assert.equal(await page.locator('#payDue').innerText(), '₹45.83');

    await page.fill('#cashReceived', '45.83');
    assert.equal(await page.locator('#changeDue').innerText(), '₹0.00');
    await confirm(page);

    const state = await readState(page);
    assert.ok(
      !state.bodyText.includes('Cash received is less than the total due.'),
      'exact ₹45.83 cash was rejected as insufficient'
    );
    assert.equal(
      state.sales.length,
      1,
      `expected one persisted sale after paying the displayed ₹45.83; got ${state.sales.length}`
    );
    assert.equal(state.receiptVisible, true, 'receipt should be shown after exact payment');
    assert.ok(state.receiptText.includes('₹45.83'), 'receipt should show the ₹45.83 total');
    assert.match(state.receiptText, /Change\s*₹0\.00/, 'receipt should show ₹0.00 change');
    assert.equal(state.items.nb, 4, 'one notebook should be deducted from stock');
    assert.equal(Math.round(state.sales[0].total * 100), 4583, 'persisted total should be ₹45.83');
  } finally {
    await context.close();
  }
});

test('one paise short (₹45.82 against ₹45.83 due) is rejected without recording a sale', async browser => {
  const context = await openContext(browser);
  try {
    const page = await openPage(context);
    await openNotebookPayment(page);

    await page.fill('#cashReceived', '45.82');
    assert.equal(await page.locator('#changeDue').innerText(), '₹0.00');
    await confirm(page, 300);

    const state = await readState(page);
    assert.ok(
      state.bodyText.includes('Cash received is less than the total due.'),
      'underpayment by one paise should show the insufficient-cash message'
    );
    assert.equal(state.sales.length, 0, 'no sale should be recorded for a one-paise short payment');
    assert.equal(state.items.nb, 5, 'stock should be unchanged after a rejected payment');
    assert.equal(state.receiptVisible, false, 'no receipt should be shown for a rejected payment');
  } finally {
    await context.close();
  }
});

test('change is ₹54.17 on ₹100 cash for the ₹45.83 notebook sale', async browser => {
  const context = await openContext(browser);
  try {
    const page = await openPage(context);
    await openNotebookPayment(page);

    await page.fill('#cashReceived', '100');
    assert.equal(await page.locator('#changeDue').innerText(), '₹54.17');
    await confirm(page);

    const state = await readState(page);
    assert.equal(state.receiptVisible, true, 'receipt should be shown for a cash sale with change');
    assert.match(state.receiptText, /Total\s*₹45\.83/);
    assert.match(state.receiptText, /Change\s*₹54\.17/);
    assert.equal(state.sales.length, 1, 'one sale should be recorded');
    assert.equal(state.sales[0].cashReceived, 100);
    assert.equal(Math.round(state.sales[0].total * 100), 4583);
    assert.equal(Math.round(state.sales[0].change * 100), 5417);
    assert.equal(state.items.nb, 4, 'one notebook should be deducted from stock');
  } finally {
    await context.close();
  }
});

test('persisted sale survives reload with stock and history intact', async browser => {
  const context = await openContext(browser);
  try {
    const page = await openPage(context);
    await openNotebookPayment(page);
    await page.fill('#cashReceived', '100');
    await confirm(page);

    const beforeReload = await readState(page);
    assert.equal(beforeReload.sales.length, 1, 'sale should be recorded before reload');

    await page.reload();
    await page.locator('.item-card').first().waitFor();

    const afterReload = await readState(page);
    assert.equal(afterReload.sales.length, 1, 'sale should still exist after reload');
    assert.equal(Math.round(afterReload.sales[0].total * 100), 4583);
    assert.ok(afterReload.sales[0].lines.some(line => line.id === 'nb' && line.qty === 1));
    assert.equal(afterReload.items.nb, 4, 'sold stock should stay deducted after reload');
    assert.match(
      await page.locator('.item-card[data-id="nb"]').innerText(),
      /Only 4 left/,
      'item tile should show the persisted remaining stock'
    );

    await page.click('#btnHistory');
    await page.locator('#historyList').waitFor();
    const history = await page.locator('#historyList').innerText();
    assert.ok(history.includes('₹45.83'), 'sales history should show the persisted ₹45.83 sale');
    assert.ok(history.includes('Notebook'), 'sales history should list the sold notebook');
  } finally {
    await context.close();
  }
});

test('two tabs racing for the same last unit: only one receipt and one sale, stock reaches zero', async browser => {
  const context = await openContext(browser);
  try {
    const first = await openPage(context);
    const second = await openPage(context);

    assert.match(await first.locator('.item-card[data-id="last"]').innerText(), /Only 1 left/);
    assert.match(await second.locator('.item-card[data-id="last"]').innerText(), /Only 1 left/);

    await openPayment(first, 'last');
    await openPayment(second, 'last');
    await confirmBoth(first, second);

    const state = await readState(first);
    const receipts = Number(await hasReceipt(first)) + Number(await hasReceipt(second));
    assert.equal(state.sales.length, 1, `expected one persisted sale for the single unit; got ${state.sales.length}`);
    assert.equal(receipts, 1, `expected exactly one receipt for the single unit; got ${receipts}`);
    assert.equal(state.items.last, 0, 'last unit stock should be zero, not oversold');

    await Promise.all([first.reload(), second.reload()]);
    await Promise.all([
      first.locator('.item-card').first().waitFor(),
      second.locator('.item-card').first().waitFor(),
    ]);
    assert.match(await first.locator('.item-card[data-id="last"]').innerText(), /Out of stock/);
    assert.match(await second.locator('.item-card[data-id="last"]').innerText(), /Out of stock/);
    assert.equal(await first.locator('.item-card[data-id="last"]').isDisabled(), true);
    assert.equal(await second.locator('.item-card[data-id="last"]').isDisabled(), true);
  } finally {
    await context.close();
  }
});

test('two tabs selling one each from two units: two sales and stock reaches zero (no stale write)', async browser => {
  const context = await openContext(browser);
  try {
    const first = await openPage(context);
    const second = await openPage(context);

    await openPayment(first, 'two');
    await openPayment(second, 'two');
    await confirmBoth(first, second);

    const state = await readState(first);
    assert.equal(state.sales.length, 2, `expected two sales; got ${state.sales.length}`);
    assert.equal(state.receiptVisible, true);
    assert.equal(await hasReceipt(second), true);
    assert.equal(state.items.two, 0, 'two sales of one unit each should leave zero stock, not one');

    await first.reload();
    await first.locator('.item-card').first().waitFor();
    assert.match(await first.locator('.item-card[data-id="two"]').innerText(), /Out of stock/);
  } finally {
    await context.close();
  }
});

test('two tabs each trying to buy both of two units: only one sale is allowed for the two units', async browser => {
  const context = await openContext(browser);
  try {
    const first = await openPage(context);
    const second = await openPage(context);

    await openPayment(first, 'two', { qty: 2, cash: 200 });
    await openPayment(second, 'two', { qty: 2, cash: 200 });
    await confirmBoth(first, second);

    const state = await readState(first);
    const receipts = Number(await hasReceipt(first)) + Number(await hasReceipt(second));
    const soldUnits = state.sales.reduce(
      (total, sale) => total + sale.lines.reduce((lineTotal, line) => lineTotal + line.qty, 0),
      0
    );
    assert.equal(state.sales.length, 1, `expected one sale for two available units; got ${state.sales.length}`);
    assert.equal(soldUnits, 2, `expected two units sold in total; got ${soldUnits}`);
    assert.equal(receipts, 1, `expected one receipt; got ${receipts}`);
    assert.equal(state.items.two, 0, 'stock should be zero after the allowed sale');
  } finally {
    await context.close();
  }
});

test('no stale stock: two tabs selling one each from 50 units leave 48, not 49', async browser => {
  const context = await openContext(browser);
  try {
    const first = await openPage(context);
    const second = await openPage(context);

    await openPayment(first, 'fifty');
    await openPayment(second, 'fifty');
    await confirmBoth(first, second);

    const state = await readState(first);
    assert.equal(state.sales.length, 2, `expected two persisted sales; got ${state.sales.length}`);
    assert.equal(state.items.fifty, 48, 'two sales from 50 units should leave 48, not a stale 49');

    await Promise.all([first.reload(), second.reload()]);
    await Promise.all([
      first.locator('.item-card').first().waitFor(),
      second.locator('.item-card').first().waitFor(),
    ]);
    assert.match(await first.locator('.item-card[data-id="fifty"]').innerText(), /Stock 48/);
    assert.match(await second.locator('.item-card[data-id="fifty"]').innerText(), /Stock 48/);
  } finally {
    await context.close();
  }
});

(async () => {
  const browser = await chromium.launch();
  let failed = 0;
  try {
    for (const entry of tests) {
      try {
        await entry.fn(browser);
        console.log(`PASS ${entry.name}`);
      } catch (error) {
        failed += 1;
        console.log(`FAIL ${entry.name}`);
        console.log(
          String(error && error.message ? error.message : error)
            .split('\n')
            .map(line => `  ${line}`)
            .join('\n')
        );
      }
    }
  } finally {
    await browser.close();
  }
  console.log(`\n${tests.length - failed} passed, ${failed} failed, ${tests.length} total`);
  process.exitCode = failed ? 1 : 0;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
