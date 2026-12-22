'use strict';
/* Canteen Queue Killer — college canteen pre-order with pickup time. Node 20, zero dependencies. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = parseInt(process.env.PORT || '3000', 10);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'data.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const GST_RATE = 0.05;
const STATUSES = ['Pending', 'Preparing', 'Ready', 'Collected'];
/* Pickup slots: every 10 minutes, 08:00-18:00 canteen hours. */
function validPickupTime(v){const m=/^(\d{2}):(00|10|20|30|40|50)$/.exec(String(v||''));if(!m)return false;const mins=Number(m[1])*60+Number(m[2]);return mins>=8*60&&mins<=18*60;}
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

const img = (id) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=800&q=80`;
const SEED_MENU = [
  { id:'cheeseburger', name:'Classic Cheeseburger', price:149, category:'Burgers & Sandwiches', veg:false, tag:'Bestseller', desc:'Grilled patty, cheddar, house sauce, toasted brioche bun.', image:img('1568901346375-23c9450c58cd'), soldOut:false },
  { id:'paneer-sandwich', name:'Paneer Tikka Sandwich', price:129, category:'Burgers & Sandwiches', veg:true, tag:'Spicy', desc:'Charred paneer tikka, mint mayo, sourdough.', image:img('1528735602780-2552fd46c7af'), soldOut:false },
  { id:'peri-peri-fries', name:'Peri Peri Fries', price:99, category:'Starters', veg:true, tag:'', desc:'Crispy fries dusted with peri peri spice.', image:img('1541592106381-b31e9677c0e5'), soldOut:false },
  { id:'margherita-pizza', name:'Margherita Pizza', price:249, category:'Pizza & Pasta', veg:true, tag:'Bestseller', desc:'San Marzano tomato, mozzarella, fresh basil.', image:img('1513104890138-7c749659a591'), soldOut:false },
  { id:'alfredo-pasta', name:'Alfredo Pasta', price:229, category:'Pizza & Pasta', veg:true, tag:'', desc:'Creamy parmesan sauce, exotic vegetables, penne.', image:img('1621996346565-e3dbc646d9a9'), soldOut:false },
  { id:'arrabbiata-pasta', name:'Arrabbiata Pasta', price:219, category:'Pizza & Pasta', veg:true, tag:'Spicy', desc:'Slow-cooked tomato, chilli, garlic, basil oil.', image:img('1563379926898-05f4575a45d8'), soldOut:false },
  { id:'butter-chicken', name:'Butter Chicken', price:299, category:'Main Course', veg:false, tag:'Bestseller', desc:'Tandoor chicken in silky tomato-makhani gravy.', image:img('1565557623262-b51c2513a641'), soldOut:false },
  { id:'paneer-butter-masala', name:'Paneer Butter Masala', price:259, category:'Main Course', veg:true, tag:'', desc:'Cottage cheese in rich makhani gravy, kasuri methi.', image:img('1631452180519-c014fe946bc7'), soldOut:false },
  { id:'masala-dosa', name:'Masala Dosa', price:149, category:'Main Course', veg:true, tag:'', desc:'Crisp golden dosa, spiced potato, sambar & chutneys.', image:img('1668236543090-82eba5ee5976'), soldOut:false },
  { id:'cold-coffee', name:'Cold Coffee', price:129, category:'Beverages', veg:true, tag:'', desc:'Blended cold coffee with vanilla ice cream.', image:img('1461023058943-07fcbe16d735'), soldOut:false },
  { id:'mint-mojito', name:'Mint Mojito', price:119, category:'Beverages', veg:true, tag:'', desc:'Fresh mint, lime and soda — a virgin classic.', image:img('1551538827-9c037cb4f32a'), soldOut:false },
  { id:'choco-lava-cake', name:'Choco Lava Cake', price:99, category:'Desserts', veg:true, tag:'Bestseller', desc:'Warm chocolate cake with a molten centre.', image:img('1578985545062-69928b1d9587'), soldOut:false },
];

/* ---------- storage ---------- */
let db;
function loadDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DATA_FILE)) {
    try { db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch { db = null; }
  }
  if (!db || !Array.isArray(db.menu) || !Array.isArray(db.orders)) {
    db = { menu: SEED_MENU, orders: [], pin: null, seq: 1000, tokenSeq: 100 };
    saveDb();
  }
  if (!Number.isInteger(db.seq)) db.seq = 1000;
  if (!Number.isInteger(db.tokenSeq)) db.tokenSeq = 100;
}
function saveDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}
loadDb();

/* ---------- PIN (scrypt hash, never plaintext) ---------- */
function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 64).toString('hex');
  return { salt, hash };
}
function verifyPin(pin, stored) {
  if (!stored || !stored.salt || !stored.hash) return false;
  const hash = crypto.scryptSync(String(pin), stored.salt, 64);
  const expected = Buffer.from(stored.hash, 'hex');
  return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
}
const envPinHash = process.env.ADMIN_PIN ? hashPin(process.env.ADMIN_PIN) : null;
const pinConfigured = () => Boolean(envPinHash || db.pin);
function checkPin(pin) {
  if (envPinHash) return verifyPin(pin, envPinHash);
  return verifyPin(pin, db.pin);
}
const validPinFormat = (pin) => /^\d{6,8}$/.test(String(pin || ''));

/* ---------- sessions + login rate limit ---------- */
const sessions = new Map(); // token -> expiry
const loginAttempts = new Map(); // ip -> {count, lockedUntil}
function createSession() {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + TOKEN_TTL_MS);
  return token;
}
function isAuthed(req) {
  let token = null;
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) token = auth.slice(7);
  if (!token && req.headers.cookie) {
    const m = req.headers.cookie.match(/(?:^|;\s*)scanbite_admin=([a-f0-9]+)/);
    if (m) token = m[1];
  }
  if (!token) return false;
  const exp = sessions.get(token);
  if (!exp || exp < Date.now()) { sessions.delete(token); return false; }
  return true;
}

/* ---------- helpers ---------- */
function sendJson(res, status, obj, extraHeaders) {
  if (res.headersSent || res.writableEnded) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  }, extraHeaders || {}));
  res.end(body);
}
const fail = (res, status, message) => sendJson(res, status, { error: message });

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 100 * 1024) { reject(new Error('Body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}
const money = (n) => Math.round(n * 100) / 100;
function publicOrder(o) { return o; }

/* ---------- API ---------- */
async function api(req, res, url) {
  const p = url.pathname;

  if (req.method === 'GET' && p === '/api/health') return sendJson(res, 200, { ok: true, service: 'canteen-queue-killer' });
  if (req.method === 'GET' && p === '/api/menu') return sendJson(res, 200, { items: db.menu });
  if (req.method === 'GET' && p === '/api/admin/status') return sendJson(res, 200, { pinConfigured: pinConfigured(), authenticated: isAuthed(req) });

  if (req.method === 'POST' && p === '/api/orders') {
    const b = await readBody(req);
    let table = null;
    if (b.table !== undefined && b.table !== null && b.table !== '') {
      table = parseInt(b.table, 10);
      if (!Number.isInteger(table) || table < 1 || table > 50) return fail(res, 400, 'Please select a valid table number (1-50).');
    }
    const pickupTime = String(b.pickupTime || '').trim();
    if (!validPickupTime(pickupTime)) return fail(res, 400, 'Please choose a valid pickup time slot (every 10 minutes, 8:00 AM to 6:00 PM).');
    const name = String(b.name || '').trim();
    if (name.length < 2 || name.length > 60) return fail(res, 400, 'Please enter your name.');
    const phone = String(b.phone || '').trim();
    if (!/^[+0-9][0-9\s-]{9,14}$/.test(phone) || phone.replace(/\D/g, '').length < 10) return fail(res, 400, 'Please enter a valid phone number.');
    if (!Array.isArray(b.items) || !b.items.length) return fail(res, 400, 'Your cart is empty.');
    const items = [];
    for (const line of b.items) {
      const item = db.menu.find((m) => m.id === line.id);
      const qty = parseInt(line.qty, 10);
      if (!item) return fail(res, 400, 'One item in your cart is no longer available.');
      if (item.soldOut) return fail(res, 400, `${item.name} is sold out.`);
      if (!Number.isInteger(qty) || qty < 1 || qty > 20) return fail(res, 400, 'Invalid quantity.');
      items.push({ id: item.id, name: item.name, price: item.price, qty, lineTotal: money(item.price * qty) });
    }
    const subtotal = money(items.reduce((s, i) => s + i.lineTotal, 0));
    const gst = money(subtotal * GST_RATE);
    db.seq += 1;
    db.tokenSeq += 1;
    const token = 'Q-' + db.tokenSeq;
    const code = 'SB-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const order = {
      id: 'ord-' + db.seq, code, token, table, pickupTime, name, phone,
      classRoll: String(b.classRoll || '').trim().slice(0, 60),
      note: String(b.note || '').slice(0, 200),
      items, subtotal, gst, total: money(subtotal + gst),
      status: 'Pending', createdAt: new Date().toISOString(),
    };
    db.orders.push(order); saveDb();
    return sendJson(res, 201, { order: publicOrder(order) });
  }

  const trackMatch = p.match(/^\/api\/orders\/([A-Za-z0-9-]+)$/);
  if (req.method === 'GET' && trackMatch) {
    const order = db.orders.find((o) => o.code.toUpperCase() === trackMatch[1].toUpperCase());
    if (!order) return fail(res, 404, 'Order not found. Please check the code.');
    return sendJson(res, 200, { order: publicOrder(order) });
  }

  if (req.method === 'POST' && p === '/api/admin/setup') {
    const b = await readBody(req);
    if (pinConfigured()) return fail(res, 409, 'Admin PIN is already set. Please log in.');
    if (!validPinFormat(b.pin)) return fail(res, 400, 'PIN must be 6 to 8 digits.');
    db.pin = hashPin(b.pin); saveDb();
    const token = createSession();
    return sendJson(res, 201, { ok: true, token }, { 'Set-Cookie': cookie(token) });
  }

  if (req.method === 'POST' && p === '/api/admin/login') {
    const ip = req.socket.remoteAddress || 'unknown';
    const rec = loginAttempts.get(ip) || { count: 0, lockedUntil: 0 };
    if (rec.lockedUntil > Date.now()) return fail(res, 429, 'Too many wrong PIN attempts. Please wait 10 minutes and try again.');
    const b = await readBody(req);
    if (!pinConfigured()) return fail(res, 409, 'Admin PIN is not set yet. Please set it first.');
    if (!checkPin(b.pin)) {
      rec.count += 1;
      if (rec.count >= 10) { rec.lockedUntil = Date.now() + 10 * 60 * 1000; rec.count = 0; }
      loginAttempts.set(ip, rec);
      return fail(res, 401, 'Incorrect PIN.');
    }
    loginAttempts.delete(ip);
    const token = createSession();
    return sendJson(res, 200, { ok: true, token }, { 'Set-Cookie': cookie(token) });
  }

  if (req.method === 'POST' && p === '/api/admin/logout') {
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'scanbite_admin=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax' });
  }

  /* everything below needs admin auth */
  if (p.startsWith('/api/admin/')) {
    if (!isAuthed(req)) return fail(res, 401, 'Please log in as admin.');

    if (req.method === 'GET' && p === '/api/admin/orders') {
      const orders = [...db.orders].sort((a, b) => String(a.pickupTime || '99:99').localeCompare(String(b.pickupTime || '99:99')) || String(a.createdAt).localeCompare(String(b.createdAt)));
      return sendJson(res, 200, { orders });
    }
    const orderMatch = p.match(/^\/api\/admin\/orders\/([A-Za-z0-9-]+)$/);
    if (req.method === 'PATCH' && orderMatch) {
      const b = await readBody(req);
      if (b.status === 'Completed') b.status = 'Collected';
      if (!STATUSES.includes(b.status)) return fail(res, 400, 'Invalid status.');
      const order = db.orders.find((o) => o.id === orderMatch[1]);
      if (!order) return fail(res, 404, 'Order not found.');
      order.status = b.status; saveDb();
      return sendJson(res, 200, { order });
    }
    if (req.method === 'POST' && p === '/api/admin/menu') {
      const b = await readBody(req);
      const name = String(b.name || '').trim();
      const price = Number(b.price);
      if (name.length < 2) return fail(res, 400, 'Please enter the item name.');
      if (!Number.isFinite(price) || price <= 0 || price > 100000) return fail(res, 400, 'Please enter a valid price.');
      const item = {
        id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + crypto.randomBytes(2).toString('hex'),
        name, price: money(price),
        category: String(b.category || 'Specials').trim().slice(0, 40) || 'Specials',
        veg: Boolean(b.veg), tag: '', desc: String(b.desc || '').slice(0, 200),
        image: String(b.image || '').slice(0, 500), soldOut: false,
      };
      db.menu.push(item); saveDb();
      return sendJson(res, 201, { item });
    }
    const menuMatch = p.match(/^\/api\/admin\/menu\/([A-Za-z0-9-]+)$/);
    if (req.method === 'PATCH' && menuMatch) {
      const b = await readBody(req);
      const item = db.menu.find((m) => m.id === menuMatch[1]);
      if (!item) return fail(res, 404, 'Menu item not found.');
      if (b.price !== undefined) {
        const price = Number(b.price);
        if (!Number.isFinite(price) || price <= 0 || price > 100000) return fail(res, 400, 'Please enter a valid price.');
        item.price = money(price);
      }
      if (b.soldOut !== undefined) item.soldOut = Boolean(b.soldOut);
      if (b.name !== undefined && String(b.name).trim().length >= 2) item.name = String(b.name).trim();
      saveDb();
      return sendJson(res, 200, { item });
    }
    if (req.method === 'DELETE' && menuMatch) {
      const before = db.menu.length;
      db.menu = db.menu.filter((m) => m.id !== menuMatch[1]);
      if (db.menu.length === before) return fail(res, 404, 'Menu item not found.');
      saveDb();
      return sendJson(res, 200, { ok: true });
    }
  }
  return fail(res, 404, 'Not found.');
}
function cookie(token) {
  return `scanbite_admin=${token}; HttpOnly; Path=/; Max-Age=${TOKEN_TTL_MS / 1000}; SameSite=Lax`;
}

/* ---------- static ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function serveStatic(req, res, url) {
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { rel = '/index.html'; }
  if (rel === '/' || rel === '/favicon.ico') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  const index = path.join(PUBLIC_DIR, 'index.html');
  let target = file;
  let type = MIME[path.extname(file)] || 'application/octet-stream';
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    // SPA-style fallback for unknown non-API paths
    target = index;
    type = MIME['.html'];
  }
  // Read the file BEFORE sending headers, so a missing file can never
  // crash the server with ERR_HTTP_HEADERS_SENT.
  let body;
  try {
    body = fs.readFileSync(target);
  } catch {
    return fail(res, 500, 'Website files are missing on the server. Please make sure the public folder (with index.html) was uploaded.');
  }
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length, 'X-Content-Type-Options': 'nosniff' });
  // Health checks often use HEAD: send headers only, no body.
  if (req.method === 'HEAD') return res.end();
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    return serveStatic(req, res, url);
  } catch (err) {
    // Never crash on an error after a response was already sent
    // (e.g. Render health checks / a client disconnecting early).
    if (res.headersSent || res.writableEnded) {
      try { res.end(); } catch { /* already closed */ }
      return;
    }
    return fail(res, 400, err.message || 'Bad request.');
  }
});
server.on('clientError', (err, socket) => {
  try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch { /* ignore */ }
});
server.listen(PORT, () => console.log(`Canteen Queue Killer running at http://localhost:${PORT}  (data: ${DATA_FILE})`));
