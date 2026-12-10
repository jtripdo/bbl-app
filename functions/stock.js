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
  const note = unset.length ? `Count on hand first: ${unset.slice(0, 6).join(", ")}${unset.length > 6 ? "…" : ""} (Prep → Count On Hand)`
    : !sw.sales && needs.length ? "Count on hand before you start, so these amounts are right (sales aren't taken off automatically yet)" : "";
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
    const before = s.data().onHand == null ? 0 : Number(s.data().onHand) || 0;
    const after = setTo != null ? num(setTo) : Math.max(0, r2(before + delta));
    const now = Date.now();
    tx.update(ref, { onHand: after, onHandAt: now, ...(kind === "count" ? { countedAt: now, countedBy: who.name || "" } : {}) });
    const mref = moveId ? db().collection("stockMoves").doc(moveId) : db().collection("stockMoves").doc();
    tx.set(mref, { itemId, kind, qty: r2(after - before), before, after, by: who.name || "", uid: who.uid || "", atMs: now, date: pp.todayKey(), ...extra });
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
  const cs = await db().collection("boCounts").orderBy("date", "desc").limit(1).get();
  const count = cs.empty ? null : cs.docs[0].data();
  const have = {};
  (count ? count.lines || [] : []).forEach((l) => { have[l.productId] = Number(l.qty) || 0; });
  if (!sw.ingredients || !count) return { have, countDate: count ? count.date : "", running: false };
  const [inv, used] = await Promise.all([
    db().collection("boInvoices").where("date", ">", count.date).get(),
    db().collection("ingMoves").where("date", ">", count.date).get(),
  ]);
  for (const d of inv.docs) for (const l of d.data().lines || []) { const p = prods[l.productId]; if (!p) continue; const q = toProductUnit(l, p); if (q != null) have[p.id] = r2((have[p.id] || 0) + q); }
  for (const d of used.docs) { const m = d.data(); have[m.productId] = r2((have[m.productId] || 0) + (Number(m.qty) || 0)); }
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
// Each completed Square order (counter, kiosk, online, pop-ups, catering) takes what it used off on hand.
// Safe to run more than once for the same order. An item counted after the order was closed is skipped:
// the count already reflects it.
async function fromOrder(order) {
  if (!order || !order.id || order.state !== "COMPLETED") return { skipped: "not completed" };
  const sw = await switches(); if (!sw.sales) return { skipped: "off" };
  const done = db().collection("stockOrders").doc(order.id);
  if ((await done.get()).exists) return { skipped: "done" };
  const bo = require("./backoffice");
  const cfg = await pp.settings();
  const use = {};
  for (const li of bo.orderParts(order).lines) {
    const size = li.variation_name && li.variation_name !== "Regular" ? li.variation_name : "";
    for (const [c, n] of Object.entries(pp.build(cfg, li.name || "", size))) use[c] = (use[c] || 0) + n * (Number(li.quantity) || 0);
  }
  const closed = Date.parse(order.closed_at || order.updated_at || "") || Date.now();
  const items = await itemsNow(), sys = { name: "Sale", uid: "" }, out = {};
  for (const it of items) {
    if (!it.comp || !use[it.comp] || it.onHand == null) continue;
    if ((it.countedAt || 0) > closed) continue;
    const q = Math.round(use[it.comp] * 100) / 100;
    await move(it.id, "sold", -q, sys, { ref: order.id }, null, `sold_${order.id}_${it.id}`);
    out[it.id] = q;
  }
  await done.set({ atMs: Date.now(), closedAt: closed, use: out });
  // The prep sheets refresh within a minute (the backup sync runs fillIfPending), keeping Square's webhook fast.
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
  await db().collection("stockItems").doc(clean(b.id, 60)).update({ active: false });
  await fillAhead();
  return { ok: true };
}

async function setSwitches(b, who) {
  if (who.role !== "owner") throw new StockError("Only owners can change these.");
  const v = {}; for (const k of ["sales", "tossed", "ingredients"]) if (b[k] !== undefined) v[k] = !!b[k];
  await db().collection("settings").doc("stock").set({ ...v, switchedBy: who.name || "", switchedAt: Date.now() }, { merge: true });
  return switches();
}

async function history(b) {
  const q = db().collection("stockMoves").where("itemId", "==", clean(b.id, 60));
  const s = await q.get();
  return { moves: s.docs.map((d) => d.data()).sort((a, c) => c.atMs - a.atMs).slice(0, 40) };
}

const STOCK_ACTIONS = new Set(["stockGet", "stockCount", "stockMade", "stockItemSave", "stockItemRemove", "stockSwitches", "stockSuggest", "stockOrder", "stockHistory", "stockFill"]);
async function handle(b, who) {
  if (b.action === "stockGet") return get(who);
  if (b.action === "stockCount") return count(b, who);
  if (b.action === "stockMade") return made(b, who);
  if (b.action === "stockHistory") return history(b);
  if (!isMgr(who)) throw new StockError("Managers only.");
  if (b.action === "stockItemSave") return itemSave(b, who);
  if (b.action === "stockItemRemove") return itemRemove(b, who);
  if (b.action === "stockSwitches") return setSwitches(b, who);
  if (b.action === "stockSuggest") return { pars: await suggest() };
  if (b.action === "stockOrder") return orderNeeds();
  if (b.action === "stockFill") { await fillAhead(); return { ok: true }; }
  throw new StockError("Unknown action.");
}

module.exports = { handle, STOCK_ACTIONS, StockError, daily, fillAhead, fillDay, needsFor, orderNeeds, fromOrder, salesCatchUp, fillIfPending, seed, suggest, switches };
