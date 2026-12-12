// Wholesale ordering. Each approved business gets a private link (wholesale-order.html?k=TOKEN).
// The link shows their prices, remembers their address and last order, and pays on Square checkout.
// Prices come from Back Office → Wholesale Prices (boWholesale/settings). Tiers: the typed price is for
// orders up to 250 pieces; it drops $0.75 for each 200 pieces beyond that, at most $1.50 off.
const crypto = require("crypto");
const { getFirestore } = require("firebase-admin/firestore");
const { square } = require("./square");
const kiosk = require("./kiosk");
const online = require("./online");

const db = () => getFirestore();
const TZ = "{{brand.timezone}}";
const SITE = "https://{{brand.site}}";
const SOURCE = "BBL Wholesale";
const MIN_PIECES = 100, LEAD_HOURS = 48, MAX_DAYS = 120;
const TIER_BASE = 250, TIER_STEP = 200, TIER_DROP = 0.75, MAX_OFF = 1.5; // never more than $1.50 off
const MAX_QTY = 5000;

class WsError extends Error {}
const clean = (v, n) => String(v || "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const cents = (n) => Math.round(Number(n) * 100);

function photoFor(name) {
  const n = String(name || "").toLowerCase();
  if (/sausage.*bacon|s\.?b\.?e\.?c/.test(n)) return "wholesale-sbec.jpg";
  if (/bacon/.test(n)) return "wholesale-bec.jpg";
  if (/sausage/.test(n)) return "wholesale-sec.jpg";
  if (/egg/.test(n)) return "wholesale-ec.jpg";
  return "wholesale-hero.jpg";
}

// Items a wholesale customer can order: the plain biscuit and each breakfast sandwich Joe has priced.
// acct (optional): a wholesale account; its special prices replace the normal ones.
async function catalog(acct) {
  const [setS, recS] = await Promise.all([db().collection("boWholesale").doc("settings").get(), db().collection("boRecipes").get()]);
  const set = setS.exists ? setS.data() : {};
  const prices = set.prices || {}, lows = set.lows || {}, tiers = set.tiers || {}, special = (acct && acct.special) || {};
  const recs = recS.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => r.active !== false);
  const out = [];
  if (prices.biscuit > 0) out.push({ key: "biscuit", name: "Plain biscuit", note: "Baked fresh, ready to warm and serve", photo: photoFor(""), price: prices.biscuit, low: lows.biscuit || 0, tiers: tiers.biscuit, special: special.biscuit });
  recs.filter((r) => r.type !== "batch" && prices[r.id] > 0).sort((a, b) => (a.name || "").localeCompare(b.name || ""))
    .forEach((r) => out.push({ key: r.id, name: r.name, note: "Breakfast sandwich, wrapped and ready to warm", photo: photoFor(r.name), price: prices[r.id], low: lows[r.id] || 0, tiers: tiers[r.id], special: special[r.id] }));
  return out;
}

// Price each piece at for an order of `pieces` total.
// Typed tier prices (100–250 / 251–450 / 451+) win over the automatic $0.75 steps. A special price for
// this account is one flat price at any quantity.
// item.tiers = [unused, price for 251–450, price for 451+]; a blank (0) tier falls back to the automatic step.
const typedAt = (item, i) => (Array.isArray(item.tiers) && Number(item.tiers[i]) > 0 ? Number(item.tiers[i]) : 0);
const hasTyped = (item) => typedAt(item, 1) > 0 || typedAt(item, 2) > 0;
function tierPrice(item, pieces) {
  if (Number(item.special) > 0) return Number(item.special);
  const ti = pieces <= TIER_BASE ? 0 : pieces <= TIER_BASE + TIER_STEP ? 1 : 2;
  if (ti && typedAt(item, ti)) return typedAt(item, ti);
  const steps = pieces > TIER_BASE ? Math.ceil((pieces - TIER_BASE) / TIER_STEP) : 0;
  const off = Math.min(steps * TIER_DROP, MAX_OFF);
  const floor = item.key === "biscuit" ? Math.min(1, item.price) : 0.25; // plain biscuits never under $1.00
  return Math.max(floor, Math.round((item.price - off) * 100) / 100);
}
function tiersFor(item) {
  if (Number(item.special) > 0) return [{ from: MIN_PIECES, to: null, price: Number(item.special), special: true }];
  if (hasTyped(item)) {
    const a = MIN_PIECES, b2 = TIER_BASE + 1, c = TIER_BASE + TIER_STEP + 1;
    return [{ from: a, to: TIER_BASE, price: tierPrice(item, a) }, { from: b2, to: c - 1, price: tierPrice(item, b2) }, { from: c, to: null, price: tierPrice(item, c) }];
  }
  const rows = [];
  for (let s = 0; s < 6; s++) {
    const from = s === 0 ? MIN_PIECES : TIER_BASE + (s - 1) * TIER_STEP + 1, to = TIER_BASE + s * TIER_STEP;
    const p = tierPrice(item, from);
    if (rows.length && rows[rows.length - 1].price === p) { rows[rows.length - 1].to = null; break; }
    rows.push({ from, to, price: p });
  }
  if (rows.length) rows[rows.length - 1].to = null;
  return rows;
}

function slotsFor(dateKey, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return [];
  const [y, m, d] = dateKey.split("-").map(Number), out = [];
  for (let t = 6 * 60; t <= 18 * 60; t += 30) {
    const ts = online.zoned(y, m, d, Math.floor(t / 60), t % 60, TZ);
    if (ts - now >= LEAD_HOURS * 3600000 && ts - now <= MAX_DAYS * 86400000) out.push({ at: new Date(ts).toISOString(), label: online.label(ts, TZ) });
  }
  return out;
}

async function account(k) {
  if (!/^[a-f0-9]{24,48}$/.test(String(k || ""))) throw new WsError("This order link isn't right. Ask us for a new one.");
  const s = await db().collection("wsAccounts").where("token", "==", String(k)).limit(1).get();
  if (s.empty || s.docs[0].data().active === false) throw new WsError("This order link isn't active. Call or text us at {{brand.phone}}.");
  return { ref: s.docs[0].ref, id: s.docs[0].id, ...s.docs[0].data() };
}

// ---------- customer (private link) ----------
async function view(b) {
  const a = await account(b.k);
  const items = await catalog(a);
  const os = await db().collection("wsOrders").where("accountId", "==", a.id).get();
  const orders = os.docs.map((d) => d.data()).filter((o) => o.status === "paid").sort((x, y) => (y.atMs || 0) - (x.atMs || 0));
  const last = orders[0] || null;
  return {
    business: a.business, contact: a.contact || "", phone: a.phone || "", email: a.email || "", address: a.address || "",
    items: items.map((i) => ({ key: i.key, name: i.name, note: i.note, photo: i.photo, price: i.price, tiers: tiersFor(i) })),
    minPieces: MIN_PIECES, leadHours: LEAD_HOURS, tier: { base: TIER_BASE, step: TIER_STEP, drop: TIER_DROP },
    last: last ? { lines: last.lines || {}, method: last.method, address: last.address || "", date: last.date } : null,
    recent: orders.slice(0, 5).map((o) => ({ date: o.date, pieces: o.pieces, total: o.total })),
  };
}
async function slots(b) { await account(b.k); return { slots: slotsFor(String(b.date || "")) }; }

async function priceOut(b, a) {
  const items = await catalog(a);
  const lines = [];
  let pieces = 0;
  for (const it of items) {
    const q = Math.floor(Number((b.lines || {})[it.key]) || 0);
    if (q < 0 || q > MAX_QTY) throw new WsError("Check your quantities.");
    if (q) { lines.push({ it, q }); pieces += q; }
  }
  if (pieces < MIN_PIECES) throw new WsError(`The minimum order is ${MIN_PIECES} pieces. You have ${pieces}.`);
  const priced = lines.map(({ it, q }) => ({ key: it.key, name: it.name, qty: q, each: tierPrice(it, pieces) }));
  const sub = priced.reduce((s, l) => s + cents(l.each) * l.qty, 0);
  const delivery = b.method === "delivery";
  const address = clean(b.address || a.address, 160);
  let fee = 0;
  if (delivery) {
    if (address.length < 8) throw new WsError("Please enter the delivery address.");
    const df = await require("./catering").deliveryFor(address, sub);
    if (df.far) throw new WsError("That address is more than 40 miles out. Text us at {{brand.phone}} and we'll work it out.");
    fee = df.fee;
  }
  return { priced, pieces, sub, fee, delivery, address };
}
async function quote(b) {
  const a = await account(b.k);
  const p = await priceOut(b, a);
  return { lines: p.priced, pieces: p.pieces, subtotal: p.sub / 100, deliveryFee: p.fee / 100, total: (p.sub + p.fee) / 100 };
}

async function order(b) {
  const a = await account(b.k);
  if (typeof b.key !== "string" || !/^[A-Za-z0-9-]{8,40}$/.test(b.key)) throw new WsError("Please try again.");
  const slot = slotsFor(String(b.date || "")).find((s) => s.at === b.at);
  if (!slot) throw new WsError(`Pick a date and time at least ${LEAD_HOURS} hours from now.`);
  const p = await priceOut(b, a);
  const notes = clean(b.notes, 400);
  const loc = await require("./catering").cateringLocation();
  const ref = db().collection("wsOrders").doc();
  const line_items = p.priced.map((l) => ({ name: l.name, quantity: String(l.qty), base_price_money: { amount: cents(l.each), currency: "USD" }, note: "Wholesale" }));
  if (p.fee) line_items.push({ name: "Delivery fee", quantity: "1", base_price_money: { amount: p.fee, currency: "USD" } });
  const ord = kiosk.orderDraft(loc.id, a.business.slice(0, 60), line_items);
  ord.source = { name: SOURCE };
  ord.fulfillments[0].pickup_details = {
    recipient: { display_name: a.business.slice(0, 60), ...(a.email ? { email_address: a.email } : {}) },
    schedule_type: "SCHEDULED", pickup_at: slot.at,
    note: [`WHOLESALE · ${p.pieces} pieces`, p.delivery ? `DELIVER to ${p.address}` : "Pickup", a.contact, notes].filter(Boolean).join(" · ").slice(0, 500),
  };
  ord.metadata = { wholesale: "1", wsOrderId: ref.id, wsAccountId: a.id, method: p.delivery ? "delivery" : "pickup" };
  const data = await square("POST", "/online-checkout/payment-links", {
    idempotency_key: `ws-${b.key}`,
    order: ord,
    checkout_options: { allow_tipping: false, redirect_url: `${SITE}/wholesale-order.html?k=${a.token}&paid=1`, accepted_payment_methods: { apple_pay: true, google_pay: true, cash_app_pay: true } },
    payment_note: `BBL Wholesale - ${a.business}`.slice(0, 80),
  });
  const dk = new Date(slot.at).toLocaleDateString("en-CA", { timeZone: TZ });
  await ref.set({
    accountId: a.id, business: a.business, status: "unpaid", atMs: Date.now(), date: dk, at: slot.at, label: slot.label,
    lines: Object.fromEntries(p.priced.map((l) => [l.key, l.qty])), items: p.priced, pieces: p.pieces,
    subtotal: p.sub / 100, deliveryFee: p.fee / 100, total: (p.sub + p.fee) / 100, method: p.delivery ? "delivery" : "pickup", address: p.delivery ? p.address : "", notes,
    orderId: data.payment_link.order_id, linkId: data.payment_link.id,
  });
  return { url: data.payment_link.url };
}

// ---------- Square webhook: paid wholesale order → calendar + alert ----------
async function onOrder(order) {
  const meta = (order && order.metadata) || {};
  if (meta.wholesale !== "1" || !meta.wsOrderId) return;
  if (!((order.tenders || []).length || order.state === "COMPLETED")) return;
  const ref = db().collection("wsOrders").doc(String(meta.wsOrderId).slice(0, 40));
  const s = await ref.get();
  if (!s.exists) return;
  const o = s.data();
  if (order.state === "CANCELED") { await ref.update({ status: "canceled" }); await db().collection("events").doc(`ws_${order.id}`).update({ active: false }).catch(() => {}); return; }
  if (o.status === "paid") return;
  await ref.update({ status: "paid", paidAt: Date.now(), total: ((order.total_money || {}).amount || 0) / 100 });
  const time = new Date(o.at).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
  const acc = (await db().collection("wsAccounts").doc(o.accountId).get()).data() || {};
  await db().collection("events").doc(`ws_${order.id}`).set({
    title: `Wholesale: ${o.business} (${o.pieces} pcs)`, date: o.date, time,
    location: o.method === "delivery" ? o.address : "Pickup",
    notes: [`Order #${order.id.slice(-4).toUpperCase()} · paid $${((order.total_money || {}).amount || 0) / 100}`,
      [acc.contact, acc.phone, acc.email].filter(Boolean).join(" · "),
      (o.items || []).map((l) => `${l.qty}× ${l.name}`).join("\n"), o.notes].filter(Boolean).join("\n"),
    wholesale: true, catering: false, popup: false, active: true, squareOrderId: order.id,
    contactName: acc.contact || o.business, contactPhone: acc.phone || "", contactEmail: (acc.email || "").toLowerCase(), company: o.business,
    total: ((order.total_money || {}).amount || 0) / 100,
    lineItems: (o.items || []).map((l) => ({ name: l.name, size: "", qty: l.qty })),
    by: "Wholesale link", at: new Date(),
  }, { merge: true });
  await require("./push").notify("catering", "🥯 New wholesale order", `${o.business} · ${o.pieces} pcs · $${o.total} · ${o.date} ${time}`, "/app.html?go=bowsacct").catch(() => {});
}

// ---------- team app (managers) ----------
async function admin(b) {
  if (b.op === "list") {
    const [as, os] = await Promise.all([db().collection("wsAccounts").get(), db().collection("wsOrders").get()]);
    const orders = os.docs.map((d) => ({ id: d.id, ...d.data() })).sort((x, y) => (y.atMs || 0) - (x.atMs || 0));
    return {
      accounts: as.docs.map((d) => { const a = d.data(); const mine = orders.filter((o) => o.accountId === d.id && o.status === "paid");
        return { id: d.id, business: a.business, contact: a.contact || "", phone: a.phone || "", email: a.email || "", address: a.address || "", active: a.active !== false,
          special: a.special || {}, link: `${SITE}/wholesale-order.html?k=${a.token}`, orders: mine.length, spent: mine.reduce((s, o) => s + (o.total || 0), 0), lastDate: (mine[0] || {}).date || "" }; })
        .sort((x, y) => x.business.localeCompare(y.business)),
      orders: orders.filter((o) => o.status === "paid").slice(0, 30).map((o) => ({ business: o.business, date: o.date, label: o.label, pieces: o.pieces, total: o.total, method: o.method })),
      items: (await catalog()).map((i) => ({ key: i.key, name: i.name, price: i.price })),
      hasPrices: (await catalog()).length > 0,
    };
  }
  if (b.op === "save") {
    const d = { business: clean(b.business, 80), contact: clean(b.contact, 60), phone: clean(b.phone, 20), email: clean(b.email, 80).toLowerCase(), address: clean(b.address, 160) };
    if (!d.business) throw new WsError("Add the business name.");
    if (d.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) throw new WsError("That email doesn't look right.");
    // Special pricing: { itemKey: price }. Blank or 0 = normal pricing for that item.
    d.special = {};
    for (const [k, v] of Object.entries(b.special || {})) { const n = Math.round(Number(v) * 100) / 100; if (/^[A-Za-z0-9_-]{1,40}$/.test(k) && n > 0 && n < 100) d.special[k] = n; }
    if (b.id) { await db().collection("wsAccounts").doc(clean(b.id, 40)).update({ ...d, active: b.active !== false }); return { ok: true }; }
    const ref = await db().collection("wsAccounts").add({ ...d, active: true, token: crypto.randomBytes(16).toString("hex"), createdAt: Date.now() });
    return { ok: true, id: ref.id };
  }
  throw new WsError("Unknown request.");
}

module.exports = { view, slots, quote, order, onOrder, admin, tierPrice, tiersFor, WsError };
