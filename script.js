const RESERVATIONS_KEY = "winerBondaReservations";

const money = (n) => Number(n).toLocaleString("en-US") + " ETB";

async function getProducts() {
  const res = await fetch("/api/products");
  if (!res.ok) throw new Error("Could not load products");
  return res.json();
}

let currentProducts = [];

async function renderCatalogs() {
  const products = await getProducts();
  currentProducts = products;
  const published = products.filter((p) => p.published !== false);

  document.querySelectorAll(".grid").forEach((grid) => {
    const catalog = grid.dataset.catalog;
    const items = published.filter((p) => p.catalog === catalog);
    const section = grid.closest(".catalog");

    if (!items.length) {
      section.hidden = true;
      return;
    }

    grid.innerHTML = items
      .map((p, i) => {
        const badge = p.reserved
          ? `<span class="reserved-badge">Reserved</span>`
          : "";
        const action = p.reserved
          ? `<span class="btn btn-disabled" aria-disabled="true">Reserved</span>`
          : `<button class="btn reserve-btn" data-name="${escapeAttr(p.name)}">Reserve this piece</button>`;
        return `
      <article class="card reveal" data-item-name="${escapeAttr(p.name)}">
        <div class="thumb" data-open-viewer="${escapeAttr(p.name)}">
          <span class="thumb-num">${String(i + 1).padStart(2, "0")} / ${p.catalog.toUpperCase()}</span>
          ${badge}
          <span class="thumb-zoom-pill">🔍 View picture</span>
          <img src="${escapeAttr(p.img)}" alt="${escapeAttr(p.name)}" loading="lazy">
          <div class="thumb-overlay">${action}</div>
        </div>
        <div class="card-body" data-open-viewer="${escapeAttr(p.name)}">
          <div class="card-top">
            <h3>${escapeHtml(p.name)}</h3>
            <span class="price">${money(p.price)}</span>
          </div>
        </div>
      </article>`;
      })
      .join("");
  });

  const select = document.getElementById("item");
  const current = select.value;
  select.innerHTML = `<option value="">Select a clothe</option>`;
  published.forEach((p) => {
    const opt = document.createElement("option");
    opt.value = p.name;
    opt.textContent = p.reserved
      ? `${p.name} — Reserved`
      : `${p.name} — ${money(p.price)}`;
    if (p.reserved) opt.disabled = true;
    select.appendChild(opt);
  });
  if (current) select.value = current;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function escapeAttr(str) {
  return escapeHtml(str).replace(/'/g, "&#39;");
}

/* ---------- Modal ---------- */
const modal = document.getElementById("reserveModal");

async function openModal(prefillItem) {
  modal.hidden = false;
  document.body.style.overflow = "hidden";
  const select = document.getElementById("item");
  select.value = prefillItem || "";
  try {
    await renderCatalogs();
    if (prefillItem) select.value = prefillItem;
  } catch (err) {}
  setTimeout(() => {
    const first = !prefillItem ? document.getElementById("name") : select;
    first.focus();
  }, 120);
}

function closeModal() {
  modal.hidden = true;
  document.body.style.overflow = "";
  document.getElementById("formMsg").hidden = true;
  document.getElementById("reserveForm").hidden = false;
  document.getElementById("reserveSuccess").hidden = true;
  document.getElementById("modalTitle").textContent = "Reserve your piece";
}

/* ---------- Product Photo Lightbox Viewer ---------- */
const productViewModal = document.getElementById("productViewModal");
const viewerImg = document.getElementById("viewerImg");
const viewerTitle = document.getElementById("viewerTitle");
const viewerPrice = document.getElementById("viewerPrice");
const viewerCatalogBadge = document.getElementById("viewerCatalogBadge");
const viewerStatusBadge = document.getElementById("viewerStatusBadge");
const viewerReserveBtn = document.getElementById("viewerReserveBtn");
const viewerShareBtn = document.getElementById("viewerShareBtn");
let activeViewingProduct = null;

function openProductViewer(name) {
  const p = currentProducts.find((x) => x.name === name);
  if (!p) return;
  activeViewingProduct = p;

  if (viewerImg) {
    viewerImg.src = p.img || "";
    viewerImg.alt = p.name || "";
    viewerImg.classList.remove("zoomed");
  }
  if (viewerTitle) viewerTitle.textContent = p.name || "";
  if (viewerPrice) viewerPrice.textContent = money(p.price);
  if (viewerCatalogBadge) viewerCatalogBadge.textContent = (p.catalog || "").toUpperCase();

  if (viewerStatusBadge) {
    viewerStatusBadge.innerHTML = p.reserved
      ? `<span class="reserved-badge" style="position:static;">Reserved</span>`
      : `<span class="pill on" style="background:#ECFDF5; color:#065F46; border:1px solid #A7F3D0; font-family:var(--font-ui); font-size:0.75rem; font-weight:700; padding:6px 14px; border-radius:999px;">Available</span>`;
  }

  if (viewerReserveBtn) {
    if (p.reserved) {
      viewerReserveBtn.disabled = true;
      viewerReserveBtn.textContent = "Reserved by someone else";
      viewerReserveBtn.style.opacity = "0.6";
      viewerReserveBtn.style.cursor = "not-allowed";
    } else {
      viewerReserveBtn.disabled = false;
      viewerReserveBtn.textContent = "🛒 Reserve this piece (" + money(p.price) + ")";
      viewerReserveBtn.style.opacity = "1";
      viewerReserveBtn.style.cursor = "pointer";
    }
  }

  if (productViewModal) productViewModal.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeProductViewer() {
  if (productViewModal) productViewModal.hidden = true;
  document.body.style.overflow = "";
  if (viewerImg) viewerImg.classList.remove("zoomed");
  activeViewingProduct = null;
}

if (viewerImg) {
  viewerImg.addEventListener("click", () => {
    viewerImg.classList.toggle("zoomed");
  });
}

if (viewerReserveBtn) {
  viewerReserveBtn.addEventListener("click", () => {
    if (!activeViewingProduct || activeViewingProduct.reserved) return;
    const name = activeViewingProduct.name;
    closeProductViewer();
    openModal(name);
  });
}

if (viewerShareBtn) {
  viewerShareBtn.addEventListener("click", async () => {
    if (!activeViewingProduct) return;
    const shareData = {
      title: activeViewingProduct.name + " - WINER BONDA",
      text: "Check out this " + activeViewingProduct.name + " (" + money(activeViewingProduct.price) + ") at WINER BONDA!",
      url: window.location.origin + window.location.pathname + "#" + String(activeViewingProduct.catalog || "").toLowerCase(),
    };
    if (navigator.share) {
      try { await navigator.share(shareData); } catch (e) {}
    } else {
      try {
        await navigator.clipboard.writeText(shareData.url);
        viewerShareBtn.textContent = "Copied link!";
        setTimeout(() => (viewerShareBtn.textContent = "🔗 Share Piece"), 2000);
      } catch (e) {}
    }
  });
}

document.addEventListener("click", (e) => {
  const reserveBtn = e.target.closest(".reserve-btn");
  if (reserveBtn) {
    openModal(reserveBtn.dataset.name);
    return;
  }
  const viewTrigger = e.target.closest("[data-open-viewer]");
  if (viewTrigger && !e.target.closest(".reserve-btn") && !e.target.closest(".btn-disabled")) {
    openProductViewer(viewTrigger.dataset.openViewer);
    return;
  }
  const openBtn = e.target.closest("[data-open-reserve]");
  if (openBtn) {
    e.preventDefault();
    openModal("");
    return;
  }
  if (e.target.closest("[data-close]")) closeModal();
  if (e.target.closest("[data-close-viewer]")) closeProductViewer();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (productViewModal && !productViewModal.hidden) closeProductViewer();
    else if (!modal.hidden) closeModal();
  }
});

/* ---------- Screenshot ---------- */
let screenshotData = "";

document.getElementById("screenshot").addEventListener("change", (e) => {
  const file = e.target.files[0];
  const note = document.getElementById("fileNote");
  if (!file) {
    screenshotData = "";
    note.textContent = "Attach the screenshot of your payment";
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    screenshotData = reader.result;
    note.textContent = "Attached: " + file.name;
  };
  reader.readAsDataURL(file);
});

/* ---------- Form ---------- */
function showMsg(text, ok) {
  const msg = document.getElementById("formMsg");
  msg.textContent = text;
  msg.className = "msg " + (ok ? "ok" : "err");
  msg.hidden = false;
}

document.getElementById("reserveForm").addEventListener("submit", async (e) => {
  e.preventDefault();

  const name = document.getElementById("name").value.trim();
  const phone = document.getElementById("phone").value.trim();
  const item = document.getElementById("item").value;
  const payment = document.querySelector('input[name="payment"]:checked').value;

  if (name.length < 2) return showMsg("Please enter your full name.", false);
  if (!/^[+0-9\s-]{7,15}$/.test(phone)) return showMsg("Please enter a valid phone number.", false);
  if (!item) return showMsg("Please select the piece you want to reserve.", false);
  if (!screenshotData) return showMsg("Please attach your payment screenshot.", false);

  let created;
  try {
    const res = await fetch("/api/reservations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, phone, item, payment, screenshot: screenshotData }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Could not send your reservation. Please try again.");
    created = data;
  } catch (err) {
    showMsg(err.message || "Could not send your reservation. Please try again.", false);
    renderCatalogs().catch(() => {});
    return;
  }

  showSuccess(created, { name, phone, item, payment });
  e.target.reset();
  screenshotData = "";
  document.getElementById("fileNote").textContent = "Attach the screenshot of your payment";
  renderCatalogs()
    .then(() => document.querySelectorAll(".card.reveal").forEach((c) => c.classList.add("visible")))
    .catch(() => {});
});

function showSuccess(created, info) {
  const panel = document.getElementById("reserveSuccess");
  document.getElementById("reserveForm").hidden = true;
  document.getElementById("formMsg").hidden = true;
  document.getElementById("modalTitle").textContent = "Your piece is reserved";
  document.getElementById("successRef").textContent = created.ref || "";

  const rows = [
    ["Piece", created.item || info.item],
    created.price ? ["Price", money(created.price)] : null,
    ["Payment", created.payment || info.payment],
    ["Name", created.name || info.name],
    ["Phone", created.phone || info.phone],
  ].filter(Boolean);

  document.getElementById("successDetails").innerHTML = rows
    .map(([k, v]) => `<li><span>${escapeHtml(k)}</span><b>${escapeHtml(v)}</b></li>`)
    .join("");

  panel.hidden = false;
  panel.scrollIntoView({ block: "nearest" });
}

document.getElementById("copyCodeBtn").addEventListener("click", async (e) => {
  const code = document.getElementById("successRef").textContent.trim();
  const btn = e.currentTarget;
  let ok = false;
  try {
    await navigator.clipboard.writeText(code);
    ok = true;
  } catch (err) {
    const ta = document.createElement("textarea");
    ta.value = code;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { ok = document.execCommand("copy"); } catch (e2) { ok = false; }
    ta.remove();
  }
  if (ok) {
    btn.textContent = "Copied!";
    setTimeout(() => (btn.textContent = "Copy code"), 1800);
  }
});

/* ---------- Hero + reveal ---------- */
function animateHeroText() {
  const h1 = document.querySelector(".hero h1");
  if (!h1) return;
  let label = "";
  const collect = (node) => {
    node.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) label += n.textContent;
      else if (n.nodeType === Node.ELEMENT_NODE) {
        if (n.tagName === "BR") label += " ";
        collect(n);
      }
    });
  };
  collect(h1);
  h1.setAttribute("aria-label", label.replace(/\s+/g, " ").trim());

  let index = 0;
  const wrapWords = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const frag = document.createDocumentFragment();
      node.textContent.split(/(\s+)/).forEach((part) => {
        if (!part) return;
        if (/^\s+$/.test(part)) {
          frag.appendChild(document.createTextNode(" "));
          return;
        }
        const mask = document.createElement("span");
        mask.className = "word-mask";
        mask.setAttribute("aria-hidden", "true");
        const word = document.createElement("span");
        word.className = "word";
        word.style.animationDelay = (index * 0.12 + 0.15).toFixed(2) + "s";
        word.textContent = part;
        index += 1;
        mask.appendChild(word);
        frag.appendChild(mask);
      });
      node.replaceWith(frag);
    } else if (node.nodeType === Node.ELEMENT_NODE && node.tagName !== "BR") {
      [...node.childNodes].forEach(wrapWords);
    }
  };

  [...h1.childNodes].forEach(wrapWords);
}

function setupReveal() {
  document
    .querySelectorAll(".how, .catalog, .card, .site-footer")
    .forEach((el) => el.classList.add("reveal"));

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("visible");
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.12, rootMargin: "0px 0px -60px 0px" }
  );

  document.querySelectorAll(".reveal").forEach((el, i) => {
    if (el.classList.contains("card")) {
      el.style.transitionDelay = `${(i % 3) * 0.12}s`;
    }
    observer.observe(el);
  });
}

(async () => {
  try {
    await renderCatalogs();
  } catch (err) {
    document.querySelectorAll(".grid").forEach((g) => {
      g.innerHTML = `<div class="empty">Shop is temporarily unavailable. Please refresh.</div>`;
    });
  }
  animateHeroText();
  setupReveal();
  if (new URLSearchParams(window.location.search).has("catalogonly")) {
    document.querySelectorAll(".hero, .how, .marquee").forEach((el) => (el.style.display = "none"));
    document.querySelectorAll(".reveal").forEach((r) => r.classList.add("visible"));
  }
  const scrollParam = new URLSearchParams(window.location.search).get("scroll");
  if (scrollParam) {
    document.documentElement.style.scrollBehavior = "auto";
    const el = document.getElementById(scrollParam);
    if (el) {
      const top = el.getBoundingClientRect().top + window.pageYOffset;
      window.scrollTo(0, top - 20);
      document.querySelectorAll(".reveal").forEach((r) => r.classList.add("visible"));
    }
  }
  if (new URLSearchParams(window.location.search).has("modal")) {
    openModal("Baggy Jeans Dark Wash");
  }
  const viewParam = new URLSearchParams(window.location.search).get("view");
  if (viewParam) {
    openProductViewer(viewParam);
  }
})();

window.addEventListener("focus", () => {
  renderCatalogs().catch(() => {});
});

setInterval(() => {
  if (document.hidden || !modal.hidden) return;
  renderCatalogs().catch(() => {});
}, 25000);

