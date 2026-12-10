// Prep plan: works out what to make each week from past sales, then fills each day's prep list
// with Joe's weekly routine and the amounts.
//  - Demand: Pasta Packs counter (same weekday, last 4 weeks) + every pop-up that week. A pop-up
//    is matched to past pop-ups with the same name (or the same repeating series); a new one uses
//    the pop-up average.
//  - Each menu item is broken into what we prep (biscuits, eggs, sausage, bacon, bread pudding).
//  - Take away what's on hand (latest count on hand) and add a cushion. Ingredients can be linked to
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
const PLAN_V = 5; // bump when the plan changes, so saved plans are worked out again

const DEFAULTS = {
  cushion: 15,                 // % extra
  counterDays: [6, 0],         // Pasta Packs counter: Sat, Sun
  payrollAnchor: "2026-12-08", // a payroll Tuesday; every other week from here
  components: [
    { id: "biscuit", name: "Biscuits", unit: "biscuits", batch: 0, ingredients: [] },
    { id: "egg", name: "Eggs", unit: "portions", batch: 0, ingredients: [] },
    { id: "sausage", name: "Sausage", unit: "patties", batch: 0, ingredients: [] },
    { id: "bacon", name: "Bacon", unit: "portions", batch: 0, ingredients: [] },
    { id: "breadpudding", name: "Bread pudding", unit: "portions", batch: 0, ingredients: [] },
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
// Menu shorthand: s.e.c. = sausage, egg, cheese; b.e.c. = bacon, egg, cheese; s.b.e.c.; e.c.
const ABBR = { s: "sausage", b: "bacon", e: "egg" };
// Mixed dozens (catering page): what's inside.
const MIXED = { "the bbl dozen": { biscuit: 12, sausage: 6, bacon: 6, egg: 12 }, "bbl dozen": { biscuit: 12, sausage: 6, bacon: 6, egg: 12 } };
function guess(name) {
  const n = String(name).toLowerCase(), u = {};
  const ab = n.match(/(?:^|[\s(])((?:[a-z]\.){2,})/);
  if (ab) for (const ch of ab[1].replace(/\./g, "")) if (ABBR[ch]) u[ABBR[ch]] = 1;
  if (/bread pudding/.test(n)) u.breadpudding = 1;
  if (/\begg/.test(n)) u.egg = 1;
  if (/sausage/.test(n)) u.sausage = 1;
  if (/bacon/.test(n)) u.bacon = 1;
  if (!NOT_BISCUIT.test(n)) u.biscuit = 1;
  return u;
}
const mult = (name, size) => { const s = (name + " " + (size || "")).toLowerCase(); return /half[ -]?dozen|1\/2 ?doz/.test(s) ? 6 : /dozen|\bdoz\b/.test(s) ? 12 : 1; };
const build = (cfg, name, size) => {
  const key = (name || "").toLowerCase().trim();
  if (!cfg.items[key] && MIXED[key]) return { ...MIXED[key] };
  const o = cfg.items[key];
  const u = o || guess(name), m = o ? 1 : mult(name, size);
  return Object.fromEntries(Object.entries(u).map(([k, v]) => [k, v * m]));
};

// ---------- Recipes & Costing: sold items -> products, for the order guide ----------
const UNITS = { each: ["n", 1], slice: ["n", 1], dozen: ["n", 12], g: ["w", 1], kg: ["w", 1000], oz: ["w", 28.3495], lb: ["w", 453.592], ml: ["v", 1], l: ["v", 1000], tsp: ["v", 4.92892], tbsp: ["v", 14.7868], cup: ["v", 236.588], floz: ["v", 29.5735], pt: ["v", 473.176], qt: ["v", 946.353], gal: ["v", 3785.41] };
const ALIAS = { slices: "slice", ct: "each", count: "each", "#": "lb", ea: "each", pc: "each", pcs: "each", piece: "each", pieces: "each", doz: "dozen", dz: "dozen", gram: "g", grams: "g", ounce: "oz", ounces: "oz", lbs: "lb", pound: "lb", pounds: "lb", milliliter: "ml", milliliters: "ml", liter: "l", liters: "l", quart: "qt", quarts: "qt", gallon: "gal", gallons: "gal", cups: "cup", "fl oz": "floz" };
const normU = (u) => { const x = String(u || "").trim().toLowerCase().replace(/\.$/, ""); return ALIAS[x] || x; };
const convU = (q, from, to) => { const f = normU(from), t = normU(to); if (!f || !t || f === t) return q; const a = UNITS[f], b = UNITS[t]; return a && b && a[0] === b[0] ? q * a[1] / b[1] : null; };
const wasteOf = (r) => Math.min(0.9, Math.max(0, (Number(r && r.waste) || 0) / 100));
const batQty = (i, b) => { const q = Number(i.qty) || 0, u = normU(i.unit), g = Number(b && b.eachG) || 0; return u && g > 0 && UNITS[u] && UNITS[u][0] === "w" ? convU(q, u, "g") / g : q; };
// scale(name): share still to make for a prep item (prepped stock on hand doesn't need ingredients again).
function explode(r, make, recs, prods, out, depth = 0, scale = () => 1) {
  const f = make / Math.max(1e-9, (Number(r.portions) || 1) * (1 - wasteOf(r)));
  for (const i of r.ingredients || []) {
    if (i.recipeId) { const b = recs[i.recipeId]; if (b && b.id !== r.id && depth < 6) explode(b, batQty(i, b) * f * scale(b.name, true), recs, prods, out, depth + 1, scale); continue; }
    const p = prods[i.productId]; if (!p) continue;
    const q = convU((Number(i.qty) || 0) * f * (depth === 0 ? scale(p.name, false) : 1), i.unit, p.unit);
    const o = (out[p.id] = out[p.id] || { productId: p.id, product: p.name, unit: p.unit || i.unit || "", vendor: p.vendor || "", qty: 0, bad: false });
    if (q === null) o.bad = true; else o.qty += q;
  }
}

// Same event = same repeating series, or the same name once dates, numbers and filler words are taken out.
const seriesKey = (e) => String(e.seriesName || e.title || "").toLowerCase()
  .replace(/\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?|mon(day)?|tue(s|sday)?|wed(nesday)?|thu(rs|rsday)?|fri(day)?|sat(urday)?|sun(day)?)\b/g, " ").replace(/\d+(st|nd|rd|th)?/g, " ")
  .replace(/\b(pop ?-?up|popup|bbl|buttermilk biscuit lab|the|at|a|an|and|with|x)\b/g, " ").replace(/[^a-z]+/g, " ").trim().split(" ").filter(Boolean).sort().join(" ");

// The Pasta Packs counter: the Square location named "Pasta Packs" (falls back to the saved id).
let counterLoc = null;
async function counterId() {
  if (counterLoc) return counterLoc;
  try { const locs = await require("./square").getLocations(); const m = locs.find((l) => /pasta\s*packs/i.test(l.name || "")); counterLoc = (m && m.id) || COUNTER; }
  catch (e) { counterLoc = COUNTER; }
  return counterLoc;
}

// Weather for a day (pop-ups are outside): rain and cold keep people home.
let wx = null;
async function weatherFor(date) {
  if (!wx) { try { const r = await fetch("https://api.open-meteo.com/v1/forecast?latitude=27.95&longitude=-82.46&daily=precipitation_probability_max,temperature_2m_max&temperature_unit=fahrenheit&timezone=America%2FNew_York&forecast_days=16").then((x) => x.json());
    wx = {}; (r.daily.time || []).forEach((d, i) => { wx[d] = { rain: r.daily.precipitation_probability_max[i], hi: Math.round(r.daily.temperature_2m_max[i]) }; }); } catch (e) { wx = {}; } }
  const w = wx[date]; if (!w) return null;
  let f = 1, why = [];
  if (w.rain >= 70) { f *= 0.7; why.push(`${w.rain}% rain`); } else if (w.rain >= 50) { f *= 0.8; why.push(`${w.rain}% rain`); } else if (w.rain >= 30) { f *= 0.9; why.push(`${w.rain}% rain`); }
  if (w.hi < 55) { f *= 0.9; why.push(`high of ${w.hi}°`); }
  return { ...w, factor: f, why: why.join(", ") };
}

// Catering orders: the event keeps the order's items ("2× The BBL Dozen" lines in its notes).
function cateringItems(e) {
  if (Array.isArray(e.lineItems) && e.lineItems.length) return e.lineItems.map((l) => ({ name: l.name, size: l.size || "", qty: Number(l.qty) || 0 }));
  const out = [];
  for (const line of String(e.notes || "").split("\n")) { const m = line.match(/^(\d+(?:\.\d+)?)\s*[×x]\s*(.+?)(?:\s*\(([^)]+)\))?(?:\s+[–-]\s+.*)?$/); if (m && !/delivery fee/i.test(m[2])) out.push({ name: m[2].trim(), size: m[3] || "", qty: Number(m[1]) }); }
  return out;
}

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
  if (!force) { const s = await ref.get(); if (s.exists && s.data().v === PLAN_V && Date.now() - (s.data().atMs || 0) < 6 * 3600000) return s.data(); }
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
      const cid = await counterId();
      const runs = (await Promise.all(prev.map((d) => daySales(d, [cid])))).filter((r) => r.total > 0);
      sources.push({ date, kind: "counter", title: "Pasta Packs counter", basis: runs.length ? `Average of the last ${runs.length} ${new Date(date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })}s` : "No past sales on this day yet", items: avgItems(runs), matched: runs.length });
    }
    for (const e of events.filter((x) => x.date === date && (x.popup || x.catering))) {
      if (e.catering && !e.popup) { const it = cateringItems(e); sources.push({ date, kind: "catering", exact: true, title: e.title, eventId: e.id, basis: it.length ? "Catering order: exact amounts" : "Catering: no items found, add amounts in Extra below", items: it, matched: 0 }); continue; }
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
  // Weather and "busy weekend" boosts, then turn sold items into prep amounts.
  const savedEarly = (await ref.get()).data() || {};
  const boosts = savedEarly.boost || {};
  for (const s of sources) {
    s.key = s.eventId || ("counter-" + s.date);
    let f = 1;
    if (s.kind === "popup") { const w = await weatherFor(s.date); if (w && w.factor < 1) { f *= w.factor; s.weather = `${w.why}: planning ${Math.round((1 - w.factor) * 100)}% less`; } }
    const b = Number(boosts[s.key]) || 0; if (b) { f *= 1 + b / 100; s.boost = b; }
    if (f !== 1) s.items = s.items.map((it) => ({ ...it, qty: it.qty * f }));
  }
  // Learned correction from past weeks: if plans keep running short (or long), adjust.
  const learn = await learned(weekStart, cfg);
  const need = {}, exact = {}, why = {};
  for (const s of sources) {
    s.use = {};
    for (const it of s.items) for (const [c, n] of Object.entries(build(cfg, it.name, it.size))) s.use[c] = (s.use[c] || 0) + n * it.qty;
    for (const [c, n] of Object.entries(s.use)) { const bucket = s.exact ? exact : need; bucket[c] = (bucket[c] || 0) + n; (why[c] = why[c] || []).push({ title: s.title, date: s.date, n: Math.round(n) }); }
    s.raw = s.items;
    s.items = s.items.sort((a, b) => b.qty - a.qty).slice(0, 12).map((x) => ({ name: x.name + (x.size ? " · " + x.size : ""), qty: Math.round(x.qty * 10) / 10 }));
  }
  const sourcesFull = sources;
  const saved = (await ref.get()).data() || {};
  const extra = saved.extra || {};
  // On hand: the latest prep count this week (Prep on hand screen), or what a manager typed on the plan, whichever is newer.
  const pc = await db().collection("prepCounts").where("weekStart", "==", weekStart).get();
  const lastCount = pc.docs.map((d) => d.data()).sort((a, b) => b.atMs - a.atMs)[0] || null;
  const useCount = lastCount && lastCount.atMs >= (saved.onHandAt || 0);
  let have = useCount ? lastCount.counts || {} : saved.onHand || {};
  let counted = useCount ? { by: lastCount.by, atMs: lastCount.atMs } : saved.onHandAt ? { by: "plan", atMs: saved.onHandAt } : null;
  // The prep flow's running on hand (stockItems) wins once it has numbers.
  const st = (await db().collection("stockItems").get()).docs.map((d) => d.data()).filter((i) => i.active !== false && i.comp && i.onHand != null);
  if (st.length) { have = Object.fromEntries(st.map((i) => [i.comp, i.onHand])); const at = Math.max(...st.map((i) => i.onHandAt || 0)); counted = { by: "on hand", atMs: at }; }
  // On hand starts at zero. Managers type what they have; the latest count on hand is shown as a hint.
  const ps = await db().collection("parSheets").orderBy("at", "desc").limit(1).get();
  const par = ps.empty ? null : { by: ps.docs[0].data().by, at: ps.docs[0].data().at ? ps.docs[0].data().at.toMillis() : 0, entries: ps.docs[0].data().entries || [] };
  // Batch sizes come from the batch recipes in Recipes & Costing (e.g. Biscuit dough makes 100 biscuits).
  const [recSnap, prodSnap, counts] = await Promise.all([db().collection("boRecipes").get(), db().collection("boProducts").get(), db().collection("boCounts").orderBy("date", "desc").limit(1).get()]);
  const recs = Object.fromEntries(recSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]).filter(([, r]) => r.active !== false));
  const prods = Object.fromEntries(prodSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
  const KEY = { biscuit: /biscuit/, egg: /\beggs?\b/, sausage: /sausage/, bacon: /bacon/, breadpudding: /bread pudding/ };
  const batchFor = (c) => {
    const re = KEY[c.id] || new RegExp(c.name.toLowerCase().replace(/s$/, ""));
    const hits = Object.values(recs).filter((r) => r.type === "batch" && re.test(String(r.name || "").toLowerCase()) && !(c.id === "biscuit" && /pudding|gravy/.test(String(r.name).toLowerCase())));
    hits.sort((a, b) => (re.test(String(b.yieldUnit || "").toLowerCase()) - re.test(String(a.yieldUnit || "").toLowerCase())) || String(a.name).length - String(b.name).length);
    return hits[0] || null;
  };
  const comps = cfg.components.map((c) => {
    const br = batchFor(c);
    if (br) c = { ...c, batch: Math.max(0, (Number(br.portions) || 0) * (1 - wasteOf(br))), batchName: "batch", recipe: br.name, recipeUnit: br.yieldUnit || "" };
    const adj = learn[c.id] || 1;
    const sold = Math.round((need[c.id] || 0) * adj), cat = Math.round(exact[c.id] || 0), plus = Math.max(0, Number(extra[c.id]) || 0);
    const want = Math.ceil((sold * (1 + cfg.cushion / 100)) + cat + plus);
    const words = c.name.toLowerCase().replace(/s$/, "");
    const pe = par && par.entries.find((x) => x.onHand !== null && String(x.item || "").toLowerCase().includes(words));
    const onHand = Math.max(0, Number(have[c.id]) || 0);
    const make = Math.max(0, want - onHand);
    const batches = c.batch ? Math.ceil(make / c.batch - 1e-9) : 0;
    return { id: c.id, name: c.name, unit: c.unit, sold, base: Math.round(need[c.id] || 0) + cat, catering: cat, learn: Math.round(adj * 100) / 100, extra: plus, want, onHand, onHandNote: pe ? `Last par sheet count: ${pe.onHand} ${pe.unit}` : "", make, batches, batchName: c.batchName || "batch", batch: Math.round((c.batch || 0) * 10) / 10, recipe: c.recipe || "", recipeUnit: c.recipeUnit || "", why: why[c.id] || [] };
  });
  // Ingredients: every forecast sale run through its menu recipe (Recipes & Costing), down to products,
  // plus the cushion, against the last inventory count in the order guide.
  const menuBy = {};
  for (const r of Object.values(recs)) if (r.type !== "batch") { if (r.squareName) menuBy[String(r.squareName).toLowerCase().trim()] = r; const n = String(r.name || "").toLowerCase().trim(); if (n && !menuBy[n]) menuBy[n] = r; }
  const need2 = {}, noRecipe = {};
  const share = Object.fromEntries(comps.map((c) => [c.id, c.want > 0 ? c.make / c.want : 1]));
  const scale = (name, isBatch) => { const n = String(name || "").toLowerCase(); for (const [id, re] of Object.entries(KEY)) if (re.test(n) && !(id === "biscuit" && /pudding|gravy/.test(n))) return isBatch || id !== "biscuit" ? share[id] : 1; return 1; };
  for (const s of sourcesFull) for (const it of s.raw) {
    const k1 = (it.name + (it.size ? " · " + it.size : "")).toLowerCase(), r = menuBy[k1] || menuBy[it.name.toLowerCase()];
    if (r) explode(r, it.qty * (s.exact ? 1 : (1 + cfg.cushion / 100)), recs, prods, need2, 0, scale);
    else if (Object.keys(build(cfg, it.name, it.size)).length) noRecipe[it.name] = (noRecipe[it.name] || 0) + it.qty;
  }
  const lines = counts.empty ? [] : counts.docs[0].data().lines || [];
  const countDate = counts.empty ? "" : counts.docs[0].data().date || "";
  const ingredients = Object.values(need2).filter((g) => g.qty > 0 || g.bad).map((g) => {
    const l = lines.find((x) => x.productId === g.productId), have = l ? Number(l.qty) || 0 : null;
    return { ...g, qty: Math.round(g.qty * 100) / 100, have, short: have == null ? Math.round(g.qty * 100) / 100 : Math.max(0, Math.round((g.qty - have) * 100) / 100) };
  }).sort((a, b) => (b.short || 0) - (a.short || 0) || a.product.localeCompare(b.product));
  const uncosted = Object.entries(noRecipe).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([n]) => n);
  // Week over week: how did last week's plan compare with what really sold?
  let lastWeek = null;
  const prevStart = addDays(weekStart, -7);
  const prev = await db().collection("prepPlans").doc(prevStart).get();
  if (prev.exists && addDays(prevStart, 6) < today && prev.data().actual) {
    const p = prev.data(), actual = p.actual;
    lastWeek = { week: prevStart, rows: (p.comps || []).filter((c) => c.want || actual[c.id]).map((c) => ({ name: c.name, unit: c.unit, planned: c.want, sold: Math.round(actual[c.id] || 0) })) };
  }
  const soldAny = sourcesFull.some((x) => (x.raw || []).length), recipeCount = Object.values(recs).filter((r) => r.type !== "batch").length;
  sources.forEach((s) => delete s.raw);
  const out = { v: PLAN_V, soldAny, recipeCount, weekStart, days, sources, comps, ingredients, uncosted, countDate, lastWeek, par: par ? { by: par.by, at: par.at } : null, extra, onHand: have, counted, boost: boosts, learn, ...(saved.actual ? { actual: saved.actual } : {}), cushion: cfg.cushion, atMs: Date.now() };
  await ref.set(out, { merge: false });
  return out;
}

// Compare up to 4 past weeks' plans with what really sold (whole week, all locations).
// Returns a multiplier per prep item, kept between 0.6 and 1.5.
async function learned(weekStart, cfg) {
  const ratios = {};
  for (let w = 1; w <= 4; w++) {
    const start = addDays(weekStart, -7 * w);
    if (addDays(start, 6) >= todayKey()) continue;
    const ref = db().collection("prepPlans").doc(start), snap = await ref.get();
    if (!snap.exists) continue;
    const p = snap.data();
    let actual = p.actual;
    if (!actual) {
      const r = await bo.sales(start, addDays(start, 6)).catch(() => null);
      if (!r) continue;
      actual = {};
      for (const it of r.items) for (const [c, n] of Object.entries(build(cfg, it.name, it.size))) actual[c] = Math.round((actual[c] || 0) + n * it.qty);
      await ref.set({ actual }, { merge: true });
    }
    for (const c of p.comps || []) { const planned = c.base != null ? c.base : c.sold; if (planned >= 12 && actual[c.id] != null) (ratios[c.id] = ratios[c.id] || []).push(actual[c.id] / planned); }
  }
  const out = {};
  for (const [c, r] of Object.entries(ratios)) { const avg = r.reduce((a, b) => a + b, 0) / r.length; out[c] = Math.min(1.5, Math.max(0.6, 1 + (avg - 1) * Math.min(1, r.length / 3))); }
  return out;
}

// Meal prep client: Wednesday shopping from the meal prep par sheet (starts from zero unless counted this week).
async function mealPrepShop(date) {
  const [items, sheets] = await Promise.all([db().collection("mpParItems").get(), db().collection("mpParSheets").orderBy("at", "desc").limit(1).get()]);
  const its = items.docs.map((d) => d.data()).filter((i) => i.active !== false && i.item);
  if (!its.length) return "";
  const sh = sheets.empty ? null : sheets.docs[0].data();
  const fresh = sh && sh.at && sh.at.toMillis() > Date.parse(mondayOf(date) + "T00:00:00-05:00");
  const list = fresh ? (sh.entries || []).filter((e) => (e.need == null ? e.par : e.need) > 0).map((e) => ({ item: e.item, unit: e.unit, n: e.need == null ? e.par : e.need })) : its.map((i) => ({ item: i.item, unit: i.unit, n: i.par }));
  const txt = list.map((x) => `${x.item} ${Math.round(x.n * 100) / 100} ${x.unit || ""}`.trim()).join(", ");
  return txt.length > 170 ? txt.slice(0, 167) + "…" : txt;
}

// The tasks for one day, with amounts filled in.
async function tasksFor(date, cfg, p) {
  const list = cfg.week[dow(date)] || [];
  const comp = Object.fromEntries((p.comps || []).map((c) => [c.id, c]));
  const anyLeft = (p.comps || []).some((c) => c.make > 0);
  const out = [];
  for (const t of list) {
    // Prep amounts now come from the prep flow (functions/stock.js: par by day minus on hand).
    // The routine keeps only its other tasks (meal prep client and the like).
    if (t.c || t.any) continue;
    else if (t.go === "mealprep" && /shop/i.test(t.text)) { const shop = await mealPrepShop(date).catch(() => ""); out.push(shop ? `${t.text}: ${shop}` : t.text); }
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
  (await tasksFor(date, cfg, p)).forEach((text, i) => {
    if (keepText.has(text)) return;
    batch.set(db().collection("listItems").doc(), { scope, text, auto: "prepplan", order: i, by: "Prep plan", at: FieldValue.serverTimestamp(), active: true });
  });
  await batch.commit();
}

async function fillAhead() {
  const t = todayKey(), cfg = await settings();
  for (const d of [t, addDays(t, 1)]) await fillDay(d, cfg);
}

// ---------- Count on hand (anyone on the team) ----------
// One count for everything we keep in the kitchen:
//  - prepped food (biscuits, eggs, sausage…): lowers the prep plan, so the prep sheet and order guide drop
//  - prep items with a par (the old par sheet: gravy, butter cubes…): anything under par goes on the prep sheet
//  - tossed food goes on the waste sheet
// Shelf stock (products from invoices) is counted on the same screen by managers and saved in boCounts.
const parItemsNow = async () => (await db().collection("parItems").get()).docs.map((d) => ({ id: d.id, ...d.data() })).filter((i) => i.active !== false && i.item)
  .sort((a, b) => ((a.at && a.at.seconds) || 0) - ((b.at && b.at.seconds) || 0));
const localHour = () => Number(new Date().toLocaleString("en-US", { timeZone: TZ, hour: "numeric", hour12: false })) % 24;
// Counts done in the afternoon or at close are for tomorrow's prep.
const prepDayNow = () => localHour() >= 14 ? addDays(todayKey(), 1) : todayKey();
const r2 = (n) => Math.round(n * 100) / 100;

async function countGet() {
  const cfg = await settings(), week = mondayOf(todayKey());
  const [pc, pars, ps] = await Promise.all([
    db().collection("prepCounts").where("weekStart", "==", week).get(),
    parItemsNow(),
    db().collection("parSheets").orderBy("at", "desc").limit(1).get(),
  ]);
  const last = pc.docs.map((d) => d.data()).sort((a, b) => b.atMs - a.atMs)[0] || null;
  const lastPar = ps.empty ? null : ps.docs[0].data();
  const parLast = {};
  (lastPar ? lastPar.entries || [] : []).forEach((e) => { if (e.parId && e.onHand != null) parLast[e.parId] = e.onHand; });
  return {
    items: cfg.components.map((c) => ({ id: c.id, name: c.name, unit: c.unit })),
    pars: pars.map((i) => ({ id: i.id, section: i.section || "General", item: i.item, unit: i.unit || "", par: Number(i.par) || 0, last: parLast[i.id] ?? null })),
    prepDay: prepDayNow(),
    last: last ? { by: last.by, atMs: last.atMs, counts: last.counts || {} } : null,
  };
}

// Put prep items that are under par on the prep sheet. Only replaces this count's own unchecked lines.
async function parToPrepSheet(date, rows) {
  const scope = "prep_" + date;
  const [items, checks] = await Promise.all([
    db().collection("listItems").where("scope", "==", scope).get(),
    db().collection("checks").where("key", "==", scope + "|" + date).get(),
  ]);
  const done = new Set(checks.docs.map((d) => d.data().itemId));
  const counted = new Set(rows.map((r) => r.parId));
  const mine = items.docs.filter((d) => d.data().auto === "par" && counted.has(d.data().parId));
  const doneFor = new Set(mine.filter((d) => done.has(d.id)).map((d) => d.data().parId));
  const batch = db().batch();
  mine.filter((d) => !done.has(d.id)).forEach((d) => batch.delete(d.ref));
  let n = 0;
  rows.forEach((r, i) => {
    if (!(r.need > 0) || doneFor.has(r.parId)) return;
    n++;
    batch.set(db().collection("listItems").doc(), { scope, text: `${r.item}: need ${r.need} ${r.unit} (have ${r.onHand}, par ${r.par})`.replace(/\s+/g, " "), auto: "par", parId: r.parId, order: 100 + i, by: "On hand count", at: FieldValue.serverTimestamp(), active: true });
  });
  await batch.commit();
  return n;
}

async function countSave(b, who) {
  const cfg = await settings(), ids = new Set(cfg.components.map((c) => c.id));
  const num = (v) => Math.max(0, Math.min(100000, r2(Number(v) || 0)));
  const counts = {}, tossed = {}, parCounts = {};
  for (const [k, v] of Object.entries(b.counts || {})) if (ids.has(k) && v !== "" && v !== null) counts[k] = num(v);
  for (const [k, v] of Object.entries(b.tossed || {})) if (ids.has(k) && num(v) > 0) tossed[k] = num(v);
  const pars = await parItemsNow(), parById = Object.fromEntries(pars.map((i) => [i.id, i]));
  for (const [k, v] of Object.entries(b.par || {})) if (parById[k] && v !== "" && v !== null) parCounts[k] = num(v);
  if (!Object.keys(counts).length && !Object.keys(tossed).length && !Object.keys(parCounts).length) throw new PrepError("Type at least one count.");
  const reason = clean(b.reason, 60), now = Date.now(), date = todayKey(), weekStart = mondayOf(date);
  await db().collection("prepCounts").add({ date, weekStart, by: who.name || "", uid: who.uid || "", counts, tossed, par: parCounts, reason, atMs: now });
  // Tossed food goes on the waste sheet (same place as tossed labels: the nightly report's Waste).
  const batch = db().batch();
  for (const [k, n] of Object.entries(tossed)) {
    const c = cfg.components.find((x) => x.id === k);
    batch.set(db().collection("prepLabels").doc(), { name: c.name, amount: `${n} ${c.unit}`, qty: n, unit: c.unit, status: "tossed", fromCount: true, reason, by: who.name || "", endedBy: who.name || "", endedAt: now, madeAt: now, useBy: now });
  }
  // History: every count is kept under Past counts (the old par sheet history), prepped food and prep items together.
  const parRows = pars.filter((i) => parCounts[i.id] != null).map((i) => {
    const par = Number(i.par) || 0, onHand = parCounts[i.id];
    return { parId: i.id, item: i.item, section: i.section || "General", unit: i.unit || "", par, onHand, need: Math.max(0, r2(par - onHand)) };
  });
  const entries = [
    ...cfg.components.filter((c) => counts[c.id] != null).map((c) => ({ item: c.name, section: "Prepped food", unit: c.unit, par: null, onHand: counts[c.id], need: null })),
    ...parRows,
  ];
  if (entries.length) batch.set(db().collection("parSheets").doc(), { by: who.name || "", at: FieldValue.serverTimestamp(), entries, fromCount: true });
  await batch.commit();
  // Prep items under par go on the prep sheet (today, or tomorrow when counted after 2 PM).
  const prepDay = prepDayNow();
  const needs = parRows.length ? await parToPrepSheet(prepDay, parRows) : 0;
  // Refresh this week's plan and the prep lists with the new numbers.
  if (Object.keys(counts).length) { try { await plan(weekStart, true); await fillAhead(); } catch (e) { /* the plan refreshes next time it opens */ } }
  return { ok: true, tossed: Object.keys(tossed).length, needs, prepDay, today: prepDay === todayKey(), parEntries: parRows };
}

async function handle(b, who) {
  if (b.action === "prepCountGet") return countGet();
  if (b.action === "prepCountSave") return countSave(b, who);
  const mgr = who.role === "owner" || who.role === "manager";
  if (!mgr) throw new PrepError("Managers only.");
  if (b.action === "prepPlan") return plan(String(b.week || ""), !!b.refresh);
  if (b.action === "prepSettings") return settings();
  if (b.action === "prepExtra") {
    const week = mondayOf(String(b.week || todayKey()));
    const extra = Object.fromEntries(Object.entries(b.extra || {}).slice(0, 20).map(([k, v]) => [clean(k, 30), Math.max(0, Math.min(5000, Number(v) || 0))]));
    const onHand = Object.fromEntries(Object.entries(b.onHand || {}).slice(0, 20).map(([k, v]) => [clean(k, 30), Math.max(0, Math.min(5000, Number(v) || 0))]));
    await db().collection("prepPlans").doc(week).set({ extra, onHand, onHandAt: Date.now() }, { merge: true });
    return plan(week, true);
  }
  if (b.action === "prepBoost") {
    const week = mondayOf(String(b.week || todayKey()));
    const key = clean(b.key, 60); if (!key) throw new PrepError("Pick an event.");
    await db().collection("prepPlans").doc(week).set({ boost: { [key]: Math.max(-50, Math.min(200, Number(b.pct) || 0)) } }, { merge: true });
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

const PREP_ACTIONS = new Set(["prepCountGet", "prepCountSave", "prepBoost", "prepPlan", "prepSettings", "prepExtra", "prepItemSet", "prepCompSet", "prepFill"]);
module.exports = { handle, fillAhead, plan, settings, PrepError, PREP_ACTIONS, seriesKey, guess, DEFAULTS, build, explode, cateringItems, wasteOf, normU, convU, UNITS, mondayOf, addDays, todayKey, dow, tasksFor };
