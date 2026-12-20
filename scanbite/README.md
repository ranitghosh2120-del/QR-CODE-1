# ScanBite Café — QR Table Ordering Website

A complete, ready-to-host QR code table-ordering website.

- Customers scan the QR code on their table → menu opens with that table already selected → they add dishes, enter name/phone, and place the order.
- Hotel/café staff open **Admin**, log in with a PIN, and see every order appear within a few seconds — table number, name, phone, items and total — on any phone or computer.
- Staff can move orders through **Pending → Preparing → Ready → Completed**, edit menu prices, mark dishes sold out, add new dishes, and see today's sales.
- No packages to install: it uses only Node.js built-ins, so hosting is simple and reliable.

You need **Node.js 18 or newer**. Nothing else.

---

## 1. Run it on your own computer (test first)

1. Install Node.js from https://nodejs.org (choose the LTS version).
2. Unzip this project and open a terminal inside the `scanbite` folder.
3. Run:

   ```bash
   node server.js
   ```

4. Open http://localhost:3000 in your browser.
5. Click **Admin** (top right). The first time, it asks you to **set a 6–8 digit staff PIN** — choose one and remember it. After that, staff log in with that PIN.
6. Place a test order from the menu, then open Admin — you will see the order there.

To stop the server, press `Ctrl + C` in the terminal.

> Testing from your phone on the same Wi-Fi: run the server on your computer, find your computer's local IP (e.g. `192.168.1.5`), and open `http://192.168.1.5:3000/?table=1` on the phone.

---

## 2. Host it free on Render (recommended)

Render gives you a public link like `https://scanbite-cafe.onrender.com` that anyone can open — this is the link your table QR codes will point to.

1. Create a free account at https://render.com
2. Put this `scanbite` folder on GitHub (create a new repository and upload the files), **or** use Render's manual deploy options if available to you.
   - Do **not** upload a real PIN. The `.gitignore` already keeps your saved data (`data/data.json`) and `.env` out of GitHub.
3. In Render, click **New → Web Service** and connect your GitHub repository.
4. Use these settings:
   - **Runtime / Environment:** Node
   - **Build Command:** *(leave empty — nothing to install)*
   - **Start Command:** `node server.js`
   - **Instance Type:** Free
5. Open **Environment** (environment variables) and add:
   - `ADMIN_PIN` = your chosen 6–8 digit staff PIN (for example `482913` — use your own, not this example)
   - You do **not** need to set `PORT` — Render sets it automatically.
6. Click **Create Web Service** and wait for the deploy to finish. Render shows your public link, e.g. `https://scanbite-cafe.onrender.com`
7. Open the link, click **Admin**, and log in with the PIN you set. Place a test order from your phone (scan/open the link) and confirm it appears in Admin on another device. 

**Alternatives:** Railway (https://railway.app) works the same way — New Project → deploy from GitHub → start command `node server.js` → add the `ADMIN_PIN` variable. A small VPS also works: install Node 18+, copy the folder, run `ADMIN_PIN=yourpin node server.js` (use a process manager like `pm2` and a reverse proxy with HTTPS for real use).

### ⚠️ Important: saving orders on free hosting

Orders, menu changes and the PIN (if set on screen) are saved in a file called `data.json` inside the `DATA_DIR` folder (default `./data`).

- **Free tiers usually have a temporary (ephemeral) disk.** When the service restarts, sleeps, or redeploys, `data.json` can be erased — old orders and menu changes would be lost, and the menu resets to the original 12 dishes.
- Setting `ADMIN_PIN` as an environment variable (step 5 above) means your PIN always survives restarts — do that.
- For real hotel use where order history must not be lost, either:
  - add a **persistent disk/volume** on your host (Render/Railway offer this on paid plans) and set `DATA_DIR` to that disk's path (e.g. `DATA_DIR=/var/data`), or
  - use a VPS, where the disk is permanent.
- Free services may also "sleep" when idle, so the first visit after a while can take ~30–60 seconds to load. A paid instance or VPS avoids this.

For a college demo and light real use, the free tier is fine — just know about the reset behaviour above.

---

## 3. Make the table QR codes

Each table's QR code is simply a link to your site with the table number:

```
https://YOUR-DOMAIN/?table=1
https://YOUR-DOMAIN/?table=2
https://YOUR-DOMAIN/?table=3
```

(Replace `YOUR-DOMAIN` with your real link, e.g. `scanbite-cafe.onrender.com`.)

**Easiest way:** open your hosted site → **Table QR Codes** tab → choose how many tables → **Generate QR Codes** → **Print**. Cut out the cards and place one on each table. The QR codes are generated from your site's own address automatically, so they are always correct.

When a customer scans the Table 4 card, the menu opens with **Table 4** already selected, and their order shows as Table 4 in Admin.

---

## 4. How staff use Admin

1. Open the website on any phone/computer.
2. Tap **Admin** (top right, always visible) or **Admin Dashboard**.
3. Enter the staff PIN and log in. (First time only, if no `ADMIN_PIN` was set: the screen asks you to create the PIN.)
4. New orders appear automatically every few seconds with a **NEW** badge. Use the buttons on each order to mark it **Preparing**, **Ready**, then **Completed**. The customer sees the same status on their **My Order** tracking screen.
5. In **Menu Management** (same page) you can change prices, mark a dish sold out/available, and add new dishes.
6. Tap **Log Out** when done, especially on a shared device.

Keep the PIN private — anyone with it can see customer names/phone numbers and change the menu. Wrong-PIN guessing is rate-limited (locked for 10 minutes after 10 wrong tries).

---

## Settings (environment variables)

| Variable    | Meaning                                                                 |
|-------------|-------------------------------------------------------------------------|
| `PORT`      | Port to listen on. Default `3000`. Most hosts set this automatically.  |
| `ADMIN_PIN` | Staff PIN (6–8 digits). Recommended. If unset, first Admin visit sets it on screen (stored hashed, never as plain text). |
| `DATA_DIR`  | Folder for `data.json` (orders + menu). Default `./data`. Point it at a persistent disk in production. |

See `.env.example` for a template.

## Project structure

```
scanbite/
├── server.js          ← the whole backend (Node built-ins only, no npm install)
├── package.json       ← start script: node server.js
├── public/
│   └── index.html     ← the whole frontend (menu, cart, tracking, Admin, QR codes)
├── data/              ← data.json is created here on first run (orders + menu)
├── .env.example
└── README.md          ← this file
```

## Notes & limitations

- Prices and GST (5%) are calculated on the server, so customers cannot tamper with totals.
- Customer order tracking uses the order code (e.g. `SB-A1B2C3`) shown after checkout.
- Payment is not included — customers pay at the counter / to staff as usual. An online payment gateway can be added later.
- Food photos load from Unsplash; if a photo fails to load, the card still shows cleanly with a dark background.
- The QR generator loads a small library from a CDN; if it cannot load, the tab shows the table links so you can paste them into any free QR generator.
