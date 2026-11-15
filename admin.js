const STATUSES = [
  { id: "new", label: "New" },
  { id: "confirmed", label: "Confirmed" },
  { id: "collected", label: "Collected" },
  { id: "cancelled", label: "Cancelled" },
];

const money = (n) => Number(n).toLocaleString("en-US") + " ETB";

function toast(text) {
  const t = document.getElementById("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => (t.hidden = true), 2600);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* ---------------- API ---------------- */
async function api(path, method, body) {
  const opts = { method: method || "GET", headers: {}, credentials: "same-origin" };
  const token = localStorage.getItem("admin_token");
  if (token) {
    opts.headers["Authorization"] = "Bearer " + token;
  }
  if (body !== undefined) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  if (res.status === 401) {
    localStorage.removeItem("admin_token");
    setAuthState(false);
    throw new Error("Authentication required");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

/* ---------------- Tabs ---------------- */
function switchTab(name) {
  document.querySelectorAll(".tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.tab === name);
  });
  const isProducts = name === "products";
  document.getElementById("panel-products").hidden = !isProducts;
  document.getElementById("panel-reservations").hidden = isProducts;
  if (!isProducts) renderReservations().catch(() => toast("Could not load reservations."));
}

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => switchTab(tab.dataset.tab));
});

/* ---------------- Products ---------------- */
let editingId = null;
let imageData = "";

async function renderProducts() {
  const box = document.getElementById("productList");
  let list;
  try {
    list = await api("/api/products");
  } catch (e) {
    box.innerHTML = `<div class="empty">Could not reach the server. Make sure it is running, then refresh.</div>`;
    return;
  }

  if (!list.length) {
    box.innerHTML = `<div class="empty">No products yet. Press “+ Add product” to create your first one.</div>`;
    return;
  }

  box.innerHTML = list
    .map(
      (p) => `
    <div class="row">
      <div style="position:relative; cursor:pointer;" data-view-photo="${p.id}" title="Tap to view photo and options">
        <img class="thumb" src="${escapeHtml(p.img)}" alt="">
        <span style="position:absolute; bottom:4px; right:4px; background:rgba(43,43,43,0.78); color:#fff; font-size:10px; padding:2px 5px; border-radius:4px; pointer-events:none;">🔍 View</span>
      </div>
      <div class="row-info" style="cursor:pointer;" data-view-photo="${p.id}" title="Tap to view photo and options">
        <h3>${escapeHtml(p.name)}</h3>
        <p class="row-meta">${escapeHtml(p.catalog)} · ${money(p.price)}</p>
      </div>
      <div style="display:flex; flex-direction:column; gap:6px; align-items:flex-end;">
        <span class="pill ${p.reserved ? "warn" : "avail"}">
          ${p.reserved ? "Reserved" : "Available"}
        </span>
        <span class="pill ${p.published === false ? "off" : "on"}">
          ${p.published === false ? "Hidden" : "Visible in shop"}
        </span>
      </div>
      <div class="row-actions">
        <button class="mini" data-edit="${p.id}">Edit</button>
        <button class="mini" data-toggle="${p.id}">${p.published === false ? "Publish" : "Unpublish"}</button>
        <button class="mini danger" data-delete="${p.id}">Delete</button>
      </div>
    </div>`
    )
    .join("");
}

function openForm(product) {
  const form = document.getElementById("productForm");
  form.hidden = false;
  editingId = product ? product.id : null;
  imageData = product ? product.img : "";
  document.getElementById("formTitle").textContent = product ? "Edit product" : "Add a new product";
  document.getElementById("saveProductBtn").textContent = product ? "Save changes" : "Save product";
  document.getElementById("pName").value = product ? product.name : "";
  document.getElementById("pCatalog").value = product ? product.catalog : "Jeans";
  document.getElementById("pPrice").value = product ? product.price : "";
  document.getElementById("pImage").value = "";
  const preview = document.getElementById("pPreview");
  preview.hidden = !imageData;
  preview.src = imageData || "";
  form.scrollIntoView({ behavior: "smooth", block: "center" });
  document.getElementById("pName").focus();
}

function closeForm() {
  document.getElementById("productForm").hidden = true;
  editingId = null;
  imageData = "";
}

function compressImage(file, done) {
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const max = 900;
      let { width, height } = img;
      if (width > max || height > max) {
        const ratio = Math.min(max / width, max / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d").drawImage(img, 0, 0, width, height);
      done(canvas.toDataURL("image/jpeg", 0.82));
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

document.getElementById("addProductBtn").addEventListener("click", () => openForm(null));
document.getElementById("cancelProductBtn").addEventListener("click", closeForm);

document.getElementById("pImage").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  compressImage(file, (data) => {
    imageData = data;
    const preview = document.getElementById("pPreview");
    preview.src = data;
    preview.hidden = false;
  });
});

document.getElementById("saveProductBtn").addEventListener("click", async () => {
  const name = document.getElementById("pName").value.trim();
  const catalog = document.getElementById("pCatalog").value;
  const price = Number(document.getElementById("pPrice").value);

  if (!name) return toast("Please write the product name.");
  if (!price || price <= 0) return toast("Please write a valid price.");
  if (!imageData) return toast("Please add a product photo.");

  try {
    if (editingId) {
      await api("/api/products/" + editingId, "PUT", { name, catalog, price, img: imageData });
      toast("Product updated.");
    } else {
      await api("/api/products", "POST", { name, catalog, price, img: imageData, published: true });
      toast("Product added to your shop.");
    }
    closeForm();
    await renderProducts();
  } catch (e) {
    toast("Could not save the product. Please try again.");
  }
});

document.getElementById("productList").addEventListener("click", async (e) => {
  const photoTrigger = e.target.closest("[data-view-photo]");
  if (photoTrigger && !e.target.closest("button")) {
    const id = photoTrigger.dataset.viewPhoto;
    try {
      const list = await api("/api/products");
      const product = list.find((p) => p.id === id);
      if (product) openAdminPhotoViewer(product);
    } catch (err) {
      toast("Could not open product photo.");
    }
    return;
  }

  const editId = e.target.dataset.edit;
  const toggleId = e.target.dataset.toggle;
  const deleteId = e.target.dataset.delete;

  if (editId) {
    try {
      const list = await api("/api/products");
      const product = list.find((p) => p.id === editId);
      if (product) openForm(product);
    } catch (err) {
      toast("Could not load the product.");
    }
    return;
  }

  if (toggleId) {
    try {
      const list = await api("/api/products");
      const product = list.find((p) => p.id === toggleId);
      if (!product) return;
      const next = product.published === false;
      await api("/api/products/" + toggleId, "PUT", { published: next });
      await renderProducts();
      toast(next ? "Product is now visible in the shop." : "Product hidden from the shop.");
    } catch (err) {
      toast("Could not update the product.");
    }
    return;
  }

  if (deleteId) {
    try {
      const list = await api("/api/products");
      const product = list.find((p) => p.id === deleteId);
      if (!product) return;
      if (!confirm(`Delete "${product.name}"? This cannot be undone.`)) return;
      await api("/api/products/" + deleteId, "DELETE");
      await renderProducts();
      toast("Product deleted.");
    } catch (err) {
      toast("Could not delete the product.");
    }
  }
});

/* ---------------- Reservations ---------------- */
let resCache = [];
let resCacheLoaded = false;
let resRenderToken = 0;
let resSearchTimer = null;

async function renderReservations() {
  const box = document.getElementById("reservationList");
  const token = ++resRenderToken;
  let list;
  try {
    list = await api("/api/reservations");
  } catch (e) {
    if (token === resRenderToken) {
      box.innerHTML = `<div class="empty">Could not reach the server. Make sure it is running, then refresh.</div>`;
    }
    return;
  }
  if (token !== resRenderToken) return;
  resCache = list;
  resCacheLoaded = true;
  paintReservations();
}

function paintReservations() {
  const box = document.getElementById("reservationList");
  const searchInput = document.getElementById("resSearch");
  const searchTerm = searchInput ? searchInput.value.toLowerCase().trim() : "";

  let list = resCache.slice().reverse();

  const counts = {};
  STATUSES.forEach((s) => (counts[s.id] = 0));
  list.forEach((r) => {
    const key = r.status || "new";
    counts[key] = (counts[key] || 0) + 1;
  });

  if (searchTerm) {
    list = list.filter((r) => {
      const name = String(r.name || "").toLowerCase();
      const phone = String(r.phone || "").toLowerCase();
      const code = String(r.ref || "").toLowerCase();
      const piece = String(r.item || "").toLowerCase();
      return (
        name.includes(searchTerm) ||
        phone.includes(searchTerm) ||
        code.includes(searchTerm) ||
        piece.includes(searchTerm)
      );
    });
  }

  document.getElementById("statusStats").innerHTML = STATUSES.map(
    (s) => `<div class="stat"><b>${counts[s.id] || 0}</b><span>${s.label}</span></div>`
  ).join("");

  const badge = document.getElementById("newBadge");
  badge.textContent = counts["new"] || 0;
  badge.hidden = !counts["new"];

  if (!list.length) {
    box.innerHTML = searchTerm
      ? `<div class="empty">Nothing matches “${escapeHtml(searchInput.value)}”. Try another name, phone number or code.</div>`
      : `<div class="empty">No reservations yet. They will appear here as soon as customers reserve a piece.</div>`;
    return;
  }

  box.innerHTML = list
    .map((r) => {
      const status = r.status || "new";
      const options = STATUSES.map(
        (s) => `<option value="${s.id}" ${s.id === status ? "selected" : ""}>${s.label}</option>`
      ).join("");
      const when = new Date(r.date).toLocaleString();
      const rawRef = r.ref || "";
      const ref = encodeURIComponent(rawRef);

      let statusPill = "";
      if (status === "new") {
        statusPill = `<span class="pill pill-new">New</span>`;
      } else if (status === "confirmed") {
        statusPill = `<span class="pill on">Confirmed</span>`;
      } else if (status === "collected") {
        statusPill = `<span class="pill on">Collected</span>`;
      } else if (status === "cancelled") {
        statusPill = `<span class="pill off">Cancelled · Piece Available</span>`;
      }

      const cancelReasonHtml = (status === "cancelled" && r.cancelReason)
        ? `<div class="res-cancel-reason">Reason: <strong>${escapeHtml(r.cancelReason)}</strong></div>`
        : "";

      return `
      <div class="row">
        <div style="flex:1; min-width:240px;">
          <div class="res-head">
            <div class="res-who">
              <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px; flex-wrap:wrap;">
                <h3>${escapeHtml(r.name)}</h3>
                ${statusPill}
              </div>
              <p>Phone: <a href="tel:${escapeHtml(r.phone)}" style="color:inherit; font-weight:600; text-decoration:none;">${escapeHtml(r.phone)}</a></p>
              <p style="margin-top:4px; font-size:12px; color:var(--text-muted);">Reservation Code: <strong>${escapeHtml(rawRef)}</strong></p>
              ${cancelReasonHtml}
            </div>
            <div class="res-item">
              ${r.img ? `
              <div style="position:relative; cursor:pointer; display:inline-block;" data-view-res-photo="${ref}" title="Tap to view piece photo & options">
                <img class="res-thumb" src="${escapeHtml(r.img)}" alt="">
                <span style="position:absolute; bottom:10px; right:2px; background:rgba(43,43,43,0.78); color:#fff; font-size:10px; padding:1px 4px; border-radius:4px; pointer-events:none;">🔍</span>
              </div>` : ""}
              <strong style="cursor:pointer;" data-view-res-photo="${ref}" title="Tap to view piece photo & options">${escapeHtml(r.item)}</strong>
              ${r.catalog ? `<p>Catalog: ${escapeHtml(r.catalog)}</p>` : ""}
              ${typeof r.price !== "undefined" ? `<p>Price: ${money(r.price)}</p>` : ""}
              <p>${escapeHtml(r.payment || "")}</p>
            </div>
          </div>
          <div class="res-foot">
            <p class="row-meta">${when}</p>
            <div class="row-actions">
              ${r.screenshot ? `<button type="button" class="mini" data-view-shot="${ref}">📸 Review Screenshot</button>` : ""}
              ${status === "new" ? `<button type="button" class="mini primary" data-quick-confirm="${ref}">Confirm</button>` : ""}
              ${status !== "cancelled" ? `<button type="button" class="mini danger" data-quick-cancel="${ref}">Cancel (Invalid Screenshot)</button>` : `<button type="button" class="mini" data-reopen-ref="${ref}">Reopen / Mark New</button>`}
              <select class="status-select" data-ref="${ref}">
                ${options}
              </select>
              <button class="mini danger" data-remove="${ref}">Remove</button>
            </div>
          </div>
        </div>
      </div>`;
    })
    .join("");
}

// Screenshot Modal state & methods
let activeShotReservation = null;
const screenshotModal = document.getElementById("screenshotModal");
const shotModalRef = document.getElementById("shotModalRef");
const shotModalImg = document.getElementById("shotModalImg");
const shotModalNoImg = document.getElementById("shotModalNoImg");
const shotModalDetails = document.getElementById("shotModalDetails");
const shotConfirmBtn = document.getElementById("shotConfirmBtn");
const shotCancelBtn = document.getElementById("shotCancelBtn");
const shotDismissBtn = document.getElementById("shotDismissBtn");
const closeShotModalBtn = document.getElementById("closeShotModalBtn");

function openScreenshotModal(r) {
  if (!r) return;
  activeShotReservation = r;
  if (shotModalRef) shotModalRef.textContent = "Reservation Code: " + (r.ref || "");
  if (r.screenshot) {
    if (shotModalImg) {
      shotModalImg.src = r.screenshot;
      shotModalImg.hidden = false;
    }
    if (shotModalNoImg) shotModalNoImg.hidden = true;
  } else {
    if (shotModalImg) shotModalImg.hidden = true;
    if (shotModalNoImg) shotModalNoImg.hidden = false;
  }

  const status = r.status || "new";
  const statusLabel = STATUSES.find((s) => s.id === status);
  let cleanDigits = String(r.phone || "").replace(/\D/g, "");
  if (cleanDigits.startsWith("0")) cleanDigits = "251" + cleanDigits.slice(1);
  else if (cleanDigits.length === 9) cleanDigits = "251" + cleanDigits;
  const tgLink = cleanDigits.length >= 9 ? `https://t.me/+${cleanDigits}` : null;

  if (shotModalDetails) {
    shotModalDetails.innerHTML = `
      <div><span>Customer Name</span><strong>${escapeHtml(r.name)}</strong></div>
      <div>
        <span>Customer Contact</span>
        <strong style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-top:4px;">
          <a href="tel:${escapeHtml(r.phone)}" style="color:inherit; font-weight:700;">📞 ${escapeHtml(r.phone)}</a>
          ${tgLink ? `<a href="${tgLink}" target="_blank" rel="noopener" style="font-size:12px; background:var(--accent-light); padding:2px 8px; border-radius:999px; text-decoration:none; color:inherit;">💬 Telegram</a>` : ""}
        </strong>
      </div>
      <div><span>Reserved Piece</span><strong>${escapeHtml(r.item)}</strong></div>
      <div><span>Price & Payment</span><strong>${typeof r.price !== "undefined" ? money(r.price) : ""} · ${escapeHtml(r.payment || "")}</strong></div>
      <div><span>Status</span><strong>${escapeHtml(statusLabel ? statusLabel.label : status)}</strong></div>
      ${r.cancelReason ? `<div style="grid-column: 1 / -1;"><span>Cancellation Reason</span><strong style="color:#DC2626;">${escapeHtml(r.cancelReason)}</strong></div>` : ""}
    `;
  }

  if (shotCancelBtn) {
    shotCancelBtn.hidden = (status === "cancelled");
  }

  if (screenshotModal) screenshotModal.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeScreenshotModal() {
  if (screenshotModal) screenshotModal.hidden = true;
  document.body.style.overflow = "";
  activeShotReservation = null;
}

if (closeShotModalBtn) closeShotModalBtn.addEventListener("click", closeScreenshotModal);
if (shotDismissBtn) shotDismissBtn.addEventListener("click", closeScreenshotModal);
if (screenshotModal) {
  screenshotModal.addEventListener("click", (e) => {
    if (e.target === screenshotModal) closeScreenshotModal();
  });
}

if (shotConfirmBtn) {
  shotConfirmBtn.addEventListener("click", async () => {
    if (!activeShotReservation) return;
    const ref = activeShotReservation.ref;
    try {
      await api("/api/reservations/" + encodeURIComponent(ref), "PUT", { status: "confirmed" });
      toast("Reservation " + ref + " confirmed.");
      closeScreenshotModal();
      await renderReservations();
      await renderProducts();
    } catch (err) {
      toast("Could not confirm reservation.");
    }
  });
}

if (shotCancelBtn) {
  shotCancelBtn.addEventListener("click", () => {
    if (!activeShotReservation) return;
    const ref = activeShotReservation.ref;
    const item = activeShotReservation.item;
    closeScreenshotModal();
    openCancelModal(ref, item);
  });
}

// Cancel Reservation Modal state & methods
let activeCancelRef = null;
let activeCancelItem = null;
const cancelReservationModal = document.getElementById("cancelReservationModal");
const closeCancelModalBtn = document.getElementById("closeCancelModalBtn");
const abortCancelModalBtn = document.getElementById("abortCancelModalBtn");
const cancelReservationForm = document.getElementById("cancelReservationForm");
const cancelTargetRef = document.getElementById("cancelTargetRef");
const cancelTargetItem = document.getElementById("cancelTargetItem");
const cancelReasonSelect = document.getElementById("cancelReasonSelect");
const cancelCustomReasonWrap = document.getElementById("cancelCustomReasonWrap");
const cancelCustomReasonInput = document.getElementById("cancelCustomReasonInput");

function openCancelModal(ref, item) {
  activeCancelRef = ref;
  activeCancelItem = item;
  if (cancelTargetRef) cancelTargetRef.textContent = ref;
  if (cancelTargetItem) cancelTargetItem.textContent = item;
  if (cancelReasonSelect) cancelReasonSelect.value = "Invalid payment screenshot (not a receipt)";
  if (cancelCustomReasonWrap) cancelCustomReasonWrap.hidden = true;
  if (cancelCustomReasonInput) cancelCustomReasonInput.value = "";
  if (cancelReservationModal) cancelReservationModal.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeCancelModal() {
  if (cancelReservationModal) cancelReservationModal.hidden = true;
  document.body.style.overflow = "";
  activeCancelRef = null;
  activeCancelItem = null;
}

if (closeCancelModalBtn) closeCancelModalBtn.addEventListener("click", closeCancelModal);
if (abortCancelModalBtn) abortCancelModalBtn.addEventListener("click", closeCancelModal);
if (cancelReservationModal) {
  cancelReservationModal.addEventListener("click", (e) => {
    if (e.target === cancelReservationModal) closeCancelModal();
  });
}

if (cancelReasonSelect) {
  cancelReasonSelect.addEventListener("change", () => {
    const isOther = cancelReasonSelect.value === "Other";
    if (cancelCustomReasonWrap) cancelCustomReasonWrap.hidden = !isOther;
    if (isOther && cancelCustomReasonInput) cancelCustomReasonInput.focus();
  });
}

if (cancelReservationForm) {
  cancelReservationForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeCancelRef) return;
    let reason = cancelReasonSelect ? cancelReasonSelect.value : "Invalid payment screenshot";
    if (reason === "Other") {
      reason = (cancelCustomReasonInput ? cancelCustomReasonInput.value.trim() : "") || "Invalid payment screenshot";
    }
    const targetRef = activeCancelRef;
    const targetItem = activeCancelItem;

    try {
      await api("/api/reservations/" + encodeURIComponent(targetRef), "PUT", {
        status: "cancelled",
        cancelReason: reason,
      });
      closeCancelModal();
      await renderReservations();
      await renderProducts();
      toast("Reservation " + targetRef + " cancelled. “" + targetItem + "” is now available in the shop again!");
    } catch (err) {
      toast("Could not cancel the reservation.");
    }
  });
}

// Admin Product Photo Viewer state & methods
let activeAdminViewProduct = null;
const adminPhotoViewerModal = document.getElementById("adminPhotoViewerModal");
const adminViewerTitle = document.getElementById("adminViewerTitle");
const adminViewerSubtitle = document.getElementById("adminViewerSubtitle");
const adminViewerImg = document.getElementById("adminViewerImg");
const adminViewerDetails = document.getElementById("adminViewerDetails");
const adminViewerEditBtn = document.getElementById("adminViewerEditBtn");
const adminViewerToggleBtn = document.getElementById("adminViewerToggleBtn");
const adminViewerShopLink = document.getElementById("adminViewerShopLink");
const adminViewerDeleteBtn = document.getElementById("adminViewerDeleteBtn");
const closeAdminViewerBtn = document.getElementById("closeAdminViewerBtn");

function openAdminPhotoViewer(product) {
  if (!product) return;
  activeAdminViewProduct = product;

  if (adminViewerTitle) adminViewerTitle.textContent = product.name || "Product Photo";
  if (adminViewerSubtitle) adminViewerSubtitle.textContent = `${product.catalog || ""} · ${money(product.price)}`;
  if (adminViewerImg) {
    adminViewerImg.src = product.img || "";
    adminViewerImg.alt = product.name || "";
  }

  if (adminViewerDetails) {
    adminViewerDetails.innerHTML = `
      <div><span>Category</span><strong>${escapeHtml(product.catalog)}</strong></div>
      <div><span>Price</span><strong>${money(product.price)}</strong></div>
      <div><span>Shop Visibility</span><strong>${product.published === false ? "Hidden" : "Visible in Shop"}</strong></div>
      <div><span>Reservation State</span><strong style="color:${product.reserved ? "#DC2626" : "#059669"}">${product.reserved ? "Reserved" : "Available to Reserve"}</strong></div>
    `;
  }

  if (adminViewerToggleBtn) {
    adminViewerToggleBtn.textContent = product.published === false ? "👁️ Publish to Shop" : "👁️ Hide from Shop";
  }

  if (adminViewerShopLink) {
    adminViewerShopLink.href = "/#" + String(product.catalog || "").toLowerCase();
  }

  if (adminPhotoViewerModal) adminPhotoViewerModal.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeAdminPhotoViewer() {
  if (adminPhotoViewerModal) adminPhotoViewerModal.hidden = true;
  document.body.style.overflow = "";
  activeAdminViewProduct = null;
}

if (closeAdminViewerBtn) closeAdminViewerBtn.addEventListener("click", closeAdminPhotoViewer);
if (adminPhotoViewerModal) {
  adminPhotoViewerModal.addEventListener("click", (e) => {
    if (e.target === adminPhotoViewerModal) closeAdminPhotoViewer();
  });
}

if (adminViewerEditBtn) {
  adminViewerEditBtn.addEventListener("click", () => {
    if (!activeAdminViewProduct) return;
    const p = activeAdminViewProduct;
    closeAdminPhotoViewer();
    openForm(p);
  });
}

if (adminViewerToggleBtn) {
  adminViewerToggleBtn.addEventListener("click", async () => {
    if (!activeAdminViewProduct) return;
    const p = activeAdminViewProduct;
    const next = p.published === false;
    try {
      await api("/api/products/" + p.id, "PUT", { published: next });
      toast(next ? "Product is now visible in the shop." : "Product hidden from the shop.");
      closeAdminPhotoViewer();
      await renderProducts();
    } catch (err) {
      toast("Could not update product.");
    }
  });
}

if (adminViewerDeleteBtn) {
  adminViewerDeleteBtn.addEventListener("click", async () => {
    if (!activeAdminViewProduct) return;
    const p = activeAdminViewProduct;
    if (!confirm(`Delete "${p.name}"? This cannot be undone.`)) return;
    try {
      await api("/api/products/" + p.id, "DELETE");
      toast("Product deleted.");
      closeAdminPhotoViewer();
      await renderProducts();
    } catch (err) {
      toast("Could not delete product.");
    }
  });
}

// Reservation list event delegation
document.getElementById("reservationList").addEventListener("change", async (e) => {
  const select = e.target.closest(".status-select");
  if (!select) return;
  const newStatus = select.value;
  try {
    const payload = { status: newStatus };
    if (newStatus === "cancelled") {
      payload.cancelReason = "Status changed to Cancelled in dashboard";
    }
    await api("/api/reservations/" + select.dataset.ref, "PUT", payload);
    const label = STATUSES.find((s) => s.id === newStatus);
    toast(newStatus === "cancelled"
      ? "Reservation cancelled. Piece is now available in the shop again!"
      : "Status changed to “" + (label ? label.label : newStatus) + "”."
    );
    await renderReservations();
    await renderProducts();
  } catch (err) {
    toast("Could not save the status.");
  }
});

document.getElementById("reservationList").addEventListener("click", async (e) => {
  const resPhotoTrigger = e.target.closest("[data-view-res-photo]");
  if (resPhotoTrigger && !e.target.closest("button") && !e.target.closest("select")) {
    const rawRef = decodeURIComponent(resPhotoTrigger.dataset.viewResPhoto);
    const r = resCache.find((x) => x.ref === rawRef);
    if (r) {
      const list = await api("/api/products").catch(() => []);
      const product = list.find((p) => (r.productId ? p.id === r.productId : p.name === r.item)) || {
        id: r.productId || "",
        name: r.item,
        catalog: r.catalog || "",
        price: r.price,
        img: r.img,
        reserved: r.status !== "cancelled",
        published: true,
      };
      openAdminPhotoViewer(product);
    }
    return;
  }

  const removeBtn = e.target.closest("[data-remove]");
  if (removeBtn) {
    if (!confirm("Remove this reservation? Only do it after the customer has collected the piece.")) return;
    try {
      await api("/api/reservations/" + removeBtn.dataset.remove, "DELETE");
      await renderReservations();
      await renderProducts();
      toast("Reservation removed.");
    } catch (err) {
      toast("Could not remove the reservation.");
    }
    return;
  }

  const viewShotBtn = e.target.closest("[data-view-shot]");
  if (viewShotBtn) {
    const rawRef = decodeURIComponent(viewShotBtn.dataset.viewShot);
    const r = resCache.find((x) => x.ref === rawRef);
    if (r) openScreenshotModal(r);
    return;
  }

  const confirmBtn = e.target.closest("[data-quick-confirm]");
  if (confirmBtn) {
    const rawRef = decodeURIComponent(confirmBtn.dataset.quickConfirm);
    try {
      await api("/api/reservations/" + encodeURIComponent(rawRef), "PUT", { status: "confirmed" });
      toast("Reservation " + rawRef + " confirmed.");
      await renderReservations();
      await renderProducts();
    } catch (err) {
      toast("Could not confirm reservation.");
    }
    return;
  }

  const cancelBtn = e.target.closest("[data-quick-cancel]");
  if (cancelBtn) {
    const rawRef = decodeURIComponent(cancelBtn.dataset.quickCancel);
    const r = resCache.find((x) => x.ref === rawRef);
    openCancelModal(rawRef, r ? r.item : "this piece");
    return;
  }

  const reopenBtn = e.target.closest("[data-reopen-ref]");
  if (reopenBtn) {
    const rawRef = decodeURIComponent(reopenBtn.dataset.reopenRef);
    try {
      await api("/api/reservations/" + encodeURIComponent(rawRef), "PUT", { status: "new", cancelReason: "" });
      toast("Reservation reopened and marked New.");
      await renderReservations();
      await renderProducts();
    } catch (err) {
      toast("Could not reopen reservation.");
    }
    return;
  }
});

document.getElementById("resSearch").addEventListener("input", () => {
  if (!resCacheLoaded) return;
  clearTimeout(resSearchTimer);
  resSearchTimer = setTimeout(paintReservations, 120);
});

/* ---------------- Authentication & UI State ---------------- */
function setAuthState(isAuth, username) {
  const loginSection = document.getElementById("loginSection");
  const dashboardSection = document.getElementById("dashboardSection");
  const userBadge = document.getElementById("userBadge");
  const changePassBtn = document.getElementById("changePassBtn");
  const logoutBtn = document.getElementById("logoutBtn");
  const adminUsername = document.getElementById("adminUsername");

  if (isAuth) {
    if (loginSection) loginSection.hidden = true;
    if (dashboardSection) dashboardSection.hidden = false;
    if (userBadge) userBadge.hidden = false;
    if (changePassBtn) changePassBtn.hidden = false;
    if (logoutBtn) logoutBtn.hidden = false;
    if (username && adminUsername) adminUsername.textContent = username;
  } else {
    if (loginSection) loginSection.hidden = false;
    if (dashboardSection) dashboardSection.hidden = true;
    if (userBadge) userBadge.hidden = true;
    if (changePassBtn) changePassBtn.hidden = true;
    if (logoutBtn) logoutBtn.hidden = true;
    const passInput = document.getElementById("loginPassword");
    const userInput = document.getElementById("loginUsername");
    if (passInput) passInput.value = "";
    if (userInput) userInput.focus();
  }
}

async function checkAuth() {
  try {
    const token = localStorage.getItem("admin_token");
    const res = await fetch("/api/auth/me", {
      headers: token ? { Authorization: "Bearer " + token } : {},
      credentials: "same-origin",
    });
    const data = await res.json().catch(() => ({}));
    if (data.authenticated) {
      setAuthState(true, data.username);
      renderProducts();
      renderReservations().catch(() => {});
    } else {
      setAuthState(false);
    }
  } catch (e) {
    setAuthState(false);
  }
}

const loginForm = document.getElementById("loginForm");
if (loginForm) {
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const username = document.getElementById("loginUsername").value.trim();
    const password = document.getElementById("loginPassword").value;
    const errBox = document.getElementById("loginError");
    const submitBtn = document.getElementById("loginSubmitBtn");

    errBox.hidden = true;
    errBox.textContent = "";
    submitBtn.disabled = true;
    submitBtn.textContent = "Signing in...";

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
        credentials: "same-origin",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Login failed");
      }
      if (data.token) {
        localStorage.setItem("admin_token", data.token);
      }
      setAuthState(true, data.username);
      toast("Welcome back, " + data.username + "!");
      renderProducts();
      renderReservations().catch(() => {});
    } catch (err) {
      errBox.textContent = err.message || "Invalid username or password";
      errBox.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Sign in";
    }
  });
}

const logoutBtn = document.getElementById("logoutBtn");
if (logoutBtn) {
  logoutBtn.addEventListener("click", async () => {
    try {
      const token = localStorage.getItem("admin_token");
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: token ? { Authorization: "Bearer " + token } : {},
        credentials: "same-origin",
      });
    } catch (e) {}
    localStorage.removeItem("admin_token");
    setAuthState(false);
    toast("You have been logged out.");
  });
}

/* ---------------- Change Password Modal ---------------- */
const changePassModal = document.getElementById("changePassModal");
const changePassBtn = document.getElementById("changePassBtn");
const closePassModalBtn = document.getElementById("closePassModalBtn");
const cancelPassModalBtn = document.getElementById("cancelPassModalBtn");
const changePassForm = document.getElementById("changePassForm");
const changePassError = document.getElementById("changePassError");

function openChangePassModal() {
  if (changePassError) {
    changePassError.hidden = true;
    changePassError.textContent = "";
  }
  if (changePassForm) changePassForm.reset();
  if (changePassModal) changePassModal.hidden = false;
  const currInput = document.getElementById("currentPassInput");
  if (currInput) currInput.focus();
}

function closeChangePassModal() {
  if (changePassModal) changePassModal.hidden = true;
}

if (changePassBtn) changePassBtn.addEventListener("click", openChangePassModal);
if (closePassModalBtn) closePassModalBtn.addEventListener("click", closeChangePassModal);
if (cancelPassModalBtn) cancelPassModalBtn.addEventListener("click", closeChangePassModal);
if (changePassModal) {
  changePassModal.addEventListener("click", (e) => {
    if (e.target === changePassModal) closeChangePassModal();
  });
}

if (changePassForm) {
  changePassForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const currentPassword = document.getElementById("currentPassInput").value;
    const newPassword = document.getElementById("newPassInput").value;
    const saveBtn = document.getElementById("savePassBtn");

    if (changePassError) changePassError.hidden = true;
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Updating...";
    }

    try {
      const resData = await api("/api/auth/change-password", "POST", { currentPassword, newPassword });
      if (resData.token) {
        localStorage.setItem("admin_token", resData.token);
        setAuthState(true, resData.username || "admin");
      }
      closeChangePassModal();
      toast("Password updated successfully!");
    } catch (err) {
      if (changePassError) {
        changePassError.textContent = err.message || "Failed to update password";
        changePassError.hidden = false;
      }
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = "Update password";
      }
    }
  });
}

/* ---------------- Init ---------------- */
const urlParams = new URLSearchParams(window.location.search);
const urlToken = urlParams.get("token");
if (urlToken) {
  localStorage.setItem("admin_token", urlToken);
}
checkAuth().then(async () => {
  const tabParam = urlParams.get("tab") || window.location.hash.slice(1);
  if (tabParam === "reservations") {
    switchTab("reservations");
  }
  const modalParam = urlParams.get("modal");
  const modalRef = urlParams.get("ref");
  if (modalParam && modalRef) {
    await renderReservations();
    const r = resCache.find((x) => x.ref === modalRef);
    if (r) {
      if (modalParam === "shot") openScreenshotModal(r);
      if (modalParam === "cancel") openCancelModal(r.ref, r.item);
    }
  }
  const photoId = urlParams.get("photo");
  if (photoId) {
    const list = await api("/api/products").catch(() => []);
    const product = list.find((p) => p.id === photoId);
    if (product) openAdminPhotoViewer(product);
  }
});

