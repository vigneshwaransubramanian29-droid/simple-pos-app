# Simple POS

A lightweight, static Point-of-Sale web app. No backend, no database server — runs entirely
in the browser using `localStorage` for item catalog and sales history.

## Features
- Item catalog with search + category filter
- Cart with quantity controls
- Discount % and Tax % calculation
- Checkout with printable receipt
- Stock tracking (optional per item)
- Sales history log
- Manage items (add/delete) via built-in UI — no code changes needed

## Run locally
Just open `index.html` in a browser, or serve the folder with any static server:

```
npx serve .
```

## Data persistence
All data (items + sales) is stored in the browser's `localStorage`. It is per-browser/device —
clearing browser data will reset it. There is no server, so nothing is shared between devices.

## Hosting
Deployed via GitHub Pages (static hosting only — free for public repos).
