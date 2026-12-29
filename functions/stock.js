// Prep stock: the one list of prepped items and what we have of each.
//
// The flow (Joe's spec):
//   1. On hand for each prepped item is entered once (Count On Hand) and can be fixed any time.
//   2. Each item has a par for each day of the week, and prep days.
//   3. The prep sheet = par (+ paid catering due before the next prep day) minus on hand. Nothing when covered.
//   4. Checking a prep task off adds what was made to on hand.
//   5. Ingredients for that prep (from the item's batch recipe) minus ingredient stock go on the order guide.
// Switches (settings/stock), on unless an owner turns them off:
//   sales: each completed Square order takes what it used off on hand right away (webhook + 1-minute backup,
//          caught up again at 4:30 AM), by menu item, like the forecast counts it. The prep sheet then refreshes.
//   tossed: tossed food comes off on hand (it always goes on the waste sheet)
//   ingredients: ingredient stock runs (last shelf count + invoices since − ingredients used in prep since)
//
// Data: stockItems/{id} {name, unit, par{0..6}, prepDays[], recipeId, comp, onHand, onHandAt, countedAt, active, order}
//       stockMoves/{id} {itemId, kind count|made|sold|tossed, qty (+/−), before, after, by, atMs, date, ref}
//       ingMoves/{id}   {productId, qty (− used), unit, ref, atMs, date}   (only with the ingredients switch)
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const pp = require("./prepplan");

const db = () => getFirestore();
const DAYS = [0, 1, 2, 3, 4, 5, 6];
const r2 = (n) => Math.round(n * 100) / 100;
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n);
const num = (v, max = 100000) => Math.max(0, Math.min(max, r2(Number(v) || 0)));
class StockError extends Error {}
const isMgr = (who) => who && (who.role === "owner" || who.role === "manager");

async function switches() {
  const s = await db().collection("settings").doc("stock").get();
  const v = s.exists ? s.data() : {};
  // On unless an owner switched them off: on hand should follow sales without anyone counting every day.
  return { seeded: !!v.seeded, sales: v.sales !== false, tossed: v.tossed !== false, ingredients: v.ingredients !== false, lastFillAt: v.lastFillAt || 0 };
}

// ---------- Items ----------
async function itemsNow() {
  const snap = await db().collection("stockItems").get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((i) => i.active !== false)
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || String(a.name).localeCompare(String(b.name)));
}

// First run: build the list from the prep plan's items (biscuits, eggs…) and the old par sheet items.
// Prep days come from the weekly routine; pars for the plan's items come from the forecast (check them).
async function seed() {
  const sw = await switches();
  if (sw.seeded) return;
  const cfg = await pp.settings();
  const firstDay = (c) => { for (const d of [1, 2, 3, 4, 5, 6, 0]) if ((cfg.week[d] || []).some((t) => t.c === c)) return [d]; return []; };
  const week = pp.mondayOf(pp.todayKey());
  const [pcs, pars, ps] = await Promise.all([
    db().collection("prepCounts").where("weekStart", "==", week).get(),
    db().collection("parItems").get(),
    db().collection("parSheets").orderBy("at", "desc").limit(1).get(),
  ]);
  const lastCount = pcs.docs.map((d) => d.data()).sort((a, b) => b.atMs - a.atMs)[0] || null;
  const lastPar = {}; (ps.empty ? [] : ps.docs[0].data().entries || []).forEach((e) => { if (e.parId && e.onHand != null) lastPar[e.parId] = e.onHand; });
  const now = Date.now(), batch = db().batch();
  let order = 0;
  const made = [];
  for (const c of cfg.components) {
    const has = lastCount && lastCount.counts && lastCount.counts[c.id] != null;
    const it = { name: c.name, unit: c.unit, par: Object.fromEntries(DAYS.map((d) => [d, 0])), prepDays: firstDay(c.id), recipeId: "", comp: c.id,
      onHand: has ? lastCount.counts[c.id] : null, onHandAt: has ? lastCount.atMs : null, active: true, order: order++, createdAt: now };
    const ref = db().collection("stockItems").doc(c.id);
    batch.set(ref, it); made.push({ id: c.id, ...it });
  }
  for (const d of pars.docs) {
    const p = d.data(); if (p.active === false || !p.item) continue;
    const par = Number(p.par) || 0, has = lastPar[d.id] != null;
    batch.set(db().collection("stockItems").doc("par_" + d.id), { name: p.item, unit: p.unit || "", section: p.section || "", par: Object.fromEntries(DAYS.map((x) => [x, par])), prepDays: [], recipeId: "", comp: "",
      onHand: has ? lastPar[d.id] : null, onHandAt: has ? now : null, active: true, order: order++, fromPar: d.id, createdAt: now });
  }
  batch.set(db().collection("settings").doc("stock"), { seeded: true, seededAt: now }, { merge: true });
  await batch.commit();
  // Pars for the plan's items: from the forecast (a starting point to check, not a promise).
  try { const sug = await suggest(); const b2 = db().batch(); for (const [id, par] of Object.entries(sug)) b2.update(db().collection("stockItems").doc(id), { par, parFrom: "forecast" }); await b2.commit(); } catch (e) { /* pars stay 0 until set */ }
  // Swap the old routine amounts on today's and tomorrow's prep sheets for the new flow's lines.
  await fillAhead();
}

// ---------- Forecast → suggested pars ----------
// For a prep day: what the forecast expects to sell from that day until the next prep day, plus the cushion.
// Any other day: what that day alone is expected to sell. Catering isn't in here; it's added on top when due.
async function suggest(week) {
  const p = await pp.plan(week || pp.mondayOf(pp.todayKey()));
  const cushion = 1 + (Number(p.cushion) || 0) / 100;
  const byDow = {}; // comp -> dow -> amount
  for (const s of p.sources || []) {
    if (s.exact || s.kind === "catering") continue;
    const d = pp.dow(s.date);
    for (const [c, n] of Object.entries(s.use || {})) { byDow[c] = byDow[c] || {}; byDow[c][d] = (byDow[c][d] || 0) + n * ((p.learn && p.learn[c]) || 1); }
  }
  const items = await itemsNow(), out = {};
  for (const it of items) {
    if (!it.comp || !byDow[it.comp]) continue;
    const u = byDow[it.comp], days = (it.prepDays || []).slice().sort();
    const par = {};
    for (const d of DAYS) {
      let amt = 0;
      if (days.includes(d)) { let x = d; do { amt += u[x] || 0; x = (x + 1) % 7; } while (!days.includes(x)); }
      else amt = u[d] || 0;
      par[d] = Math.ceil(amt * cushion);
    }
    out[it.id] = par;
  }
  return out;
}

// ---------- What's due: paid catering items, by prepped item ----------
async function cateringDue(from, toExcl, cfg) {
  const snap = await db().collection("events").where("date", ">=", from).get();
  const use = {};
  for (const d of snap.docs) {
    const e = d.data();
    if (e.active === false || !e.catering || e.popup || !e.date || e.date >= toExcl || e.completedAt) continue; // made and gone: already off on hand
    for (const it of pp.cateringItems(e)) for (const [c, n] of Object.entries(pp.build(cfg, it.name, it.size))) use[c] = (use[c] || 0) + n * it.qty;
  }
  return use;
}

const nextPrepDay = (date, days) => { for (let i = 1; i <= 7; i++) { const d = pp.addDays(date, i); if (!days.length || days.includes(pp.dow(d))) return d; } return pp.addDays(date, 7); };

// What to make on a date: par for the day (+ catering due before the next prep day on prep days) minus on hand.
async function needsFor(date, items, recs) {
  const cfg = await pp.settings();
  const w = pp.dow(date), out = [], unset = [], memo = {};
  const due = (until) => (memo[until] = memo[until] || cateringDue(date, until, cfg));
  for (const it of items) {
    const days = it.prepDays || [];
    const prepDay = !days.length || days.includes(w);
    const until = prepDay ? nextPrepDay(date, days) : pp.addDays(date, 1);
    const cat = it.comp ? ((await due(until))[it.comp] || 0) : 0;
    const par = Number((it.par || {})[w]) || 0;
    if (it.onHand == null) { if (par || cat) unset.push(it.name); continue; }
    const target = Math.ceil(par + cat);
    const need = r2(Math.max(0, target - it.onHand));
    if (!need) continue;
    const r = it.recipeId && recs ? recs[it.recipeId] : null;
    const yieldPer = r ? (Number(r.portions) || 0) * (1 - pp.wasteOf(r)) : 0;
    const batches = yieldPer > 0 ? Math.ceil(need / yieldPer - 1e-9) : 0;
    out.push({ itemId: it.id, name: it.name, unit: it.unit || "", need, par, catering: Math.round(cat), onHand: it.onHand, batches, recipe: r ? r.name : "", prepDay });
  }
  return { date, needs: out, unset };
}

async function recipesAndProducts() {
  const [rs, ps] = await Promise.all([db().collection("boRecipes").get(), db().collection("boProducts").get()]);
  const recs = Object.fromEntries(rs.docs.map((d) => [d.id, { id: d.id, ...d.data() }]).filter(([, r]) => r.active !== false));
  const prods = Object.fromEntries(ps.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
  return { recs, prods };
}

const taskText = (n) => `${n.name}: make ${n.need} ${n.unit}${n.batches ? ` (${n.batches} batch${n.batches > 1 ? "es" : ""})` : ""}${n.catering ? ` · includes ${n.catering} for catering` : ""}`.replace(/\s+/g, " ").trim();

// Write what's needed onto a day's prep sheet. Replaces this flow's own unchecked lines; checked ones stay.
async function fillDay(date) {
  await seed();
  const [items, { recs }] = await Promise.all([itemsNow(), recipesAndProducts()]);
  const { needs, unset } = await needsFor(date, items, recs);
  const scope = "prep_" + date;
  const [li, checks] = await Promise.all([
    db().collection("listItems").where("scope", "==", scope).get(),
    db().collection("checks").where("key", "==", scope + "|" + date).get(),
  ]);
  const done = new Set(checks.docs.map((d) => d.data().itemId));
  // Old routine lines with amounts (before this flow) and old par-sheet lines are replaced by this flow's lines.
  const cfg = await pp.settings();
  const oldTexts = Object.values(cfg.week || {}).flat().filter((t) => t.c || t.any).map((t) => t.text);
  const old = li.docs.filter((d) => !done.has(d.id) && (d.data().auto === "par" || (d.data().auto === "prepplan" && oldTexts.some((x) => String(d.data().text || "").startsWith(x)))));
  // This flow's lines are updated in place (same line, new amount), so a line someone is checking off never vanishes.
  const mine = li.docs.filter((d) => d.data().auto === "stock");
  const doneItems = new Set(mine.filter((d) => done.has(d.id)).map((d) => d.data().stockId).filter(Boolean));
  const open = Object.fromEntries(mine.filter((d) => !done.has(d.id) && d.data().stockId).map((d) => [d.data().stockId, d]));
  const batch = db().batch();
  old.forEach((d) => batch.delete(d.ref));
  const keep = new Set();
  needs.forEach((n, i) => {
    if (doneItems.has(n.itemId)) return;
    const line = { scope, text: taskText(n), auto: "stock", stockId: n.itemId, qty: n.need, unit: n.unit, order: i, by: "Prep flow", active: true };
    if (open[n.itemId]) { keep.add(open[n.itemId].id); batch.update(open[n.itemId].ref, line); }
    else batch.set(db().collection("listItems").doc(), { ...line, at: FieldValue.serverTimestamp() });
  });
  // Lines no longer needed (or the old "count first" note) go; checked lines always stay.
  mine.filter((d) => !done.has(d.id) && !keep.has(d.id)).forEach((d) => batch.delete(d.ref));
  const sw = await switches();
  // Only items that were never counted need a count (one time). Nobody is asked to count every day.
  const note = unset.length ? `One-time count needed (never counted yet): ${unset.slice(0, 6).join(", ")}${unset.length > 6 ? "…" : ""} (Prep → Inventory)` : "";
  if (note) batch.set(db().collection("listItems").doc(), { scope, text: note, auto: "stock", order: -1, by: "Prep flow", at: FieldValue.serverTimestamp(), active: true });
  await batch.commit();
  return { date, tasks: needs.length, unset };
}

async function fillAhead() {
  const t = pp.todayKey();
  for (const d of [t, pp.addDays(t, 1)]) await fillDay(d);
}

// ---------- Moves (every change to on hand, with who and why) ----------
async function move(itemId, kind, delta, who, extra = {}, setTo = null, moveId = null) {
  const ref = db().collection("stockItems").doc(itemId);
  return db().runTransaction(async (tx) => {
    const s = await tx.get(ref); if (!s.exists) throw new StockError("That item isn't on the list anymore.");
    if (moveId) { const m = await tx.get(db().collection("stockMoves").doc(moveId)); if (m.exists) return { skipped: true, onHand: s.data().onHand }; }
    const first = s.data().onHand == null;
    const before = first ? 0 : Number(s.data().onHand) || 0;
    const raw = r2(before + delta);
    const after = setTo != null ? num(setTo) : Math.max(0, raw);
    const now = Date.now();
    // Can't go below zero: it stays at 0 and is flagged "needs a count" until someone counts it.
    tx.update(ref, { onHand: after, onHandAt: now, ...(kind === "count" ? { countedAt: now, countedBy: who.name || "", needsCount: false } : setTo == null && raw < -0.001 ? { needsCount: true } : {}) });
    const mref = moveId ? db().collection("stockMoves").doc(moveId) : db().collection("stockMoves").doc();
    tx.set(mref, { itemId, kind, qty: r2(after - before), before, after, by: who.name || "", uid: who.uid || "", atMs: now, date: pp.todayKey(), ...(first ? { first: true } : {}), ...extra });
    return { onHand: after };
  });
}

// Ingredients a batch recipe uses for an amount of a prepped item (product id -> qty in the product's unit).
function ingredientsFor(it, qty, recs, prods) {
  const r = it.recipeId && recs[it.recipeId]; if (!r || !(qty > 0)) return {};
  const out = {}; pp.explode(r, qty, recs, prods, out);
  return Object.fromEntries(Object.values(out).filter((g) => !g.bad && g.qty > 0).map((g) => [g.productId, g]));
}

// ---------- Ingredient stock ----------
// Switch off: the last shelf count. Switch on: last shelf count + invoices since − ingredients used in prep since.
const toProductUnit = (line, p) => {
  const q = Number(line.qty) || 0, u = pp.normU(line.unit);
  if (p.packName && p.packQty && u && pp.normU(p.packName) === u) { const v = pp.convU(q * Number(p.packQty), p.packUnit || p.unit, p.unit); return v == null ? null : v; }
  return pp.convU(q, line.unit || p.unit, p.unit);
};
async function ingredientStock(prods) {
  const sw = await switches();
  // Latest shelf count (several can happen on one day: the newest wins).
  const cs = await db().collection("boCounts").orderBy("date", "desc").limit(10).get();
  const count = cs.empty ? null : cs.docs.map((d) => d.data()).sort((a, b) => b.date.localeCompare(a.date) || (b.atMs || 0) - (a.atMs || 0))[0];
  const have = {};
  (count ? count.lines || [] : []).forEach((l) => { have[l.productId] = Number(l.qty) || 0; });
  if (!sw.ingredients || !count) return { have, countDate: count ? count.date : "", running: false };
  const [inv, used] = await Promise.all([
    db().collection("boInvoices").where("date", ">=", count.date).get(),
    db().collection("ingMoves").where("date", ">", count.date).get(),
  ]);
  for (const d of inv.docs) for (const l of (d.data().date > count.date || (count.atMs && d.data().at && d.data().at.toMillis && d.data().at.toMillis() > count.atMs) ? d.data().lines || [] : [])) { const p = prods[l.productId]; if (!p) continue; const q = toProductUnit(l, p); if (q != null) have[p.id] = r2((have[p.id] || 0) + q); }
  for (const d of used.docs) { const m = d.data(); if (m.beforeCount) continue; have[m.productId] = r2((have[m.productId] || 0) + (Number(m.qty) || 0)); }
  // Same-day moves logged after a count made today still count.
  const sameDay = await db().collection("ingMoves").where("date", "==", count.date).get();
  const countAt = count.atMs || 0;
  for (const d of sameDay.docs) { const m = d.data(); if (m.beforeCount || !countAt || (m.atMs || 0) <= countAt) continue; have[m.productId] = r2((have[m.productId] || 0) + (Number(m.qty) || 0)); }
  return { have, countDate: count.date, running: true };
}

// Ingredients needed for today's and tomorrow's prep, against ingredient stock → what to buy.
async function orderNeeds() {
  const [items, { recs, prods }] = await Promise.all([itemsNow(), recipesAndProducts()]);
  const t = pp.todayKey(), days = [t, pp.addDays(t, 1)];
  const need = {}, why = {};
  const seen = new Set();
  for (const d of days) {
    const { needs } = await needsFor(d, items, recs);
    for (const n of needs) {
      if (seen.has(n.itemId)) continue; // tomorrow's amount for the same item is mostly today's again
      seen.add(n.itemId);
      const it = items.find((x) => x.id === n.itemId);
      for (const g of Object.values(ingredientsFor(it, n.need, recs, prods))) { need[g.productId] = (need[g.productId] || 0) + g.qty; (why[g.productId] = why[g.productId] || []).push(n.name); }
    }
  }
  const { have, countDate, running } = await ingredientStock(prods);
  const ingredients = Object.entries(need).map(([pid, q]) => {
    const p = prods[pid] || {}, h = have[pid] ?? 0;
    return { productId: pid, product: p.name || "", unit: p.unit || "", vendor: p.vendor || "", qty: r2(q), have: r2(h), short: r2(Math.max(0, q - h)), for: [...new Set(why[pid] || [])] };
  }).sort((a, b) => b.short - a.short || a.product.localeCompare(b.product));
  const noRecipe = items.filter((i) => !i.recipeId).map((i) => i.name);
  return { ingredients, countDate, running, noRecipe };
}

// ---------- Sales come off on hand, order by order (switch) ----------
// Each completed Square order (counter, kiosk, online, pop-ups, catering) takes what it used:
//  - by the menu item's recipe (Recipes & Costing, linked to the Square item): batch recipes in it come off the
//    prepped item that uses that batch recipe; products in it (cheese slice, honey) come off ingredient stock.
//  - modifiers: "No cheese" leaves it out, "Add bacon" adds one portion (the amount another menu item uses).
//  - mixed items: The BBL Dozen = 4 s.e.c., 4 b.e.c., 2 s.b.e.c., 2 e.c.; "s.e.c. dozen" = 12 s.e.c.
//  - no recipe linked: falls back to the forecast's count (a s.e.c. uses 1 biscuit, 1 egg, 1 sausage).
//  - refunds (Square return orders) put it back.
// Safe to run more than once for the same order. An item counted after the order was closed is skipped.
const MIXED = { "the bbl dozen": [["s.e.c.", 4], ["b.e.c.", 4], ["s.b.e.c.", 2], ["e.c.", 2]], "bbl dozen": [["s.e.c.", 4], ["b.e.c.", 4], ["s.b.e.c.", 2], ["e.c.", 2]] };
const squash = (x) => String(x || "").toLowerCase().replace(/[^a-z]/g, "");
const yieldPer = (r) => Math.max(1e-9, (Number(r.portions) || 1) * (1 - pp.wasteOf(r)));
const batQty = (i, b) => { const q = Number(i.qty) || 0, u = pp.normU(i.unit), g = Number(b && b.eachG) || 0; return u && g > 0 && pp.UNITS[u] && pp.UNITS[u][0] === "w" ? pp.convU(q, u, "g") / g : q; };
const kw = (t) => String(t || "").toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !["the", "and", "with", "extra", "add", "sub", "side", "please"].includes(w));
const hits = (term, name) => { const t = kw(term), n = String(name || "").toLowerCase(); return t.length > 0 && t.every((w) => n.includes(w.replace(/s$/, ""))); };
function menuIndex(recs) {
  const by = {};
  for (const r of Object.values(recs)) if (r.type !== "batch") { if (r.squareName) by[String(r.squareName).toLowerCase().trim()] = r; const n = String(r.name || "").toLowerCase().trim(); if (n && !by[n]) by[n] = r; }
  return by;
}
function resolveItem(recs, menuBy, name, size) {
  const n = String(name || "").toLowerCase().trim(), z = String(size || "").toLowerCase().trim();
  const d = (z && z !== "regular" && menuBy[`${n} · ${z}`]) || menuBy[n];
  if (d) return [[d, 1]];
  const bySq = (x) => Object.values(recs).find((r) => r.type !== "batch" && (squash(r.squareName) === squash(x) || squash(r.name) === squash(x)));
  if (MIXED[n]) { const out = MIXED[n].map(([x, q]) => [bySq(x), q]); return out.every(([r]) => r) ? out : null; }
  const dz = (n + " " + z).match(/^(.*?)\s*(half[ -]?dozen|1\/2 ?doz|dozen|doz)\b/);
  if (dz) { const base = bySq(dz[1]); if (base) return [[base, /half|1\/2/.test(dz[2]) ? 6 : 12]]; }
  return null;
}
// What n of one menu item uses: {batch: {recipeId: qty}, prod: {productId: qty}}
function menuUse(recs, prods, r, n, mods, use) {
  const f = n / yieldPer(r), nameOf = (i) => i.recipeId ? (recs[i.recipeId] || {}).name : (prods[i.productId] || {}).name;
  const gone = new Set(), adds = [];
  for (const m of mods || []) {
    const nm = String(m.name || ""), q = Number(m.quantity) || 1;
    const rm = nm.match(/^\s*(no|hold|without|minus)\s+(.+)/i), ad = nm.match(/^\s*(add|extra|plus)\s+(.+)/i);
    if (rm) (r.ingredients || []).forEach((i, ix) => { if (hits(rm[2], nameOf(i))) gone.add(ix); });
    else if (ad) adds.push([ad[2], q]);
  }
  const put = (i, mult) => {
    if (i.recipeId) { const b = recs[i.recipeId]; if (b) use.batch[b.id] = (use.batch[b.id] || 0) + batQty(i, b) * mult; return; }
    const p = prods[i.productId]; if (!p) return;
    const q = pp.convU((Number(i.qty) || 0) * mult, i.unit, p.unit); if (q != null) use.prod[p.id] = (use.prod[p.id] || 0) + q;
  };
  (r.ingredients || []).forEach((i, ix) => { if (!gone.has(ix)) put(i, f); });
  for (const [term, q] of adds) for (const m of Object.values(recs)) { if (m.type === "batch") continue; const i = (m.ingredients || []).find((x) => hits(term, nameOf(x))); if (i) { put(i, q * n / yieldPer(m)); break; } }
}
async function fromOrder(order) {
  if (!order || !order.id || order.state !== "COMPLETED") return { skipped: "not completed" };
  if (order.metadata && order.metadata.shipping) return { skipped: "shipping" }; // comes out of the shipping freezer stock
  const sw = await switches(); if (!sw.sales) return { skipped: "off" };
  const done = db().collection("stockOrders").doc(order.id);
  if ((await done.get()).exists) return { skipped: "done" };
  const bo = require("./backoffice");
  const [cfg, items, { recs, prods }] = await Promise.all([pp.settings(), itemsNow(), recipesAndProducts()]);
  const menuBy = menuIndex(recs);
  const comp = {}, use = { batch: {}, prod: {} }, unmatched = [];
  const take = (li, sign) => {
    const qty = (Number(li.quantity) || 0) * sign;
    if (!qty || /delivery fee|tip\b|gift\s*card/i.test(li.name || "")) return;
    const size = li.variation_name && li.variation_name !== "Regular" ? li.variation_name : "";
    const res = resolveItem(recs, menuBy, li.name, size);
    if (res) { for (const [r, mult] of res) menuUse(recs, prods, r, qty * mult, li.modifiers || li.return_modifiers, use); return; }
    const b = pp.build(cfg, li.name || "", size);
    if (!Object.keys(b).length) return;
    unmatched.push(li.name || "?");
    for (const [c, n] of Object.entries(b)) comp[c] = (comp[c] || 0) + n * qty;
  };
  for (const li of bo.orderParts(order).lines) take(li, 1);
  for (const ret of order.returns || []) for (const li of ret.return_line_items || []) take(li, -1); // refunds put it back
  const closed = Date.parse(order.closed_at || order.updated_at || "") || Date.now();
  const sys = { name: "Sale", uid: "" }, out = {};
  for (const it of items) {
    if (it.onHand == null || (it.countedAt || 0) > closed) continue;
    let q = 0;
    if (it.recipeId && use.batch[it.recipeId]) q += use.batch[it.recipeId];
    if (it.comp && comp[it.comp] && !(it.recipeId && use.batch[it.recipeId])) q += comp[it.comp];
    q = Math.round(q * 100) / 100; if (!q) continue;
    await move(it.id, q > 0 ? "sold" : "returned", -q, sys, { ref: order.id }, null, `sold_${order.id}_${it.id}`);
    out[it.id] = q;
  }
  // Products used straight on the item (cheese slice, honey) come off ingredient stock.
  if (sw.ingredients && Object.keys(use.prod).length) {
    const bt = db().batch(), now = Date.now(), date = new Date(closed).toLocaleDateString("en-CA", { timeZone: "{{brand.timezone}}" });
    for (const [pid, q] of Object.entries(use.prod)) bt.set(db().collection("ingMoves").doc(`sale_${order.id}_${pid}`), { productId: pid, qty: -r2(q), unit: (prods[pid] || {}).unit || "", ref: order.id, kind: q > 0 ? "sale" : "refund", atMs: now, date });
    await bt.commit();
  }
  await done.set({ atMs: Date.now(), closedAt: closed, use: out, products: Object.keys(use.prod).length, ...(unmatched.length ? { unmatched } : {}) });
  if (unmatched.length) await db().collection("settings").doc("stock").set({ unmatched: FieldValue.arrayUnion(...[...new Set(unmatched)].slice(0, 10)) }, { merge: true }).catch(() => {});
  if (Object.keys(out).length) await db().collection("settings").doc("stock").set({ pendingFill: true }, { merge: true });
  return { ok: true, used: out };
}

// Every minute (backup sync): if sales changed on hand since the last refresh, refresh the prep sheets.
async function fillIfPending() {
  const s = await db().collection("settings").doc("stock").get(); const v = s.exists ? s.data() : {};
  if (!v.pendingFill) return false;
  await db().collection("settings").doc("stock").set({ lastFillAt: Date.now(), pendingFill: false }, { merge: true });
  await fillAhead();
  return true;
}

// Catch-up: every completed order from the last 26 hours (anything the webhook and backup missed).
async function salesCatchUp() {
  const sw = await switches(); if (!sw.sales) return { skipped: "off" };
  const orders = await require("./square").searchCompletedSince(new Date(Date.now() - 26 * 3600000).toISOString());
  let n = 0;
  for (const o of orders) { const r = await fromOrder(o).catch(() => null); if (r && r.ok) n++; }
  return { orders: orders.length, applied: n };
}

// 4:30 AM: catch up on sales, then fill today's and tomorrow's prep sheets.
async function daily() {
  await seed();
  try { await salesCatchUp(); } catch (e) { /* best effort; the webhook already took most sales off */ }
  await fillAhead();
}

// ---------- Actions ----------
async function get(who) {
  await seed();
  const [items, sw, { recs }] = await Promise.all([itemsNow(), switches(), recipesAndProducts()]);
  const t = pp.todayKey();
  const [today, tomorrow] = await Promise.all([needsFor(t, items, recs), needsFor(pp.addDays(t, 1), items, recs)]);
  const batches = Object.values(recs).filter((r) => r.type === "batch").map((r) => ({ id: r.id, name: r.name, yield: r2((Number(r.portions) || 0) * (1 - pp.wasteOf(r))), unit: r.yieldUnit || "" })).sort((a, b) => a.name.localeCompare(b.name));
  const cfg = await pp.settings();
  return { items: items.map((i) => ({ id: i.id, name: i.name, unit: i.unit || "", section: i.section || "", par: i.par || {}, prepDays: i.prepDays || [], recipeId: i.recipeId || "", comp: i.comp || "", onHand: i.onHand ?? null, onHandAt: i.onHandAt || null, countedAt: i.countedAt || null, countedBy: i.countedBy || "", parFrom: i.parFrom || "" })),
    switches: sw, today, tomorrow, prepDay: localHour() >= 14 ? pp.addDays(t, 1) : t, batches: isMgr(who) ? batches : [], comps: cfg.components.map((c) => ({ id: c.id, name: c.name })) };
}
const localHour = () => Number(new Date().toLocaleString("en-US", { timeZone: "{{brand.timezone}}", hour: "numeric", hour12: false })) % 24;

async function count(b, who) {
  const sw = await switches();
  const items = await itemsNow(), byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const counts = {}, tossed = {};
  for (const [k, v] of Object.entries(b.counts || {})) if (byId[k] && v !== "" && v !== null) counts[k] = num(v);
  for (const [k, v] of Object.entries(b.tossed || {})) if (byId[k] && num(v) > 0) tossed[k] = num(v);
  if (!Object.keys(counts).length && !Object.keys(tossed).length) throw new StockError("Type at least one count.");
  const reason = clean(b.reason, 60);
  if (Object.keys(tossed).length && !reason) throw new StockError("Pick why it's getting tossed.");
  for (const [k, n] of Object.entries(counts)) await move(k, "count", 0, who, {}, n);
  const now = Date.now(), batch = db().batch();
  for (const [k, n] of Object.entries(tossed)) {
    const it = byId[k];
    batch.set(db().collection("prepLabels").doc(), { itemId: k, name: it.name, amount: `${n} ${it.unit || ""}`.trim(), qty: n, unit: it.unit || "", status: "tossed", fromCount: true, reason, by: who.name || "", endedBy: who.name || "", endedAt: now, madeAt: now, useBy: now });
  }
  // History for Past counts (same place the par sheets lived).
  const entries = items.filter((i) => counts[i.id] != null).map((i) => ({ itemId: i.id, item: i.name, section: i.section || "Prepped", unit: i.unit || "", par: Number((i.par || {})[pp.dow(pp.todayKey())]) || 0, onHand: counts[i.id], need: Math.max(0, r2((Number((i.par || {})[pp.dow(pp.todayKey())]) || 0) - counts[i.id])) }));
  if (entries.length) batch.set(db().collection("parSheets").doc(), { by: who.name || "", at: FieldValue.serverTimestamp(), entries, fromCount: true, stock: true });
  await batch.commit();
  if (sw.tossed) for (const [k, n] of Object.entries(tossed)) if (counts[k] == null && byId[k].onHand != null) await move(k, "tossed", -n, who, { reason });
  await fillAhead();
  return { ok: true, counted: Object.keys(counts).length, tossed: Object.keys(tossed).length, tossedOff: sw.tossed };
}

// A prep task checked off (or undone). The prep sheet line carries the item and amount.
async function made(b, who) {
  const lid = clean(b.listItemId, 60); if (!lid) throw new StockError("Missing the prep task.");
  const mid = "made_" + lid;
  if (b.undo) {
    const mref = db().collection("stockMoves").doc(mid);
    const res = await db().runTransaction(async (tx) => {
      const m = await tx.get(mref); if (!m.exists) return { undone: false };
      const mv = m.data(), iref = db().collection("stockItems").doc(mv.itemId), it = await tx.get(iref);
      tx.delete(mref);
      // Counted since it was made? The count already includes it, so on hand stays as counted.
      if (!it.exists || (it.data().countedAt || 0) > mv.atMs) return { undone: true, kept: true };
      const before = Number(it.data().onHand) || 0, after = Math.max(0, r2(before - mv.qty)), now = Date.now();
      tx.update(iref, { onHand: after, onHandAt: now });
      tx.set(db().collection("stockMoves").doc(), { itemId: mv.itemId, kind: "made", qty: r2(after - before), before, after, by: who.name || "", uid: who.uid || "", atMs: now, date: pp.todayKey(), ref: lid, undo: true });
      return { undone: true };
    });
    const used = await db().collection("ingMoves").where("ref", "==", lid).get();
    const bt = db().batch(); used.docs.forEach((d) => bt.delete(d.ref)); await bt.commit();
    return { ok: true, ...res };
  }
  const li = await db().collection("listItems").doc(lid).get();
  if (!li.exists || !li.data().stockId) throw new StockError("That task isn't a prep amount.");
  const itemId = li.data().stockId, qty = num(b.qty != null ? b.qty : li.data().qty, 100000);
  const r = await move(itemId, "made", qty, who, { ref: lid }, null, mid);
  const sw = await switches();
  if (sw.ingredients && !r.skipped) {
    const [{ recs, prods }, it] = await Promise.all([recipesAndProducts(), db().collection("stockItems").doc(itemId).get()]);
    const bt = db().batch();
    for (const g of Object.values(ingredientsFor({ id: itemId, ...it.data() }, qty, recs, prods))) bt.set(db().collection("ingMoves").doc(), { productId: g.productId, qty: -r2(g.qty), unit: g.unit, ref: lid, itemId, atMs: Date.now(), date: pp.todayKey() });
    await bt.commit();
  }
  return { ok: true, onHand: r.onHand };
}

async function itemSave(b, who) {
  if (!isMgr(who)) throw new StockError("Managers only.");
  const name = clean(b.name, 60); if (!name) throw new StockError("Give the item a name.");
  const par = Object.fromEntries(DAYS.map((d) => [d, num((b.par || {})[d], 100000)]));
  const prepDays = [...new Set((Array.isArray(b.prepDays) ? b.prepDays : []).map(Number).filter((d) => DAYS.includes(d)))].sort();
  const data = { name, unit: clean(b.unit, 20), section: clean(b.section, 40), par, prepDays, recipeId: clean(b.recipeId, 60), active: true, parFrom: b.parFrom === "forecast" ? "forecast" : "set", updatedAt: Date.now(), updatedBy: who.name || "" };
  if (b.comp !== undefined) data.comp = clean(b.comp, 30);
  if (b.id) { const ref = db().collection("stockItems").doc(clean(b.id, 60)); if (!(await ref.get()).exists) throw new StockError("That item isn't on the list anymore."); await ref.update(data); }
  else await db().collection("stockItems").add({ ...data, comp: data.comp || "", onHand: null, onHandAt: null, order: 500, createdAt: Date.now() });
  await fillAhead();
  return { ok: true };
}

async function itemRemove(b, who) {
  if (!isMgr(who)) throw new StockError("Managers only.");
  // Not deleted: switched off (with why), so it can come back and its history stays.
  await db().collection("stockItems").doc(clean(b.id, 60)).update({ active: false, removedWhy: b.why === "ingredient" ? "ingredient" : "removed", removedBy: who.name || "", removedAt: Date.now() });
  await fillAhead();
  return { ok: true };
}

async function setSwitches(b, who) {
  if (who.role !== "owner") throw new StockError("Only owners can change these.");
  const v = {}; for (const k of ["sales", "tossed", "ingredients"]) if (b[k] !== undefined) v[k] = !!b[k];
  await db().collection("settings").doc("stock").set({ ...v, switchedBy: who.name || "", switchedAt: Date.now() }, { merge: true });
  return switches();
}

async function history(b, who) {
  const q = db().collection("stockMoves").where("itemId", "==", clean(b.id, 60));
  const s = await q.get();
  return { moves: s.docs.map((d) => d.data()).filter((m) => isMgr(who) || (m.kind !== "sold" && m.kind !== "returned")).sort((a, c) => c.atMs - a.atMs).slice(0, 40) };
}

// ---------- Ingredients (shelf stock): running count everyone can see and count ----------
const packOf = (p) => (p.packName && Number(p.packQty) > 0 ? { name: pp.normU(p.packName) || p.packName, qty: Number(p.packQty), unit: pp.normU(p.packUnit || p.unit) } : null);
const packsToUnit = (p, packs) => { const k = packOf(p); if (!k) return packs; const v = pp.convU(packs * k.qty, k.unit, p.unit); return v == null ? packs * k.qty : v; };
async function ingState(who) {
  const { prods } = await recipesAndProducts();
  const [{ have, countDate, running }, ord] = await Promise.all([ingredientStock(prods), orderNeeds().catch(() => ({ ingredients: [] }))]);
  const lastCount = {};
  const cs = await db().collection("boCounts").orderBy("date", "desc").limit(20).get();
  cs.docs.forEach((d) => { const c = d.data(); (c.lines || []).forEach((l) => { if (!lastCount[l.productId]) lastCount[l.productId] = { date: c.date, by: c.by || "" }; }); });
  const prep = Object.fromEntries((ord.ingredients || []).map((g) => [g.productId, g.qty]));
  const list = Object.values(prods).map((p) => { const h = have[p.id] ?? 0;
    return { id: p.id, name: p.name, unit: p.unit || "", category: p.category || "", vendor: p.vendor || "", pack: packOf(p), par: Number(p.par) || 0, onHand: r2(Math.max(0, h)), needsCount: h < -0.001, prepNeed: r2(prep[p.id] || 0),
      lastCount: lastCount[p.id] || null, ...(isMgr(who) ? { price: Number(p.lastPrice) || 0 } : {}) }; }).sort((a, b) => a.name.localeCompare(b.name));
  return { items: list, countDate, running };
}
async function ingCount(b, who) {
  const { prods } = await recipesAndProducts();
  const lines = [];
  for (const [pid, v] of Object.entries(b.counts || {})) {
    const p = prods[pid]; if (!p || v === "" || v === null) continue;
    const packs = num(v.packs), loose = num(v.loose);
    const qty = r2(packsToUnit(p, packs) + loose);
    lines.push({ productId: pid, name: p.name, qty, price: Number(p.lastPrice) || 0 });
  }
  if (!lines.length) throw new StockError("Type at least one count.");
  const value = Math.round(lines.reduce((a, l) => a + l.qty * l.price, 0) * 100) / 100;
  // Counts are full counts of what was typed; anything not typed keeps running from its last count.
  const prev = await ingredientStock(prods);
  const carry = Object.entries(prev.have).filter(([pid]) => !lines.some((l) => l.productId === pid) && prods[pid]).map(([pid, q]) => ({ productId: pid, name: prods[pid].name, qty: r2(Math.max(0, q)), price: Number(prods[pid].lastPrice) || 0, carried: true }));
  // What the app expected for each counted item (only once there's an earlier count to run from).
  const expected = prev.countDate ? Object.fromEntries(lines.filter((l) => prev.have[l.productId] != null).map((l) => [l.productId, r2(Math.max(0, prev.have[l.productId]))])) : {};
  await db().collection("boCounts").add({ date: pp.todayKey(), lines: [...lines, ...carry], value, by: who.name || "", at: FieldValue.serverTimestamp(), atMs: Date.now(), expected, counted: lines.map((l) => l.productId) });
  // Today's prep and invoices already in the count shouldn't count again: the running stock starts the day after.
  await db().collection("ingMoves").where("date", "==", pp.todayKey()).get().then((s) => { if (s.empty) return; const bt = db().batch(); s.docs.forEach((d) => bt.update(d.ref, { beforeCount: true })); return bt.commit(); }).catch(() => {});
  return { ok: true, counted: lines.length };
}
async function ingToss(b, who) {
  const { prods } = await recipesAndProducts();
  const p = prods[clean(b.productId, 60)]; if (!p) throw new StockError("Pick what's getting tossed.");
  const qty = r2(packsToUnit(p, num(b.packs)) + num(b.loose)); if (!(qty > 0)) throw new StockError("Type how much.");
  const reason = clean(b.reason, 60); if (!reason) throw new StockError("Pick why it's getting tossed.");
  const now = Date.now(), cost = Math.round(qty * (Number(p.lastPrice) || 0) * 100) / 100;
  await db().collection("ingMoves").add({ productId: p.id, qty: -qty, unit: p.unit || "", kind: "waste", reason, by: who.name || "", atMs: now, date: pp.todayKey() });
  await db().collection("prepLabels").add({ name: p.name, amount: `${qty} ${p.unit || ""}`.trim(), qty, unit: p.unit || "", status: "tossed", fromInventory: true, reason, cost, by: who.name || "", endedBy: who.name || "", endedAt: now, madeAt: now, useBy: now });
  return { ok: true };
}
async function ingHistory(b, who) {
  const pid = clean(b.productId, 60), mgr = isMgr(who), out = [];
  const [cs, mv, inv] = await Promise.all([db().collection("boCounts").orderBy("date", "desc").limit(30).get(), db().collection("ingMoves").where("productId", "==", pid).get(), db().collection("boInvoices").orderBy("date", "desc").limit(60).get()]);
  cs.docs.forEach((d) => { const c = d.data(), l = (c.lines || []).find((x) => x.productId === pid); if (l && !l.carried) out.push({ date: c.date, atMs: c.atMs || 0, kind: "count", qty: l.qty, by: c.by || "", label: c.expected && c.expected[pid] != null ? `Counted ${l.qty} (expected ${c.expected[pid]})` : `Counted ${l.qty}` }); });
  mv.docs.forEach((d) => { const m = d.data(); if (!mgr && (m.kind === "sale" || m.kind === "refund")) return; out.push({ date: m.date, atMs: m.atMs || 0, kind: m.kind || "prep", qty: m.qty, by: m.by || "", label: m.kind === "waste" ? `Tossed: ${m.reason || ""}` : m.kind === "sale" ? "Used in sales" : m.kind === "refund" ? "Refund" : "Used in prep" }); });
  inv.docs.forEach((d) => { const x = d.data(); (x.lines || []).filter((l) => l.productId === pid).forEach((l) => out.push({ date: x.date, atMs: 0, kind: "bought", qty: l.qty, unit: l.unit, by: x.by || "", label: `Bought ${l.qty} ${l.unit || ""} from ${x.vendor || ""}`.trim() })); });
  return { moves: out.sort((a, c) => c.date.localeCompare(a.date) || c.atMs - a.atMs).slice(0, 50) };
}
// Weekly variance: what the app expected vs what was counted, in units and dollars (last 7 days).
async function variance() {
  const since = pp.addDays(pp.todayKey(), -7), sinceMs = Date.now() - 7 * 86400000;
  const [{ recs, prods }, items, mv, cs] = await Promise.all([recipesAndProducts(), itemsNow(), db().collection("stockMoves").where("atMs", ">=", sinceMs).get(), db().collection("boCounts").where("date", ">=", since).get()]);
  const out = [];
  const recCost = (rid, depth = 0) => { const r = recs[rid]; if (!r || depth > 5) return 0; let c = 0; for (const i of r.ingredients || []) { if (i.recipeId) { const b2 = recs[i.recipeId]; if (b2) c += batQty(i, b2) * recCost(b2.id, depth + 1); continue; } const p = prods[i.productId]; if (!p) continue; const q = pp.convU(Number(i.qty) || 0, i.unit, p.unit); if (q != null) c += q * (Number(p.lastPrice) || 0); } return c / yieldPer(r); };
  const byItem = {};
  mv.docs.forEach((d) => { const m = d.data(); if (m.kind !== "count" || !m.qty || m.first) return; const it = items.find((i) => i.id === m.itemId); if (!it) return; const x = (byItem[it.id] = byItem[it.id] || { kind: "prepped", name: it.name, unit: it.unit || "", units: 0, dollars: 0 }); x.units = r2(x.units + m.qty); x.dollars = r2(x.dollars + m.qty * (it.recipeId ? recCost(it.recipeId) : 0)); });
  cs.docs.forEach((d) => { const c = d.data(); if (!c.expected) return; (c.lines || []).forEach((l) => { if (l.carried || c.expected[l.productId] == null) return; const diff = r2(l.qty - c.expected[l.productId]); if (!diff) return; const p = prods[l.productId] || {}; const x = (byItem["p" + l.productId] = byItem["p" + l.productId] || { kind: "ingredient", name: p.name || l.name, unit: p.unit || "", units: 0, dollars: 0 }); x.units = r2(x.units + diff); x.dollars = r2(x.dollars + diff * (Number(p.lastPrice) || 0)); }); });
  for (const v of Object.values(byItem)) out.push(v);
  out.sort((a, c) => a.dollars - c.dollars);
  const s = await db().collection("settings").doc("stock").get();
  return { since, rows: out, missing: r2(out.filter((x) => x.dollars < 0).reduce((a, x) => a + x.dollars, 0)), unmatched: (s.exists && s.data().unmatched) || [] };
}

const STOCK_ACTIONS = new Set(["stockIngState", "stockIngCount", "stockIngToss", "stockIngHistory", "stockVariance", "stockGet", "stockCount", "stockMade", "stockItemSave", "stockItemRemove", "stockSwitches", "stockSuggest", "stockOrder", "stockHistory", "stockFill"]);
async function handle(b, who) {
  if (b.action === "stockGet") return get(who);
  if (b.action === "stockCount") return count(b, who);
  if (b.action === "stockMade") return made(b, who);
  if (b.action === "stockHistory") return history(b, who);
  if (b.action === "stockIngState") return ingState(who);
  if (b.action === "stockIngCount") return ingCount(b, who);
  if (b.action === "stockIngToss") return ingToss(b, who);
  if (b.action === "stockIngHistory") return ingHistory(b, who);
  if (!isMgr(who)) throw new StockError("Managers only.");
  if (b.action === "stockVariance") return variance();
  if (b.action === "stockItemSave") return itemSave(b, who);
  if (b.action === "stockItemRemove") return itemRemove(b, who);
  if (b.action === "stockSwitches") return setSwitches(b, who);
  if (b.action === "stockSuggest") return { pars: await suggest() };
  if (b.action === "stockOrder") return orderNeeds();
  if (b.action === "stockFill") { await fillAhead(); return { ok: true }; }
  throw new StockError("Unknown action.");
}

module.exports = { handle, STOCK_ACTIONS, StockError, daily, fillAhead, fillDay, needsFor, orderNeeds, fromOrder, salesCatchUp, fillIfPending, seed, suggest, switches };
