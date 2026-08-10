// Simple POS — all data persisted in localStorage. No backend required.

const STORAGE_ITEMS = "pos_items";
const STORAGE_SALES = "pos_sales";
const STORAGE_SETTINGS = "pos_settings";

const defaultItems = [
  { id: "1", name: "Coffee", price: 60, category: "Beverages", stock: 50 },
  { id: "2", name: "Sandwich", price: 120, category: "Food", stock: 20 },
  { id: "3", name: "Water Bottle", price: 20, category: "Beverages", stock: 100 },
  { id: "4", name: "Notebook", price: 45, category: "Stationery", stock: 30 },
  { id: "5", name: "Pen", price: 10, category: "Stationery", stock: 200 },
];

const defaultSettings = {
  storeName: "Simple POS",
  currency: "₹",
  defaultTax: 5,
  receiptFooter: "Thank you, visit again!",
};

function loadItems() {
  const raw = localStorage.getItem(STORAGE_ITEMS);
  if (!raw) {
    localStorage.setItem(STORAGE_ITEMS, JSON.stringify(defaultItems));
    return [...defaultItems];
  }
  return JSON.parse(raw);
}
const saveItems = (v) => localStorage.setItem(STORAGE_ITEMS, JSON.stringify(v));
const loadSales = () => JSON.parse(localStorage.getItem(STORAGE_SALES) || "[]");
const saveSales = (v) => localStorage.setItem(STORAGE_SALES, JSON.stringify(v));
function loadSettings() {
  const raw = localStorage.getItem(STORAGE_SETTINGS);
  return raw ? { ...defaultSettings, ...JSON.parse(raw) } : { ...defaultSettings };
}
const saveSettings = (v) => localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(v));

let items = loadItems();
let settings = loadSettings();
let cart = []; // { id, name, price, qty }
let pendingTotals = null;

const fmt = (n) => `${settings.currency}${Number(n).toFixed(2)}`;
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- Catalog ----------
const itemGrid = document.getElementById("itemGrid");
const searchInput = document.getElementById("search");
const categoryFilter = document.getElementById("categoryFilter");

function refreshCategoryFilter() {
  const current = categoryFilter.value;
  const cats = [...new Set(items.map((i) => i.category).filter(Boolean))];
  categoryFilter.innerHTML =
    '<option value="">All Categories</option>' +
    cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
  if (cats.includes(current)) categoryFilter.value = current;
}

const hasStock = (i) => i.stock !== undefined && i.stock !== null && i.stock !== "";

function renderCatalog() {
  const q = searchInput.value.trim().toLowerCase();
  const cat = categoryFilter.value;
  const filtered = items.filter(
    (i) => (!q || i.name.toLowerCase().includes(q)) && (!cat || i.category === cat)
  );
  itemGrid.innerHTML =
    filtered
      .map((i) => {
        const out = hasStock(i) && Number(i.stock) <= 0;
        const low = hasStock(i) && Number(i.stock) > 0 && Number(i.stock) <= 5;
        return `<div class="item-card ${out ? "out-of-stock" : ""}" data-id="${i.id}">
        <div class="name">${esc(i.name)}</div>
        <div class="price">${fmt(i.price)}</div>
        ${hasStock(i) ? `<div class="stock ${low ? "low" : ""}">${out ? "Out of stock" : `Stock: ${i.stock}`}</div>` : ""}
      </div>`;
      })
      .join("") || "<p style='color:#888'>No items match.</p>";
}

itemGrid.addEventListener("click", (e) => {
  const card = e.target.closest(".item-card");
  if (!card || card.classList.contains("out-of-stock")) return;
  addToCart(card.dataset.id);
});
searchInput.addEventListener("input", renderCatalog);
categoryFilter.addEventListener("change", renderCatalog);

// ---------- Cart ----------
const cartItemsEl = document.getElementById("cartItems");
const subtotalEl = document.getElementById("subtotal");
const discountInput = document.getElementById("discountInput");
const discountAmtEl = document.getElementById("discountAmt");
const taxInput = document.getElementById("taxInput");
const taxAmtEl = document.getElementById("taxAmt");
const totalEl = document.getElementById("total");

function addToCart(id) {
  const item = items.find((i) => i.id === id);
  if (!item) return;
  const line = cart.find((c) => c.id === id);
  const inCart = line ? line.qty : 0;
  if (hasStock(item) && inCart + 1 > Number(item.stock)) {
    alert(`Only ${item.stock} of ${item.name} left in stock.`);
    return;
  }
  if (line) line.qty += 1;
  else cart.push({ id: item.id, name: item.name, price: Number(item.price), qty: 1 });
  renderCart();
}

function changeQty(id, delta) {
  const line = cart.find((c) => c.id === id);
  if (!line) return;
  if (delta > 0) return addToCart(id);
  line.qty -= 1;
  if (line.qty <= 0) cart = cart.filter((c) => c.id !== id);
  renderCart();
}

function renderCart() {
  cartItemsEl.innerHTML =
    cart
      .map(
        (c) => `<div class="cart-line" data-id="${c.id}">
        <span class="cl-name">${esc(c.name)}</span>
        <span class="qty-controls">
          <button data-action="dec">-</button>
          <span class="qty">${c.qty}</span>
          <button data-action="inc">+</button>
        </span>
        <span class="cl-amt">${fmt(c.price * c.qty)}</span>
        <button class="remove" data-action="remove">x</button>
      </div>`
      )
      .join("") || "<p style='color:#888'>Cart is empty</p>";
  computeTotals();
}

// ---------- Mobile cart drawer ----------
const cartPanel = document.getElementById("cartPanel");
const cartOverlay = document.getElementById("cartOverlay");
const cartBar = document.getElementById("cartBar");

function updateCartBar() {
  const count = cart.reduce((s, c) => s + c.qty, 0);
  document.getElementById("cartBarCount").textContent = count;
  document.getElementById("cartBarTotal").textContent = totalEl.textContent;
}

function openCart() {
  cartPanel.classList.add("open");
  cartOverlay.classList.remove("hidden");
}
function closeCart() {
  cartPanel.classList.remove("open");
  cartOverlay.classList.add("hidden");
}
cartBar.addEventListener("click", openCart);
cartOverlay.addEventListener("click", closeCart);
document.getElementById("closeCart").addEventListener("click", closeCart);

// ---------- Mobile nav menu ----------
const topbarActions = document.getElementById("topbarActions");
const menuToggle = document.getElementById("menuToggle");
menuToggle.addEventListener("click", () => {
  const open = topbarActions.classList.toggle("open");
  menuToggle.setAttribute("aria-expanded", String(open));
});
function closeMenu() {
  topbarActions.classList.remove("open");
  menuToggle.setAttribute("aria-expanded", "false");
}
topbarActions.addEventListener("click", (e) => {
  if (e.target.closest("button")) closeMenu();
});
document.addEventListener("click", (e) => {
  if (!topbarActions.classList.contains("open")) return;
  if (e.target.closest("#topbarActions") || e.target.closest("#menuToggle")) return;
  closeMenu();
});

cartItemsEl.addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const id = e.target.closest(".cart-line").dataset.id;
  if (btn.dataset.action === "remove") {
    cart = cart.filter((c) => c.id !== id);
    renderCart();
  } else {
    changeQty(id, btn.dataset.action === "inc" ? 1 : -1);
  }
});

function computeTotals() {
  const subtotal = cart.reduce((s, c) => s + c.price * c.qty, 0);
  const discountPct = Math.min(100, Math.max(0, Number(discountInput.value) || 0));
  const taxPct = Math.max(0, Number(taxInput.value) || 0);
  const discountAmt = (subtotal * discountPct) / 100;
  const taxable = subtotal - discountAmt;
  const taxAmt = (taxable * taxPct) / 100;
  const total = taxable + taxAmt;

  subtotalEl.textContent = fmt(subtotal);
  discountAmtEl.textContent = fmt(discountAmt);
  taxAmtEl.textContent = fmt(taxAmt);
  totalEl.textContent = fmt(total);
  updateCartBar();
  return { subtotal, discountPct, discountAmt, taxPct, taxAmt, total };
}
discountInput.addEventListener("input", computeTotals);
taxInput.addEventListener("input", computeTotals);

document.getElementById("btnClearCart").addEventListener("click", () => {
  if (cart.length && !confirm("Clear the cart?")) return;
  cart = [];
  renderCart();
});

// ---------- Payment ----------
const paymentModal = document.getElementById("paymentModal");
const payMethod = document.getElementById("payMethod");
const cashFields = document.getElementById("cashFields");
const cashReceived = document.getElementById("cashReceived");
const changeDueEl = document.getElementById("changeDue");
const quickCash = document.getElementById("quickCash");

document.getElementById("btnCheckout").addEventListener("click", () => {
  if (cart.length === 0) return alert("Cart is empty");
  pendingTotals = computeTotals();
  document.getElementById("payDue").textContent = fmt(pendingTotals.total);
  cashReceived.value = "";
  document.getElementById("customerName").value = "";
  payMethod.value = "Cash";
  updateChange();
  renderQuickCash(pendingTotals.total);
  togglePayFields();
  closeCart();
  paymentModal.classList.remove("hidden");
});

function renderQuickCash(total) {
  const notes = [50, 100, 200, 500, 2000];
  const options = [Math.ceil(total), ...notes.filter((n) => n >= total)];
  quickCash.innerHTML = [...new Set(options)]
    .slice(0, 5)
    .map((v) => `<button type="button" data-v="${v}">${settings.currency}${v}</button>`)
    .join("");
}
quickCash.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  cashReceived.value = b.dataset.v;
  updateChange();
});

function togglePayFields() {
  cashFields.classList.toggle("hidden", payMethod.value !== "Cash");
}
payMethod.addEventListener("change", togglePayFields);

function updateChange() {
  const received = Number(cashReceived.value) || 0;
  const change = received - (pendingTotals ? pendingTotals.total : 0);
  changeDueEl.textContent = change >= 0 ? fmt(change) : fmt(0);
  changeDueEl.classList.toggle("short", change < 0);
}
cashReceived.addEventListener("input", updateChange);

document.getElementById("cancelPayment").addEventListener("click", () => {
  paymentModal.classList.add("hidden");
  pendingTotals = null;
});

document.getElementById("confirmPayment").addEventListener("click", () => {
  const method = payMethod.value;
  const received = Number(cashReceived.value) || 0;
  if (method === "Cash" && received < pendingTotals.total) {
    return alert("Cash received is less than the total due.");
  }

  cart.forEach((c) => {
    const item = items.find((i) => i.id === c.id);
    if (item && hasStock(item)) item.stock = Math.max(0, Number(item.stock) - c.qty);
  });
  saveItems(items);

  const sale = {
    id: Date.now().toString(),
    date: new Date().toISOString(),
    lines: [...cart],
    ...pendingTotals,
    method,
    cashReceived: method === "Cash" ? received : null,
    change: method === "Cash" ? received - pendingTotals.total : null,
    customer: document.getElementById("customerName").value.trim() || null,
  };
  const sales = loadSales();
  sales.unshift(sale);
  saveSales(sales);

  paymentModal.classList.add("hidden");
  showReceipt(sale);
  cart = [];
  pendingTotals = null;
  discountInput.value = 0;
  renderCart();
  renderCatalog();
});

// ---------- Receipt ----------
const receiptModal = document.getElementById("receiptModal");
const receiptContent = document.getElementById("receiptContent");

function showReceipt(sale) {
  receiptContent.innerHTML = `
    <div class="r-head">
      <strong>${esc(settings.storeName)}</strong><br />
      ${new Date(sale.date).toLocaleString()}<br />
      Bill #${sale.id.slice(-6)}
      ${sale.customer ? `<br />Customer: ${esc(sale.customer)}` : ""}
    </div>
    <hr />
    ${sale.lines
      .map(
        (l) =>
          `<div class="line"><span>${esc(l.name)} x${l.qty}</span><span>${fmt(l.price * l.qty)}</span></div>`
      )
      .join("")}
    <hr />
    <div class="line"><span>Subtotal</span><span>${fmt(sale.subtotal)}</span></div>
    ${sale.discountAmt > 0 ? `<div class="line"><span>Discount (${sale.discountPct}%)</span><span>-${fmt(sale.discountAmt)}</span></div>` : ""}
    <div class="line"><span>Tax (${sale.taxPct}%)</span><span>${fmt(sale.taxAmt)}</span></div>
    <div class="line"><strong>Total</strong><strong>${fmt(sale.total)}</strong></div>
    <div class="line"><span>Paid (${esc(sale.method)})</span><span>${fmt(sale.cashReceived ?? sale.total)}</span></div>
    ${sale.change ? `<div class="line"><span>Change</span><span>${fmt(sale.change)}</span></div>` : ""}
    <hr />
    <div class="r-foot">${esc(settings.receiptFooter)}</div>
  `;
  receiptModal.classList.remove("hidden");
}
document.getElementById("closeReceipt").addEventListener("click", () => receiptModal.classList.add("hidden"));
document.getElementById("printReceipt").addEventListener("click", () => window.print());

// ---------- Manage Items ----------
const manageModal = document.getElementById("manageModal");
const itemForm = document.getElementById("itemForm");
const itemTableBody = document.getElementById("itemTableBody");
const itemIdField = document.getElementById("itemId");
const itemSubmitBtn = document.getElementById("itemSubmitBtn");
const cancelEditBtn = document.getElementById("cancelEdit");

document.getElementById("btnManage").addEventListener("click", () => {
  resetItemForm();
  renderItemTable();
  manageModal.classList.remove("hidden");
});
document.getElementById("closeManage").addEventListener("click", () => manageModal.classList.add("hidden"));

function renderItemTable() {
  itemTableBody.innerHTML = items
    .map(
      (i) => `<tr data-id="${i.id}">
        <td>${esc(i.name)}</td>
        <td>${fmt(i.price)}</td>
        <td>${esc(i.category || "")}</td>
        <td>${hasStock(i) ? i.stock : "-"}</td>
        <td>
          <button data-action="edit" class="edit">Edit</button>
          <button data-action="delete">Delete</button>
        </td>
      </tr>`
    )
    .join("");
}

itemTableBody.addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const id = e.target.closest("tr").dataset.id;
  if (btn.dataset.action === "delete") {
    if (!confirm("Delete this item?")) return;
    items = items.filter((i) => i.id !== id);
    saveItems(items);
    resetItemForm();
  } else {
    const item = items.find((i) => i.id === id);
    itemIdField.value = item.id;
    document.getElementById("itemName").value = item.name;
    document.getElementById("itemPrice").value = item.price;
    document.getElementById("itemCategory").value = item.category || "";
    document.getElementById("itemStock").value = hasStock(item) ? item.stock : "";
    itemSubmitBtn.textContent = "Update Item";
    cancelEditBtn.classList.remove("hidden");
    return;
  }
  renderItemTable();
  refreshCategoryFilter();
  renderCatalog();
});

function resetItemForm() {
  itemForm.reset();
  itemIdField.value = "";
  itemSubmitBtn.textContent = "Add Item";
  cancelEditBtn.classList.add("hidden");
}
cancelEditBtn.addEventListener("click", resetItemForm);

itemForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = document.getElementById("itemName").value.trim();
  const price = Number(document.getElementById("itemPrice").value);
  const category = document.getElementById("itemCategory").value.trim();
  const stockRaw = document.getElementById("itemStock").value;
  if (!name || isNaN(price)) return;

  const payload = { name, price, category, stock: stockRaw === "" ? null : Number(stockRaw) };
  const editingId = itemIdField.value;
  if (editingId) {
    const item = items.find((i) => i.id === editingId);
    Object.assign(item, payload);
  } else {
    items.push({ id: Date.now().toString(), ...payload });
  }
  saveItems(items);
  resetItemForm();
  renderItemTable();
  refreshCategoryFilter();
  renderCatalog();
});

// ---------- Sales History + CSV ----------
const historyModal = document.getElementById("historyModal");
const historyList = document.getElementById("historyList");

document.getElementById("btnHistory").addEventListener("click", () => {
  const sales = loadSales();
  historyList.innerHTML =
    sales
      .map(
        (s) => `<div class="sale">
          <div class="head"><span>${new Date(s.date).toLocaleString()}</span><span>${fmt(s.total)}</span></div>
          <div class="sub">${s.lines.map((l) => `${esc(l.name)} x${l.qty}`).join(", ")}</div>
          <div class="sub muted">${esc(s.method || "Cash")}${s.customer ? " · " + esc(s.customer) : ""} · Bill #${s.id.slice(-6)}</div>
        </div>`
      )
      .join("") || "<p>No sales yet</p>";
  historyModal.classList.remove("hidden");
});
document.getElementById("closeHistory").addEventListener("click", () => historyModal.classList.add("hidden"));

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

document.getElementById("exportCsv").addEventListener("click", () => {
  const sales = loadSales();
  if (!sales.length) return alert("No sales to export.");
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [
    ["Bill", "Date", "Item", "Qty", "UnitPrice", "LineTotal", "SaleSubtotal", "Discount", "Tax", "SaleTotal", "Method", "Customer"],
  ];
  sales.forEach((s) => {
    s.lines.forEach((l) => {
      rows.push([
        s.id.slice(-6), new Date(s.date).toLocaleString(), l.name, l.qty, l.price,
        (l.price * l.qty).toFixed(2), s.subtotal.toFixed(2), s.discountAmt.toFixed(2),
        s.taxAmt.toFixed(2), s.total.toFixed(2), s.method || "Cash", s.customer || "",
      ]);
    });
  });
  download(`sales-${new Date().toISOString().slice(0, 10)}.csv`, rows.map((r) => r.map(q).join(",")).join("\n"), "text/csv");
});

// ---------- Daily Summary ----------
document.getElementById("btnSummary").addEventListener("click", () => {
  const today = new Date().toDateString();
  const sales = loadSales().filter((s) => new Date(s.date).toDateString() === today);
  const total = sales.reduce((s, x) => s + x.total, 0);
  const byMethod = sales.reduce((acc, s) => {
    const m = s.method || "Cash";
    acc[m] = (acc[m] || 0) + s.total;
    return acc;
  }, {});
  const itemCount = sales.reduce((s, x) => s + x.lines.reduce((a, l) => a + l.qty, 0), 0);
  const top = {};
  sales.forEach((s) => s.lines.forEach((l) => (top[l.name] = (top[l.name] || 0) + l.qty)));
  const topList = Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 5);

  document.getElementById("summaryContent").innerHTML = `
    <div class="line"><span>Sales count</span><strong>${sales.length}</strong></div>
    <div class="line"><span>Items sold</span><strong>${itemCount}</strong></div>
    <div class="line"><span>Revenue</span><strong>${fmt(total)}</strong></div>
    <div class="line"><span>Avg. sale</span><strong>${fmt(sales.length ? total / sales.length : 0)}</strong></div>
    <hr />
    <h4>By payment method</h4>
    ${Object.entries(byMethod).map(([m, v]) => `<div class="line"><span>${esc(m)}</span><span>${fmt(v)}</span></div>`).join("") || "<p class='muted'>None</p>"}
    <hr />
    <h4>Top items</h4>
    ${topList.map(([n, q]) => `<div class="line"><span>${esc(n)}</span><span>${q} sold</span></div>`).join("") || "<p class='muted'>None</p>"}
    <hr />
    <h4>Low stock (≤5)</h4>
    ${items.filter((i) => hasStock(i) && Number(i.stock) <= 5).map((i) => `<div class="line"><span>${esc(i.name)}</span><span>${i.stock} left</span></div>`).join("") || "<p class='muted'>All good</p>"}
  `;
  document.getElementById("summaryModal").classList.remove("hidden");
});
document.getElementById("closeSummary").addEventListener("click", () =>
  document.getElementById("summaryModal").classList.add("hidden")
);

// ---------- Settings + Backup ----------
const settingsModal = document.getElementById("settingsModal");
document.getElementById("btnSettings").addEventListener("click", () => {
  document.getElementById("setStoreName").value = settings.storeName;
  document.getElementById("setCurrency").value = settings.currency;
  document.getElementById("setTax").value = settings.defaultTax;
  document.getElementById("setFooter").value = settings.receiptFooter;
  settingsModal.classList.remove("hidden");
});
document.getElementById("closeSettings").addEventListener("click", () => settingsModal.classList.add("hidden"));

document.getElementById("saveSettings").addEventListener("click", () => {
  settings = {
    storeName: document.getElementById("setStoreName").value.trim() || defaultSettings.storeName,
    currency: document.getElementById("setCurrency").value.trim() || defaultSettings.currency,
    defaultTax: Number(document.getElementById("setTax").value) || 0,
    receiptFooter: document.getElementById("setFooter").value.trim(),
  };
  saveSettings(settings);
  applySettings();
  renderCatalog();
  renderCart();
  settingsModal.classList.add("hidden");
});

function applySettings() {
  document.getElementById("storeTitle").textContent = settings.storeName;
  document.title = settings.storeName;
  taxInput.value = settings.defaultTax;
}

document.getElementById("exportData").addEventListener("click", () => {
  const backup = { items, sales: loadSales(), settings, exportedAt: new Date().toISOString() };
  download(`pos-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(backup, null, 2), "application/json");
});

document.getElementById("importDataBtn").addEventListener("click", () => document.getElementById("importFile").click());
document.getElementById("importFile").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!Array.isArray(data.items)) throw new Error("Invalid backup file");
      if (!confirm("This will replace all current items, sales and settings. Continue?")) return;
      items = data.items;
      saveItems(items);
      saveSales(Array.isArray(data.sales) ? data.sales : []);
      if (data.settings) {
        settings = { ...defaultSettings, ...data.settings };
        saveSettings(settings);
      }
      applySettings();
      refreshCategoryFilter();
      renderCatalog();
      renderCart();
      alert("Backup restored.");
    } catch (err) {
      alert("Could not import: " + err.message);
    }
  };
  reader.readAsText(file);
  e.target.value = "";
});

// ---------- Init ----------
applySettings();
refreshCategoryFilter();
renderCatalog();
renderCart();
