// Regression tests for cross-tab backup export in Simple POS.
// Portable: app files resolve from this file's directory and Playwright is
// resolved from NODE_PATH, so no node_modules belongs in this repository.
//
// From the repository root:
//   NODE_PATH=<path to sibling cs-control/node_modules> node tests/backup-race.cjs
// PLAYWRIGHT_BROWSERS_PATH should point at the installed Chromium cache.
// Everything runs in isolated Chromium contexts with synthetic data; no network.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("@playwright/test");

const ROOT = path.resolve(__dirname, "..");
const APP_FILES = new Set(["index.html", "app.js", "style.css"]);
const SEED_ITEMS = [
  { id: "1", name: "Coffee", price: 60, category: "Beverages", stock: 50 },
  { id: "2", name: "Tea", price: 30, category: "Beverages", stock: 20 },
];

let contexts = [];
let pageErrors = [];

async function openApp(browser, { initialSettings = null, initialSales = null } = {}) {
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
  await context.addInitScript(
    ({ items, settings, sales }) => {
      if (!localStorage.getItem("__backup_test_seeded")) {
        localStorage.clear();
        localStorage.setItem("__backup_test_seeded", "1");
        localStorage.setItem("pos_items", JSON.stringify(items));
        if (settings !== null) localStorage.setItem("pos_settings", JSON.stringify(settings));
        if (sales !== null) localStorage.setItem("pos_sales", JSON.stringify(sales));
      }
    },
    { items: SEED_ITEMS, settings: initialSettings, sales: initialSales }
  );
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

async function openSettings(page) {
  await page.click("#btnSettings");
  await page.waitForFunction(() => !document.getElementById("settingsModal").classList.contains("hidden"));
}

async function sellCoffee(page) {
  await page.click('.item-card[data-id="1"]');
  await page.click("#btnCheckout");
  await page.fill("#cashReceived", "100");
  await page.click("#confirmPayment");
  await page.waitForSelector("#receiptContent");
}

async function exportBackup(page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#exportData")]);
  return JSON.parse(fs.readFileSync(await download.path(), "utf8"));
}

function persistedState(page) {
  return page.evaluate(() => {
    const items = JSON.parse(localStorage.getItem("pos_items") || "[]");
    const sales = JSON.parse(localStorage.getItem("pos_sales") || "[]");
    const rawSettings = localStorage.getItem("pos_settings");
    return {
      items,
      sales,
      settings: rawSettings ? JSON.parse(rawSettings) : null,
    };
  });
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test("stale Settings tab exports the sale and stock persisted by another tab", async (browser) => {
  const { open } = await openApp(browser);
  const a = await open();
  const b = await open();
  await openSettings(b);

  await sellCoffee(a);
  const actual = await persistedState(a);
  assert.equal(actual.sales.length, 1);
  assert.equal(actual.items.find((i) => i.id === "1").stock, 49);

  const backup = await exportBackup(b);
  assert.equal(backup.sales.length, actual.sales.length, "export should include the new sale");
  assert.equal(backup.items.find((i) => i.id === "1").stock, 49, "export stock should match persisted stock");
  assert.deepEqual(backup.items, actual.items);
  assert.deepEqual(backup.sales, actual.sales);
});

test("export reads fresh settings saved by another tab", async (browser) => {
  const { open } = await openApp(browser);
  const a = await open();
  const b = await open();
  await openSettings(b);

  await openSettings(a);
  await a.fill("#setStoreName", "Fresh Store");
  await a.fill("#setTax", "12");
  await a.click("#saveSettings");
  await a.waitForFunction(() => document.getElementById("settingsModal").classList.contains("hidden"));

  const actual = await persistedState(a);
  const backup = await exportBackup(b);
  assert.equal(backup.settings.storeName, "Fresh Store");
  assert.equal(backup.settings.defaultTax, 12);
  assert.deepEqual(backup.settings, actual.settings);
  assert.deepEqual(Object.keys(backup).sort(), ["exportedAt", "items", "sales", "settings"]);
  assert.ok(!Number.isNaN(Date.parse(backup.exportedAt)), "exportedAt should be an ISO timestamp");
});

test("export waits for the simple-pos-inventory lock before reading", async (browser) => {
  const { open } = await openApp(browser);
  const a = await open();
  const b = await open();
  await openSettings(b);

  await a.evaluate(() => {
    window.__lockAcquired = new Promise((resolve) => {
      navigator.locks.request("simple-pos-inventory", { mode: "exclusive" }, async () => {
        resolve();
        await new Promise((r) => setTimeout(r, 300));
        localStorage.setItem(
          "pos_settings",
          JSON.stringify({
            storeName: "Written Under Lock",
            currency: "₹",
            defaultTax: 5,
            receiptFooter: "Thank you, visit again!",
          })
        );
      });
    });
  });
  await a.evaluate(() => window.__lockAcquired);

  const backup = await exportBackup(b);
  assert.equal(backup.settings.storeName, "Written Under Lock");
});

test("export omits PIN, master hash and other private settings fields", async (browser) => {
  const { open } = await openApp(browser);
  const page = await open();
  await openSettings(page);
  await page.evaluate(() => {
    localStorage.setItem(
      "pos_security",
      JSON.stringify({ pinHash: "SECRET_PIN_HASH_123", masterHash: "SECRET_MASTER_HASH_456" })
    );
    localStorage.setItem(
      "pos_settings",
      JSON.stringify({
        storeName: "Safe Store",
        currency: "₹",
        defaultTax: 5,
        receiptFooter: "Thanks",
        pinHash: "SECRET_SETTINGS_PIN_789",
        masterHash: "SECRET_SETTINGS_MASTER_012",
        privateNote: "SECRET_PRIVATE_NOTE_345",
      })
    );
  });

  const backup = await exportBackup(page);
  const raw = JSON.stringify(backup);
  assert.ok(!raw.includes("SECRET_"), "backup must not contain private credential fields");
  assert.deepEqual(Object.keys(backup.settings).sort(), [
    "currency",
    "defaultTax",
    "receiptFooter",
    "storeName",
  ]);
  assert.equal(backup.settings.storeName, "Safe Store");
  assert.deepEqual(Object.keys(backup).sort(), ["exportedAt", "items", "sales", "settings"]);
});

test("invalid storage shows an error and downloads no misleading backup", async (browser) => {
  const cases = [
    ["items", "pos_items", "{not json"],
    ["sales", "pos_sales", JSON.stringify({ not: "a list" })],
    ["settings", "pos_settings", JSON.stringify(["not", "an", "object"])],
  ];

  for (const [label, key, value] of cases) {
    const { open } = await openApp(browser);
    const page = await open();
    await openSettings(page);
    const downloads = [];
    page.on("download", (d) => downloads.push(d));
    await page.evaluate(([storageKey, raw]) => localStorage.setItem(storageKey, raw), [key, value]);

    await page.click("#exportData");
    await page.waitForFunction(() =>
      [...document.querySelectorAll("#toasts .toast-error")].some((el) =>
        el.textContent.includes("Could not export backup")
      )
    );
    await page.waitForTimeout(300);
    assert.equal(downloads.length, 0, `invalid ${label} should not trigger a download`);
  }
});

(async () => {
  const browser = await chromium.launch();
  let failed = 0;
  try {
    for (const { name, fn } of tests) {
      try {
        await fn(browser);
        console.log(`PASS ${name}`);
      } catch (err) {
        failed += 1;
        console.error(`FAIL ${name}\n${err && err.stack ? err.stack : err}`);
      } finally {
        await closeApps();
      }
    }
    if (pageErrors.length) {
      failed += 1;
      console.error("Unexpected page errors:", pageErrors);
    }
  } finally {
    await browser.close();
  }
  if (failed) {
    console.error(`${failed} backup regression test(s) failed`);
    process.exit(1);
  }
  console.log(`${tests.length} backup regression tests passed`);
})();
