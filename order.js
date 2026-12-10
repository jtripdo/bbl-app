import { functionsBase, squareApplicationId } from "./kiosk-config.js";
import { mountClosedNotice } from "./closed.js";
mountClosedNotice();
import * as ui from "./kiosk-ui.js";
import { mountRewards } from "./rewards-ui.js";
import { inApp, appAcct, mountTabBar } from "./appbar.js";

// Customer app mode (BBL app on the home screen): app deals, signed-in rewards, tab bar.
const APP = inApp() ? appAcct() : null;
if (APP) mountTabBar("order");
if (APP && document.getElementById("getApp")) document.getElementById("getApp").remove();
const wantReorder = new URLSearchParams(location.search).get("reorder") || "";

const $ = (id) => document.getElementById(id);
const SCREENS = ["stores", "menu", "cart", "checkout", "done"];
const S = { stores: [], store: null, menu: null, cat: null, cart: [], sheet: null, quote: null };

// ---------- helpers ----------
function show(name) {
  SCREENS.forEach((s) => $(s).classList.toggle("hide", s !== name));
  document.body.classList.toggle("ordering", name !== "stores" && name !== "done");
  window.scrollTo(0, 0);
}
async function api(path, body) {
  const res = await fetch(`${functionsBase}/${path}`, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : undefined);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}
function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
function load(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const cartPayload = () => S.cart.map((l) => ({ variationId: l.variationId, qty: l.qty, modifierIds: l.modifierIds }));
const cartCount = () => S.cart.reduce((n, l) => n + l.qty, 0);
const cartSubtotal = () => S.cart.reduce((n, l) => n + l.unit * l.qty, 0);
const saveCart = () => S.store && save(`bbl-cart-${S.store.id}`, S.cart);

// ---------- locations ----------
// Pop-ups always order from the "BBL Pop Ups" Square location.
// Links like order.html?loc=popups skip the location step entirely.
const POP_UPS = "{{brand.square.popupsLocation}}";
const LOC_ALIASES = { popups: POP_UPS, popup: POP_UPS, "pop-ups": POP_UPS, pastapacks: "{{brand.square.counterLocation}}" };
let wantLoc = (() => {
  const v = new URLSearchParams(location.search).get("loc");
  return v ? (LOC_ALIASES[v.toLowerCase()] || v) : null;
})();

// Pop-up details (dates, places, pickup times) come from the server, built from the pop-up calendar.
const wantDate = new URLSearchParams(location.search).get("date") || "";
let dateNoted = false;
let chosenPopup = "";
// Pop-up special items: some items only show at the pop-ups that include them.
const curPopup = () => (S.store && S.store.popups || []).find((p) => p.id === chosenPopup) || (S.store && S.store.asap ? null : (S.store && S.store.nextPop));
const itemAllowed = (it) => {
  if (!S.store || S.store.id !== POP_UPS || !S.menu) return true;
  const limited = S.menu.popupLimited || [];
  if (!limited.includes(it.id)) return true;
  const pop = curPopup();
  return !!(pop && (pop.extras || []).includes(it.id));
};
// A pop-up at Pasta Packs uses the Pasta Packs menu (and is placed as a Pasta Packs order).
const menuLoc = () => (S.store && S.store.id === POP_UPS && curPopup() && curPopup().kitchen) || (S.store && S.store.id);
async function loadMenuFor(locId) {
  S.menu = await api(`kioskMenu?loc=${encodeURIComponent(locId)}`);
  S.menuLoc = locId;
}
// Drops cart lines that aren't on the chosen pop-up's menu. Returns their names.
function pruneCart() {
  const gone = [];
  S.cart = S.cart.filter((l) => {
    const it = S.menu && S.menu.items.find((i) => i.variations.some((v) => v.id === l.variationId));
    if (it && !itemAllowed(it)) { gone.push(it.name); return false; }
    return true;
  });
  if (gone.length) saveCart();
  return [...new Set(gone)];
}

function withPopupPlace(store) {
  if (!store || store.id !== POP_UPS) return store;
  const pops = store.popups || [];
  const first = pops.find((p) => p.date === wantDate) || pops[0];
  const place = store.asap ? (store.asapPlace || (first && first.place)) : (first && first.place);
  return { ...store, address: place || store.address, nextPop: first || null };
}

async function loadStores() {
  show("stores");
  try {
    const res = await api("onlineStores");
    S.stores = res.stores.map(withPopupPlace);
    if (wantLoc) {
      const only = S.stores.find((s) => s.id === wantLoc);
      wantLoc = null; // "change location" later shows the full list
      if (only && only.canOrder) return selectStore(only);
      if (only) return drawStores([only], true);
    }
    drawStores();
  } catch (e) {
    $("storeList").innerHTML = `<p class="error center-text">${ui.esc(e.message)}</p>`;
  }
}

function drawStores(list = S.stores, single = false) {
  const extra = single ? `<p class="muted">${list[0].id === POP_UPS
    ? (list[0].paused ? ui.esc(list[0].pauseMessage) : "No pop-ups are open for pre-order right now. As soon as one is on the <a href=\"popups.html\">pop-up calendar</a>, you can pre-order here.")
    : "This location isn't taking orders right now."} <a href="order.html">See all locations</a></p>` : "";
  $("storeList").innerHTML = list.map((s) => {
    let badge, sub;
    if (s.paused) { badge = `<span class="badge shut">Paused</span>`; sub = s.pauseMessage; }
    else if (s.id === POP_UPS && s.nextPop) {
      badge = s.asap ? `<span class="badge open">Open now</span>` : `<span class="badge later">Pre-order</span>`;
      const more = (s.popups || []).length - 1;
      sub = `${s.asap ? "Today" : "Next"}: ${s.nextPop.day}, ${s.nextPop.hours}${more > 0 ? ` · +${more} more date${more > 1 ? "s" : ""}` : ""}`;
    } else if (s.asap) { badge = `<span class="badge open">Open now</span>`; sub = s.hoursToday ? `Today ${s.hoursToday}` : ""; }
    else if (s.canOrder) { badge = `<span class="badge later">Order ahead</span>`; sub = s.nextOpen ? `Opens ${s.nextOpen.replace(/^Today /, "")}` : `Pickup later today`; }
    else { badge = `<span class="badge shut">Closed</span>`; sub = s.nextOpen ? `Opens ${s.nextOpen}` : "Not taking orders right now"; }
    return `<button class="store${s.canOrder ? "" : " closed"}" data-store="${ui.esc(s.id)}" ${s.canOrder ? "" : "disabled"}>
      <div class="store-title"><b>${ui.esc(s.name)}</b>${badge}</div>
      ${s.address ? `<div class="muted">${ui.esc(s.address)}</div>` : ""}
      <div class="muted small">${ui.esc(sub)}</div>
    </button>`;
  }).join("") + extra || `<p class="muted center-text">No locations are taking orders right now.</p>`;
  const paused = list.length && list.every((s) => s.paused);
  if (paused) $("storeList").insertAdjacentHTML("afterbegin", `<div class="card" style="background:#1F1A14;color:#FBF8F2;border-radius:16px;padding:16px 18px;margin-bottom:12px"><b style="color:#F4B931">Online ordering is paused</b><div style="margin-top:4px">${ui.esc(list[0].pauseMessage)}</div><div class="small" style="margin-top:6px"><a href="popups.html" style="color:#F4B931">Pop-up calendar</a> · <a href="giftcards.html" style="color:#F4B931">Gift cards</a> · <a href="catering.html" style="color:#F4B931">Catering</a></div></div>`);
}

$("storeList").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-store]");
  if (!b) return;
  const store = S.stores.find((s) => s.id === b.dataset.store);
  if (!store || !store.canOrder) return;
  selectStore(store);
});

async function selectStore(store) {
  S.store = store;
  S.cart = load(`bbl-cart-${store.id}`, []);
  const pops = store.popups || [];
  if (store.id === POP_UPS && pops.length && !pops.some((p) => p.id === chosenPopup)) chosenPopup = (pops.find((p) => p.date === wantDate) || pops[0]).id;
  $("storeName").textContent = store.id === POP_UPS
    ? (pops.length > 1 ? "Pop-ups · pre-order" : `Pop-up · ${store.address || ""}`)
    : store.name;
  $("storeHours").textContent = store.id === POP_UPS
    ? (store.asap ? "Open now · pre-order for later dates too" : (store.nextPop ? `Next: ${store.nextPop.day}, ${store.nextPop.hours}` : ""))
    : (store.asap ? "Open now" : (store.nextOpen ? `Opens ${store.nextOpen.replace(/^Today /, "")} · order ahead` : ""));
  // A link for a pop-up day that's full or closed: say so, instead of quietly switching days.
  if (store.id === POP_UPS && wantDate && pops.length && !pops.some((p) => p.date === wantDate) && !dateNoted) {
    dateNoted = true;
    const next = pops.find((p) => p.id === chosenPopup) || pops[0];
    $("storeHours").textContent = `That day is full or closed. Next open: ${next.day}, ${next.hours}`;
  }
  $("items").innerHTML = `<p class="muted">Loading menu…</p>`;
  show("menu");
  try {
    await loadMenuFor(menuLoc());
    S.cat = (S.menu.categories[0] || {}).id || null;
    // Drop cart lines whose items are gone.
    const ids = new Set(S.menu.items.flatMap((i) => i.variations.filter((v) => !v.soldOut).map((v) => v.id)));
    S.cart = S.cart.filter((l) => ids.has(l.variationId));
    pruneCart();
    drawMenu();
    if (pendingReorder && pendingReorder.locationId === store.id) {
      const lines = pendingReorder.cart; pendingReorder = null;
      let missing = 0;
      S.cart = [];
      for (const l of lines) {
        const item = S.menu.items.find((i) => i.variations.some((v) => v.id === l.variationId && !v.soldOut));
        if (!item) { missing++; continue; }
        const have = new Set(item.modifierLists.flatMap((x) => x.modifiers).map((m) => m.id));
        addToCart(item, { variationId: l.variationId, qty: l.qty, mods: new Set((l.modifierIds || []).filter((id) => have.has(id))) });
      }
      drawCart(); show("cart");
      if (missing) $("cartLines").insertAdjacentHTML("afterbegin", `<p class="muted small">${missing} item${missing > 1 ? "s" : ""} from that order ${missing > 1 ? "aren't" : "isn't"} on the menu right now.</p>`);
    }
  } catch (e) {
    $("items").innerHTML = `<p class="error">${ui.esc(e.message)}</p>`;
  }
}

$("changeStore").addEventListener("click", loadStores);

// ---------- menu ----------
function drawMenu() {
  const cats = S.menu.categories.filter((c) => S.menu.items.some((i) => i.categoryId === c.id && itemAllowed(i)));
  if (cats.length && !cats.some((c) => c.id === S.cat)) S.cat = cats[0].id;
  ui.renderCats($("cats"), cats, S.cat);
  ui.renderItems($("items"), S.menu.items.filter((i) => (!S.cat || i.categoryId === S.cat) && itemAllowed(i)));
  drawCartBar();
}
function drawCartBar() {
  const n = cartCount();
  $("cartBar").classList.toggle("hide", n === 0);
  $("openCart").textContent = `View order (${n}) · ${ui.fmt(cartSubtotal())}`;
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
    if (sel.mods.has(id)) sel.mods.delete(id);
    else {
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
function closeSheet() { S.sheet = null; $("sheet").classList.add("hide"); drawCartBar(); }

function addToCart(item, sel) {
  const v = item.variations.find((x) => x.id === sel.variationId);
  const all = item.modifierLists.flatMap((l) => l.modifiers);
  const modifierIds = all.filter((m) => sel.mods.has(m.id)).map((m) => m.id);
  const sig = v.id + "|" + [...modifierIds].sort().join(",");
  const same = S.cart.find((l) => l.sig === sig);
  if (same) same.qty = Math.min(20, same.qty + sel.qty);
  else S.cart.push({
    uid: newKey(), sig, name: item.name, variationId: v.id,
    variationName: item.variations.length > 1 ? v.name : "",
    modifierIds, modNames: all.filter((m) => sel.mods.has(m.id)).map((m) => m.name),
    unit: ui.unitPrice(item, sel), qty: sel.qty,
  });
  saveCart();
}

// ---------- cart ----------
$("openCart").addEventListener("click", () => { drawCart(); show("cart"); });
$("backToMenu").addEventListener("click", () => { drawMenu(); show("menu"); });
function drawCart() {
  ui.renderCart($("cartLines"), S.cart);
  $("toCheckout").disabled = S.cart.length === 0;
}
$("cartLines").addEventListener("click", (e) => {
  const b = e.target.closest("[data-line]");
  if (!b) return;
  const line = S.cart.find((l) => l.uid === b.dataset.line);
  if (!line) return;
  line.qty = Math.min(20, line.qty + Number(b.dataset.d));
  if (line.qty <= 0) S.cart = S.cart.filter((l) => l !== line);
  saveCart();
  drawCart();
});

// ---------- checkout ----------
$("toCheckout").addEventListener("click", goCheckout);
$("backToCart").addEventListener("click", () => { drawCart(); show("cart"); });

async function goCheckout() {
  show("checkout");
  $("payError").textContent = "";
  $("payBtn").disabled = true;
  $("totals").innerHTML = `<div class="muted">Getting your total…</div>`;
  const saved = load("bbl-customer", {});
  if (!$("custName").value) $("custName").value = saved.name || (APP && APP.name) || "";
  if (!$("custPhone").value) $("custPhone").value = saved.phone || "";
  if (APP) { // app orders use the signed-in rewards phone (that's how the app deal is checked)
    $("custPhone").value = `(${APP.phone.slice(0, 3)}) ${APP.phone.slice(3, 6)}-${APP.phone.slice(6)}`;
    $("custPhone").readOnly = true;
    $("custPhone").dispatchEvent(new Event("change"));
  }
  try {
    const [stores, quote] = await Promise.all([
      api("onlineStores"),
      api("kioskCheckout", { action: "quote", locationId: menuLoc(), cart: cartPayload(), rewards: rewards.payload(), thanksCode: thanksCode() }),
    ]);
    S.store = withPopupPlace(stores.stores.find((s) => s.id === S.store.id)) || S.store;
    S.quote = quote;
    if (!S.store.canOrder) throw new Error(`${S.store.name} isn't taking orders right now.`);
    if (S.store.id === POP_UPS && (S.store.popups || []).length) {
      const pops = S.store.popups;
      if (!pops.some((p) => p.id === chosenPopup)) chosenPopup = (pops.find((p) => p.date === wantDate) || pops[0]).id;
      $("pickupWhere").innerHTML = `<b>Which pop-up?</b>
        <select id="popupSel" style="margin-top:8px">${pops.map((p) =>
          `<option value="${ui.esc(p.id)}" ${p.id === chosenPopup ? "selected" : ""}>${ui.esc(p.day)} · ${ui.esc(p.place || p.title)} (${ui.esc(p.hours)})</option>`).join("")}</select>`;
      $("popupSel").addEventListener("change", async (e) => {
        chosenPopup = e.target.value;
        let gone = [];
        if (menuLoc() !== S.menuLoc) { // switching between a Pasta Packs pop-up and another pop-up: different menus
          const old = S.menu;
          try { await loadMenuFor(menuLoc()); } catch (x) { $("payError").textContent = x.message; return; }
          const ok = new Set(S.menu.items.flatMap((i) => i.variations.filter((v) => !v.soldOut).map((v) => v.id)));
          S.cart = S.cart.filter((l) => { if (ok.has(l.variationId)) return true; const it = old.items.find((i) => i.variations.some((v) => v.id === l.variationId)); gone.push(it ? it.name : "An item"); return false; });
          saveCart();
          if (!gone.length) { goCheckout(); return; }
        }
        gone = [...new Set([...gone, ...pruneCart()])];
        if (gone.length) { drawCart(); show("cart"); $("cartLines").insertAdjacentHTML("afterbegin", `<p class="muted small">${ui.esc(gone.join(", "))} ${gone.length > 1 ? "aren't" : "isn't"} on the menu at that pop-up, so we took ${gone.length > 1 ? "them" : "it"} out.</p>`); return; }
        fillPopupTimes();
      });
      fillPopupTimes();
    } else {
      $("pickupWhere").innerHTML = `<b>${ui.esc(S.store.name)}</b>${S.store.address ? `<div class="muted small">${ui.esc(S.store.address)}</div>` : ""}`;
      const opts = [];
      if (S.store.asap) opts.push(`<option value="ASAP">ASAP (about 15 minutes)</option>`);
      for (const s of S.store.slots) opts.push(`<option value="${ui.esc(s.at)}">${s.day ? ui.esc(s.day) : "Today"} at ${ui.esc(s.label)}</option>`);
      $("pickupTime").innerHTML = opts.join("");
    }
    drawTotals(quote);
    $("payBtn").disabled = false;
  } catch (e) {
    $("totals").innerHTML = "";
    $("payError").textContent = e.message;
  }
}

// Gift cards: pay the whole order online with one, or use it at the kiosk/counter.
let gift = null;
import("./giftbox.js").then((m) => { gift = m.mountGift($("giftBox"), { onChange: () => S.quote && drawTotals(S.quote) }); }).catch(() => {});
function giftState(q) {
  const typed = gift ? gift.balance() : 0;
  const bal = typed || (rewards && rewards.giftUse ? rewards.giftUse() : 0);
  return { on: !!bal, covers: bal >= q.total, bal, typed: !!typed };
}
// Gift card short? Pay the rest right here with a card (Square's card box), plus an optional tip.
// No tip on our own screens; tips happen only on Square's tap-to-pay checkout page (Apple Pay / Google Pay).
let card = null, cardFor = "";
const tipCents = () => 0;
function loadSquareSdk() {
  if (window.Square) return Promise.resolve();
  return new Promise((ok, bad) => { const s = document.createElement("script"); s.src = "https://web.squarecdn.com/v1/square.js"; s.onload = ok; s.onerror = () => bad(new Error("Card payments couldn't load. Check your connection.")); document.head.appendChild(s); });
}
// Apple Pay / Google Pay for the rest. Apple Pay only shows on iPhone/Safari once the domain is registered with Square.
let wallet = { req: null, apple: null, google: null };
function walletTotal() {
  const q = S.quote, g = q ? giftState(q) : { on: false };
  const rest = g.on && !g.covers ? q.total - g.bal + tipCents(q) : 0;
  return { amount: (Math.max(rest, 1) / 100).toFixed(2), label: "Buttermilk Biscuit Lab" };
}
async function syncCard(need) {
  $("splitPay").hidden = !need;
  if (wallet.req && need) { try { wallet.req.update({ total: walletTotal() }); } catch (e) {} }
  const loc = menuLoc();
  if (!need || cardFor === loc) return;
  try {
    if (card) { try { card.destroy(); } catch (e) {} card = null; }
    if (wallet.google) { try { wallet.google.destroy(); } catch (e) {} }
    wallet = { req: null, apple: null, google: null };
    $("apple-pay-button").hidden = true; $("gpayBox").hidden = true; $("gpayBox").innerHTML = ""; $("orCard").hidden = true;
    cardFor = loc;
    await loadSquareSdk();
    const payments = window.Square.payments(squareApplicationId, loc);
    card = await payments.card();
    $("cardBox").innerHTML = "";
    await card.attach("#cardBox");
    wallet.req = payments.paymentRequest({ countryCode: "US", currencyCode: "USD", total: walletTotal() });
    try { wallet.apple = await payments.applePay(wallet.req); $("apple-pay-button").hidden = false; } catch (e) { wallet.apple = null; }
    try { wallet.google = await payments.googlePay(wallet.req); await wallet.google.attach("#gpayBox", { buttonColor: "black", buttonSizeMode: "fill", buttonType: "pay" }); $("gpayBox").hidden = false; } catch (e) { wallet.google = null; }
    $("orCard").hidden = !(wallet.apple || wallet.google);
  } catch (e) { cardFor = ""; $("payError").textContent = e.message || "Card payments couldn't load."; }
}
// Wallet buttons: check the form, then ask Apple/Google for the payment right away (no waiting first).
function walletPay(method) {
  return (ev) => {
    ev.preventDefault();
    const ctx = checkForm();
    if (!ctx || !method) return;
    const p = method.tokenize();
    p.then((t) => {
      if (t.status !== "OK") { if (t.status !== "Cancel") $("payError").textContent = (t.errors && t.errors[0] && t.errors[0].message) || "That didn't go through. Try your card instead."; return; }
      placeOrder(ctx, t.token, tipCents(S.quote));
    }).catch((e) => { $("payError").textContent = e.message; });
  };
}
$("apple-pay-button").addEventListener("click", (e) => walletPay(wallet.apple)(e));
$("gpayBox").addEventListener("click", (e) => walletPay(wallet.google)(e));
function drawTotals(q) {
  const g = giftState(q);
  const rest = g.on && !g.covers ? q.total - g.bal : 0, tip = rest ? tipCents(q) : 0;
  syncCard(rest > 0);
  thanksNote(q);
  $("payBtn").textContent = g.on ? (g.covers ? "Place order with gift card" : `Pay ${ui.fmt(rest + tip)} by card`) : "Continue to payment";
  $("payNote").textContent = g.on && g.covers ? "Your gift card pays for this order. No card needed." : g.on ? `Your gift card pays ${ui.fmt(g.bal)}. Your card pays the other ${ui.fmt(rest)}${tip ? ` plus a ${ui.fmt(tip)} tip` : ""}.` : "Next you'll pay on Square's secure checkout: Apple Pay, Google Pay, Cash App or card. You can add a tip there.";
  $("totals").innerHTML = `
    <div><span>Subtotal</span><span>${ui.fmt(q.subtotal)}</span></div>
    ${q.appOff ? `<div><span>📱 ${ui.esc(q.appLabel ? "App · " + q.appLabel : "App deal")}</span><span>−${ui.fmt(q.appOff)}</span></div>` : ""}
    ${q.discount ? `<div><span>BBL Rewards</span><span>−${ui.fmt(q.discount)}</span></div>` : ""}
    ${q.thanksOff ? `<div><span>Come see us again · 15% off</span><span>−${ui.fmt(q.thanksOff)}</span></div>` : ""}
    <div><span>Tax</span><span>${ui.fmt(q.tax)}</span></div>
    <div class="grand"><span>Total</span><span>${ui.fmt(q.total)}</span></div>`;
}
// "Come see us again" team code from a catering thank-you email (the link fills it in: order.html?code=…).
const cleanCode = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);
const thanksCode = () => cleanCode($("thanksCode").value) || undefined;
{
  const fromLink = cleanCode(new URLSearchParams(location.search).get("code"));
  if (fromLink) save("bbl-team-code", fromLink);
  const have = fromLink || cleanCode(load("bbl-team-code", ""));
  const open = () => { $("thanksIn").hidden = false; $("thanksShow").hidden = true; };
  if (have) { $("thanksCode").value = have; open(); }
  $("thanksShow").addEventListener("click", () => { open(); $("thanksCode").focus(); });
  $("thanksCode").addEventListener("change", () => { $("thanksCode").value = cleanCode($("thanksCode").value); save("bbl-team-code", $("thanksCode").value); requoteNow(); });
}
function thanksNote(q) {
  const typed = !!thanksCode();
  $("thanksMsg").textContent = !typed ? "" : q.thanksError ? q.thanksError : q.thanksOff ? "Code applied: 15% off. One use per person." : "";
  $("thanksMsg").style.color = typed && q.thanksError ? "#b5452c" : "";
}
async function requoteNow() {
  if (!S.store || $("checkout").classList.contains("hide")) return;
  const my = ++requoteSeq;
  try {
    const q = await api("kioskCheckout", { action: "quote", locationId: menuLoc(), cart: cartPayload(), rewards: rewards.payload(), thanksCode: thanksCode() });
    if (my === requoteSeq) { S.quote = q; drawTotals(q); $("payError").textContent = ""; }
  } catch (e) { if (my === requoteSeq) $("payError").textContent = e.message; }
}
// Rewards: re-price when a reward is applied or removed.
let requoteSeq = 0;
const rewards = mountRewards($("rewardsBox"), {
  phoneInput: $("custPhone"), nameInput: $("custName"), allowRedeem: true, app: APP,
  onChange: async () => {
    if (!S.store || $("checkout").classList.contains("hide")) return;
    const my = ++requoteSeq;
    try {
      const q = await api("kioskCheckout", { action: "quote", locationId: menuLoc(), cart: cartPayload(), rewards: rewards.payload(), thanksCode: thanksCode() });
      if (my === requoteSeq) { S.quote = q; drawTotals(q); $("payError").textContent = ""; }
    } catch (e) { if (my === requoteSeq) $("payError").textContent = e.message; }
  },
});

function fillPopupTimes() {
  const pop = (S.store.popups || []).find((p) => p.id === chosenPopup);
  if (!pop) return;
  const opts = [];
  if (pop.today && S.store.asap) opts.push(`<option value="ASAP">ASAP (about 15 minutes)</option>`);
  for (const sl of pop.slots) opts.push(`<option value="${ui.esc(sl.at)}">${pop.today ? "Today" : ui.esc(pop.day)} at ${ui.esc(sl.label)}</option>`);
  $("pickupTime").innerHTML = opts.join("");
}

function checkForm() {
  const name = $("custName").value.trim();
  const phone = $("custPhone").value.trim();
  if (!name) { $("payError").textContent = "Please enter your name."; $("custName").focus(); return null; }
  if (phone.replace(/\D/g, "").length < 10) { $("payError").textContent = "Please enter your phone number."; $("custPhone").focus(); return null; }
  if (rewards.problem()) { $("payError").textContent = rewards.problem(); return null; }
  return { name, phone, g: S.quote ? giftState(S.quote) : { on: false } };
}
$("payBtn").addEventListener("click", async () => {
  const ctx = checkForm();
  if (!ctx) return;
  const g = ctx.g;
  let sourceId, tip = 0;
  if (g.on && !g.covers) {
    if (!card) { $("payError").textContent = "The card box is still loading. One sec."; return; }
    $("payBtn").disabled = true;
    const t = await card.tokenize().catch((e) => ({ status: "ERR", errors: [{ message: e.message }] }));
    $("payBtn").disabled = false;
    if (t.status !== "OK") { $("payError").textContent = (t.errors && t.errors[0] && t.errors[0].message) || "Please check your card details."; return; }
    sourceId = t.token; tip = tipCents(S.quote);
  }
  placeOrder(ctx, sourceId, tip);
});
async function placeOrder({ name, phone, g }, sourceId, tip) {
  save("bbl-customer", { name, phone });
  $("payBtn").disabled = true;
  $("payBtn").textContent = g.on ? "Placing your order…" : "Opening secure checkout…";
  $("payError").textContent = "";
  try {
    const ck = newKey();
    const r = await api("onlineCheckout", {
      locationId: S.store.id, cart: cartPayload(), name, phone,
      pickupAt: $("pickupTime").value, key: ck,
      popupId: S.store.id === POP_UPS ? chosenPopup : undefined,
      rewards: rewards.payload(),
      thanksCode: S.quote && S.quote.thanksOff ? thanksCode() : undefined,
      giftCode: g.on && g.typed ? gift.code() : undefined,
      sourceId, tip,
    });
    if (g.on && g.typed) gift.clear();
    const pop = (S.store.popups || []).find((p) => p.id === chosenPopup);
    save("bbl-last-order", { orderId: r.orderId, key: ck, storeId: S.store.id, place: S.store.id === POP_UPS ? ((pop && pop.place) || S.store.address || "") : "" });
    window.location.href = r.url;
  } catch (e) {
    $("payError").textContent = e.message;
    $("payBtn").disabled = false;
    // A code that can't be used (already used by this phone, expired) comes off so the order can still go through.
    if (/code/i.test(e.message) && thanksCode()) { $("thanksCode").value = ""; save("bbl-team-code", ""); const msg = e.message; requoteNow().then(() => { $("payError").textContent = msg + " We took the code off. Tap again to order without it."; }); }
    if (S.quote) drawTotals(S.quote); else $("payBtn").textContent = "Continue to payment";
  }
}

// ---------- after paying on Square ----------
async function showPaid() {
  // The return link carries the checkout key (k), so this works even if this browser didn't start the order.
  const k = new URLSearchParams(location.search).get("k") || "";
  let last = load("bbl-last-order", null);
  if (last && k && last.key && last.key !== k) last = null; // an older order remembered here
  history.replaceState(null, "", location.pathname);
  if (!last && !k) return loadStores();
  last = last || { orderId: "", storeId: "", place: "" };
  show("done");
  $("doneTitle").textContent = "Confirming your payment…";
  for (let i = 0; i < 15; i++) {
    try {
      const st = await api(last.orderId ? `onlineCheckout?order=${encodeURIComponent(last.orderId)}` : `onlineCheckout?k=${encodeURIComponent(k)}`);
      if (st.orderId && !last.orderId) last.orderId = st.orderId;
      if (st.paid) {
        save(`bbl-cart-${last.storeId}`, []);
        $("doneTitle").textContent = st.name ? `Thanks, ${st.name}!` : "Thank you!";
        $("doneOrder").textContent = `Order #${st.orderNumber}`;
        $("doneWhen").textContent = st.pickup === "ASAP" ? "Ready in about 15 minutes" : `Pickup ${st.pickup}`;
        const place = st.popupNote ? st.popupNote.replace(/\s*\([^)]*\)$/, "") : last.place;
        $("doneWhere").textContent = place ? `Pop-up · ${place}` : [st.location, st.address].filter(Boolean).join(" · ");
        import("./track.js").then((m) => m.mountTracker($("tracker"), last.orderId)).catch(() => {});
        return;
      }
    } catch (e) { /* retry */ }
    await new Promise((r) => setTimeout(r, 2000));
  }
  $("doneTitle").textContent = "We couldn't confirm your payment";
  $("doneWhen").textContent = "If you were charged, your order is in. Call us at {{brand.phoneDash}} with any questions.";
}
$("doneBtn").addEventListener("click", () => { $("tracker").innerHTML = ""; $("doneOrder").textContent = ""; $("doneWhen").textContent = ""; $("doneWhere").textContent = ""; loadStores(); });

// ---------- boot ----------
let pendingReorder = null;
async function startReorder() {
  try {
    const r = await fetch(`${functionsBase}/rewards`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reorder", token: APP.token, orderId: wantReorder }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    pendingReorder = d; wantLoc = d.locationId;
  } catch (e) { /* just start a fresh order */ }
  loadStores();
}
if (new URLSearchParams(location.search).get("paid")) showPaid();
else if (APP && wantReorder) startReorder();
else loadStores();
