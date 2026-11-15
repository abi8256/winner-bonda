const fs = require("fs");
const path = require("path");

const CONFIG_FILE = path.join(__dirname, "data", "telegram.json");

const STATUS = {
  new: { label: "New", emoji: "🆕" },
  confirmed: { label: "Confirmed", emoji: "✅" },
  collected: { label: "Collected", emoji: "📦" },
  cancelled: { label: "Cancelled (Piece Available)", emoji: "❌" },
};

function loadConfig() {
  try {
    const cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    if (!Array.isArray(cfg.ownerIds)) cfg.ownerIds = [];
    if (!cfg.setupCode) cfg.setupCode = String(Math.floor(100000 + Math.random() * 900000));
    return cfg;
  } catch (e) {
    return {
      token: "",
      shopUrl: "",
      ownerIds: [],
      setupCode: String(Math.floor(100000 + Math.random() * 900000)),
    };
  }
}

let cfg = loadConfig();
let ctx = {};
let offset = 0;
let running = false;
const modes = new Map();
const unauthorizedReplied = new Set();

function saveConfig() {
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  const tmp = CONFIG_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, CONFIG_FILE);
}

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function money(n) {
  return Number(n).toLocaleString("en-US") + " ETB";
}

function when(d) {
  const date = new Date(d);
  if (isNaN(date)) return String(d || "");
  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusText(status) {
  const s = STATUS[status] || STATUS.new;
  return s.emoji + " " + s.label;
}

function shopUrl() {
  return String(cfg.shopUrl || "http://localhost:3000").replace(/\/+$/, "");
}

function storeName() {
  return ctx.storeName || "our store";
}

function isOwner(id) {
  return cfg.ownerIds.map(Number).includes(Number(id));
}

function api(method, params) {
  const base = "https://api.telegram.org/bot" + cfg.token + "/";
  return fetch(base + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params || {}),
  })
    .then((res) => res.json())
    .then((data) => {
      if (!data.ok) throw new Error(data.description || "Telegram API error");
      return data.result;
    })
    .catch((e) => {
      if (e && e.message && /Telegram API error|Invalid/.test(e.message)) throw e;
      throw new Error("Could not reach Telegram: " + (e && e.message ? e.message : e));
    });
}

function apiMultipart(method, formData) {
  const base = "https://api.telegram.org/bot" + cfg.token + "/";
  return fetch(base + method, { method: "POST", body: formData })
    .then((res) => res.json())
    .then((data) => {
      if (!data.ok) throw new Error(data.description || "Telegram API error");
      return data.result;
    });
}

function imagePayload(img) {
  if (!img) return null;
  const src = String(img);
  if (/^https?:\/\//i.test(src)) return { url: src };
  if (src.startsWith("data:")) {
    const comma = src.indexOf(",");
    if (comma === -1) return null;
    const header = src.slice(0, comma);
    const mimeMatch = header.match(/^data:(image\/[a-z0-9.+-]+)/i);
    const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
    try {
      return {
        buffer: Buffer.from(src.slice(comma + 1), "base64"),
        mime: mime,
        filename: "image." + mime.split("/")[1].replace("jpeg", "jpg"),
      };
    } catch (e) {
      return null;
    }
  }
  const full = path.join(__dirname, src.replace(/^[/\\]+/, ""));
  if (fs.existsSync(full) && fs.statSync(full).isFile()) {
    const ext = path.extname(full).slice(1).toLowerCase();
    const mime = ext === "jpg" ? "image/jpeg" : ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "";
    if (!mime) return null;
    return { buffer: fs.readFileSync(full), mime: mime, filename: path.basename(full) };
  }
  return null;
}

function sendMessage(chatId, text, kb) {
  const params = {
    chat_id: chatId,
    text: text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  };
  if (kb) params.reply_markup = kb;
  return api("sendMessage", params);
}

function sendPhoto(chatId, img, caption, kb) {
  const payload = imagePayload(img);
  if (!payload) return sendMessage(chatId, caption, kb);
  if (payload.url) {
    const params = {
      chat_id: chatId,
      photo: payload.url,
      caption: caption.slice(0, 1024),
      parse_mode: "HTML",
    };
    if (kb) params.reply_markup = kb;
    return api("sendPhoto", params);
  }
  const fd = new FormData();
  fd.append("chat_id", String(chatId));
  fd.append("photo", new Blob([payload.buffer], { type: payload.mime }), payload.filename);
  fd.append("caption", caption.slice(0, 1024));
  fd.append("parse_mode", "HTML");
  if (kb) fd.append("reply_markup", JSON.stringify(kb));
  return apiMultipart("sendPhoto", fd);
}

function answer(cq, text) {
  return api("answerCallbackQuery", {
    callback_query_id: cq.id,
    text: text || "",
    show_alert: false,
  }).catch(() => {});
}

function reservationText(r, header) {
  const lines = [header || "🛍 <b>New reservation</b>", ""];
  lines.push("Product: <b>" + esc(r.item) + "</b>" + (r.catalog ? " (" + esc(r.catalog) + ")" : ""));
  if (r.price != null && r.price !== "") lines.push("Price: " + money(r.price));
  lines.push("Customer: <b>" + esc(r.name) + "</b>");
  lines.push("Phone: " + esc(r.phone));
  lines.push("ID: <code>" + esc(r.ref) + "</code>");
  if (r.payment) lines.push("Payment: " + esc(r.payment));
  lines.push("Time: " + when(r.date));
  lines.push("Status: <b>" + statusText(r.status) + "</b>");
  if (r.status === "cancelled" && r.cancelReason) lines.push("Reason: <i>" + esc(r.cancelReason) + "</i>");
  return lines.join("\n");
}

function reservationKeyboard(r) {
  const ref = r.ref || "";
  return {
    inline_keyboard: [
      [
        { text: "🆕 New", callback_data: "s:" + ref + ":new" },
        { text: "✅ Confirm", callback_data: "s:" + ref + ":confirmed" },
        { text: "📦 Collected", callback_data: "s:" + ref + ":collected" },
        { text: "❌ Cancel", callback_data: "s:" + ref + ":cancelled" },
      ],
      [
        { text: "👁 View", callback_data: "v:" + ref },
        { text: "📞 Contact", callback_data: "c:" + ref },
      ],
    ],
  };
}

function menuKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "🛍 Reservations", callback_data: "m:res" },
        { text: "📦 Products", callback_data: "m:prod" },
      ],
      [
        { text: "🔎 Search", callback_data: "m:search" },
        { text: "⚙️ Settings", callback_data: "m:set" },
      ],
    ],
  };
}

function broadcast(text, img, kb) {
  if (!cfg.ownerIds.length) {
    console.log("[bot] No owner registered yet — message not sent. Complete setup with /start " + cfg.setupCode + " from the owner's Telegram account.");
    return Promise.resolve();
  }
  return Promise.all(
    cfg.ownerIds.map((id) =>
      sendPhoto(id, img, text, kb).catch((e) =>
        console.log("[bot] send to " + id + " failed: " + e.message)
      )
    )
  );
}

function notifyOwners(text) {
  if (!cfg.ownerIds.length) return Promise.resolve();
  return Promise.all(
    cfg.ownerIds.map((id) =>
      sendMessage(id, text).catch((e) =>
        console.log("[bot] notify owner " + id + " failed: " + e.message)
      )
    )
  );
}

function onReservation(r) {
  try {
    broadcast(reservationText(r), r.img, reservationKeyboard(r));
  } catch (e) {
    console.log("[bot] reservation notification failed: " + e.message);
  }
}

function onProduct(p) {
  try {
    const text =
      "🆕 <b>New product published</b>\n\n" +
      "Name: <b>" + esc(p.name) + "</b>\n" +
      "Price: " + money(p.price) + "\n" +
      "Category: " + esc(p.catalog) +
      (p.published === false ? "\nVisibility: ⛔ Hidden" : "");
    const reserveUrl = shopUrl() + "#" + String(p.catalog || "").toLowerCase();
    const kb = {
      inline_keyboard: [
        [
          { text: "🛒 Reserve link", url: reserveUrl },
          { text: "📦 Products", callback_data: "m:prod" },
        ],
      ],
    };
    broadcast(text, p.img, kb);
    postToChannel(p, reserveUrl);
  } catch (e) {
    console.log("[bot] product notification failed: " + e.message);
  }
}

let warnedNoChannel = false;

function postToChannel(p, reserveUrl) {
  const channel = String(cfg.channel || "").trim();
  if (!channel) {
    console.log("[bot] No channel configured — add the bot as an admin of your channel, or forward a message from the channel to the bot, to enable auto-posting.");
    if (!warnedNoChannel) {
      warnedNoChannel = true;
      notifyOwners(
        "📢 <b>No channel connected yet</b>\n\nAdd this bot as an <b>admin</b> of your Telegram channel and new products will be posted there automatically. You can also forward any message from your channel here to set it."
      );
    }
    return;
  }
  warnedNoChannel = false;
  if (p.published === false) return;
  const text =
    "🆕 <b>New in the shop!</b>\n\n" +
    "<b>" + esc(p.name) + "</b>\n" +
    "💰 " + money(p.price) + "\n" +
    "📂 " + esc(p.catalog);
  const kb = { inline_keyboard: [[{ text: "🛒 Reserve now", url: reserveUrl }]] };
  sendPhoto(channel, p.img, text, kb).catch((e) =>
    console.log(
      '[bot] Channel post failed: ' + e.message +
      ' — make sure @testwinerbonda_bot is an admin of the channel, or forward a message from the channel to the bot to set it.'
    )
  );
}

function sendWelcome(chatId) {
  modes.delete(chatId);
  return sendMessage(
    chatId,
    "👋 Welcome to <b>" + esc(storeName()) + "</b>!\n\nWhat would you like to do?",
    menuKeyboard()
  );
}

function sendUnauthorized(chatId, userId) {
  let text =
    "⛔ You are not authorized to use this bot.\n\n" +
    "Your Telegram ID: <code>" + userId + "</code>\n" +
    "Send this ID to the store owner to get access.";
  if (!cfg.ownerIds.length) {
    text +=
      "\n\n🔐 This bot has no owner yet. Ask whoever runs the shop server for the setup code, then send:\n" +
      "<code>/start &lt;setup code&gt;</code>";
  }
  return sendMessage(chatId, text);
}

function handleStart(chatId, from, arg) {
  if (arg) {
    if (!cfg.ownerIds.length && arg === cfg.setupCode) {
      cfg.ownerIds.push(Number(from.id));
      saveConfig();
      console.log("[bot] Owner registered: " + from.id + " (" + (from.username || from.first_name || "") + ")");
      return sendWelcome(chatId);
    }
    return sendMessage(chatId, "⛔ That setup code is not valid, or the bot is already set up.");
  }
  if (isOwner(from.id)) return sendWelcome(chatId);
  return sendUnauthorized(chatId, from.id);
}

function sendReservationsMenu(chatId) {
  const list = (ctx.listReservations ? ctx.listReservations() : []).slice().reverse();
  const counts = { new: 0, confirmed: 0, collected: 0, cancelled: 0 };
  list.forEach((r) => {
    const key = r.status || "new";
    counts[key] = (counts[key] || 0) + 1;
  });
  const text =
    "🛍 <b>Reservations</b>\n\n" +
    "🆕 New: <b>" + counts.new + "</b>   ·   ✅ Confirmed: <b>" + counts.confirmed + "</b>\n" +
    "📦 Collected: <b>" + counts.collected + "</b>   ·   ❌ Cancelled: <b>" + counts.cancelled + "</b>\n" +
    "Total: <b>" + list.length + "</b>\n\n" +
    (list.length
      ? "Latest " + Math.min(5, list.length) + ":"
      : "No reservations yet. They will appear here when customers reserve.");
  const kb = {
    inline_keyboard: [
      [
        { text: "🔎 Search", callback_data: "m:search" },
        { text: "🔄 Refresh", callback_data: "m:res" },
        { text: "🔙 Menu", callback_data: "m:home" },
      ],
    ],
  };
  return sendMessage(chatId, text, kb).then(() => {
    let chain = Promise.resolve();
    list.slice(0, 5).forEach((r) => {
      chain = chain.then(() => sendPhoto(chatId, r.img, reservationText(r), reservationKeyboard(r)));
    });
    return chain;
  });
}

function sendProductsMenu(chatId) {
  const ps = ctx.listProducts ? ctx.listProducts() : [];
  if (!ps.length) return sendMessage(chatId, "📦 No products yet.");
  const shown = ps.slice(0, 15);
  const lines = shown.map(
    (p, i) =>
      (i + 1) + ". <b>" + esc(p.name) + "</b> — " + money(p.price) + " · " + esc(p.catalog) +
      (p.published === false ? " · ⛔ Hidden" : " · ✅ Visible")
  );
  let text = "📦 <b>Products</b> (" + ps.length + ")\n\n" + lines.join("\n");
  if (ps.length > shown.length) text += "\n… and " + (ps.length - shown.length) + " more";
  const kb = {
    inline_keyboard: [
      [
        { text: "🛒 Open shop", url: shopUrl() },
        { text: "🛠 Dashboard", url: shopUrl() + "/admin.html" },
      ],
      [
        { text: "🔎 Search reservation", callback_data: "m:search" },
        { text: "🔙 Menu", callback_data: "m:home" },
      ],
    ],
  };
  return sendMessage(chatId, text, kb);
}

function sendSettings(chatId) {
  const owners = cfg.ownerIds.length
    ? cfg.ownerIds.map((id) => "<code>" + id + "</code>").join(", ")
    : "none yet";
  const text =
    "⚙️ <b>Settings</b>\n\n" +
    "Store: <b>" + esc(storeName()) + "</b>\n" +
    "Shop: <code>" + esc(shopUrl()) + "</code>\n" +
    "Channel: " + (cfg.channel ? "<code>" + esc(cfg.channel) + "</code>" : "not set — add the bot as an admin of your channel (auto-detected), or forward a message from it here") + "\n" +
    "Owners: " + owners + "\n" +
    "Your ID: <code>" + chatId + "</code>";
  const kb = {
    inline_keyboard: [
      [
        { text: "➕ Add owner", callback_data: "ao:prompt" },
        { text: "🛒 Open shop", url: shopUrl() },
      ],
      [
        { text: "🛠 Dashboard", url: shopUrl() + "/admin.html" },
        { text: "🔙 Menu", callback_data: "m:home" },
      ],
    ],
  };
  return sendMessage(chatId, text, kb);
}

function phoneLink(phone) {
  let d = String(phone || "").replace(/[^\d]/g, "");
  if (d.startsWith("0")) d = "251" + d.slice(1);
  else if (d.length === 9) d = "251" + d;
  if (d.length < 9) return null;
  return d;
}

function sendView(chatId, ref) {
  const r = ctx.findReservation ? ctx.findReservation(ref) : null;
  if (!r) return sendMessage(chatId, "⚠️ Reservation not found.");
  return sendPhoto(chatId, r.screenshot || r.img, reservationText(r, "👁 <b>Reservation details</b>"), reservationKeyboard(r));
}

function sendContact(chatId, ref) {
  const r = ctx.findReservation ? ctx.findReservation(ref) : null;
  if (!r) return sendMessage(chatId, "⚠️ Reservation not found.");
  const text =
    "📞 <b>Contact customer</b>\n\n" +
    "Name: <b>" + esc(r.name) + "</b>\n" +
    "Phone: <code>" + esc(r.phone) + "</code>\n" +
    "Reservation: <code>" + esc(r.ref) + "</code>";
  const link = phoneLink(r.phone);
  const rows = [];
  if (link) rows.push([{ text: "💬 Message on Telegram", url: "https://t.me/+" + link }]);
  rows.push([{ text: "🔙 Menu", callback_data: "m:home" }]);
  return sendMessage(chatId, text, { inline_keyboard: rows });
}

function changeStatus(cq, msg, ref, status) {
  const r = ctx.findReservation ? ctx.findReservation(ref) : null;
  if (!r) return answer(cq, "⚠️ Reservation not found.");
  if (!STATUS[status]) return answer(cq, "⚠️ Unknown status.");
  const updated = (ctx.setStatus ? ctx.setStatus(ref, status, status === "cancelled" ? "Cancelled via Telegram" : undefined) : null) || r;
  const alertText = status === "cancelled"
    ? "❌ Cancelled: Piece is now available in shop again!"
    : "Status → " + statusText(status);
  answer(cq, alertText);
  if (!msg || !msg.chat) return Promise.resolve();
  const payload = {
    chat_id: msg.chat.id,
    message_id: msg.message_id,
    parse_mode: "HTML",
    reply_markup: reservationKeyboard(updated),
  };
  return api("editMessageCaption", { ...payload, caption: reservationText(updated) })
    .catch(() => api("editMessageText", { ...payload, text: reservationText(updated) }))
    .catch((e) => console.log("[bot] could not update notice: " + e.message));
}

function doSearch(chatId, q) {
  const list = (ctx.listReservations ? ctx.listReservations() : []).slice().reverse();
  const lower = q.toLowerCase();
  const digits = q.replace(/\D/g, "");
  const matches = list
    .filter((r) => {
      const ref = String(r.ref || "").toLowerCase();
      const name = String(r.name || "").toLowerCase();
      const phoneDigits = String(r.phone || "").replace(/\D/g, "");
      if (ref.includes(lower) || name.includes(lower)) return true;
      if (digits.length >= 3 && (phoneDigits.includes(digits) || ref.includes(digits))) return true;
      return false;
    })
    .slice(0, 5);

  if (!matches.length) {
    return sendMessage(
      chatId,
      "🔎 No reservation found for <b>" + esc(q) + "</b>.\n\nSend another reservation ID, phone number or customer name.",
      { inline_keyboard: [[{ text: "🔙 Menu", callback_data: "m:home" }]] }
    );
  }

  const head =
    "🔎 Found <b>" + matches.length + "</b> reservation" + (matches.length > 1 ? "s" : "") + ":";
  return sendMessage(chatId, head, {
    inline_keyboard: [[{ text: "🔙 Menu", callback_data: "m:home" }]],
  }).then(() => {
    let chain = Promise.resolve();
    matches.forEach((r) => {
      chain = chain.then(() =>
        sendPhoto(chatId, r.img, reservationText(r, "🔎 <b>Reservation found</b>"), reservationKeyboard(r))
      );
    });
    return chain;
  });
}

function doAddOwner(chatId, text) {
  const id = text.replace(/\s/g, "");
  if (!/^\d{5,15}$/.test(id)) {
    return sendMessage(chatId, "Please send a numeric Telegram user ID (5–15 digits).");
  }
  return sendMessage(chatId, "Add <code>" + esc(id) + "</code> as a store owner?", {
    inline_keyboard: [
      [
        { text: "✅ Add owner", callback_data: "ao:add:" + id },
        { text: "❌ Cancel", callback_data: "ao:no" },
      ],
    ],
  });
}

function addOwnerFlow(chatId, msg, parts) {
  const action = parts[1];
  if (action === "prompt") {
    modes.set(chatId, "addowner");
    return sendMessage(
      chatId,
      "Send the Telegram user ID of the new owner.\n\n(The person sends /start to the bot to see their own ID.)"
    );
  }
  if (action === "add") {
    const id = Number(parts[2]);
    if (!Number.isFinite(id)) return answerLater(chatId, msg, "⚠️ Invalid ID.");
    if (!cfg.ownerIds.map(Number).includes(id)) {
      cfg.ownerIds.push(id);
      saveConfig();
      console.log("[bot] Owner added: " + id);
    }
    return editPlain(chatId, msg, "✅ Owner added: <code>" + id + "</code>");
  }
  if (action === "no") {
    return editPlain(chatId, msg, "Add owner cancelled.");
  }
}

function answerLater(chatId, msg, text) {
  return sendMessage(chatId, text);
}

function editPlain(chatId, msg, text) {
  if (!msg) return sendMessage(chatId, text);
  return api("editMessageText", {
    chat_id: chatId,
    message_id: msg.message_id,
    text: text,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [] },
  }).catch(() => sendMessage(chatId, text));
}

function handleMenu(chatId, which) {
  if (which === "home") return sendWelcome(chatId);
  if (which === "res") return sendReservationsMenu(chatId);
  if (which === "prod") return sendProductsMenu(chatId);
  if (which === "set") return sendSettings(chatId);
  if (which === "search") {
    modes.set(chatId, "search");
    return sendMessage(
      chatId,
      "🔎 Send the reservation ID, customer phone number or customer name.",
      { inline_keyboard: [[{ text: "🔙 Menu", callback_data: "m:home" }]] }
    );
  }
}

function detectChannelForward(m) {
  const origin = m.forward_origin;
  if (origin && origin.type === "channel" && origin.chat && origin.chat.id) return origin.chat;
  const chat = m.forward_from_chat;
  if (chat && chat.type === "channel" && chat.id) return chat;
  return null;
}

function offerChannel(chatId, chat) {
  return sendMessage(
    chatId,
    "📢 Channel detected: <b>" + esc(chat.title || "channel") + "</b>\n\nAutomatically post new products to this channel?",
    {
      inline_keyboard: [
        [
          { text: "✅ Yes, set channel", callback_data: "ch:set:" + chat.id },
          { text: "❌ No", callback_data: "ch:no" },
        ],
      ],
    }
  );
}

async function handleMyChatMember(update) {
  const upd = update.my_chat_member || {};
  const chat = upd.chat;
  if (!chat || chat.type !== "channel") return;
  const status = upd.new_chat_member ? upd.new_chat_member.status : "";
  const prev = upd.old_chat_member ? upd.old_chat_member.status : "";
  const isAdmin = status === "administrator" || status === "creator";
  const wasAdmin = prev === "administrator" || prev === "creator";
  const id = String(chat.id);
  const title = chat.title || chat.username || id;

  if (isAdmin && !wasAdmin) {
    cfg.channel = id;
    saveConfig();
    console.log("[bot] Channel connected automatically: " + title + " (" + id + ")");
    await notifyOwners(
      "📢 <b>Channel connected</b>\n\n<b>" + esc(title) + "</b>\nEvery new product you add will now be posted here automatically."
    );
    return;
  }
  if (wasAdmin && !isAdmin && String(cfg.channel) === id) {
    cfg.channel = "";
    saveConfig();
    console.log("[bot] Channel disconnected: " + title + " (" + id + ")");
    await notifyOwners(
      "⚠️ <b>Channel disconnected</b>\n\nThe bot is no longer an admin of <b>" + esc(title) + "</b>. Automatic product posts are paused until it is added back."
    );
  }
}

function handleCallback(cq, msg, data) {
  const chatId = msg && msg.chat ? msg.chat.id : cq.from.id;
  const parts = String(data || "").split(":");
  if (parts[0] === "m") return handleMenu(chatId, parts[1]);
  if (parts[0] === "s") return changeStatus(cq, msg, parts[1], parts[2]);
  if (parts[0] === "v") return sendView(chatId, parts[1]);
  if (parts[0] === "c") return sendContact(chatId, parts[1]);
  if (parts[0] === "ao") return addOwnerFlow(chatId, msg, parts);
  if (parts[0] === "ch") {
    if (parts[1] === "set") {
      cfg.channel = String(parts[2]);
      saveConfig();
      console.log("[bot] Product channel set: " + cfg.channel);
      return editPlain(chatId, msg, "✅ Channel set. New products will be posted there automatically.");
    }
    return editPlain(chatId, msg, "Channel not set.");
  }
}

function handleOwnerMessage(m) {
  const chatId = m.chat.id;
  const text = m.text.trim();
  if (text.startsWith("/")) {
    const bits = text.split(/\s+/);
    if (bits[0] === "/start") return handleStart(chatId, m.from, bits[1]);
    return sendWelcome(chatId);
  }
  const mode = modes.get(chatId);
  if (mode === "search") return doSearch(chatId, text);
  if (mode === "addowner") return doAddOwner(chatId, text);
  return sendWelcome(chatId);
}

async function handleUpdate(u) {
  if (u.my_chat_member) {
    await handleMyChatMember(u);
    return;
  }
  if (u.callback_query) {
    const cq = u.callback_query;
    const msg = cq.message;
    if (!isOwner(cq.from.id)) {
      await answer(cq, "⛔ Only the store owner can use this bot.");
      return;
    }
    if (msg && msg.chat) modes.delete(msg.chat.id);
    await answer(cq);
    await handleCallback(cq, msg, cq.data);
    return;
  }
  const m = u.message;
  if (!m || !m.chat || m.chat.type !== "private") return;
  const fromId = m.from.id;
  if (!isOwner(fromId)) {
    if (m.text && (m.text.startsWith("/start") || !unauthorizedReplied.has(m.chat.id))) {
      unauthorizedReplied.add(m.chat.id);
      await sendUnauthorized(m.chat.id, fromId);
    }
    return;
  }
  unauthorizedReplied.delete(m.chat.id);
  const fwd = detectChannelForward(m);
  if (fwd) {
    await offerChannel(m.chat.id, fwd);
    return;
  }
  if (!m.text) return;
  await handleOwnerMessage(m);
}

async function loop() {
  let consecutiveErrors = 0;
  while (running) {
    try {
      const updates = await api("getUpdates", { offset: offset, timeout: 30 });
      consecutiveErrors = 0;
      for (const u of updates) {
        offset = u.update_id + 1;
        try {
          await handleUpdate(u);
        } catch (e) {
          console.log("[bot] update failed: " + e.message);
        }
      }
    } catch (e) {
      consecutiveErrors++;
      const delay = Math.min(3000 * Math.pow(1.5, Math.min(consecutiveErrors, 6)), 30000);
      if (consecutiveErrors <= 3 || consecutiveErrors % 10 === 0) {
        console.log("[bot] polling warning: " + (e && e.message ? e.message : e) + ` (retrying in ${Math.round(delay / 1000)}s)`);
      }
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

async function start(context) {
  ctx = context || {};
  if (!cfg.token) {
    console.log("[bot] No bot token configured in data/telegram.json");
    return;
  }
  try {
    const me = await api("getMe", {});
    console.log("[bot] Connected to Telegram as @" + me.username);
  } catch (e) {
    console.log("[bot] Could not start: " + e.message);
    return;
  }
  try {
    const pending = await api("getUpdates", { timeout: 0 });
    if (pending.length) offset = pending[pending.length - 1].update_id + 1;
  } catch (e) {}
  if (!cfg.ownerIds.length) {
    console.log("[bot] Setup required: open the bot in Telegram and send /start " + cfg.setupCode);
  }
  running = true;
  loop().catch((err) => {
    console.error("[bot] loop crashed, restarting in 5s:", err && err.message ? err.message : err);
    setTimeout(() => { if (running) loop().catch(() => {}); }, 5000);
  });
}

module.exports = { start, onReservation, onProduct };
