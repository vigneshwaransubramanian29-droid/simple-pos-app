// Cross-feature regression test: checkout, catalog edit and backup export share
// one inventory lock. A stale catalog tab (opened before a sale) edits a price
// while another tab sells, then exports a backup that must reflect both.
// Portable: app files resolve from this file's directory, Playwright resolves
// from NODE_PATH. Synthetic data only; no network.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("@playwright/test");

const ROOT = path.resolve(__dirname, "..");
const APP_FILES = new Set(["index.html", "app.js", "style.css"]);
const ITEMS_KEY = "pos_items";
const SALES_KEY = "pos_sales";

let contexts = [];
let pageErrors = [];

async function openApp(browser) {
  const context = await browser.newContext({
    viewport: { width: 1360, height: 900 },
    acceptDownloads: true,
  });
  contexts.push(context);
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const file = url.pathname.slice(1) || "index.html";
    if (url.protocol === "https:" && url.hostname === "local.test" && APP_FILES.has(file)) {
      return route.fulfill({ path: path.join(ROOT, file) });
    }
    return route.abort();
  });
  const open = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on("pageerror", (err) => pageErrors.push(err));
    await page.goto("https://local.test/");
    await page.waitForSelector(".item-card");
    return page;
  };
  return { context, open };
}

async function closeApps() {
  for (const context of contexts.splice(0)) {
    try {
      await context.close();
    } catch {}
  }
}

const readState = (page) =>
  page.evaluate(
    ([itemsKey, salesKey]) => {
      const items = JSON.parse(localStorage.getItem(itemsKey) || "[]");
      const sales = JSON.parse(localStorage.getItem(salesKey) || "[]");
      return {
        items,
        sales,
        coffeeStock: (items.find((i) => i.id === "1") || {}).stock,
        notebookPrice: (items.find((i) => i.id === "4") || {}).price,
      };
    },
    [ITEMS_KEY, SALES_KEY]
  );

async function openManage(page) {
  await page.click("#btnManage");
  await page.waitForFunction(() => !document.getElementById("manageModal").classList.contains("hidden"));
}

async function editItem(page, id) {
  await page.locator(`#itemTableBody tr[data-id="${id}"] button[data-action="edit"]`).click();
  await page.waitForFunction(() => document.getElementById("itemId").value !== "");
}

const waitForFormReset = (page) =>
  page.waitForFunction(() => {
    const id = document.getElementById("itemId");
    const btn = document.getElementById("itemSubmitBtn");
    return id && id.value === "" && btn && btn.textContent === "Add Item" && !btn.disabled;
  });

const waitForPrice = (page, id, price) =>
  page.waitForFunction(
    ([key, itemId, expected]) => {
      const item = JSON.parse(localStorage.getItem(key) || "[]").find((i) => i.id === itemId);
      return Boolean(item) && item.price === expected;
    },
    [ITEMS_KEY, id, price]
  );

async function sellCoffee(page) {
  await page.click('.item-card[data-id="1"]');
  await page.click("#btnCheckout");
  await page.fill("#cashReceived", "100");
  await page.click("#confirmPayment");
  await page.waitForSelector("#receiptContent");
  await page.waitForFunction(
    ([key]) => JSON.parse(localStorage.getItem(key) || "[]").length === 1,
    [SALES_KEY]
  );
}

async function exportBackup(page) {
  await page.click("#closeManage");
  await page.waitForFunction(() => document.getElementById("manageModal").classList.contains("hidden"));
  await page.click("#btnSettings");
  await page.waitForFunction(() => !document.getElementById("settingsModal").classList.contains("hidden"));
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#exportData")]);
  return JSON.parse(fs.readFileSync(await download.path(), "utf8"));
}

(async () => {
  const browser = await chromium.launch();
  let failed = 0;
  try {
    // Tab B is opened before the sale, so its in-memory catalog is stale.
    const env = await openApp(browser);
    const b = await env.open();
    const a = await env.open();

    await openManage(b);
    await editItem(b, "4");
    await b.fill("#itemPrice", "47");

    // Tab A sells one coffee while B holds a half-edited notebook form.
    await sellCoffee(a);
    const afterSale = await readState(a);
    assert.equal(afterSale.coffeeStock, 49, "sale should decrement coffee to 49");

    // B saves its price-only edit against the freshest state under the lock.
    await b.click("#itemSubmitBtn");
    await waitForFormReset(b);
    await waitForPrice(b, "4", 47);

    const afterEdit = await readState(b);
    assert.equal(afterEdit.notebookPrice, 47, "notebook price should be updated");
    assert.equal(afterEdit.coffeeStock, 49, "catalog edit must preserve the checkout stock decrement");
    assert.equal(afterEdit.sales.length, 1, "catalog edit must not drop the sale");

    // B exports a backup after editing; it must read the fresh snapshot.
    const backup = await exportBackup(b);
    const backupCoffee = backup.items.find((i) => i.id === "1");
    const backupNotebook = backup.items.find((i) => i.id === "4");
    assert.ok(backupCoffee, "backup should contain coffee");
    assert.equal(backupCoffee.stock, 49, "backup should show final coffee stock 49");
    assert.equal(backupNotebook.price, 47, "backup should show updated notebook price");
    assert.equal(backup.sales.length, 1, "backup should contain exactly one sale");
    assert.equal(backup.sales[0].lines[0].name, "Coffee");
    assert.equal(backup.sales[0].lines[0].qty, 1);

    assert.equal(pageErrors.length, 0, `unexpected page errors: ${pageErrors.map(String).join("; ")}`);
  } catch (err) {
    failed += 1;
    console.error(err);
  } finally {
    await closeApps();
    await browser.close();
  }
  if (failed) {
    console.error(`${failed} integration race test(s) failed`);
    process.exit(1);
  }
  console.log("integration-race: 1/1 passed");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
