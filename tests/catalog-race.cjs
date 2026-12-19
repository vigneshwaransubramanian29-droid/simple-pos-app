// Regression tests for Manage Items vs checkout / other tabs in Simple POS.
// Portable: app files resolve from this file's directory and Playwright is
// resolved from NODE_PATH, so no node_modules belongs in this repository.
//
// From the repository root:
//   NODE_PATH=<path to sibling cs-control/node_modules> node tests/catalog-race.cjs
// PLAYWRIGHT_BROWSERS_PATH should point at the installed Chromium cache.
// Everything runs in isolated Chromium contexts; no network or real data.

const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("@playwright/test");

const ROOT = path.resolve(__dirname, "..");
const APP_FILES = new Set(["index.html", "app.js", "style.css"]);
const ITEMS_KEY = "pos_items";
const SALES_KEY = "pos_sales";
const LAYOUT_KEY = "pos_catalog_layout";

let contexts = [];
let pageErrors = [];

async function openApp(browser) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  contexts.push(context);
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const file = url.pathname.slice(1) || "index.html";
    if (url.hostname === "local.test" && APP_FILES.has(file)) {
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
    try { await context.close(); } catch {}
  }
}

const readItems = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "[]"), ITEMS_KEY);
const readLayout = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "{}"), LAYOUT_KEY);
const itemById = async (page, id) => (await readItems(page)).find((i) => i.id === id);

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

const waitForStock = (page, id, stock) =>
  page.waitForFunction(
    ([key, itemId, expected]) => {
      const item = JSON.parse(localStorage.getItem(key) || "[]").find((i) => i.id === itemId);
      return Boolean(item) && item.stock === expected;
    },
    [ITEMS_KEY, id, stock]
  );

const waitForItemGone = (page, id) =>
  page.waitForFunction(
    ([key, itemId]) => !JSON.parse(localStorage.getItem(key) || "[]").some((i) => i.id === itemId),
    [ITEMS_KEY, id]
  );

const waitForToast = (page, text) =>
  page.waitForFunction(
    (needle) => [...document.querySelectorAll("#toasts .toast-error")].some((el) => el.textContent.includes(needle)),
    text
  );

async function submitEdit(page, fields) {
  for (const [selector, value] of Object.entries(fields)) await page.fill(selector, String(value));
  await page.click("#itemSubmitBtn");
}

async function deleteItem(page, id) {
  page.once("dialog", (dialog) => dialog.accept());
  await page.click(`#itemTableBody tr[data-id="${id}"] button[data-action="delete"]`);
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

test("price-only edit in a stale tab keeps the checkout stock decrement", async (browser) => {
  const env = await openApp(browser);
  const seller = await env.open();
  const editor = await env.open();

  await openManage(editor);
  await editItem(editor, "4");
  await editor.fill("#itemPrice", "47");

  await seller.click('.item-card[data-id="1"]');
  await seller.click("#btnCheckout");
  await seller.fill("#cashReceived", "100");
  await seller.click("#confirmPayment");
  await seller.waitForFunction((key) => JSON.parse(localStorage.getItem(key) || "[]").length === 1, SALES_KEY);

  assert.equal((await itemById(seller, "1")).stock, 49, "sale should decrement coffee");
  await editor.click("#itemSubmitBtn");
  await waitForFormReset(editor);
  await waitForPrice(editor, "4", 47);

  await seller.reload();
  await seller.waitForSelector(".item-card");
  const state = await seller.evaluate(
    ([itemsKey, salesKey]) => {
      const items = JSON.parse(localStorage.getItem(itemsKey) || "[]");
      return {
        sales: JSON.parse(localStorage.getItem(salesKey) || "[]").length,
        coffeeStock: items.find((i) => i.id === "1").stock,
        notebookPrice: items.find((i) => i.id === "4").price,
        notebookStock: items.find((i) => i.id === "4").stock,
      };
    },
    [ITEMS_KEY, SALES_KEY]
  );
  assert.deepEqual(state, { sales: 1, coffeeStock: 49, notebookPrice: 47, notebookStock: 30 });
});

test("price-only edit preserves other items' edits and same-item stock", async (browser) => {
  const env = await openApp(browser);
  const other = await env.open();
  const editor = await env.open();

  await openManage(editor);
  await editItem(editor, "4");
  await editor.fill("#itemPrice", "47");

  await openManage(other);
  await editItem(other, "4");
  await submitEdit(other, { "#itemStock": 20 });
  await waitForFormReset(other);
  await waitForStock(other, "4", 20);

  await editItem(other, "1");
  await submitEdit(other, { "#itemPrice": 65 });
  await waitForFormReset(other);
  await waitForPrice(other, "1", 65);

  await editor.click("#itemSubmitBtn");
  await waitForFormReset(editor);
  await waitForPrice(editor, "4", 47);

  const items = await readItems(editor);
  const notebook = items.find((i) => i.id === "4");
  const coffee = items.find((i) => i.id === "1");
  assert.equal(notebook.price, 47);
  assert.equal(notebook.stock, 20, "same-item stock edited elsewhere must survive a price-only edit");
  assert.equal(coffee.price, 65, "another item's edit must survive");
  assert.equal(coffee.stock, 50);
});

test("explicit conflicting stock change is rejected without applying other fields", async (browser) => {
  const env = await openApp(browser);
  const other = await env.open();
  const editor = await env.open();

  await openManage(editor);
  await editItem(editor, "4");
  await editor.fill("#itemPrice", "47");
  await editor.fill("#itemStock", "25");

  await openManage(other);
  await editItem(other, "4");
  await submitEdit(other, { "#itemStock": 20 });
  await waitForFormReset(other);
  await waitForStock(other, "4", 20);

  await editor.click("#itemSubmitBtn");
  await waitForToast(editor, "Stock for Notebook changed");

  const notebook = await itemById(editor, "4");
  assert.equal(notebook.stock, 20, "conflicting stock must not be overwritten");
  assert.equal(notebook.price, 45, "rejected edit must not partially apply price");
  assert.equal(await editor.inputValue("#itemId"), "4", "form stays in edit mode");
  assert.equal(await editor.inputValue("#itemStock"), "20", "form reloads the current stock");
  assert.equal(await editor.inputValue("#itemPrice"), "45", "form reloads the current price");
  assert.equal(await editor.textContent("#itemSubmitBtn"), "Update Item");
  assert.equal(await editor.locator("#itemTableBody tr[data-id='4']").textContent().then((t) => t.includes("20")), true);
});

test("explicit stock change succeeds when nobody else changed the stock", async (browser) => {
  const env = await openApp(browser);
  const editor = await env.open();
  await openManage(editor);
  await editItem(editor, "4");
  await submitEdit(editor, { "#itemPrice": 47, "#itemStock": 25 });
  await waitForFormReset(editor);
  await waitForStock(editor, "4", 25);
  const notebook = await itemById(editor, "4");
  assert.equal(notebook.price, 47);
  assert.equal(notebook.stock, 25);
});

test("explicit stock change after a concurrent sale is rejected", async (browser) => {
  const env = await openApp(browser);
  const seller = await env.open();
  const editor = await env.open();

  await openManage(editor);
  await editItem(editor, "4");
  await editor.fill("#itemStock", "25");

  await seller.click('.item-card[data-id="4"]');
  await seller.click("#btnCheckout");
  await seller.fill("#cashReceived", "100");
  await seller.click("#confirmPayment");
  await seller.waitForFunction((key) => JSON.parse(localStorage.getItem(key) || "[]").length === 1, SALES_KEY);
  await waitForStock(seller, "4", 29);

  await editor.click("#itemSubmitBtn");
  await waitForToast(editor, "Stock for Notebook changed");
  assert.equal((await itemById(editor, "4")).stock, 29, "sale decrement must survive rejected edit");
  assert.equal(await editor.inputValue("#itemStock"), "29");
});

test("adding from a stale tab keeps concurrent edits and new items", async (browser) => {
  const env = await openApp(browser);
  const other = await env.open();
  const adder = await env.open();

  await openManage(adder);
  await openManage(other);

  await editItem(other, "1");
  await submitEdit(other, { "#itemPrice": 65 });
  await waitForFormReset(other);
  await waitForPrice(other, "1", 65);

  await other.fill("#itemName", "Tea");
  await other.fill("#itemPrice", "15");
  await other.fill("#itemCategory", "Drinks");
  await other.fill("#itemStock", "7");
  await other.click("#itemSubmitBtn");
  await waitForFormReset(other);
  await other.waitForFunction(
    ([key]) => JSON.parse(localStorage.getItem(key) || "[]").some((i) => i.name === "Tea"),
    [ITEMS_KEY]
  );

  await adder.fill("#itemName", "Cookie");
  await adder.fill("#itemPrice", "30");
  await adder.fill("#itemCategory", "Bakery");
  await adder.fill("#itemStock", "12");
  await adder.click("#itemSubmitBtn");
  await waitForFormReset(adder);
  await adder.waitForFunction(
    ([key]) => JSON.parse(localStorage.getItem(key) || "[]").some((i) => i.name === "Cookie"),
    [ITEMS_KEY]
  );

  const items = await readItems(adder);
  assert.equal(items.length, 7);
  const tea = items.find((i) => i.name === "Tea");
  const cookie = items.find((i) => i.name === "Cookie");
  const coffee = items.find((i) => i.id === "1");
  assert.deepEqual({ price: tea.price, stock: tea.stock, category: tea.category }, { price: 15, stock: 7, category: "Drinks" });
  assert.deepEqual({ price: cookie.price, stock: cookie.stock, category: cookie.category }, { price: 30, stock: 12, category: "Bakery" });
  assert.equal(coffee.price, 65, "unrelated edit must survive an add from the stale tab");
  assert.equal(new Set(items.map((i) => i.id)).size, items.length, "ids must stay unique");
  assert.equal(await adder.locator("#itemTableBody tr").count(), 7);
});

test("delete from a stale tab preserves concurrent edits", async (browser) => {
  const env = await openApp(browser);
  const other = await env.open();
  const deleter = await env.open();

  await openManage(deleter);
  await openManage(other);
  await editItem(other, "1");
  await submitEdit(other, { "#itemPrice": 65 });
  await waitForFormReset(other);
  await waitForPrice(other, "1", 65);

  await deleteItem(deleter, "4");
  await waitForItemGone(deleter, "4");

  const items = await readItems(deleter);
  assert.equal(items.length, 4);
  assert.equal(items.some((i) => i.id === "4"), false);
  assert.deepEqual(
    (({ price, stock }) => ({ price, stock }))(items.find((i) => i.id === "1")),
    { price: 65, stock: 50 },
    "concurrent coffee edit must survive the delete"
  );
  assert.equal(await deleter.locator("#itemTableBody tr").count(), 4);
});

test("deleting an item already removed elsewhere reports an error", async (browser) => {
  const env = await openApp(browser);
  const other = await env.open();
  const deleter = await env.open();

  await openManage(deleter);
  await openManage(other);
  await deleteItem(other, "5");
  await waitForItemGone(other, "5");

  await deleteItem(deleter, "5");
  await waitForToast(deleter, "already deleted");

  const items = await readItems(deleter);
  assert.deepEqual(items.map((i) => i.id).sort(), ["1", "2", "3", "4"]);
  assert.equal(await deleter.locator('#itemTableBody tr[data-id="5"]').count(), 0);
});

test("reordering from a stale tab keeps edits and tile pins from the freshest state", async (browser) => {
  const env = await openApp(browser);
  const other = await env.open();
  const mover = await env.open();

  await openManage(mover);
  await openManage(other);
  await editItem(other, "1");
  await submitEdit(other, { "#itemPrice": 65 });
  await waitForFormReset(other);
  await waitForPrice(other, "1", 65);

  await other.click('#itemTableBody tr[data-id="1"] button[data-action="pin"]');
  await other.waitForFunction(
    ([key]) => JSON.parse(localStorage.getItem(key) || "{}")["1"]?.pinned === true,
    [LAYOUT_KEY]
  );

  await mover.click('#itemTableBody tr[data-id="5"] button[data-action="up"]');
  await mover.waitForFunction(
    ([key]) => JSON.stringify(JSON.parse(localStorage.getItem(key) || "[]").map((i) => i.id)) === JSON.stringify(["1", "2", "3", "5", "4"]),
    [ITEMS_KEY]
  );

  const items = await readItems(mover);
  const layout = await readLayout(mover);
  assert.equal(items.find((i) => i.id === "1").price, 65, "edit must survive reorder");
  assert.equal(items.find((i) => i.id === "1").stock, 50);
  assert.equal(layout["1"]?.pinned, true, "other tab's pin must survive reorder");
  items.forEach((item, index) => assert.equal(layout[item.id]?.order, index, `order for ${item.id}`));
  const rowIds = await mover.locator("#itemTableBody tr").evaluateAll((rows) => rows.map((r) => r.dataset.id));
  assert.deepEqual(rowIds, ["1", "2", "3", "5", "4"]);
});

test("Manage Items waits for the shared simple-pos-inventory Web Lock and reads fresh state", async (browser) => {
  const env = await openApp(browser);
  const holder = await env.open();
  const editor = await env.open();

  await openManage(editor);
  await editItem(editor, "4");
  await editor.fill("#itemPrice", "47");

  assert.equal(
    await holder.evaluate(() => Boolean(navigator.locks && typeof navigator.locks.request === "function")),
    true,
    "secure test origin must expose Web Locks"
  );

  // Simulate the checkout worker holding the shared inventory lock while it
  // commits a sale-like stock change.
  await holder.evaluate(() => {
    window.__catalogLockHeld = false;
    window.__releaseCatalogLock = null;
    navigator.locks.request("simple-pos-inventory", { mode: "exclusive" }, async () => {
      const items = JSON.parse(localStorage.getItem("pos_items"));
      items.find((i) => i.id === "1").stock = 40;
      localStorage.setItem("pos_items", JSON.stringify(items));
      window.__catalogLockHeld = true;
      await new Promise((resolve) => { window.__releaseCatalogLock = resolve; });
    });
  });
  await holder.waitForFunction(() => window.__catalogLockHeld);

  await editor.click("#itemSubmitBtn");
  await editor.waitForTimeout(250);
  assert.equal((await itemById(editor, "4")).price, 45, "edit must not be saved while the shared lock is held");
  assert.equal(await editor.isDisabled("#itemSubmitBtn"), true, "save button stays disabled while waiting");

  await holder.evaluate(() => window.__releaseCatalogLock());
  await waitForFormReset(editor);
  await waitForPrice(editor, "4", 47);

  const items = await readItems(editor);
  assert.equal(items.find((i) => i.id === "1").stock, 40, "stock committed under the lock must survive the edit");
  assert.equal(items.find((i) => i.id === "4").price, 47);
  assert.equal(items.find((i) => i.id === "4").stock, 30);
});

test("storage write failure shows an error, keeps the form, and allows retry", async (browser) => {
  const env = await openApp(browser);
  const editor = await env.open();
  await openManage(editor);
  await editItem(editor, "4");
  await editor.fill("#itemPrice", "47");

  await editor.evaluate((key) => {
    window.__origSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException("Quota exceeded", "QuotaExceededError");
      return window.__origSetItem.call(this, name, value);
    };
  }, ITEMS_KEY);

  await editor.click("#itemSubmitBtn");
  await waitForToast(editor, "Could not save the item");
  await editor.waitForFunction(() => !document.getElementById("itemSubmitBtn").disabled);

  assert.equal((await itemById(editor, "4")).price, 45, "failed write must leave storage untouched");
  assert.equal(await editor.inputValue("#itemId"), "4", "failed save must keep edit mode");
  assert.equal(await editor.inputValue("#itemPrice"), "47", "failed save must keep the typed value");
  assert.equal(await editor.textContent("#itemSubmitBtn"), "Update Item");

  await editor.evaluate(() => { Storage.prototype.setItem = window.__origSetItem; });
  await editor.click("#itemSubmitBtn");
  await waitForFormReset(editor);
  await waitForPrice(editor, "4", 47);
  assert.equal((await itemById(editor, "4")).price, 47, "retry after failure should succeed");
});

test("editing an item deleted in another tab is rejected instead of resurrecting stale data", async (browser) => {
  const env = await openApp(browser);
  const other = await env.open();
  const editor = await env.open();

  await openManage(editor);
  await editItem(editor, "4");
  await editor.fill("#itemPrice", "47");

  await openManage(other);
  await deleteItem(other, "4");
  await waitForItemGone(other, "4");

  await editor.click("#itemSubmitBtn");
  await waitForToast(editor, "no longer exists");

  const items = await readItems(editor);
  assert.equal(items.some((i) => i.id === "4"), false, "deleted item must not reappear");
  assert.equal(items.length, 4);
  assert.equal(await editor.inputValue("#itemId"), "", "form resets after the item is gone");
  assert.equal(await editor.textContent("#itemSubmitBtn"), "Add Item");
});

(async () => {
  const browser = await chromium.launch({ headless: true });
  let failed = 0;
  try {
    for (const { name, fn } of tests) {
      const started = Date.now();
      try {
        await fn(browser);
        assert.deepEqual(pageErrors.map((err) => err.message || String(err)), [], "uncaught page errors");
        console.log(`PASS ${name} (${Date.now() - started}ms)`);
      } catch (err) {
        failed += 1;
        console.error(`FAIL ${name}\n${err && err.stack ? err.stack : err}`);
      } finally {
        await closeApps();
        pageErrors = [];
      }
    }
  } finally {
    await browser.close();
  }
  if (failed) {
    console.error(`\n${failed} of ${tests.length} catalog race tests failed.`);
    process.exitCode = 1;
  } else {
    console.log(`\nAll ${tests.length} catalog race tests passed.`);
  }
})();
