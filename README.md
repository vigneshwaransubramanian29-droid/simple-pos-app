# Simple POS

A lightweight, static Point-of-Sale web app for small stores. No backend, no database server —
runs entirely in the browser and stores data in `localStorage`.

**Live:** https://vigneshwaransubramanian29-droid.github.io/simple-pos-app/

## Devices

Mobile-first — designed for phone use at the counter, and scales up to tablet and laptop.

- **Phone:** catalog fills the screen, cart is a slide-up sheet with a sticky bar showing
  item count and running total; navigation collapses into a menu. Add to home screen for a
  full-screen app feel.
- **Tablet:** same flow with a wider item grid and centred dialogs.
- **Laptop (≥1000px):** cart docks permanently to the right, full navigation bar, compact controls.

All tap targets are at least 44px on touch devices, and inputs use a 16px font so iOS does not
zoom when focusing a field.

## Features

**Selling**
- Item catalog with search and category filter
- Cart with quantity controls and per-line remove
- Discount % and Tax % applied per sale
- Payment methods: Cash, Card, UPI
- Cash tendering with quick-cash buttons and automatic change calculation
- Underpayment is blocked; optional customer name/phone per sale
- Printable receipt with store name and custom footer

**Counter layout**
- Best-selling items float to the front automatically
- Press and hold any tile (or click-drag on a laptop) to move it anywhere in the grid —
  put your top sellers under your thumb
- Your arrangement is saved and survives reloads; reset to automatic from Settings

**Security**
- Optional PIN lock, **off by default** — the app is fully usable out of the box
- Turn it on in Settings to require a PIN for Today, Sales History, Manage Items and Settings
- A master password unlocks if the PIN is forgotten

**Inventory**
- Optional stock tracking per item
- Cart cannot exceed available stock; out-of-stock items are not sellable
- Low-stock highlighting (≤5 remaining)
- Add, edit and delete items from the built-in UI — no code changes needed

**Reporting**
- Today's summary: sale count, items sold, revenue, average sale, breakdown by payment
  method, top-selling items, low-stock list
- Full sales history with bill numbers
- Export sales to CSV for accounting

**Data safety**
- Export/import a full JSON backup (items + sales + settings)
- Configurable store name, currency symbol, default tax rate and receipt footer

## Run locally

Open `index.html` directly in a browser, or serve the folder:

```
python -m http.server 4321
# then visit http://localhost:4321
```

## Data persistence — important

All data is stored in the browser's `localStorage`. This means:

- Data is **per browser and per device** — it is not shared between phone and desktop.
- Clearing browser data / site data will **erase items and sales**.
- There is no server, no sync, and no multi-user support.

Use **Settings → Export Backup** regularly, especially before clearing browser data or
switching devices.

## Hosting

Deployed with GitHub Pages, which serves static files only. That is sufficient here because
the app has no server-side component.
