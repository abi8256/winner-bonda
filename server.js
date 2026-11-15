const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bot = require("./telegram");

process.on("uncaughtException", (err) => {
  console.error("[server] Uncaught exception:", err && err.message ? err.message : err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[server] Unhandled rejection:", reason && reason.message ? reason.message : reason);
});

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const ADMIN_FILE = path.join(DATA_DIR, "admin.json");
const PORT = process.env.PORT || 3000;
const MAX_BODY = 12 * 1024 * 1024;

const DEFAULT_PRODUCTS = [
  { id: "p1", catalog: "Jeans", name: "Baggy Blue Jeans", price: 1200, img: "product image/baggy jens.jpg", published: true },
  { id: "p2", catalog: "Jeans", name: "Baggy Jeans Dark Wash", price: 1350, img: "product image/baggy jens 2.jpg", published: true },
  { id: "p3", catalog: "Jeans", name: "Baggy Jeans Light Wash", price: 1500, img: "product image/baggy jens 3.jpg", published: true },
  { id: "p4", catalog: "Hoody", name: "Classic Grey Hoody", price: 900, img: "product image/hoody.jpg", published: true },
  { id: "p5", catalog: "Hoody", name: "Black Zip-Up Hoody", price: 1100, img: "product image/zipup.jpg", published: true },
  { id: "p6", catalog: "Hoody", name: "Zip-Up Hoody — Grey", price: 1250, img: "product image/zipup2.jpg", published: true },
  { id: "p7", catalog: "Hoody", name: "Zip-Up Hoody — Beige", price: 1250, img: "product image/zipup3.jpg", published: true },
  { id: "p8", catalog: "Tuta", name: "Baggy Tuta — Navy", price: 1700, img: "product image/baggy tuta.jpg", published: true },
  { id: "p9", catalog: "Tuta", name: "Baggy Tuta — Grey", price: 1800, img: "product image/baggy tuta 2.jpg", published: true },
  { id: "p10", catalog: "Tuta", name: "Baggy Tuta — Black", price: 1750, img: "product image/baggy tuta 3.jpg", published: true },
  { id: "p11", catalog: "Tuta", name: "Baggy Tuta — Blue", price: 1650, img: "product image/baggy tuta 4.jpg", published: true },
];

const STATUSES = ["new", "confirmed", "collected", "cancelled"];

function loadDB() {
  try {
    const db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    if (!Array.isArray(db.products)) db.products = DEFAULT_PRODUCTS.slice();
    if (!Array.isArray(db.reservations)) db.reservations = [];
    return db;
  } catch (e) {
    return { products: DEFAULT_PRODUCTS.map((p) => ({ ...p })), reservations: [] };
  }
}

function saveDB(db) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

const db = loadDB();

/* ---------------- Admin Authentication ---------------- */
function hashPassword(password, salt) {
  if (!salt) salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== "string" || !stored.includes(":")) return false;
  try {
    const [salt, key] = stored.split(":");
    const keyBuffer = Buffer.from(key, "hex");
    const derivedKey = crypto.scryptSync(password, salt, 64);
    return crypto.timingSafeEqual(keyBuffer, derivedKey);
  } catch (e) {
    return false;
  }
}

function loadAdmin() {
  try {
    if (fs.existsSync(ADMIN_FILE)) {
      const data = JSON.parse(fs.readFileSync(ADMIN_FILE, "utf8"));
      if (data && data.username && data.passwordHash) return data;
    }
  } catch (e) {}

  const defaultAdmin = {
    username: "admin",
    passwordHash: hashPassword("admin123"),
    updatedAt: new Date().toISOString(),
  };
  saveAdmin(defaultAdmin);
  return defaultAdmin;
}

const SESSIONS_FILE = path.join(DATA_DIR, "sessions.json");

function saveAdmin(data) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = ADMIN_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, ADMIN_FILE);
}

let adminAccount = loadAdmin();

function loadSessions() {
  try {
    if (fs.existsSync(SESSIONS_FILE)) {
      const data = JSON.parse(fs.readFileSync(SESSIONS_FILE, "utf8"));
      const map = new Map();
      const now = Date.now();
      if (data && typeof data === "object") {
        for (const [token, sess] of Object.entries(data)) {
          if (sess && sess.expiresAt > now) {
            map.set(token, sess);
          }
        }
      }
      return map;
    }
  } catch (e) {}
  return new Map();
}

function saveSessions(sessionsMap) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const obj = {};
    for (const [k, v] of sessionsMap.entries()) {
      if (v && v.expiresAt > Date.now()) {
        obj[k] = v;
      }
    }
    const tmp = SESSIONS_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, SESSIONS_FILE);
  } catch (e) {}
}

const sessions = loadSessions();

function parseCookies(req) {
  const list = {};
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return list;
  cookieHeader.split(";").forEach((cookie) => {
    const parts = cookie.split("=");
    const name = parts[0]?.trim();
    if (!name) return;
    list[name] = decodeURIComponent(parts.slice(1).join("=").trim());
  });
  return list;
}

function getSession(req) {
  let token = null;
  const authHeader = req.headers["authorization"];
  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.slice(7).trim();
  }
  if (!token) {
    const cookies = parseCookies(req);
    token = cookies.admin_session;
  }
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(token);
    saveSessions(sessions);
    return null;
  }
  return session;
}

function requireAuth(req, res) {
  const session = getSession(req);
  if (!session) {
    json(res, 401, { error: "Authentication required. Please log in." });
    return null;
  }
  return session;
}

function json(res, code, obj, headers = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    ...headers,
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("Request too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function decorate(db, product) {
  const reserved = db.reservations.some(
    (r) =>
      (r.productId && product.id ? r.productId === product.id : r.item === product.name) &&
      r.status !== "cancelled"
  );
  return { ...product, reserved };
}

function makeRef() {
  return "WB-" + Date.now().toString().slice(-6) + Math.floor(Math.random() * 90 + 10);
}

/* ---------------- API ---------------- */
async function handleApi(req, res, pathname) {
  // GET /api/health (Health check / Keep-Alive)
  if (req.method === "GET" && (pathname === "/api/health" || pathname === "/health")) {
    return json(res, 200, { ok: true, status: "healthy", timestamp: new Date().toISOString() });
  }

  // GET /api/auth/me
  if (req.method === "GET" && pathname === "/api/auth/me") {
    const session = getSession(req);
    if (session) {
      return json(res, 200, { authenticated: true, username: session.username });
    }
    return json(res, 200, { authenticated: false });
  }

  // POST /api/auth/login
  if (req.method === "POST" && pathname === "/api/auth/login") {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { error: "Bad request" }); }
    const { username, password } = body || {};
    if (!username || !password) {
      return json(res, 400, { error: "Username and password are required" });
    }
    const cleanUser = String(username).trim();
    if (cleanUser.toLowerCase() !== adminAccount.username.toLowerCase() || !verifyPassword(String(password), adminAccount.passwordHash)) {
      return json(res, 401, { error: "Invalid username or password" });
    }
    const token = crypto.randomBytes(32).toString("hex");
    const maxAge = 7 * 24 * 60 * 60; // 7 days in seconds
    sessions.set(token, {
      username: adminAccount.username,
      expiresAt: Date.now() + maxAge * 1000,
    });
    saveSessions(sessions);
    const cookieVal = `admin_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
    return json(res, 200, { ok: true, username: adminAccount.username, token }, { "Set-Cookie": cookieVal });
  }

  // POST /api/auth/logout
  if (req.method === "POST" && pathname === "/api/auth/logout") {
    const cookies = parseCookies(req);
    const token = cookies.admin_session;
    if (token) sessions.delete(token);
    const authHeader = req.headers["authorization"];
    if (authHeader && authHeader.startsWith("Bearer ")) {
      sessions.delete(authHeader.slice(7).trim());
    }
    saveSessions(sessions);
    return json(res, 200, { ok: true }, { "Set-Cookie": "admin_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" });
  }

  // POST /api/auth/change-password
  if (req.method === "POST" && pathname === "/api/auth/change-password") {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { error: "Bad request" }); }
    const { currentPassword, newPassword } = body || {};
    if (!currentPassword || !newPassword) {
      return json(res, 400, { error: "Current password and new password are required" });
    }
    if (!verifyPassword(String(currentPassword), adminAccount.passwordHash)) {
      return json(res, 400, { error: "Current password is incorrect" });
    }
    if (String(newPassword).length < 4) {
      return json(res, 400, { error: "New password must be at least 4 characters long" });
    }
    adminAccount.passwordHash = hashPassword(String(newPassword));
    adminAccount.updatedAt = new Date().toISOString();
    saveAdmin(adminAccount);

    const token = crypto.randomBytes(32).toString("hex");
    const maxAge = 7 * 24 * 60 * 60;
    sessions.set(token, {
      username: adminAccount.username,
      expiresAt: Date.now() + maxAge * 1000,
    });
    saveSessions(sessions);
    const cookieVal = `admin_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
    return json(res, 200, { ok: true, message: "Password updated successfully", token, username: adminAccount.username }, { "Set-Cookie": cookieVal });
  }

  // GET /api/products (Public)
  if (req.method === "GET" && pathname === "/api/products") {
    return json(res, 200, db.products.map((p) => decorate(db, p)));
  }

  // POST /api/products (Admin only)
  if (req.method === "POST" && pathname === "/api/products") {
    if (!requireAuth(req, res)) return;
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { error: "Bad request" }); }
    if (!body.name || !body.catalog || !body.price || !body.img) {
      return json(res, 400, { error: "Name, category, price and photo are required" });
    }
    const product = {
      id: "p" + Date.now(),
      name: String(body.name).trim(),
      catalog: String(body.catalog),
      price: Number(body.price),
      img: String(body.img),
      published: body.published !== false,
    };
    db.products.push(product);
    saveDB(db);
    bot.onProduct(product);
    return json(res, 201, decorate(db, product));
  }

  // PUT /api/products/:id (Admin only)
  let m = pathname.match(/^\/api\/products\/([^/]+)$/);
  if (req.method === "PUT" && m) {
    if (!requireAuth(req, res)) return;
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { error: "Bad request" }); }
    const idx = db.products.findIndex((p) => p.id === m[1]);
    if (idx === -1) return json(res, 404, { error: "Product not found" });
    db.products[idx] = { ...db.products[idx], ...body, id: db.products[idx].id };
    saveDB(db);
    return json(res, 200, decorate(db, db.products[idx]));
  }

  // DELETE /api/products/:id (Admin only)
  if (req.method === "DELETE" && m) {
    if (!requireAuth(req, res)) return;
    const before = db.products.length;
    db.products = db.products.filter((p) => p.id !== m[1]);
    if (db.products.length === before) return json(res, 404, { error: "Product not found" });
    saveDB(db);
    return json(res, 200, { ok: true });
  }

  // GET /api/reservations (Admin only)
  if (req.method === "GET" && pathname === "/api/reservations") {
    if (!requireAuth(req, res)) return;
    return json(res, 200, db.reservations);
  }

  // POST /api/reservations (Public)
  if (req.method === "POST" && pathname === "/api/reservations") {
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { error: "Bad request" }); }
    if (!body.name || !body.phone || !body.item) {
      return json(res, 400, { error: "Name, phone and piece are required" });
    }
    const product = db.products.find((p) => (body.productId ? p.id === body.productId : p.name === String(body.item)));
    if (!product) return json(res, 400, { error: "That piece is no longer in the shop. Please pick another one." });
    if (decorate(db, product).reserved) {
      return json(res, 409, { error: "This piece is already reserved by someone else. Please pick another one." });
    }
    const reservation = {
      ref: makeRef(),
      name: String(body.name).trim(),
      phone: String(body.phone).trim(),
      item: String(body.item),
      payment: body.payment === "Half payment" ? "Half payment" : "Full payment",
      screenshot: body.screenshot || "",
      status: "new",
      date: new Date().toISOString(),
    };
    if (product) {
      reservation.productId = product.id;
      reservation.catalog = product.catalog;
      reservation.price = product.price;
      reservation.img = product.img;
    }
    db.reservations.push(reservation);
    saveDB(db);
    bot.onReservation(reservation);
    return json(res, 201, reservation);
  }

  // PUT /api/reservations/:ref (Admin only)
  m = pathname.match(/^\/api\/reservations\/([^/]+)$/);
  if (req.method === "PUT" && m) {
    if (!requireAuth(req, res)) return;
    let body;
    try { body = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { error: "Bad request" }); }
    const item = db.reservations.find((r) => r.ref === decodeURIComponent(m[1]));
    if (!item) return json(res, 404, { error: "Reservation not found" });
    if (body.status && STATUSES.includes(body.status)) item.status = body.status;
    if (body.cancelReason !== undefined) item.cancelReason = String(body.cancelReason).trim();
    saveDB(db);
    return json(res, 200, item);
  }

  // DELETE /api/reservations/:ref (Admin only)
  if (req.method === "DELETE" && m) {
    if (!requireAuth(req, res)) return;
    const ref = decodeURIComponent(m[1]);
    const before = db.reservations.length;
    db.reservations = db.reservations.filter((r) => r.ref !== ref);
    if (db.reservations.length === before) return json(res, 404, { error: "Reservation not found" });
    saveDB(db);
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { error: "Not found" });
}

/* ---------------- Static ---------------- */
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
};

function serveStatic(req, res, pathname) {
  if (pathname === "/") pathname = "/index.html";
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch (e) { return notFound(res); }
  const filePath = path.normalize(path.join(ROOT, decoded));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) return notFound(res);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": TYPES[ext] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });
}

function notFound(res) {
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const pathname = url.pathname;

  try {
    if (pathname.startsWith("/api/")) {
      await handleApi(req, res, pathname);
    } else {
      serveStatic(req, res, pathname);
    }
  } catch (err) {
    json(res, 500, { error: "Server error" });
  }
});

server.listen(PORT, () => {
  console.log("WINER BONDA running at http://localhost:" + PORT);
  console.log("Owner dashboard: http://localhost:" + PORT + "/admin.html (Login: " + adminAccount.username + " / admin123)");
  bot.start({
    storeName: "WINER BONDA",
    listReservations: () => db.reservations,
    findReservation: (ref) => db.reservations.find((r) => r.ref === ref),
    setStatus: (ref, status, reason) => {
      const item = db.reservations.find((r) => r.ref === ref);
      if (!item) return null;
      item.status = status;
      if (reason !== undefined) item.cancelReason = reason;
      saveDB(db);
      return item;
    },
    listProducts: () => db.products,
  });
});
