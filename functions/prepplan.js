// Prep plan: works out what to make each week from past sales, then fills each day's prep list
// with Joe's weekly routine and the amounts.
//  - Demand: Pasta Packs counter (same weekday, last 4 weeks) + every pop-up that week. A pop-up
//    is matched to past pop-ups with the same name (or the same repeating series); a new one uses
//    the pop-up average.
//  - Each menu item is broken into what we prep (biscuits, eggs, sausage, bacon, bread pudding).
//  - Take away what's on hand (latest par sheet) and add a cushion. Ingredients can be linked to
//    order-guide products so the plan can flag what to order.
//  - Week over week: the plan is saved, and next week it's checked against what actually sold.
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const bo = require("./backoffice");

const TZ = "{{brand.timezone}}";
const COUNTER = "{{brand.square.counterLocation}}";
const db = () => getFirestore();
const todayKey = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const addDays = (k, n) => { const [y, m, d] = k.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const dow = (k) => new Date(k + "T12:00:00Z").getUTCDay(); // 0 Sun … 6 Sat
const mondayOf = (k) => addDays(k, -((dow(k) + 6) % 7));
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n);
class PrepError extends Error {}

const DEFAULTS = {
  cushion: 15,                 // % extra
  counterDays: [6, 0],         // Pasta Packs counter: Sat, Sun
  payrollAnchor: "2026-12-08", // a payroll Tuesday; every other week from here
  components: [
    { id: "biscuit", name: "Biscuits", unit: "biscuits", batch: 24, batchName: "batch", ingredients: [] },
    { id: "egg", name: "Eggs", unit: "portions", batch: 0, ingredients: [] },
    { id: "sausage", name: "Sausage", unit: "patties", batch: 0, ingredients: [] },
    { id: "bacon", name: "Bacon", unit: "portions", batch: 0, ingredients: [] },
    { id: "breadpudding", name: "Bread pudding", unit: "portions", batch: 12, batchName: "pan", ingredients: [] },
  ],
  // Joe's week. c = which prep amount goes with it; ifNeeded = only when there's something to make.
  week: {
    1: [],
    2: [],
    3: [
      { text: "Marinate sausage (first thing)", c: "sausage" },
      { text: "Cook eggs", c: "egg" },
      { text: "Cook bacon", c: "bacon" },
      { text: "Make bread pudding", c: "breadpudding", ifNeeded: true },
      { text: "Cook sausage (last thing)", c: "sausage" },
      { text: "Meal prep client: shop and prep", go: "mealprep" },
    ],
    4: [
      { text: "Cook biscuits", c: "biscuit" },
      { text: "Cut and package eggs", c: "egg" },
      { text: "Cut and package sausage", c: "sausage" },
      { text: "Cut bread pudding", c: "breadpudding", ifNeeded: true },
      { text: "Meal prep client: pack", go: "mealprep" },
    ],
    5: [{ text: "Event day: prep anything still needed for the weekend", ifNeeded: true, any: true }],
    6: [{ text: "Meal prep client: pack", go: "mealprep" }, { text: "Event day: prep anything still needed", ifNeeded: true, any: true }],
    0: [{ text: "Event day: prep anything still needed", ifNeeded: true, any: true }],
  },
  items: {}, // menu item name (lowercase) -> {biscuit:1, egg:1, ...}; overrides the automatic guess
};

async function settings() {
  const s = await db().collection("settings").doc("prepPlan").get();
  const v = s.exists ? s.data() : {};
  return { ...DEFAULTS, ...v, components: v.components || DEFAULTS.components, week: v.week || DEFAULTS.week, items: v.items || {} };
}

// What one sold item uses. Dozens count 12, half dozens 6.
const NOT_BISCUIT = /bread pudding|french toast|coffee|tea\b|juice|water|soda|lemonade|milk|cold brew|drink|gift|tip|delivery|fee|tray|box|chips|cookie/i;
function guess(name) {
  const n = String(name).toLowerCase(), u = {};
  if (/bread pudding/.test(n)) u.breadpudding = 1;
  if (/\begg/.test(n)) u.egg = 1;
  if (/sausage/.test(n)) u.sausage = 1;
  if (/bacon/.test(n)) u.bacon = 1;
  if (!NOT_BISCUIT.test(n)) u.biscuit = 1;
  return u;
}
const mult = (name, size) => { const s = (name + " " + (size || "")).toLowerCase(); return /half[ -]?dozen|1\/2 ?doz/.test(s) ? 6 : /dozen|\bdoz\b/.test(s) ? 12 : 1; };
const build = (cfg, name, size) => {
  const o = cfg.items[(name || "").toLowerCase()];
  const u = o || guess(name), m = o ? 1 : mult(name, size);
  return Object.fromEntries(Object.entries(u).map(([k, v]) => [k, v * m]));
};

// Same event = same repeating series, or the same name once dates, numbers and filler words are taken out.
const seriesKey = (e) => String(e.seriesName || e.title || "").toLowerCase()
  .replace(/\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?|mon(day)?|tue(s|sday)?|wed(nesday)?|thu(rs|rsday)?|fri(day)?|sat(urday)?|sun(day)?)\b/g, " ").replace(/\d+(st|nd|rd|th)?/g, " ")
  .replace(/\b(pop ?-?up|popup|bbl|buttermilk biscuit lab|the|at|a|an|and|with|x)\b/g, " ").replace(/[^a-z]+/g, " ").trim().split(" ").filter(Boolean).sort().join(" ");

const cache = new Map();
async function daySales(date, locs) {
  const k = date + "|" + (locs || []).join(",");
  if (cache.has(k)) return cache.get(k);
  const p = bo.sales(date, date, locs).then((r) => ({ total: r.days.reduce((a, d) => a + d.sales, 0), items: r.items })).catch(() => ({ total: 0, items: [] }));
  cache.set(k, p);
  return p;
}
const avgItems = (runs) => {
  const m = {};
  for (const r of runs) for (const it of r.items) { const key = (it.name + "|" + (it.size || "")).toLowerCase(); (m[key] = m[key] || { name: it.name, size: it.size, qty: 0 }).qty += it.qty; }
  return Object.values(m).map((x) => ({ ...x, qty: runs.length ? x.qty / runs.length : 0 }));
};

async function plan(week, force) {
  const weekStart = mondayOf(/^\d{4}-\d{2}-\d{2}$/.test(week || "") ? week : todayKey());
  const ref = db().collection("prepPlans").doc(weekStart);
  if (!force) { const s = await ref.get(); if (s.exists && Date.now() - (s.data().atMs || 0) < 6 * 3600000) return s.data(); }
  const cfg = await settings();
  const today = todayKey(), days = [...Array(7)].map((_, i) => addDays(weekStart, i));
  const evSnap = await db().collection("events").get();
  const events = evSnap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((e) => e.active !== false && e.date);
  const past = events.filter((e) => e.date < today && e.popup);
  const sources = [];
  let popAvg = null;
  for (const date of days) {
    if (cfg.counterDays.includes(dow(date))) {
      const prev = [1, 2, 3, 4].map((w) => addDays(date, -7 * w)).filter((d) => d < today);
      const runs = (await Promise.all(prev.map((d) => daySales(d, [COUNTER])))).filter((r) => r.total > 0);
      sources.push({ date, kind: "counter", title: "Pasta Packs counter", basis: runs.length ? `Average of the last ${runs.length} ${new Date(date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })}s` : "No past sales on this day yet", items: avgItems(runs), matched: runs.length });
    }
    for (const e of events.filter((x) => x.date === date && (x.popup || x.catering))) {
      if (e.catering && !e.popup) { sources.push({ date, kind: "catering", title: e.title, eventId: e.id, basis: "Catering: add the amounts in Extra below", items: [], matched: 0 }); continue; }
      const key = seriesKey(e);
      const same = past.filter((p) => p.id !== e.id && ((e.seriesId && p.seriesId === e.seriesId) || (key && seriesKey(p) === key))).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
      let runs = (await Promise.all(same.map((p) => daySales(p.date, [bo.POP_UPS])))).filter((r) => r.total > 0);
      let basis = runs.length ? `Matched ${runs.length} past time${runs.length > 1 ? "s" : ""}: ${same.slice(0, runs.length).map((p) => p.date.slice(5).replace("-", "/")).join(", ")}` : "";
      if (!runs.length) {
        if (!popAvg) { const recent = [...new Set(past.map((p) => p.date))].sort().reverse().slice(0, 4); popAvg = (await Promise.all(recent.map((d) => daySales(d, [bo.POP_UPS])))).filter((r) => r.total > 0); }
        runs = popAvg; basis = runs.length ? `New event: using your average of the last ${runs.length} pop-ups` : "No past pop-up sales yet";
      }
      sources.push({ date, kind: "popup", title: e.title, eventId: e.id, basis, items: avgItems(runs), matched: same.length });
    }
  }
  // Turn sold items into prep amounts.
  const need = {}, why = {};
  for (const s of sources) {
    s.use = {};
    for (const it of s.items) for (const [c, n] of Object.entries(build(cfg, it.name, it.size))) s.use[c] = (s.use[c] || 0) + n * it.qty;
    for (const [c, n] of Object.entries(s.use)) { need[c] = (need[c] || 0) + n; (why[c] = why[c] || []).push({ title: s.title, date: s.date, n: Math.round(n) }); }
    s.items = s.items.sort((a, b) => b.qty - a.qty).slice(0, 12).map((x) => ({ name: x.name + (x.size ? " · " + x.size : ""), qty: Math.round(x.qty * 10) / 10 }));
  }
  const saved = (await ref.get()).data() || {};
  const extra = saved.extra || {}, have = saved.onHand || {};
  // On hand starts at zero. Managers type what they have; the latest par sheet count is shown as a hint.
  const ps = await db().collection("parSheets").orderBy("at", "desc").limit(1).get();
  const par = ps.empty ? null : { by: ps.docs[0].data().by, at: ps.docs[0].data().at ? ps.docs[0].data().at.toMillis() : 0, entries: ps.docs[0].data().entries || [] };
  const comps = cfg.components.map((c) => {
    const sold = Math.round(need[c.id] || 0), plus = Math.max(0, Number(extra[c.id]) || 0);
    const want = Math.ceil((sold * (1 + cfg.cushion / 100)) + plus);
    const words = c.name.toLowerCase().replace(/s$/, "");
    const pe = par && par.entries.find((x) => x.onHand !== null && String(x.item || "").toLowerCase().includes(words));
    const onHand = Math.max(0, Number(have[c.id]) || 0);
    const make = Math.max(0, want - onHand);
    const batches = c.batch ? Math.ceil(make / c.batch) : 0;
    return { id: c.id, name: c.name, unit: c.unit, sold, extra: plus, want, onHand, onHandNote: pe ? `Last par sheet count: ${pe.onHand} ${pe.unit}` : "", make, batches, batchName: c.batchName || "batch", batch: c.batch || 0, why: why[c.id] || [] };
  });
  // Ingredients for what we're making, against the last inventory count in the order guide.
  const ingr = {};
  for (const c of cfg.components) { const m = comps.find((x) => x.id === c.id).make; for (const g of c.ingredients || []) { const k = g.product; (ingr[k] = ingr[k] || { product: k, unit: g.unit || "", qty: 0 }).qty += (Number(g.qty) || 0) * m; } }
  let ingredients = Object.values(ingr);
  if (ingredients.length) {
    const [prods, counts] = await Promise.all([db().collection("boProducts").get(), db().collection("boCounts").orderBy("date", "desc").limit(1).get()]);
    const byName = Object.fromEntries(prods.docs.map((d) => [String(d.data().name || "").toLowerCase(), { id: d.id, ...d.data() }]));
    const lines = counts.empty ? [] : counts.docs[0].data().lines || [];
    ingredients = ingredients.map((g) => { const p = byName[g.product.toLowerCase()]; const have = p ? (lines.find((l) => l.productId === p.id) || {}).qty : undefined;
      return { ...g, qty: Math.round(g.qty * 100) / 100, have: have ?? null, short: have != null ? Math.max(0, Math.round((g.qty - have) * 100) / 100) : null, vendor: p ? p.vendor || "" : "", linked: !!p }; });
  }
  // Week over week: how did last week's plan compare with what really sold?
  let lastWeek = null;
  const prevStart = addDays(weekStart, -7);
  const prev = await db().collection("prepPlans").doc(prevStart).get();
  if (prev.exists && addDays(prevStart, 6) < today) {
    const p = prev.data();
    const r = await bo.sales(addDays(prevStart, 3), addDays(prevStart, 6)).catch(() => null);
    if (r) {
      const actual = {};
      for (const it of r.items) for (const [c, n] of Object.entries(build(cfg, it.name, it.size))) actual[c] = (actual[c] || 0) + n * it.qty;
      lastWeek = { week: prevStart, rows: (p.comps || []).filter((c) => c.sold || actual[c.id]).map((c) => ({ name: c.name, unit: c.unit, planned: c.want, sold: Math.round(actual[c.id] || 0) })) };
    }
  }
  const out = { weekStart, days, sources, comps, ingredients, lastWeek, par: par ? { by: par.by, at: par.at } : null, extra, onHand: have, cushion: cfg.cushion, atMs: Date.now() };
  await ref.set(out, { merge: false });
  return out;
}

// The tasks for one day, with amounts filled in.
function tasksFor(date, cfg, p) {
  const list = cfg.week[dow(date)] || [];
  const comp = Object.fromEntries((p.comps || []).map((c) => [c.id, c]));
  const anyLeft = (p.comps || []).some((c) => c.make > 0);
  const out = [];
  for (const t of list) {
    if (t.c) {
      const c = comp[t.c]; const n = c ? c.make : 0;
      if (t.ifNeeded && !n) continue;
      out.push(n ? `${t.text}: ${n} ${c.unit}${c.batches ? ` (${c.batches} ${c.batchName}${c.batches > 1 ? (/(ch|sh|s|x)$/.test(c.batchName) ? "es" : "s") : ""})` : ""}` : t.text);
    } else if (t.any) { if (anyLeft) out.push(t.text); }
    else out.push(t.text);
  }
  return out;
}

// Write the routine into the day's prep list. Only replaces the plan's own unchecked items.
async function fillDay(date, cfg) {
  cfg = cfg || await settings();
  const p = await plan(mondayOf(date));
  const scope = "prep_" + date;
  const [items, checks] = await Promise.all([
    db().collection("listItems").where("scope", "==", scope).get(),
    db().collection("checks").where("key", "==", scope + "|" + date).get(),
  ]);
  const done = new Set(checks.docs.map((d) => d.data().itemId));
  const mine = items.docs.filter((d) => d.data().auto === "prepplan");
  const keepText = new Set(mine.filter((d) => done.has(d.id)).map((d) => d.data().text));
  const batch = db().batch();
  mine.filter((d) => !done.has(d.id)).forEach((d) => batch.delete(d.ref));
  tasksFor(date, cfg, p).forEach((text, i) => {
    if (keepText.has(text)) return;
    batch.set(db().collection("listItems").doc(), { scope, text, auto: "prepplan", order: i, by: "Prep plan", at: FieldValue.serverTimestamp(), active: true });
  });
  await batch.commit();
}

async function fillAhead() {
  const t = todayKey(), cfg = await settings();
  for (const d of [t, addDays(t, 1)]) await fillDay(d, cfg);
}

async function handle(b, who) {
  const mgr = who.role === "owner" || who.role === "manager";
  if (!mgr) throw new PrepError("Managers only.");
  if (b.action === "prepPlan") return plan(String(b.week || ""), !!b.refresh);
  if (b.action === "prepSettings") return settings();
  if (b.action === "prepExtra") {
    const week = mondayOf(String(b.week || todayKey()));
    const extra = Object.fromEntries(Object.entries(b.extra || {}).slice(0, 20).map(([k, v]) => [clean(k, 30), Math.max(0, Math.min(5000, Number(v) || 0))]));
    const onHand = Object.fromEntries(Object.entries(b.onHand || {}).slice(0, 20).map(([k, v]) => [clean(k, 30), Math.max(0, Math.min(5000, Number(v) || 0))]));
    await db().collection("prepPlans").doc(week).set({ extra, onHand }, { merge: true });
    return plan(week, true);
  }
  if (b.action === "prepItemSet") {
    const name = clean(b.name, 100).toLowerCase(); if (!name) throw new PrepError("Pick an item.");
    const use = Object.fromEntries(Object.entries(b.use || {}).slice(0, 10).map(([k, v]) => [clean(k, 30), Math.max(0, Math.min(50, Number(v) || 0))]).filter(([, v]) => v > 0));
    await db().collection("settings").doc("prepPlan").set({ items: { [name]: use } }, { merge: true });
    return { ok: true };
  }
  if (b.action === "prepCompSet") {
    const cfg = await settings();
    const comps = cfg.components.map((c) => c.id !== b.id ? c : { ...c,
      batch: Math.max(0, Math.min(1000, Number(b.batch) || 0)), unit: clean(b.unit, 20) || c.unit,
      ingredients: (Array.isArray(b.ingredients) ? b.ingredients : []).slice(0, 15).map((g) => ({ product: clean(g.product, 80), qty: Math.max(0, Number(g.qty) || 0), unit: clean(g.unit, 20) })).filter((g) => g.product && g.qty) });
    await db().collection("settings").doc("prepPlan").set({ components: comps }, { merge: true });
    return { ok: true };
  }
  if (b.action === "prepFill") { await fillAhead(); const w = mondayOf(todayKey()); for (let i = 0; i < 7; i++) { const d = addDays(w, i); if (d > addDays(todayKey(), 1)) await fillDay(d); } return { ok: true }; }
  throw new PrepError("Unknown action.");
}

const PREP_ACTIONS = new Set(["prepPlan", "prepSettings", "prepExtra", "prepItemSet", "prepCompSet", "prepFill"]);
module.exports = { handle, fillAhead, plan, settings, PrepError, PREP_ACTIONS, seriesKey, guess, DEFAULTS };
