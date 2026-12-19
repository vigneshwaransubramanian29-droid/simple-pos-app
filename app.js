// Simple POS — all data persisted in localStorage. No backend required.

const STORAGE_ITEMS = "pos_items";
const STORAGE_SALES = "pos_sales";
const STORAGE_SETTINGS = "pos_settings";
const STORAGE_SECURITY = "pos_security";
const STORAGE_LAYOUT = "pos_catalog_layout";
const STORAGE_CUSTOM_ORDER = "pos_catalog_custom";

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
let securitySessionUnlocked = false;
let securityRequest = null;
let catalogLayout = JSON.parse(localStorage.getItem(STORAGE_LAYOUT) || "{}") || {};
const saveCatalogLayout = () => localStorage.setItem(STORAGE_LAYOUT, JSON.stringify(catalogLayout));
// Once the owner drags a tile, their arrangement wins over automatic best-seller sorting.
let customOrder = localStorage.getItem(STORAGE_CUSTOM_ORDER) === "1";

const fmt = (n) => `${settings.currency}${Number(n).toFixed(2)}`;
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// GitHub Pages has no server. Hashing avoids storing the raw credentials, but this
// lock is intended for casual/local access control, not protection from devtools.
async function digest(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const loadSecurity = () => JSON.parse(localStorage.getItem(STORAGE_SECURITY) || "null");
const saveSecurity = (v) => localStorage.setItem(STORAGE_SECURITY, JSON.stringify(v));

const securityModal = document.getElementById("securityModal");
const securityForm = document.getElementById("securityForm");
const pinField = document.getElementById("pinField");
const masterField = document.getElementById("masterField");
const pinInput = document.getElementById("securityPin");
const masterInput = document.getElementById("securityMaster");
const securityError = document.getElementById("securityError");
const useMaster = document.getElementById("useMaster");
let usingMaster = false;

function showSecurity(request) {
  securityRequest = request;
  const configured = loadSecurity();
  const setup = !configured;
  usingMaster = false;
  document.getElementById("securityTitle").textContent = setup ? "Set up app security" : "Protected area";
  document.getElementById("securityMessage").textContent = setup
    ? "Create a 4–6 digit PIN and a master password. Keep them private."
    : "Enter your PIN to continue.";
  document.getElementById("securitySubmit").textContent = setup ? "Save security" : "Unlock";
  document.getElementById("useMaster").classList.toggle("hidden", setup);
  pinField.classList.remove("hidden");
  masterField.classList.toggle("hidden", !setup);
  pinInput.value = ""; masterInput.value = ""; securityError.textContent = "";
  securityModal.classList.remove("hidden");
  setTimeout(() => (setup ? pinInput : pinInput).focus(), 50);
}
function closeSecurity() { securityModal.classList.add("hidden"); securityRequest = null; }
function protectedAction(action) {
  // Lock is opt-in: until the owner sets a PIN in Settings, nothing is gated.
  if (!loadSecurity() || securitySessionUnlocked) return action();
  showSecurity(action);
}
useMaster.addEventListener("click", () => {
  usingMaster = true;
  pinField.classList.add("hidden"); masterField.classList.remove("hidden");
  masterInput.value = ""; securityError.textContent = "Enter your master password."; masterInput.focus();
});
document.getElementById("cancelSecurity").addEventListener("click", closeSecurity);
securityForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const configured = loadSecurity();
  const setup = !configured;
  const pin = pinInput.value.trim();
  const master = masterInput.value;
  if (setup && (!/^\d{4,6}$/.test(pin) || master.length < 8)) {
    securityError.textContent = "Use a 4–6 digit PIN and a master password of at least 8 characters."; return;
  }
  if (setup) {
    saveSecurity({ pinHash: await digest(pin), masterHash: await digest(master) });
    securitySessionUnlocked = true; toast("Security enabled.", "success");
  } else {
    const valid = usingMaster ? master && (await digest(master)) === configured.masterHash : /^\d{4,6}$/.test(pin) && (await digest(pin)) === configured.pinHash;
    if (!valid) { securityError.textContent = "Incorrect PIN or master password."; return; }
    securitySessionUnlocked = true;
  }
  const action = securityRequest; closeSecurity(); if (action) action();
});

// ---------- Toasts ----------
const toastsEl = document.getElementById("toasts");
function toast(message, kind = "info") {
  const el = document.createElement("div");
  el.className = `toast toast-${kind}`;
  el.textContent = message;
  toastsEl.appendChild(el);
  requestAnimationFrame(() => el.classList.add("in"));
  setTimeout(() => {
    el.classList.remove("in");
    setTimeout(() => el.remove(), 250);
  }, 2200);
}

// ---------- Catalog ----------
const itemGrid = document.getElementById("itemGrid");
const searchInput = document.getElementById("search");
const chipsEl = document.getElementById("categoryChips");
let selectedCategory = "";
let lastOrderedIds = [];

// Stable per-category accent colour derived from the name.
const ACCENTS = ["#2a7d46", "#3a6ea5", "#a4562c", "#7a4fa3", "#b3363f", "#0f7d80", "#8a6d1f"];
function accentFor(cat) {
  if (!cat) return "#64748b";
  let h = 2166136261;
  for (let i = 0; i < cat.length; i++) {
    h ^= cat.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ACCENTS[Math.abs(h) % ACCENTS.length];
}

function refreshCategoryFilter() {
  const cats = [...new Set(items.map((i) => i.category).filter(Boolean))];
  if (selectedCategory && !cats.includes(selectedCategory)) selectedCategory = "";
  chipsEl.innerHTML =
    `<button class="chip ${selectedCategory === "" ? "active" : ""}" data-cat="">All</button>` +
    cats
      .map(
        (c) =>
          `<button class="chip ${selectedCategory === c ? "active" : ""}" data-cat="${esc(c)}"
             style="--chip:${accentFor(c)}">${esc(c)}</button>`
      )
      .join("");
}

chipsEl.addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  selectedCategory = chip.dataset.cat;
  refreshCategoryFilter();
  renderCatalog();
});

const hasStock = (i) => i.stock !== undefined && i.stock !== null && i.stock !== "";

function renderCatalog() {
  const q = searchInput.value.trim().toLowerCase();
  const sales = loadSales();
  const popularity = {};
  sales.filter((s) => Date.now() - new Date(s.date).getTime() < 30 * 86400000)
    .forEach((s) => (s.lines || []).forEach((l) => (popularity[l.id] = (popularity[l.id] || 0) + l.qty)));
  const ordered = [...items].sort((a, b) => {
    const la = catalogLayout[a.id] || {}, lb = catalogLayout[b.id] || {};
    const auto = !customOrder && !q && !selectedCategory;
    if (auto && Boolean(la.pinned) !== Boolean(lb.pinned)) return la.pinned ? -1 : 1;
    if (auto && (popularity[b.id] || 0) !== (popularity[a.id] || 0)) return (popularity[b.id] || 0) - (popularity[a.id] || 0);
    return (la.order ?? items.indexOf(a)) - (lb.order ?? items.indexOf(b));
  });
  lastOrderedIds = ordered.map((i) => i.id);
  const filtered = ordered.filter(
    (i) =>
      (!q || i.name.toLowerCase().includes(q)) &&
      (!selectedCategory || i.category === selectedCategory)
  );
  itemGrid.innerHTML =
    filtered
      .map((i) => {
        const out = hasStock(i) && Number(i.stock) <= 0;
        const low = hasStock(i) && Number(i.stock) > 0 && Number(i.stock) <= 5;
        const inCart = cart.find((c) => c.id === i.id);
        const sold = popularity[i.id] || 0;
        const layout = catalogLayout[i.id] || {};
        return `<button class="item-card ${out ? "out-of-stock" : ""} ${layout.pinned ? "pinned" : ""}" data-id="${i.id}"
          style="--accent:${accentFor(i.category)}" ${out ? "disabled" : ""}>
        ${inCart ? `<span class="in-cart">${inCart.qty}</span>` : ""}
        <span class="thumb">${esc(i.name.trim().charAt(0).toUpperCase() || "?")}</span>
        <span class="name">${esc(i.name)}</span>
        <span class="price">${fmt(i.price)}</span>
        ${!q && !selectedCategory && (layout.pinned || sold > 0) ? `<span class="item-badge">${layout.pinned ? "Pinned" : `Sold ${sold}`}</span>` : ""}
        ${
          hasStock(i)
            ? `<span class="stock ${low ? "low" : ""} ${out ? "outtag" : ""}">${
                out ? "Out of stock" : low ? `Only ${i.stock} left` : `Stock ${i.stock}`
              }</span>`
            : ""
        }
      </button>`;
      })
      .join("") ||
    `<div class="empty">
       <div class="empty-ico">🔍</div>
       <p>No items match${q ? ` “${esc(searchInput.value.trim())}”` : ""}.</p>
     </div>`;
}

itemGrid.addEventListener("click", (e) => {
  if (suppressClick) { suppressClick = false; return; }
  const card = e.target.closest(".item-card");
  if (!card || card.classList.contains("out-of-stock")) return;
  addToCart(card.dataset.id);
});

// ---------- Drag to rearrange tiles ----------
// Hold a tile (or click-drag with a mouse) and drop it anywhere in the grid.
const HOLD_MS = 280;
const MOUSE_THRESHOLD = 6;
let drag = null;
let suppressClick = false;

function beginDrag(x, y) {
  if (!drag || drag.active) return;
  drag.active = true;
  const rect = drag.card.getBoundingClientRect();
  drag.offsetX = x - rect.left;
  drag.offsetY = y - rect.top;

  const ghost = drag.card.cloneNode(true);
  ghost.classList.add("drag-ghost");
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  document.body.appendChild(ghost);
  drag.ghost = ghost;

  drag.card.classList.add("drag-source");
  document.body.classList.add("dragging");
  if (navigator.vibrate) navigator.vibrate(15);
  moveGhost(x, y);
}

function moveGhost(x, y) {
  drag.ghost.style.transform = `translate(${x - drag.offsetX}px, ${y - drag.offsetY}px)`;
}

function dragOver(x, y) {
  moveGhost(x, y);
  drag.ghost.style.visibility = "hidden";
  const under = document.elementFromPoint(x, y);
  drag.ghost.style.visibility = "";
  const target = under && under.closest ? under.closest(".item-card") : null;
  if (!target || target === drag.card || target.classList.contains("drag-ghost")) return;
  const rect = target.getBoundingClientRect();
  const after = x > rect.left + rect.width / 2;
  itemGrid.insertBefore(drag.card, after ? target.nextSibling : target);
}

function endDrag(commit) {
  if (!drag) return;
  clearTimeout(drag.timer);
  const wasActive = drag.active;
  if (wasActive) {
    drag.ghost.remove();
    drag.card.classList.remove("drag-source");
    document.body.classList.remove("dragging");
    if (commit) persistDragOrder();
  }
  suppressClick = wasActive;
  drag = null;
}

function persistDragOrder() {
  const visible = [...itemGrid.querySelectorAll(".item-card")].map((c) => c.dataset.id);
  const inView = new Set(visible);
  let v = 0;
  // Keep items hidden by search/category in place; slot the visible ones into their gaps.
  const rebuilt = lastOrderedIds.map((id) => (inView.has(id) ? visible[v++] : id));
  rebuilt.forEach((id, order) => {
    catalogLayout[id] = { ...(catalogLayout[id] || {}), order };
  });
  customOrder = true;
  localStorage.setItem(STORAGE_CUSTOM_ORDER, "1");
  saveCatalogLayout();
  renderCatalog();
  toast("Tile order saved.", "success");
}

itemGrid.addEventListener("pointerdown", (e) => {
  const card = e.target.closest(".item-card");
  if (!card || e.button > 0) return;
  drag = { card, startX: e.clientX, startY: e.clientY, active: false, mouse: e.pointerType === "mouse", timer: null };
  if (!drag.mouse) drag.timer = setTimeout(() => beginDrag(e.clientX, e.clientY), HOLD_MS);
});

document.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const far = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
  if (!drag.active) {
    // A finger that moves before the hold completes is scrolling, not dragging.
    if (!drag.mouse && far > 10) { clearTimeout(drag.timer); drag = null; return; }
    if (drag.mouse && far > MOUSE_THRESHOLD) beginDrag(e.clientX, e.clientY);
    return;
  }
  dragOver(e.clientX, e.clientY);
});

document.addEventListener("pointerup", () => endDrag(true));
document.addEventListener("pointercancel", () => endDrag(false));
// Suppress page scroll only while a drag is actually in progress.
itemGrid.addEventListener("touchmove", (e) => { if (drag && drag.active) e.preventDefault(); }, { passive: false });
itemGrid.addEventListener("contextmenu", (e) => { if (drag && drag.active) e.preventDefault(); });

searchInput.addEventListener("input", renderCatalog);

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
    toast(`Only ${item.stock} of ${item.name} left in stock.`, "warn");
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
      .join("") ||
    `<div class="empty small"><div class="empty-ico">🛒</div><p>Cart is empty — tap an item to add it.</p></div>`;
  computeTotals();
  renderCatalog();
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

// Money is computed in integer paise so the displayed due, the stored sale and
// cash tendering all compare the same amount instead of a hidden float tail.
const toPaise = (n) => Math.round((Number(n) || 0) * 100);
const fromPaise = (p) => p / 100;

function computeTotals() {
  const subtotalPaise = cart.reduce((s, c) => s + toPaise(c.price) * c.qty, 0);
  const discountPct = Math.min(100, Math.max(0, Number(discountInput.value) || 0));
  const taxPct = Math.max(0, Number(taxInput.value) || 0);
  const discountPaise = Math.round((subtotalPaise * discountPct) / 100);
  const taxablePaise = subtotalPaise - discountPaise;
  const taxPaise = Math.round((taxablePaise * taxPct) / 100);
  const totalPaise = taxablePaise + taxPaise;
  const subtotal = fromPaise(subtotalPaise);
  const discountAmt = fromPaise(discountPaise);
  const taxAmt = fromPaise(taxPaise);
  const total = fromPaise(totalPaise);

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
  if (cart.length === 0) return toast("Cart is empty", "warn");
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
  const totalPaise = toPaise(total);
  const notes = [50, 100, 200, 500, 2000];
  const options = [Math.ceil(totalPaise / 100), ...notes.filter((n) => n * 100 >= totalPaise)];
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

function duePaise() {
  return pendingTotals ? toPaise(pendingTotals.total) : 0;
}

function updateChange() {
  const receivedPaise = toPaise(cashReceived.value);
  const changePaise = receivedPaise - duePaise();
  changeDueEl.textContent = changePaise >= 0 ? fmt(fromPaise(changePaise)) : fmt(0);
  changeDueEl.classList.toggle("short", changePaise < 0);
}
cashReceived.addEventListener("input", updateChange);

document.getElementById("cancelPayment").addEventListener("click", () => {
  paymentModal.classList.add("hidden");
  pendingTotals = null;
});

// ---------- Checkout serialization (cross-tab) ----------
const STORAGE_CHECKOUT_LOCK = "pos_checkout_lock";
let checkoutInProgress = false;

function readStoredItems() {
  const raw = localStorage.getItem(STORAGE_ITEMS);
  if (raw === null) return [...defaultItems];
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("Stored items are not a list");
  return parsed;
}

function readStoredSales() {
  const raw = localStorage.getItem(STORAGE_SALES);
  if (raw === null) return [];
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("Stored sales are not a list");
  return parsed;
}

// Exclusive inventory lock shared with catalog edits: Web Lock
// "simple-pos-inventory" where available (https/localhost), otherwise a
// short-lived localStorage lease so file:// and older browsers still serialize.
// Contract: withCheckoutLock(async () => result) waits for the exclusive lock,
// runs task only while holding it, returns task's result, and always releases.
async function withCheckoutLock(task) {
  if (navigator.locks && typeof navigator.locks.request === "function") {
    return navigator.locks.request("simple-pos-inventory", { mode: "exclusive" }, task);
  }
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const deadline = Date.now() + 8000;
  for (;;) {
    const now = Date.now();
    let lease = null;
    try { lease = JSON.parse(localStorage.getItem(STORAGE_CHECKOUT_LOCK) || "null"); } catch { lease = null; }
    if (!lease || !lease.expires || lease.expires < now) {
      localStorage.setItem(STORAGE_CHECKOUT_LOCK, JSON.stringify({ token, expires: now + 5000 }));
      // Yield so a competing tab can overwrite the lease; last writer wins.
      await new Promise((r) => setTimeout(r, 15));
      try { lease = JSON.parse(localStorage.getItem(STORAGE_CHECKOUT_LOCK) || "null"); } catch { lease = null; }
      if (lease && lease.token === token) {
        try { return await task(); } finally {
          try {
            const current = JSON.parse(localStorage.getItem(STORAGE_CHECKOUT_LOCK) || "null");
            if (current && current.token === token) localStorage.removeItem(STORAGE_CHECKOUT_LOCK);
          } catch {}
        }
      }
    }
    if (Date.now() > deadline) throw new Error("Checkout lock timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

document.getElementById("confirmPayment").addEventListener("click", async () => {
  if (checkoutInProgress || !pendingTotals) return;
  const method = payMethod.value;
  const receivedPaise = toPaise(cashReceived.value);
  const due = duePaise();
  if (method === "Cash" && receivedPaise < due) {
    return toast("Cash received is less than the total due.", "error");
  }
  if (cart.length === 0) return toast("Cart is empty", "warn");

  const confirmBtn = document.getElementById("confirmPayment");
  checkoutInProgress = true;
  confirmBtn.disabled = true;
  try {
    // Snapshot what the cashier confirmed so a stale or later mutation cannot
    // change the lines or totals that get committed.
    const lines = cart.map((c) => ({ ...c }));
    const totals = pendingTotals;
    const customer = document.getElementById("customerName").value.trim() || null;

    const outcome = await withCheckoutLock(() => {
      const latestItems = readStoredItems();

      // Validate against the freshest stored inventory, including products
      // deleted in another tab.
      for (const c of lines) {
        const item = latestItems.find((i) => i.id === c.id);
        if (!item) {
          return { ok: false, items: latestItems, error: `${c.name} is no longer available.` };
        }
        if (hasStock(item) && c.qty > Number(item.stock)) {
          const left = Math.max(0, Number(item.stock));
          return { ok: false, items: latestItems, error: `Only ${left} of ${item.name} left in stock.` };
        }
      }

      // Apply only this sale's decrements onto the latest stored list so edits,
      // new products and other tabs' sales are never overwritten.
      const updatedItems = latestItems.map((item) => {
        const line = lines.find((l) => l.id === item.id);
        if (!line || !hasStock(item)) return item;
        return { ...item, stock: Math.max(0, Number(item.stock) - line.qty) };
      });

      const latestSales = readStoredSales();
      const takenIds = new Set(latestSales.map((s) => String(s && s.id)));
      let saleId = Date.now();
      while (takenIds.has(String(saleId))) saleId += 1;
      const sale = {
        id: String(saleId),
        date: new Date().toISOString(),
        lines,
        ...totals,
        method,
        cashReceived: method === "Cash" ? fromPaise(receivedPaise) : null,
        change: method === "Cash" ? fromPaise(receivedPaise - due) : null,
        customer,
      };
      const nextSales = [sale, ...latestSales];

      const prevItemsRaw = localStorage.getItem(STORAGE_ITEMS);
      const prevSalesRaw = localStorage.getItem(STORAGE_SALES);
      try {
        saveItems(updatedItems);
        saveSales(nextSales);
      } catch (err) {
        // Roll back both keys so a partial write never leaves stock and sales
        // out of sync.
        try {
          if (prevItemsRaw === null) localStorage.removeItem(STORAGE_ITEMS);
          else localStorage.setItem(STORAGE_ITEMS, prevItemsRaw);
          if (prevSalesRaw === null) localStorage.removeItem(STORAGE_SALES);
          else localStorage.setItem(STORAGE_SALES, prevSalesRaw);
        } catch {}
        return { ok: false, items: latestItems, error: "Could not save the sale. Please check storage space and try again." };
      }
      return { ok: true, items: updatedItems, sale };
    });

    if (!outcome.ok) {
      if (outcome.items) items = outcome.items;
      renderCatalog();
      renderCart();
      toast(outcome.error, "error");
      return;
    }

    items = outcome.items;
    paymentModal.classList.add("hidden");
    showReceipt(outcome.sale);
    cart = [];
    pendingTotals = null;
    discountInput.value = 0;
    renderCart();
    renderCatalog();
  } catch (err) {
    // Lock timeout, unreadable storage, or anything unexpected: leave stored
    // data untouched and keep the cart so the cashier can retry.
    toast("Could not complete the sale. Please try again.", "error");
    try {
      items = readStoredItems();
      renderCatalog();
    } catch {}
  } finally {
    checkoutInProgress = false;
    confirmBtn.disabled = false;
  }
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
    ${sale.method === "Cash" && sale.change != null ? `<div class="line"><span>Change</span><span>${fmt(sale.change)}</span></div>` : ""}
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

// ---------- Inventory mutation serialization (cross-tab) ----------
// Manage Items mutations share the exclusive Web Lock "simple-pos-inventory"
// with checkout so a stale form can never overwrite newer stock or edits.
// Browsers without Web Locks fall back to a short-lived localStorage lease.
const INVENTORY_LOCK_NAME = "simple-pos-inventory";
const STORAGE_INVENTORY_LEASE = "pos_checkout_lock";

async function withInventoryLock(task) {
  if (navigator.locks && typeof navigator.locks.request === "function") {
    return navigator.locks.request(INVENTORY_LOCK_NAME, { mode: "exclusive" }, task);
  }
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const deadline = Date.now() + 8000;
  for (;;) {
    const now = Date.now();
    let lease = null;
    try { lease = JSON.parse(localStorage.getItem(STORAGE_INVENTORY_LEASE) || "null"); } catch { lease = null; }
    if (!lease || !lease.expires || lease.expires < now) {
      localStorage.setItem(STORAGE_INVENTORY_LEASE, JSON.stringify({ token, expires: now + 5000 }));
      // Yield so a competing tab can overwrite the lease; last writer wins.
      await new Promise((r) => setTimeout(r, 15));
      try { lease = JSON.parse(localStorage.getItem(STORAGE_INVENTORY_LEASE) || "null"); } catch { lease = null; }
      if (lease && lease.token === token) {
        try { return await task(); } finally {
          try {
            const current = JSON.parse(localStorage.getItem(STORAGE_INVENTORY_LEASE) || "null");
            if (current && current.token === token) localStorage.removeItem(STORAGE_INVENTORY_LEASE);
          } catch {}
        }
      }
    }
    if (Date.now() > deadline) throw new Error("Inventory lock timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

function readItemsForUpdate() {
  const raw = localStorage.getItem(STORAGE_ITEMS);
  if (raw === null) return defaultItems.map((item) => ({ ...item }));
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("Stored items are not a list");
  return parsed;
}

function readCatalogLayoutForUpdate() {
  const raw = localStorage.getItem(STORAGE_LAYOUT);
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Stored layout is not a map");
  return parsed;
}

function writeCatalogLayout(layout) {
  localStorage.setItem(STORAGE_LAYOUT, JSON.stringify(layout));
}

function restoreRawValue(key, raw) {
  if (raw === null) localStorage.removeItem(key);
  else localStorage.setItem(key, raw);
}

// Snapshot of the form at the moment Edit was opened, used to tell which
// fields the owner actually changed (fillItemForm and readItemForm below).
let itemEditSnapshot = null;
let itemSaveInProgress = false;

function readItemForm() {
  const stockRaw = document.getElementById("itemStock").value;
  return {
    name: document.getElementById("itemName").value.trim(),
    price: Number(document.getElementById("itemPrice").value),
    category: document.getElementById("itemCategory").value.trim(),
    stock: stockRaw === "" ? null : Number(stockRaw),
  };
}

function fillItemForm(item) {
  itemIdField.value = item.id;
  document.getElementById("itemName").value = item.name;
  document.getElementById("itemPrice").value = item.price;
  document.getElementById("itemCategory").value = item.category || "";
  document.getElementById("itemStock").value = hasStock(item) ? item.stock : "";
  itemSubmitBtn.textContent = "Update Item";
  cancelEditBtn.classList.remove("hidden");
  itemEditSnapshot = readItemForm();
}

document.getElementById("btnManage").addEventListener("click", () => protectedAction(() => {
  resetItemForm();
  renderItemTable();
  manageModal.classList.remove("hidden");
}));
document.getElementById("closeManage").addEventListener("click", () => manageModal.classList.add("hidden"));

function renderItemTable() {
  const sales = loadSales();
  const popularity = {};
  sales.forEach((s) => (s.lines || []).forEach((l) => (popularity[l.id] = (popularity[l.id] || 0) + l.qty)));
  itemTableBody.innerHTML = items
    .map(
      (i) => `<tr data-id="${i.id}">
        <td>${esc(i.name)}</td>
        <td>${fmt(i.price)}</td>
        <td>${esc(i.category || "")}</td>
        <td>${hasStock(i) ? i.stock : "-"}</td>
        <td class="item-actions">
          <button data-action="up" title="Move earlier">↑</button>
          <button data-action="down" title="Move later">↓</button>
          <button data-action="pin" class="${catalogLayout[i.id]?.pinned ? "active" : ""}">${catalogLayout[i.id]?.pinned ? "Pinned" : "Pin"}</button>
          <small>${popularity[i.id] || 0} sold</small>
          <button data-action="edit" class="edit">Edit</button>
          <button data-action="delete">Delete</button>
        </td>
      </tr>`
    )
    .join("");
}

itemTableBody.addEventListener("click", async (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const id = e.target.closest("tr").dataset.id;
  if (["up", "down"].includes(btn.dataset.action)) {
    try {
      const outcome = await withInventoryLock(async () => {
        const latestItems = readItemsForUpdate();
        const latestLayout = readCatalogLayoutForUpdate();
        const index = latestItems.findIndex((i) => i.id === id);
        if (index === -1) {
          return { ok: false, items: latestItems, layout: latestLayout, error: "This item no longer exists. The list has been refreshed." };
        }
        const next = btn.dataset.action === "up" ? index - 1 : index + 1;
        if (next < 0 || next >= latestItems.length) return { ok: true, items: latestItems, layout: latestLayout };
        const updatedItems = latestItems.slice();
        [updatedItems[index], updatedItems[next]] = [updatedItems[next], updatedItems[index]];
        // Recompute order on the freshest layout so pins and other tabs' tile
        // changes survive this reorder.
        const updatedLayout = { ...latestLayout };
        updatedItems.forEach((item, order) => { updatedLayout[item.id] = { ...(updatedLayout[item.id] || {}), order }; });
        const prevItemsRaw = localStorage.getItem(STORAGE_ITEMS);
        const prevLayoutRaw = localStorage.getItem(STORAGE_LAYOUT);
        try {
          saveItems(updatedItems);
          writeCatalogLayout(updatedLayout);
        } catch (err) {
          // Keep items and tile order consistent if the second write fails.
          try {
            restoreRawValue(STORAGE_ITEMS, prevItemsRaw);
            restoreRawValue(STORAGE_LAYOUT, prevLayoutRaw);
          } catch {}
          throw err;
        }
        return { ok: true, items: updatedItems, layout: updatedLayout };
      });
      items = outcome.items;
      catalogLayout = outcome.layout;
      if (!outcome.ok) toast(outcome.error, "error");
      renderItemTable(); refreshCategoryFilter(); renderCatalog(); return;
    } catch (err) {
      toast("Could not reorder items. Please try again.", "error");
      try { items = readItemsForUpdate(); catalogLayout = readCatalogLayoutForUpdate(); } catch {}
      renderItemTable(); refreshCategoryFilter(); renderCatalog(); return;
    }
  }
  if (btn.dataset.action === "pin") {
    try {
      const outcome = await withInventoryLock(async () => {
        const latestItems = readItemsForUpdate();
        const latestLayout = readCatalogLayoutForUpdate();
        if (!latestItems.some((i) => i.id === id)) {
          return { ok: false, items: latestItems, layout: latestLayout, error: "This item no longer exists. The list has been refreshed." };
        }
        const updatedLayout = { ...latestLayout, [id]: { ...(latestLayout[id] || {}), pinned: !latestLayout[id]?.pinned } };
        writeCatalogLayout(updatedLayout);
        return { ok: true, items: latestItems, layout: updatedLayout };
      });
      items = outcome.items;
      catalogLayout = outcome.layout;
      if (!outcome.ok) toast(outcome.error, "error");
      renderItemTable(); renderCatalog(); return;
    } catch (err) {
      toast("Could not update the tile. Please try again.", "error");
      try { items = readItemsForUpdate(); catalogLayout = readCatalogLayoutForUpdate(); } catch {}
      renderItemTable(); renderCatalog(); return;
    }
  }
  if (btn.dataset.action === "delete") {
    if (!confirm("Delete this item?")) return;
    try {
      const outcome = await withInventoryLock(async () => {
        const latestItems = readItemsForUpdate();
        if (!latestItems.some((i) => i.id === id)) {
          return { ok: false, items: latestItems, error: "This item was already deleted. The list has been refreshed." };
        }
        const updatedItems = latestItems.filter((i) => i.id !== id);
        saveItems(updatedItems);
        return { ok: true, items: updatedItems };
      });
      items = outcome.items;
      if (!outcome.ok) toast(outcome.error, "error");
      resetItemForm();
      renderItemTable();
      refreshCategoryFilter();
      renderCatalog();
    } catch (err) {
      toast("Could not delete the item. Please try again.", "error");
      try { items = readItemsForUpdate(); } catch {}
      renderItemTable();
      refreshCategoryFilter();
      renderCatalog();
    }
    return;
  }
  const item = items.find((i) => i.id === id);
  if (!item) return;
  fillItemForm(item);
});

function resetItemForm() {
  itemForm.reset();
  itemIdField.value = "";
  itemSubmitBtn.textContent = "Add Item";
  cancelEditBtn.classList.add("hidden");
  itemEditSnapshot = null;
}
cancelEditBtn.addEventListener("click", resetItemForm);

itemForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (itemSaveInProgress) return;
  const current = readItemForm();
  const stockRaw = document.getElementById("itemStock").value;
  if (!current.name) {
    toast("Item name is required.", "error");
    return;
  }
  if (!Number.isFinite(current.price)) {
    toast("Price must be a valid number.", "error");
    return;
  }
  if (stockRaw !== "" && !Number.isFinite(current.stock)) {
    toast("Stock must be a valid number.", "error");
    return;
  }
  const editingId = itemIdField.value;
  const snapshot = itemEditSnapshot;
  if (editingId && !snapshot) {
    toast("The item being edited was reloaded. Open it again to make changes.", "error");
    resetItemForm();
    return;
  }

  itemSaveInProgress = true;
  itemSubmitBtn.disabled = true;
  try {
    const outcome = await withInventoryLock(async () => {
      // Always merge into the freshest stored list, never the copy this tab
      // loaded at startup: another tab may have sold or edited items since.
      const latestItems = readItemsForUpdate();
      if (editingId) {
        const index = latestItems.findIndex((i) => i.id === editingId);
        if (index === -1) {
          return { ok: false, items: latestItems, error: "This item no longer exists. The list has been refreshed." };
        }
        const stored = latestItems[index];
        const updated = { ...stored };
        if (current.name !== snapshot.name) updated.name = current.name;
        if (current.price !== snapshot.price) updated.price = current.price;
        if (current.category !== snapshot.category) updated.category = current.category;
        const stockChanged = current.stock !== snapshot.stock;
        if (stockChanged) {
          const storedStock = hasStock(stored) ? Number(stored.stock) : null;
          // Only reject when the owner explicitly changed stock and the stored
          // stock moved underneath them; a price-only edit leaves stock alone.
          if (storedStock !== snapshot.stock) {
            return {
              ok: false,
              items: latestItems,
              error: `Stock for ${stored.name} changed in another tab (now ${storedStock === null ? "not tracked" : storedStock}). The item was reloaded; enter the new stock again if you still want to change it.`,
            };
          }
          updated.stock = current.stock;
        }
        const updatedItems = latestItems.slice();
        updatedItems[index] = updated;
        saveItems(updatedItems);
        return { ok: true, items: updatedItems };
      }

      const takenIds = new Set(latestItems.map((i) => String(i.id)));
      let newId = Date.now();
      while (takenIds.has(String(newId))) newId += 1;
      const updatedItems = [...latestItems, { id: String(newId), ...current }];
      saveItems(updatedItems);
      return { ok: true, items: updatedItems };
    });

    items = outcome.items;
    if (!outcome.ok) {
      if (editingId) {
        const latestItem = items.find((i) => i.id === editingId);
        if (latestItem) fillItemForm(latestItem);
        else resetItemForm();
      }
      toast(outcome.error, "error");
      renderItemTable();
      refreshCategoryFilter();
      renderCatalog();
      return;
    }
    resetItemForm();
    renderItemTable();
    refreshCategoryFilter();
    renderCatalog();
  } catch (err) {
    // Lock timeout, storage quota error or unreadable data: keep the form
    // intact and tell the user instead of pretending the save worked.
    toast("Could not save the item. Please try again.", "error");
    try { items = readItemsForUpdate(); } catch {}
    renderItemTable();
    refreshCategoryFilter();
    renderCatalog();
  } finally {
    itemSaveInProgress = false;
    itemSubmitBtn.disabled = false;
  }
});

// ---------- Sales History + CSV ----------
const historyModal = document.getElementById("historyModal");
const historyList = document.getElementById("historyList");

document.getElementById("btnHistory").addEventListener("click", () => protectedAction(() => {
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
}));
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
  if (!sales.length) return toast("No sales to export.", "warn");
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
document.getElementById("btnSummary").addEventListener("click", () => protectedAction(() => {
  // Another tab may have sold the last unit since this tab opened.
  // Never seed defaults or overwrite the active cart when reading a report.
  let summaryItems;
  try {
    summaryItems = JSON.parse(localStorage.getItem(STORAGE_ITEMS));
    if (!Array.isArray(summaryItems)) throw new Error('Missing inventory');
  } catch {
    return toast("Cannot load current stock. Please reopen the summary.", "error");
  }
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
    ${summaryItems.filter((i) => hasStock(i) && Number(i.stock) <= 5).map((i) => `<div class="line"><span>${esc(i.name)}</span><span>${i.stock} left</span></div>`).join("") || "<p class='muted'>All good</p>"}
  `;
  document.getElementById("summaryModal").classList.remove("hidden");
}));
document.getElementById("closeSummary").addEventListener("click", () =>
  document.getElementById("summaryModal").classList.add("hidden")
);

// ---------- Settings + Backup ----------
const settingsModal = document.getElementById("settingsModal");
document.getElementById("btnSettings").addEventListener("click", () => protectedAction(() => {
  document.getElementById("setStoreName").value = settings.storeName;
  document.getElementById("setCurrency").value = settings.currency;
  document.getElementById("setTax").value = settings.defaultTax;
  document.getElementById("setFooter").value = settings.receiptFooter;
  refreshLockState();
  settingsModal.classList.remove("hidden");
}));
document.getElementById("closeSettings").addEventListener("click", () => settingsModal.classList.add("hidden"));

const lockStateEl = document.getElementById("lockState");
const toggleLockBtn = document.getElementById("toggleLock");
function refreshLockState() {
  const on = Boolean(loadSecurity());
  lockStateEl.textContent = on
    ? "On — Today, Sales History, Manage Items and Settings ask for your PIN."
    : "Off — anyone using this device can open every screen.";
  toggleLockBtn.textContent = on ? "Turn off PIN lock" : "Turn on PIN lock";
}
toggleLockBtn.addEventListener("click", () => {
  if (loadSecurity()) {
    if (!confirm("Turn off the PIN lock? Every screen becomes open on this device.")) return;
    localStorage.removeItem(STORAGE_SECURITY);
    securitySessionUnlocked = false;
    refreshLockState();
    toast("PIN lock turned off.", "warn");
  } else {
    showSecurity(() => {
      refreshLockState();
      settingsModal.classList.remove("hidden");
    });
    settingsModal.classList.add("hidden");
  }
});

document.getElementById("resetLayout").addEventListener("click", () => {
  catalogLayout = {};
  saveCatalogLayout();
  localStorage.removeItem(STORAGE_CUSTOM_ORDER);
  customOrder = false;
  renderCatalog();
  toast("Tile order reset to best sellers first.", "success");
});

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

// Export reads a single fresh snapshot from storage instead of mixing in-memory
// state from this tab with newer data saved by another tab. The read shares the
// exclusive "simple-pos-inventory" Web Lock with checkout/catalog mutations.
const BACKUP_LOCK_NAME = "simple-pos-inventory";
const STORAGE_BACKUP_LOCK_LEASE = "pos_checkout_lock";

async function withBackupInventoryLock(task) {
  if (navigator.locks && typeof navigator.locks.request === "function") {
    return navigator.locks.request(BACKUP_LOCK_NAME, { mode: "exclusive" }, task);
  }
  const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const deadline = Date.now() + 8000;
  for (;;) {
    const now = Date.now();
    let lease = null;
    try { lease = JSON.parse(localStorage.getItem(STORAGE_BACKUP_LOCK_LEASE) || "null"); } catch { lease = null; }
    if (!lease || !lease.expires || lease.expires < now) {
      localStorage.setItem(STORAGE_BACKUP_LOCK_LEASE, JSON.stringify({ token, expires: now + 5000 }));
      // Yield so a competing tab can overwrite the lease; last writer wins.
      await new Promise((r) => setTimeout(r, 15));
      try { lease = JSON.parse(localStorage.getItem(STORAGE_BACKUP_LOCK_LEASE) || "null"); } catch { lease = null; }
      if (lease && lease.token === token) {
        try { return await task(); } finally {
          try {
            const current = JSON.parse(localStorage.getItem(STORAGE_BACKUP_LOCK_LEASE) || "null");
            if (current && current.token === token) localStorage.removeItem(STORAGE_BACKUP_LOCK_LEASE);
          } catch {}
        }
      }
    }
    if (Date.now() > deadline) throw new Error("Backup lock timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}

function readExportList(raw, label, fallback) {
  if (raw === null) return fallback();
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error(`Stored ${label} are not valid JSON`); }
  if (!Array.isArray(parsed)) throw new Error(`Stored ${label} are not a list`);
  return parsed;
}

function readExportSettings(raw) {
  if (raw === null) return { ...defaultSettings };
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error("Stored settings are not valid JSON"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Stored settings are not an object");
  }
  // Copy only known backup fields so credentials or private fields can never leak.
  const clean = {};
  for (const key of Object.keys(defaultSettings)) {
    clean[key] = parsed[key] === undefined ? defaultSettings[key] : parsed[key];
  }
  return clean;
}

async function readBackupSnapshot() {
  return withBackupInventoryLock(async () => {
    // Let pending storage writes from another tab land before snapshotting.
    await new Promise((r) => setTimeout(r, 0));
    const freshItems = readExportList(
      localStorage.getItem(STORAGE_ITEMS),
      "items",
      () => defaultItems.map((item) => ({ ...item }))
    );
    const freshSales = readExportList(localStorage.getItem(STORAGE_SALES), "sales", () => []);
    const freshSettings = readExportSettings(localStorage.getItem(STORAGE_SETTINGS));
    return { items: freshItems, sales: freshSales, settings: freshSettings, exportedAt: new Date().toISOString() };
  });
}

document.getElementById("exportData").addEventListener("click", async () => {
  try {
    const backup = await readBackupSnapshot();
    download(`pos-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(backup, null, 2), "application/json");
  } catch (err) {
    toast("Could not export backup: " + err.message, "error");
  }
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
      toast("Backup restored.", "success");
    } catch (err) {
      toast("Could not import: " + err.message, "error");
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
