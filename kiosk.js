import * as cfg from "./kiosk-config.js";
import * as ui from "./kiosk-ui.js";
import { mountRewards } from "./rewards-ui.js";
import { renderSpecial } from "./special.js";

// "Get the app" on the thank-you screen, once the app is live (team app → App Specials → Go live).
fetch(`${cfg.functionsBase}/rewards`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "appOffer" }) })
  .then((r) => r.json()).then((o) => { const el = document.getElementById("appPromo"); if (el && o.live) el.hidden = false; }).catch(() => {});

const $ = (id) => document.getElementById(id);
const SCREENS = ["setup", "signin", "attract", "menu", "checkout", "qr", "term", "done"];
// Cashier mode (kiosk.html?mode=cashier): staff ring up orders after signing in with their own
// 4-number cashier PIN. No start screen or idle reset; every order is tagged with the cashier.
const CASHIER = new URLSearchParams(location.search).get("mode") === "cashier";

const S = {
  location: read("kiosk-location", null),
  menu: null,
  cat: null,
  cart: [],
  sheet: null,      // { item, sel }
  quote: null,
  tipPct: 0,
  cardMode: false,  // card form shown (Apple Pay / Google Pay on the phone is the main way to pay)
  card: null,
  payments: null,
  paying: false,
  link: null,       // { linkId, orderId } while a QR payment is open
  terminal: false,  // a Square Terminal is paired for this location
  termDownUntil: 0, // the reader didn't answer: skip it for a while
  term: null,       // { checkoutId, name } while the reader has the payment
  cashier: null,    // cashier mode: { session, name, at }
};
let gift = null; // gift card box (set up below)

// ---------- helpers ----------
function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
function read(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
function show(name) {
  SCREENS.forEach((s) => $(s).classList.toggle("hide", s !== name));
  S.screen = name;
  document.body.classList.toggle("on-attract", name === "attract");
  window.scrollTo(0, 0);
}
async function api(path, body) {
  if (CASHIER && body && path === "kioskCheckout" && S.cashier && !body.cashier) body = { ...body, cashier: S.cashier.session };
  const res = await fetch(`${cfg.functionsBase}/${path}`, body ? {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  } : undefined);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (CASHIER && data.signIn) setTimeout(() => signOut(data.error || "Please sign in again."), 50);
    throw new Error(data.error || "Something went wrong.");
  }
  return data;
}
const cartPayload = () => S.cart.map((l) => ({ variationId: l.variationId, qty: l.qty, modifierIds: l.modifierIds }));
const cartCount = () => S.cart.reduce((n, l) => n + l.qty, 0);
const cartSubtotal = () => S.cart.reduce((n, l) => n + l.unit * l.qty, 0);
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

// ---------- setup ----------
async function loadLocations() {
  const sel = $("locSelect");
  try {
    const { locations } = await api("kdsLocations");
    sel.innerHTML = "";
    for (const l of locations) {
      const o = document.createElement("option");
      o.value = l.id;
      o.textContent = l.name;
      sel.appendChild(o);
    }
    if (S.location) sel.value = S.location.id;
  } catch (e) {
    sel.innerHTML = `<option value="">Couldn't load locations</option>`;
  }
}

$("setupStart").addEventListener("click", () => {
  const sel = $("locSelect");
  if (!sel.value) return;
  S.location = { id: sel.value, name: sel.options[sel.selectedIndex].textContent };
  store("kiosk-location", S.location);
  if (CASHIER) {
    const dn = $("devName").value.trim();
    if (!dn) { $("devName").focus(); return; }
    store("register-device", dn.slice(0, 30));
    signOut("");
  }
  S.menu = null;
  goAttract();
});

// Staff: press and hold the start-screen logo for 2 seconds to open the staff menu.
// A ring fills while you hold. Only lifting or sliding your finger stops it: iPads can send
// "touchcancel" partway through a long press, so that is ignored.
const logoEl = $("attractLogo");
logoEl.draggable = false;
let holdTimer = 0, held = false, sx = 0, sy = 0;
const ring = document.createElement("div");
ring.className = "hold-ring";
logoEl.insertAdjacentElement("afterend", ring);
const pos = (e) => (e.touches && e.touches[0]) || e;
const holdStop = () => { clearTimeout(holdTimer); holdTimer = 0; ring.classList.remove("on"); };
const holdStart = (e) => {
  const p = pos(e); sx = p.clientX; sy = p.clientY; held = false; clearTimeout(holdTimer);
  const r = logoEl.getBoundingClientRect();
  ring.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px`;
  ring.classList.remove("on"); void ring.offsetWidth; ring.classList.add("on");
  holdTimer = setTimeout(async () => {
    held = true; holdStop();
    const { openDevMenu } = await import("./devmenu.js");
    openDevMenu({ current: CASHIER ? "cashier" : "kiosk", onLocation: () => { loadLocations(); show("setup"); } });
  }, 2000);
};
const holdMove = (e) => { if (!holdTimer) return; const p = pos(e); if (Math.hypot(p.clientX - sx, p.clientY - sy) > 30) holdStop(); };
const holdEnd = (e) => { holdStop(); if (held && e && e.cancelable) e.preventDefault(); held = false; };
logoEl.addEventListener("touchstart", holdStart, { passive: true });
logoEl.addEventListener("touchmove", holdMove, { passive: true });
logoEl.addEventListener("touchend", holdEnd, { passive: false });
logoEl.addEventListener("mousedown", holdStart);
logoEl.addEventListener("mousemove", holdMove);
["mouseup", "mouseleave"].forEach((ev) => logoEl.addEventListener(ev, holdEnd));
logoEl.addEventListener("contextmenu", (e) => e.preventDefault());

// ---------- start screen ----------
async function goAttract() {
  if (CASHIER) return goRegister();
  resetOrder();
  show("attract");
  renderSpecial($("kSpecial"), { noButton: true }).catch(() => {});
  $("attractMsg").textContent = "";
  try {
    S.menu = await api(`kioskMenu?loc=${encodeURIComponent(S.location.id)}`);
    S.cat = (S.menu.categories[0] || {}).id || null;
    $("startOrder").disabled = false;
    api("kioskCheckout", { action: "terminalOn", locationId: S.location.id }).then((r) => { S.terminal = !!r.terminal; }).catch(() => {});
  } catch (e) {
    $("attractMsg").textContent = "Menu is loading… please ask a team member if this doesn't go away.";
    $("startOrder").disabled = true;
    setTimeout(() => { if (S.screen === "attract") goAttract(); }, 15000);
  }
}

const POP = "__popular";
function startOrder() { if (!S.menu || $("startOrder").disabled) return; S.cat = (S.menu.categories[0] || {}).id || null; drawMenu(); show("menu"); }
$("startOrder").addEventListener("click", startOrder);
// A tap anywhere on the start screen starts an order (the logo is the staff press-and-hold).
$("attract").addEventListener("click", (e) => { if (e.target.closest("#attractLogo, .hold-ring, #kSpecial a, #startOrder")) return; startOrder(); });

function resetOrder() {
  if (S.link) cancelQr();
  if (S.term) cancelTerm();
  try { $("custPhone").value = ""; rewards.reset(); } catch (e) { /* not ready yet */ }
  S.cart = [];
  S.sheet = null;
  S.quote = null;
  if (gift) gift.clear();
  S.tipPct = 0;
  S.cardMode = false;
  S.paying = false;
  $("sheet").classList.add("hide");
  stopIdle();
  $("custName").value = "";
  $("payError").textContent = "";
  destroyCard();
}

// ---------- menu ----------
function menuItems() {
  if (S.cat === POP) return (S.menu.popular || []).map((id) => S.menu.items.find((i) => i.id === id)).filter(Boolean);
  return S.menu.items.filter((i) => !S.cat || i.categoryId === S.cat);
}
function counts() {
  const byVar = {};
  for (const i of S.menu.items) for (const v of i.variations) byVar[v.id] = i.id;
  const c = {};
  for (const l of S.cart) { const id = byVar[l.variationId]; if (id) c[id] = (c[id] || 0) + l.qty; }
  return c;
}
function drawMenu() {
  ui.renderCats($("cats"), S.menu.categories, S.cat);
  ui.renderItems($("items"), menuItems(), counts(), { quick: true });
  drawCartBar();
}

function drawCartBar() {
  const n = cartCount();
  $("cartBar").classList.toggle("hide", n === 0);
  $("openCart").textContent = `Review & pay (${n}) · ${ui.fmt(cartSubtotal())}`;
}

$("cats").addEventListener("click", (e) => {
  const b = e.target.closest("[data-cat]");
  if (!b) return;
  S.cat = b.dataset.cat;
  drawMenu();
});

$("items").addEventListener("click", (e) => {
  const b = e.target.closest("[data-item]");
  if (!b) return;
  const item = S.menu.items.find((i) => i.id === b.dataset.item);
  if (!item) return;
  const first = item.variations.find((v) => !v.soldOut) || item.variations[0];
  // Nothing to choose: add it with one tap. "Customize" (or a required choice) opens the options.
  if (ui.quickAdd(item) && !e.target.closest("[data-custom]")) {
    addToCart(item, { variationId: first.id, mods: new Set(), qty: 1 });
    drawMenu();
    const card = $("items").querySelector(`[data-item="${CSS.escape(item.id)}"]`);
    if (card) { card.classList.add("added"); setTimeout(() => card.classList.remove("added"), 500); }
    return;
  }
  S.sheet = { item, sel: { variationId: first.id, mods: new Set(), qty: 1 } };
  ui.renderSheet($("sheetBody"), item, S.sheet.sel);
  $("sheet").classList.remove("hide");
  $("sheetBody").scrollTop = 0;
});

$("sheetBody").addEventListener("click", (e) => {
  if (!S.sheet) return;
  const { item, sel } = S.sheet;
  const t = e.target.closest("button");
  if (!t) return;

  if (t.dataset.close !== undefined) return closeSheet();
  if (t.dataset.var) sel.variationId = t.dataset.var;
  if (t.dataset.qty) sel.qty = Math.min(20, Math.max(1, sel.qty + Number(t.dataset.qty)));
  if (t.dataset.mod) {
    const list = item.modifierLists.find((l) => l.id === t.dataset.list);
    const id = t.dataset.mod;
    if (sel.mods.has(id)) {
      sel.mods.delete(id);
    } else {
      const inList = list.modifiers.filter((m) => sel.mods.has(m.id));
      if (list.max === 1 && inList.length) sel.mods.delete(inList[0].id);
      else if (inList.length >= list.max) return;
      sel.mods.add(id);
    }
  }
  if (t.dataset.add !== undefined) {
    if (ui.missingChoices(item, sel).length) return;
    addToCart(item, sel);
    return closeSheet();
  }
  const y = $("sheetBody").scrollTop;
  ui.renderSheet($("sheetBody"), item, sel);
  $("sheetBody").scrollTop = y;
});

$("sheet").addEventListener("click", (e) => { if (e.target.id === "sheet") closeSheet(); });

function closeSheet() {
  S.sheet = null;
  $("sheet").classList.add("hide");
  if (S.screen === "menu") drawMenu(); else drawCartBar();
}

function addToCart(item, sel) {
  const v = item.variations.find((x) => x.id === sel.variationId);
  const allMods = item.modifierLists.flatMap((l) => l.modifiers);
  const modifierIds = allMods.filter((m) => sel.mods.has(m.id)).map((m) => m.id);
  const sig = v.id + "|" + [...modifierIds].sort().join(",");
  const same = S.cart.find((l) => l.sig === sig);
  if (same) {
    same.qty = Math.min(20, same.qty + sel.qty);
    return;
  }
  S.cart.push({
    uid: newKey(),
    sig,
    name: item.name,
    variationId: v.id,
    variationName: item.variations.length > 1 ? v.name : "",
    modifierIds,
    modNames: allMods.filter((m) => sel.mods.has(m.id)).map((m) => m.name),
    unit: ui.unitPrice(item, sel),
    qty: sel.qty,
  });
}

$("cancelOrder").addEventListener("click", goAttract);

// ---------- review & pay (one screen) ----------
$("openCart").addEventListener("click", goCheckout);
$("backToCart").addEventListener("click", () => { destroyCard(); S.cardMode = false; drawMenu(); show("menu"); });

$("reviewLines").addEventListener("click", (e) => {
  const b = e.target.closest("[data-line]");
  if (!b) return;
  const line = S.cart.find((l) => l.uid === b.dataset.line);
  if (!line) return;
  line.qty += Number(b.dataset.d);
  if (line.qty <= 0) S.cart = S.cart.filter((l) => l !== line);
  line.qty = Math.min(20, line.qty);
  if (!S.cart.length) { destroyCard(); S.cardMode = false; drawMenu(); return show("menu"); }
  ui.renderCart($("reviewLines"), S.cart);
  requote();
});

async function goCheckout() {
  if (!S.cart.length) return;
  show("checkout");
  ui.renderCart($("reviewLines"), S.cart);
  $("payError").textContent = "";
  $("totals").innerHTML = `<div class="muted">Getting your total…</div>`;
  $("tips").innerHTML = "";
  setPayButton(false);
  try {
    S.quote = await api("kioskCheckout", { action: "quote", locationId: S.location.id, cart: cartPayload(), rewards: rewards.payload() });
    drawTotals();
    if (S.cardMode || (needCardForGift() && !termReady())) await mountCard();
    setPayButton(true);
  } catch (e) {
    $("payError").textContent = e.message;
  }
}
async function requote() {
  const my = ++requoteSeq;
  try {
    const q = await api("kioskCheckout", { action: "quote", locationId: S.location.id, cart: cartPayload(), rewards: rewards.payload() });
    if (my === requoteSeq) { S.quote = q; drawTotals(); $("payError").textContent = ""; }
  } catch (e) { if (my === requoteSeq) $("payError").textContent = e.message; }
}
const needCardForGift = () => { const g = giftSplit(); return g.on && g.rest > 0; };
$("cardModeBtn").addEventListener("click", async () => {
  S.cardMode = true;
  drawTotals();
  try { await mountCard(); setPayButton(true); $("cardBox").scrollIntoView({ behavior: "smooth", block: "center" }); }
  catch (e) { $("payError").textContent = e.message; }
});

// BBL Rewards: phone to earn, email code to redeem; re-price when it changes.
let requoteSeq = 0;
const rewards = mountRewards($("rewardsBox"), {
  phoneInput: $("custPhone"), nameInput: $("custName"), allowRedeem: true,
  onChange: async () => {
    if (S.screen !== "checkout" || !S.cart.length) return;
    await requote();
  },
});

function tipCents() { return S.quote ? Math.round(S.quote.total * S.tipPct / 100) : 0; }

// Gift cards: the gift card pays first, a card pays any rest.
import("./giftbox.js").then((m) => { gift = m.mountGift($("giftBox"), { onChange: async () => { if (!S.quote) return; drawTotals(); if (needCardForGift() && !S.card && !termReady()) { await mountCard().catch((e) => { $("payError").textContent = e.message; }); } setPayButton(true); } }); }).catch(() => {});
function giftSplit() {
  const typed = gift ? gift.balance() : 0;
  const bal = typed || (rewards && rewards.giftUse ? rewards.giftUse() : 0), due = S.quote ? S.quote.total + tipCents() : 0;
  const use = Math.min(bal, due);
  return { on: !!bal, use, rest: due - use };
}
function payLabel() {
  const g = giftSplit();
  if (!g.on) return `Pay ${ui.fmt(S.quote.total + tipCents())}`;
  return g.rest > 0 ? `Gift card ${ui.fmt(g.use)} + pay ${ui.fmt(g.rest)}` : "Pay with gift card";
}
function drawTotals() {
  ui.renderTotals($("totals"), S.quote, tipCents());
  $("payBtn").textContent = payLabel();
  const g = giftSplit();
  // Main button: Apple Pay / Google Pay on their phone. Card (or gift card) only when chosen.
  const readerRest = g.on && g.rest > 0 && termReady() && !S.cardMode; // gift card + reader pays the rest
  const cardOn = S.cardMode || (g.on && !readerRest);
  $("cardBox").style.display = cardOn && !(g.on && g.rest === 0) ? "" : "none";
  $("phonePayBtn").style.display = g.on ? "none" : "";
  $("payBtn").classList.toggle("hide", !cardOn);
  $("payBtn").className = (g.on ? "primary big" : "phonepay big") + (cardOn ? "" : " hide");
  $("cardModeBtn").style.display = cardOn ? "none" : "";
  // Card reader first when it's here; phone pay and card on screen stay as backups.
  const termOn = (termReady() && !g.on && !cardOn) || readerRest;
  $("termPayBtn").style.display = termOn ? "" : "none";
  $("termPayBtn").textContent = readerRest ? `Gift card ${ui.fmt(g.use)} + tap your card for ${ui.fmt(g.rest)}` : "Tap or insert your card on the reader";
  $("cardModeBtn").textContent = readerRest ? "Pay the rest with a card on this screen" : "Pay with a card instead";
  if (readerRest) $("cardModeBtn").style.display = "";
  if (!g.on) $("phonePayBtn").className = termOn ? "phonepay big" : "primary big";
}

$("tips").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tip]");
  if (!b || !S.quote) return;
  S.tipPct = Number(b.dataset.tip);
  drawTotals();
});

function setPayButton(on) {
  $("payBtn").disabled = !on || S.paying;
  $("phonePayBtn").disabled = !S.quote || S.paying;
  $("termPayBtn").disabled = !S.quote || S.paying;
  if (!S.quote) $("payBtn").textContent = "Pay";
}

function loadSquareSdk() {
  if (window.Square) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://web.squarecdn.com/v1/square.js";
    s.onload = resolve;
    s.onerror = () => reject(new Error("Card payments couldn't load. Check the internet connection."));
    document.head.appendChild(s);
  });
}

async function mountCard() {
  if (!cfg.squareApplicationId || cfg.squareApplicationId.startsWith("PASTE")) {
    throw new Error("Card payments aren't set up yet. Please ask a team member.");
  }
  await loadSquareSdk();
  if (!S.payments) S.payments = window.Square.payments(cfg.squareApplicationId, S.location.id);
  destroyCard();
  $("cardBox").innerHTML = `<div id="cardContainer"></div>`;
  S.card = await S.payments.card();
  await S.card.attach("#cardContainer");
}

function destroyCard() {
  if (S.card) { try { S.card.destroy(); } catch (e) {} }
  S.card = null;
  $("cardBox").innerHTML = "";
}

$("payBtn").addEventListener("click", async () => {
  if (S.paying || !S.quote || (!S.card && !(gift && giftSplit().on && giftSplit().rest === 0))) return;
  const name = needName(); if (!name) return;
  if (rewards.problem()) { $("payError").textContent = rewards.problem(); return; }
  S.paying = true;
  setPayButton(false);
  $("payBtn").textContent = "Processing…";
  $("payError").textContent = "";
  const g = giftSplit();
  try {
    let tok = { token: undefined };
    if (!g.on || g.rest > 0) {
      tok = await S.card.tokenize();
      if (tok.status !== "OK") {
        throw new Error((tok.errors && tok.errors[0] && tok.errors[0].message) || "Please check your card details.");
      }
    }
    const r = await api("kioskCheckout", {
      action: "pay",
      locationId: S.location.id,
      cart: cartPayload(),
      name,
      tip: tipCents(),
      sourceId: tok.token,
      key: newKey(),
      rewards: rewards.payload(),
      giftCode: g.on && gift && gift.balance() ? gift.code() : undefined,
    });
    if (gift) gift.clear();
    showDone(r);
  } catch (e) {
    S.paying = false;
    $("payError").textContent = e.message;
    setPayButton(true);
    if (S.quote) $("payBtn").textContent = payLabel();
  }
});

// ---------- pay on your phone (QR) ----------
let pollTimer = null;
let qrDeadline = 0;

$("phonePayBtn").addEventListener("click", async () => {
  if (S.paying || !S.quote) return;
  const name = needName(); if (!name) return;
  if (rewards.problem()) { $("payError").textContent = rewards.problem(); return; }
  S.paying = true;
  setPayButton(false);
  $("payError").textContent = "";
  try {
    const r = await api("kioskCheckout", {
      action: "link", locationId: S.location.id, cart: cartPayload(), name, key: newKey(), rewards: rewards.payload(),
    });
    S.link = { linkId: r.linkId, orderId: r.orderId, name: r.name };
    destroyCard();
    drawQr(r.url);
    $("qrTotal").textContent = ui.fmt(S.quote.total);
    $("qrMsg").textContent = "Waiting for payment…";
    show("qr");
    qrDeadline = Date.now() + 5 * 60000;
    pollLink();
  } catch (e) {
    $("payError").textContent = e.message;
  } finally {
    S.paying = false;
    setPayButton(!!S.card);
  }
});

function drawQr(url) {
  if (!window.qrcode) {
    $("qrCode").innerHTML = `<p style="color:#111">${ui.esc(url)}</p>`;
    return;
  }
  const qr = window.qrcode(0, "M");
  qr.addData(url);
  qr.make();
  $("qrCode").innerHTML = qr.createSvgTag({ cellSize: 8, margin: 0, scalable: true });
}

async function pollLink() {
  clearTimeout(pollTimer);
  if (S.screen !== "qr" || !S.link) return;
  if (Date.now() > qrDeadline) {
    $("qrMsg").textContent = "Timed out. Starting over…";
    await cancelQr();
    return goAttract();
  }
  try {
    const st = await api("kioskCheckout", { action: "status", locationId: S.location.id, orderId: S.link.orderId });
    if (st.paid) {
      const name = S.link.name;
      S.link = null;
      return showDone({ name, orderNumber: st.orderNumber });
    }
    if (st.canceled) { S.link = null; return goAttract(); }
  } catch (e) { /* keep trying */ }
  pollTimer = setTimeout(pollLink, 2000);
}

async function cancelQr() {
  clearTimeout(pollTimer);
  const link = S.link;
  S.link = null;
  if (link) {
    try { await api("kioskCheckout", { action: "cancel", locationId: S.location.id, linkId: link.linkId }); } catch (e) {}
  }
}

$("qrCancel").addEventListener("click", async () => {
  await cancelQr();
  goCheckout();
});

// ---------- name (required) ----------
function needName() {
  const n = $("custName").value.trim();
  if (!n) { $("payError").textContent = "Please enter your name for the order."; $("custName").focus(); }
  return n;
}

// ---------- pay on the Square Terminal ----------
// If the reader doesn't pick up the payment (off, dead battery, left at home), the kiosk
// goes back to phone pay / card on screen and skips the reader for 10 minutes.
let termTimer = null, termStarted = 0, termSeen = false;
function termReady() { return S.terminal && Date.now() > S.termDownUntil; }
function backToCheckout(msg) {
  clearTimeout(termTimer);
  S.term = null;
  S.paying = false;
  show("checkout");
  drawTotals();
  setPayButton(!!S.card);
  $("payError").textContent = msg || "";
}
function termFail(msg) {
  S.termDownUntil = Date.now() + 10 * 60000;
  backToCheckout(msg + " Please pay on your phone or with a card on this screen.");
}
$("termPayBtn").addEventListener("click", async () => {
  if (S.paying || !S.quote) return;
  const name = needName(); if (!name) return;
  if (rewards.problem()) { $("payError").textContent = rewards.problem(); return; }
  S.paying = true;
  setPayButton(false);
  $("payError").textContent = "";
  $("termTotal").textContent = ui.fmt(S.quote.total);
  $("termMsg").textContent = "Sending to the card reader…";
  show("term");
  try {
    const g = giftSplit();
    const r = await api("kioskCheckout", {
      action: "terminalStart", locationId: S.location.id, cart: cartPayload(), name, key: newKey(), rewards: rewards.payload(),
      giftCode: g.on && gift && gift.balance() ? gift.code() : undefined,
    });
    if (r.paid) { if (gift) gift.clear(); S.paying = false; return showDone(r); }
    $("termTotal").textContent = ui.fmt(r.total) + (r.giftPaid ? " left to pay" : "");
    S.term = { checkoutId: r.checkoutId, name: r.name };
    termStarted = Date.now();
    termSeen = false;
    pollTerm();
  } catch (e) {
    if (/gift/i.test(e.message || "")) return backToCheckout(e.message);
    termFail("The card reader isn't available right now.");
  }
});
async function pollTerm() {
  clearTimeout(termTimer);
  if (S.screen !== "term" || !S.term) return;
  try {
    const st = await api("kioskCheckout", { action: "terminalStatus", locationId: S.location.id, checkoutId: S.term.checkoutId });
    if (st.status === "COMPLETED") {
      if (gift) gift.clear();
      const name = S.term.name;
      S.term = null;
      S.paying = false;
      return showDone({ name, orderNumber: st.orderNumber });
    }
    if (st.status === "IN_PROGRESS" && !termSeen) { termSeen = true; $("termMsg").textContent = "Follow the steps on the card reader."; }
    if (st.status === "CANCELED") {
      if (!termSeen) return termFail("The card reader didn't respond.");
      return backToCheckout("Payment canceled. Try again or pay another way.");
    }
    if (st.status === "PENDING" && !termSeen && Date.now() - termStarted > 20000) {
      await cancelTerm(true);
      return termFail("The card reader didn't respond.");
    }
  } catch (e) { /* keep trying */ }
  termTimer = setTimeout(pollTerm, 1500);
}
// Returns true if the payment went through before the cancel landed.
async function cancelTerm(quiet) {
  clearTimeout(termTimer);
  const t = S.term;
  if (!t) return false;
  try { await api("kioskCheckout", { action: "terminalCancel", locationId: S.location.id, checkoutId: t.checkoutId }); } catch (e) {}
  try {
    const st = await api("kioskCheckout", { action: "terminalStatus", locationId: S.location.id, checkoutId: t.checkoutId });
    if (st.status === "COMPLETED" && !quiet) { S.term = null; S.paying = false; showDone({ name: t.name, orderNumber: st.orderNumber }); return true; }
  } catch (e) {}
  S.term = null;
  return false;
}
$("termCancel").addEventListener("click", async () => {
  $("termMsg").textContent = "Canceling…";
  if (await cancelTerm()) return;
  backToCheckout("");
});

// ---------- done ----------
let doneTimer;
function showDone(r) {
  if (CASHIER) {
    destroyCard();
    $("doneTitle").textContent = r.comp ? `Comped for ${r.name || "guest"}` : `Paid: ${r.name || "Guest"}`;
    $("doneOrder").textContent = `Order #${r.orderNumber}`;
    $("doneSub").textContent = r.comp ? `Comp (VIP) by ${r.by}. It's on the kitchen screen.` : "It's on the kitchen screen.";
    $("doneBtn").textContent = "Next order";
    show("done");
    clearTimeout(doneTimer);
    doneTimer = setTimeout(goAttract, 4000);
    return;
  }
  destroyCard();
  const guest = !r.name || r.name === "Guest";
  $("doneTitle").textContent = guest ? "Thank you!" : `Thank you, ${r.name}!`;
  $("doneOrder").textContent = `Order #${r.orderNumber}`;
  $("doneSub").textContent = guest ? "We'll call your order number when it's ready." : "We'll call your name when it's ready.";
  show("done");
  clearTimeout(doneTimer);
  doneTimer = setTimeout(goAttract, 15000);
}
$("doneBtn").addEventListener("click", () => { clearTimeout(doneTimer); goAttract(); });

window.bblSafeToReload = () => S.screen === "attract" && !S.paying;
// ---------- idle reset ----------
let lastTouch = Date.now();
let idleTimer = null;
["pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, () => { lastTouch = Date.now(); }, true));

setInterval(() => {
  const active = !CASHIER && ["menu", "checkout"].includes(S.screen);
  if (!active || S.paying || idleTimer) return;
  if (Date.now() - lastTouch > cfg.idleSeconds * 1000) startIdleCountdown();
}, 1000);

function startIdleCountdown() {
  let left = 15;
  $("idleCount").textContent = left;
  $("idle").classList.remove("hide");
  idleTimer = setInterval(() => {
    left -= 1;
    $("idleCount").textContent = left;
    if (left <= 0) { stopIdle(); goAttract(); }
  }, 1000);
}
function stopIdle() {
  clearInterval(idleTimer);
  idleTimer = null;
  $("idle").classList.add("hide");
  lastTouch = Date.now();
}
$("idleStay").addEventListener("click", stopIdle);

// Refresh the menu every 10 minutes while idle on the start screen (prices, sold-outs).
setInterval(() => { if (S.screen === "attract" && S.location) goAttract(); }, 10 * 60000);

// ---------- cashier mode ----------
const REG_HOURS = 14;
function regDevice() { return read("register-device", "") || "Register"; }
function loadCashier() {
  const c = read("register-cashier", null);
  if (c && c.session && Date.now() - (c.at || 0) < REG_HOURS * 3600e3 && c.loc === (S.location && S.location.id)) return c;
  return null;
}
function drawChip() {
  $("cashierChip").classList.toggle("hide", !(CASHIER && S.cashier));
  if (S.cashier) $("cashierChip").textContent = `👤 ${S.cashier.name} – Sign out`;
}
function signOut(msg) {
  if (S.cashier) api("kioskCheckout", { action: "regLogout", locationId: S.location && S.location.id, cashier: S.cashier.session }).catch(() => {});
  S.cashier = null;
  store("register-cashier", null);
  drawChip();
  if (S.location) { resetOrder(); pin = ""; drawPin(); $("signinErr").textContent = msg || ""; $("signinWhere").textContent = `${S.location.name} – ${regDevice()}`; show("signin"); }
}
async function goRegister() {
  resetOrder();
  if (!S.menu || Date.now() - (S.menuAt || 0) > 10 * 60000) {
    try {
      S.menu = await api(`kioskMenu?loc=${encodeURIComponent(S.location.id)}`);
      S.menuAt = Date.now();
      api("kioskCheckout", { action: "terminalOn", locationId: S.location.id }).then((r) => { S.terminal = !!r.terminal; }).catch(() => {});
    } catch (e) { /* keep the last menu if we had one */ }
  }
  S.cashier = S.cashier || loadCashier();
  drawChip();
  if (!S.cashier) { signOut(""); return; }
  if (!S.menu) { $("signinErr").textContent = "Menu didn't load. Check the internet and try again."; show("signin"); setTimeout(() => { if (S.screen === "signin") goRegister(); }, 15000); return; }
  startOrder();
}
let pin = "";
function drawPin() { [...$("pinDots").children].forEach((d, i) => d.classList.toggle("on", i < pin.length)); }
$("keypad").addEventListener("click", async (e) => {
  const k = e.target.dataset && e.target.dataset.k;
  if (!k || $("keypad").dataset.busy) return;
  $("signinErr").textContent = "";
  if (k === "c") pin = ""; else if (k === "b") pin = pin.slice(0, -1); else if (pin.length < 4) pin += k;
  drawPin();
  if (pin.length < 4) return;
  $("keypad").dataset.busy = "1";
  try {
    const r = await api("kioskCheckout", { action: "regLogin", locationId: S.location.id, locationName: S.location.name, device: regDevice(), pin });
    S.cashier = { session: r.session, name: r.name, at: Date.now(), loc: S.location.id };
    store("register-cashier", S.cashier);
    pin = ""; drawPin();
    goRegister();
  } catch (x) {
    $("signinErr").textContent = x.message;
    $("pinDots").classList.add("shake"); setTimeout(() => $("pinDots").classList.remove("shake"), 400);
    pin = ""; drawPin();
  } finally { delete $("keypad").dataset.busy; }
});
$("cashierChip").addEventListener("click", () => {
  if (S.paying) return;
  if (confirm(`Sign out ${S.cashier ? S.cashier.name : ""}? Any order in progress will be cleared.`)) signOut("");
});
$("regStaff").addEventListener("click", async () => {
  const { openDevMenu } = await import("./devmenu.js");
  openDevMenu({ current: "cashier", onLocation: () => { loadLocations(); show("setup"); } });
});
// Keep "who's signed in where" fresh for managers while the register is open.
setInterval(() => { if (CASHIER && S.cashier && S.location) api("kioskCheckout", { action: "regPing", locationId: S.location.id }).catch(() => {}); }, 5 * 60000);
// Owner comp (VIP): owner types their 6-number code; the check becomes $0 and is logged.
$("compBtn").addEventListener("click", () => {
  if (S.paying || !S.quote) return;
  if (!needName()) return;
  $("compCode").value = ""; $("compErr").textContent = "";
  $("compSheet").classList.remove("hide");
  $("compCode").focus();
});
$("compCancel").addEventListener("click", () => $("compSheet").classList.add("hide"));
$("compGo").addEventListener("click", async () => {
  const code = $("compCode").value.trim();
  if (!/^\d{6}$/.test(code)) { $("compErr").textContent = "Owner codes are 6 numbers."; return; }
  if (S.paying) return;
  S.paying = true; setPayButton(false);
  $("compGo").disabled = true; $("compGo").textContent = "Comping…";
  try {
    const r = await api("kioskCheckout", { action: "comp", locationId: S.location.id, cart: cartPayload(), name: $("custName").value.trim(), code, reason: "VIP", key: newKey() });
    $("compSheet").classList.add("hide");
    if (gift) gift.clear();
    S.paying = false;
    showDone(r);
  } catch (x) {
    $("compErr").textContent = x.message;
    S.paying = false; setPayButton(!!S.card);
  } finally { $("compGo").disabled = false; $("compGo").textContent = "Comp it"; $("compCode").value = ""; }
});
if (CASHIER) {
  document.title = "BBL Register";
  $("compBtn").classList.remove("hide");
  document.querySelectorAll(".reg-only").forEach((x) => x.classList.remove("hide"));
  $("devName").value = read("register-device", "");
  $("setupStart").textContent = "Start register";
  document.querySelector("#setup h1").textContent = "Register setup";
  $("cancelOrder").textContent = "Clear";
}

// ---------- boot ----------
["attractLogo", "menuLogo", "signinLogo"].forEach((id) => {
  const img = $(id);
  img.src = cfg.logoUrl;
  img.onerror = () => { img.style.visibility = "hidden"; };
});
if (S.location && (!CASHIER || read("register-device", ""))) goAttract();
else { loadLocations(); show("setup"); }
