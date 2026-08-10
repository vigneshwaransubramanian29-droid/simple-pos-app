// Simple POS — all data persisted in localStorage. No backend required.

const STORAGE_ITEMS = "pos_items";
const STORAGE_SALES = "pos_sales";

const defaultItems = [
  { id: "1", name: "Coffee", price: 60, category: "Beverages", stock: 50 },
  { id: "2", name: "Sandwich", price: 120, category: "Food", stock: 20 },
  { id: "3", name: "Water Bottle", price: 20, category: "Beverages", stock: 100 },
  { id: "4", name: "Notebook", price: 45, category: "Stationery", stock: 30 },
  { id: "5", name: "Pen", price: 10, category: "Stationery", stock: 200 },
];

function loadItems() {
  const raw = localStorage.getItem(STORAGE_ITEMS);
  if (!raw) {
    localStorage.setItem(STORAGE_ITEMS, JSON.stringify(defaultItems));
    return [...defaultItems];
  }
  return JSON.parse(raw);
}
function saveItems(items) {
  localStorage.setItem(STORAGE_ITEMS, JSON.stringify(items));
}
function loadSales() {
  const raw = localStorage.getItem(STORAGE_SALES);
  return raw ? JSON.parse(raw) : [];
}
function saveSales(sales) {
  localStorage.setItem(STORAGE_SALES, JSON.stringify(sales));
}

let items = loadItems();
let cart = []; // { id, name, price, qty }

const fmt = (n) => `₹${n.toFixed(2)}`;

// ---------- Catalog rendering ----------
const itemGrid = document.getElementById("itemGrid");
const searchInput = document.getElementById("search");
const categoryFilter = document.getElementById("categoryFilter");

function refreshCategoryFilter() {
  const cats = [...new Set(items.map((i) => i.category).filter(Boolean))];
  categoryFilter.innerHTML =
    '<option value="">All Categories</option>' +
    cats.map((c) => `<option value="${c}">${c}</option>`).join("");
}

function renderCatalog() {
  const q = searchInput.value.trim().toLowerCase();
  const cat = categoryFilter.value;
  const filtered = items.filter((i) => {
    const matchesQ = !q || i.name.toLowerCase().includes(q);
    const matchesCat = !cat || i.category === cat;
    return matchesQ && matchesCat;
  });
  itemGrid.innerHTML = filtered
    .map((i) => {
      const outOfStock = i.stock !== undefined && i.stock !== null && i.stock !== "" && Number(i.stock) <= 0;
      return `<div class="item-card ${outOfStock ? "out-of-stock" : ""}" data-id="${i.id}">
        <div class="name">${i.name}</div>
        <div class="price">${fmt(Number(i.price))}</div>
        ${i.stock !== undefined && i.stock !== null && i.stock !== "" ? `<div class="stock">Stock: ${i.stock}</div>` : ""}
      </div>`;
    })
    .join("");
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
  if (line) line.qty += 1;
  else cart.push({ id: item.id, name: item.name, price: Number(item.price), qty: 1 });
  renderCart();
}

function changeQty(id, delta) {
  const line = cart.find((c) => c.id === id);
  if (!line) return;
  line.qty += delta;
  if (line.qty <= 0) cart = cart.filter((c) => c.id !== id);
  renderCart();
}

function renderCart() {
  cartItemsEl.innerHTML = cart
    .map(
      (c) => `<div class="cart-line" data-id="${c.id}">
        <span>${c.name}</span>
        <span class="qty-controls">
          <button data-action="dec">-</button>
          <span> ${c.qty} </span>
          <button data-action="inc">+</button>
        </span>
        <span>${fmt(c.price * c.qty)}</span>
      </div>`
    )
    .join("") || "<p style='color:#888'>Cart is empty</p>";
  computeTotals();
}

cartItemsEl.addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const line = e.target.closest(".cart-line");
  const id = line.dataset.id;
  changeQty(id, btn.dataset.action === "inc" ? 1 : -1);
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

  return { subtotal, discountPct, discountAmt, taxPct, taxAmt, total };
}
discountInput.addEventListener("input", computeTotals);
taxInput.addEventListener("input", computeTotals);

document.getElementById("btnClearCart").addEventListener("click", () => {
  cart = [];
  renderCart();
});

// ---------- Checkout ----------
document.getElementById("btnCheckout").addEventListener("click", () => {
  if (cart.length === 0) {
    alert("Cart is empty");
    return;
  }
  const totals = computeTotals();

  // deduct stock where tracked
  cart.forEach((c) => {
    const item = items.find((i) => i.id === c.id);
    if (item && item.stock !== undefined && item.stock !== null && item.stock !== "") {
      item.stock = Math.max(0, Number(item.stock) - c.qty);
    }
  });
  saveItems(items);

  const sale = {
    id: Date.now().toString(),
    date: new Date().toISOString(),
    lines: [...cart],
    ...totals,
  };
  const sales = loadSales();
  sales.unshift(sale);
  saveSales(sales);

  showReceipt(sale);
  cart = [];
  discountInput.value = 0;
  renderCart();
  renderCatalog();
});

// ---------- Receipt ----------
const receiptModal = document.getElementById("receiptModal");
const receiptContent = document.getElementById("receiptContent");

function showReceipt(sale) {
  receiptContent.innerHTML = `
    <div>Date: ${new Date(sale.date).toLocaleString()}</div>
    <hr />
    ${sale.lines
      .map(
        (l) => `<div class="line"><span>${l.name} x${l.qty}</span><span>${fmt(l.price * l.qty)}</span></div>`
      )
      .join("")}
    <hr />
    <div class="line"><span>Subtotal</span><span>${fmt(sale.subtotal)}</span></div>
    <div class="line"><span>Discount (${sale.discountPct}%)</span><span>-${fmt(sale.discountAmt)}</span></div>
    <div class="line"><span>Tax (${sale.taxPct}%)</span><span>${fmt(sale.taxAmt)}</span></div>
    <div class="line"><strong>Total</strong><strong>${fmt(sale.total)}</strong></div>
  `;
  receiptModal.classList.remove("hidden");
}
document.getElementById("closeReceipt").addEventListener("click", () => receiptModal.classList.add("hidden"));
document.getElementById("printReceipt").addEventListener("click", () => window.print());

// ---------- Manage Items ----------
const manageModal = document.getElementById("manageModal");
const itemForm = document.getElementById("itemForm");
const itemTableBody = document.getElementById("itemTableBody");

document.getElementById("btnManage").addEventListener("click", () => {
  renderItemTable();
  manageModal.classList.remove("hidden");
});
document.getElementById("closeManage").addEventListener("click", () => manageModal.classList.add("hidden"));

function renderItemTable() {
  itemTableBody.innerHTML = items
    .map(
      (i) => `<tr data-id="${i.id}">
        <td>${i.name}</td>
        <td>${fmt(Number(i.price))}</td>
        <td>${i.category || ""}</td>
        <td>${i.stock ?? ""}</td>
        <td><button data-action="delete">Delete</button></td>
      </tr>`
    )
    .join("");
}

itemTableBody.addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const id = e.target.closest("tr").dataset.id;
  items = items.filter((i) => i.id !== id);
  saveItems(items);
  renderItemTable();
  refreshCategoryFilter();
  renderCatalog();
});

itemForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = document.getElementById("itemName").value.trim();
  const price = Number(document.getElementById("itemPrice").value);
  const category = document.getElementById("itemCategory").value.trim();
  const stock = document.getElementById("itemStock").value;

  if (!name || isNaN(price)) return;

  items.push({
    id: Date.now().toString(),
    name,
    price,
    category,
    stock: stock === "" ? null : Number(stock),
  });
  saveItems(items);
  itemForm.reset();
  renderItemTable();
  refreshCategoryFilter();
  renderCatalog();
});

// ---------- Sales History ----------
const historyModal = document.getElementById("historyModal");
const historyList = document.getElementById("historyList");

document.getElementById("btnHistory").addEventListener("click", () => {
  const sales = loadSales();
  historyList.innerHTML =
    sales
      .map(
        (s) => `<div class="sale">
          <div class="head"><span>${new Date(s.date).toLocaleString()}</span><span>${fmt(s.total)}</span></div>
          <div>${s.lines.map((l) => `${l.name} x${l.qty}`).join(", ")}</div>
        </div>`
      )
      .join("") || "<p>No sales yet</p>";
  historyModal.classList.remove("hidden");
});
document.getElementById("closeHistory").addEventListener("click", () => historyModal.classList.add("hidden"));

// ---------- Init ----------
refreshCategoryFilter();
renderCatalog();
renderCart();
