// Back Office: Square sales and catalog for food cost and recipe costing.
// Only signed-in people whose role can open the Back Office page may call this.
const { square, getLocations } = require("./square");
const team = require("./team");

const TZ = "{{brand.timezone}}";
class BOError extends Error {}

const dayOf = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ }); // YYYY-MM-DD
const cents = (m) => (m && typeof m.amount === "number" ? m.amount : 0);

// Start of a local day in UTC, e.g. "2026-11-25" -> 2026-11-25T05:00:00Z
function startOfDay(key) {
  const [y, m, d] = key.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, 12);
  const local = new Date(new Date(guess).toLocaleString("en-US", { timeZone: TZ }));
  const offset = guess - Date.UTC(local.getFullYear(), local.getMonth(), local.getDate(), local.getHours(), local.getMinutes());
  return new Date(Date.UTC(y, m - 1, d) + offset);
}

async function allowed(req) {
  const who = await team.caller(req);
  if (!who) throw new BOError("Please sign in again.");
  if (who.role === "owner") return who;
  const access = await team.getAccess();
  if (!(access.backoffice || []).includes(who.role)) throw new BOError("You don't have access to the Back Office.");
  return who;
}

// One definition of a sale, used everywhere (Back Office, reports, Marketing):
// - Net sales = order total after discounts and returns, minus tax and tips.
// - Gift card sales are NOT food sales (the food is counted when the card is spent), so they're left out.
// - Catering counts as food sales but is also reported on its own line.
const GIFT_SOURCE = "BBL Gift Cards", CATERING_SOURCE = "BBL Catering";
function orderParts(o) {
  const n = o.net_amounts || {};
  let net = cents(n.total_money || o.total_money) - cents(n.tax_money || o.total_tax_money) - cents(n.tip_money || o.total_tip_money);
  let gift = 0;
  const lines = [];
  for (const li of o.line_items || []) {
    // Gift cards aren't food sales: Square gift cards, and counter gift cards rung as a custom amount named "BBL Gift Card".
    if (li.item_type === "GIFT_CARD" || /gift\s*card/i.test(String(li.name || ""))) { gift += cents(li.total_money); continue; }
    lines.push(li);
  }
  if (o.source && o.source.name === GIFT_SOURCE) { gift += net; net = 0; lines.length = 0; }
  else net -= gift;
  const catering = !!((o.source && o.source.name === CATERING_SOURCE) || (o.metadata && o.metadata.catering === "1"));
  const tips = cents(n.tip_money || o.total_tip_money);
  return { net: Math.max(0, net), gift, tips, catering, lines, food: net > 0 || lines.length > 0 };
}

// Website, app, kiosk and catering orders stay OPEN in Square even after they're paid and picked up,
// so searching for COMPLETED orders alone misses them. This finds the paid ones between two times.
// A scheduled order counts on its pickup day (a pre-order belongs to the pop-up it's for, not the day
// it was placed). Refunded orders are left out; part refunds are taken off.
const AHEAD_DAYS = 120; // how far ahead someone may have ordered
async function paidOpenOrders(locIds, start, end) {
  const since = new Date(start.getTime() - AHEAD_DAYS * 86400000).toISOString();
  const found = [];
  let cursor, pages = 0;
  do {
    const data = await square("POST", "/orders/search", {
      location_ids: locIds, limit: 500, cursor,
      query: {
        filter: { state_filter: { states: ["OPEN"] }, date_time_filter: { created_at: { start_at: since, end_at: end.toISOString() } } },
        sort: { sort_field: "CREATED_AT", sort_order: "ASC" },
      },
    });
    for (const o of data.orders || []) {
      if (!(o.tenders || []).length || cents(o.net_amount_due_money) > 0) continue; // not paid (or not fully)
      if (o.tenders.some((t) => t.card_details && t.card_details.status && t.card_details.status !== "CAPTURED")) continue;
      const pd = ((o.fulfillments || [])[0] || {}).pickup_details || {};
      const at = Date.parse((pd.schedule_type === "SCHEDULED" && pd.pickup_at) || o.created_at);
      if (at >= start.getTime() && at < end.getTime()) found.push({ order: o, at });
    }
    cursor = data.cursor; pages += 1;
  } while (cursor && pages < 20);
  if (!found.length) return found;
  const refunded = {};
  cursor = ""; pages = 0;
  do {
    const data = await square("GET", `/refunds?begin_time=${encodeURIComponent(since)}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    for (const x of data.refunds || []) if (x.status !== "FAILED" && x.status !== "REJECTED") refunded[x.payment_id] = (refunded[x.payment_id] || 0) + cents(x.amount_money);
    cursor = data.cursor; pages += 1;
  } while (cursor && pages < 20);
  return found.map((f) => {
    const back = f.order.tenders.reduce((a, t) => a + (refunded[t.payment_id || t.id] || 0), 0);
    const total = cents(f.order.total_money);
    return { ...f, keep: back && total ? Math.max(0, 1 - back / total) : 1 };
  }).filter((f) => f.keep > 0);
}

// How an order reached us: "pre" = placed before the day it's for, "online" = website or app that same day,
// "walkup" = register, kiosk or cashier.
function howOrdered(o, day) {
  if (dayOf(o.created_at) < day && ((o.fulfillments || [])[0] || {}).pickup_details) return "pre";
  return /^BBL (Online|App)$/.test((o.source && o.source.name) || "") ? "online" : "walkup";
}

// Paid sales between two dates (inclusive), by day and by menu item.
// opts.registerOnly: leave out paid orders Square still lists as open (payroll's tip split uses this).
async function sales(from, to, onlyLocs, opts = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new BOError("Pick a valid date range.");
  const start = startOfDay(from);
  const end = new Date(startOfDay(to).getTime() + 86400000);
  if (end - start > 93 * 86400000) throw new BOError("Pick a range of 3 months or less.");
  const locs = await getLocations();
  const days = {};
  const items = {};
  const locIds = onlyLocs && onlyLocs.length ? onlyLocs.slice(0, 10) : locs.slice(0, 10).map((l) => l.id);
  const add = (o, k, keep = 1) => {
    const x = orderParts(o);
    const part = (n) => Math.round(n * keep);
    const d = (days[k] = days[k] || { date: k, sales: 0, orders: 0, catering: 0, cateringOrders: 0, giftCards: 0, tips: 0 });
    d.giftCards += part(x.gift);
    d.tips += part(x.tips);
    if (!x.food) return;
    d.sales += part(x.net);
    d.orders += 1;
    if (x.catering) { d.catering += part(x.net); d.cateringOrders += 1; }
    const how = howOrdered(o, k);
    const h = ((d.how = d.how || {})[how] = d.how[how] || { sales: 0, orders: 0 });
    h.sales += part(x.net); h.orders += 1;
    for (const li of x.lines) {
      const name = (li.name || "Custom amount").trim();
      const size = li.variation_name && !/^regular$/i.test(li.variation_name) ? li.variation_name.trim() : "";
      const key = (name + (size ? " · " + size : "")).toLowerCase();
      const it = (items[key] = items[key] || { name, size, qty: 0, sales: 0 });
      it.qty += Number(li.quantity) || 0;
      it.sales += part(cents(li.total_money) - cents(li.total_tax_money));
    }
  };
  const openPaid = opts.registerOnly ? Promise.resolve([]) : paidOpenOrders(locIds, start, end);
  openPaid.catch(() => {}); // a failure is reported where it's awaited below
  let cursor;
  let pages = 0;
  do {
    const data = await square("POST", "/orders/search", {
      location_ids: locIds,
      limit: 500,
      cursor,
      query: {
        filter: {
          state_filter: { states: ["COMPLETED"] },
          date_time_filter: { closed_at: { start_at: start.toISOString(), end_at: end.toISOString() } },
        },
        sort: { sort_field: "CLOSED_AT", sort_order: "ASC" },
      },
    });
    for (const o of data.orders || []) add(o, dayOf(o.closed_at || o.created_at));
    cursor = data.cursor;
    pages += 1;
  } while (cursor && pages < 40);
  for (const f of await openPaid) add(f.order, dayOf(new Date(f.at).toISOString()), f.keep);
  // Sales outside Square (catering paid by check, cash, Zelle…), entered in Back Office → Other sales.
  let other = 0;
  if (!(onlyLocs && onlyLocs.length)) try {
    const { getFirestore } = require("firebase-admin/firestore");
    const s = await getFirestore().collection("boOtherSales").where("date", ">=", from).where("date", "<=", to).get();
    for (const doc of s.docs) {
      const o = doc.data(), amt = Math.round((Number(o.amount) || 0) * 100);
      if (!amt) continue;
      const d = (days[o.date] = days[o.date] || { date: o.date, sales: 0, orders: 0, catering: 0, cateringOrders: 0, giftCards: 0, tips: 0 });
      d.sales += amt; d.orders += 1; d.outside = (d.outside || 0) + amt; other += amt;
      if (o.type === "Catering") { d.catering += amt; d.cateringOrders += 1; d.outsideCatering = (d.outsideCatering || 0) + amt; }
      d.tips += Math.round((Number(o.tip) || 0) * 100);
    }
  } catch (e) { /* no outside sales yet */ }
  return {
    from, to, outside: other,
    days: Object.values(days).sort((a, b) => a.date.localeCompare(b.date)),
    items: Object.values(items).sort((a, b) => b.qty - a.qty),
    partial: Boolean(cursor),
  };
}

// Menu items and prices from the Square catalog.
async function menu() {
  const out = [];
  let cursor;
  let pages = 0;
  do {
    const q = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
    const data = await square("GET", `/catalog/list?types=ITEM${q}`);
    for (const o of data.objects || []) {
      if (o.is_deleted) continue;
      const it = o.item_data || {};
      const vars = (it.variations || []).map((v) => ({
        name: (v.item_variation_data || {}).name || "",
        price: cents((v.item_variation_data || {}).price_money),
      }));
      out.push({ id: o.id, name: it.name || "", variations: vars });
    }
    cursor = data.cursor;
    pages += 1;
  } while (cursor && pages < 20);
  return { items: out.filter((i) => i.name).sort((a, b) => a.name.localeCompare(b.name)) };
}

// Reads photos of a supplier invoice with Gemini (Vertex AI, billed to the Firebase project).
const MODELS = (process.env.INVOICE_MODEL || "gemini-3.5-flash,gemini-2.5-flash").split(",");
// Sections each invoice line is coded to (also used to group Products & Prices).
const CATEGORIES = ["Dry goods","Produce","Dairy & eggs","Proteins","Frozen","Beverages","Paper & packaging","Cleaning & supplies","Other"];
const SCHEMA = {
  type: "OBJECT",
  properties: {
    vendor: { type: "STRING" },
    date: { type: "STRING", description: "Invoice date as YYYY-MM-DD" },
    invoiceNumber: { type: "STRING" },
    invoiceTotal: { type: "NUMBER" },
    lines: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING", description: "Short product name a cook would use" },
          qty: { type: "NUMBER", description: "Total amount in the usage unit (e.g. 2 cases of 40 lb = 80)" },
          unit: { type: "STRING", description: "Usage unit: lb, oz, each, qt, gal, dozen..." },
          total: { type: "NUMBER", description: "Line total in dollars" },
          category: { type: "STRING", enum: CATEGORIES, description: "Storage/cost section the product belongs to" },
        },
        required: ["name", "qty", "unit", "total", "category"],
      },
    },
  },
  required: ["vendor", "lines"],
};

async function scan(images, known) {
  if (!Array.isArray(images) || !images.length || images.length > 4) throw new BOError("Add 1 to 4 photos (or a PDF) of the invoice.");
  const parts = images.map((im) => {
    const m = String(im || "").match(/^data:(image\/(?:jpeg|png|webp|heic)|application\/pdf);base64,(.+)$/);
    if (!m) throw new BOError("That file couldn't be read. Use a photo or a PDF.");
    if (m[2].length > 14000000) throw new BOError("That PDF is too big. Send only the invoice pages.");
    return { inlineData: { mimeType: m[1], data: m[2] } };
  });
  const names = (Array.isArray(known) ? known : []).slice(0, 400).map((n) => String(n).slice(0, 80));
  parts.push({ text:
    "These photos are one supplier invoice for a restaurant. Read every product line. " +
    "For each line give a short product name, the total amount bought in the unit the kitchen uses " +
    "(convert cases/packs using the pack size printed, e.g. 2 cs of 4/10 lb = 80 lb; 1 case of 15 dozen eggs = 180 each; " +
    "if the pack size is NOT printed, never guess it: give the number of cases or bags with unit \"case\" or \"bag\"), " +
    "that unit, and the line total in dollars (after any discount, before tax). Skip tax, fuel, delivery and deposit lines. " +
    (names.length ? "When a line is the same product as one of these existing names, use that exact name: " + names.join("; ") + ". " : "") +
    "Code each line to one category: Dry goods (flour, sugar, oils, spices, canned and shelf-stable), Produce (fresh fruit, vegetables, herbs), " +
    "Dairy & eggs (milk, buttermilk, butter, cheese, cream, eggs), Proteins (meat, poultry, sausage, bacon, seafood), Frozen (anything sold frozen), " +
    "Beverages (coffee, tea, juice, soda, water), Paper & packaging (to-go boxes, cups, napkins, foil, film, gloves), " +
    "Cleaning & supplies (chemicals, sanitizer, trash bags, smallwares), Other. " +
    "Date as YYYY-MM-DD. If something is unreadable, make your best guess." });
  const { applicationDefault } = require("firebase-admin/app");
  const token = (await applicationDefault().getAccessToken()).access_token;
  const project = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || JSON.parse(process.env.FIREBASE_CONFIG || "{}").projectId;
  let lastErr = "";
  for (const model of MODELS) {
    const url = `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/${model.trim()}:generateContent`;
    const r = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMA, temperature: 0 },
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.status === 404) { lastErr = `model ${model} not found`; continue; }
    if (r.status === 403) throw new BOError("Invoice scanning isn't turned on yet. Enable the Vertex AI API for the Firebase project.");
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${JSON.stringify(d).slice(0, 300)}`);
    const text = (((d.candidates || [])[0] || {}).content || {}).parts?.map((p) => p.text || "").join("") || "";
    let out;
    try { out = JSON.parse(text); } catch (e) { throw new BOError("Couldn't read that invoice. Try a clearer, flatter photo."); }
    out.lines = (out.lines || []).filter((l) => l && l.name && Number(l.total) >= 0)
      .map((l) => ({ name: String(l.name).slice(0, 80), qty: Number(l.qty) || 0, unit: String(l.unit || "").slice(0, 12), total: Math.round(Number(l.total) * 100) / 100, category: CATEGORIES.includes(l.category) ? l.category : "Other" }));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(out.date || "")) out.date = "";
    return out;
  }
  throw new Error("No invoice model available: " + lastErr);
}

// Sorts product names into sections (for products added before invoices were coded).
async function categorize(names) {
  const list = (Array.isArray(names) ? names : []).map((n) => String(n).slice(0, 80)).filter(Boolean).slice(0, 300);
  if (!list.length) return { categories: {} };
  const { applicationDefault } = require("firebase-admin/app");
  const token = (await applicationDefault().getAccessToken()).access_token;
  const project = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || JSON.parse(process.env.FIREBASE_CONFIG || "{}").projectId;
  const schema = { type: "OBJECT", properties: { items: { type: "ARRAY", items: { type: "OBJECT", properties: { name: { type: "STRING" }, category: { type: "STRING", enum: CATEGORIES } }, required: ["name", "category"] } } }, required: ["items"] };
  const prompt = "Restaurant supplier products. Put each into one category: Dry goods (flour, sugar, oils, spices, canned and shelf-stable), Produce (fresh fruit, vegetables, herbs), " +
    "Dairy & eggs (milk, buttermilk, butter, cheese, cream, eggs), Proteins (meat, poultry, sausage, bacon, seafood), Frozen (anything sold frozen), " +
    "Beverages (coffee, tea, juice, soda, water), Paper & packaging (to-go boxes, cups, napkins, foil, film, gloves), Cleaning & supplies (chemicals, sanitizer, trash bags, smallwares), Other. " +
    "Return every name exactly as given.\n" + list.map((n) => "- " + n).join("\n");
  for (const model of MODELS) {
    const url = `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/${model.trim()}:generateContent`;
    const r = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature: 0, maxOutputTokens: 16000 } }) });
    const d = await r.json().catch(() => ({}));
    if (r.status === 404) continue;
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${JSON.stringify(d).slice(0, 200)}`);
    const text = (((d.candidates || [])[0] || {}).content || {}).parts?.filter((p) => !p.thought).map((p) => p.text || "").join("") || "";
    try {
      const out = {};
      for (const it of JSON.parse(text).items || []) if (list.includes(it.name) && CATEGORIES.includes(it.category)) out[it.name] = it.category;
      return { categories: out };
    } catch (e) { continue; }
  }
  throw new BOError("Couldn't sort the products right now. Try again in a minute.");
}

// Item sales on the same weekday for the last few weeks, for the prep forecast.
async function history(date, weeks) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BOError("Pick a valid date.");
  const n = Math.min(Math.max(Number(weeks) || 6, 2), 10);
  const [y, m, d] = date.split("-").map(Number);
  const todayKey = dayOf(new Date().toISOString());
  const dates = [];
  for (let i = 1; dates.length < n && i <= 20; i++) {
    const k = new Date(Date.UTC(y, m - 1, d - 7 * i)).toISOString().slice(0, 10);
    if (k < todayKey) dates.push(k);
  }
  const days = await Promise.all(dates.map((k) => sales(k, k)));
  return {
    date,
    days: days.map((r, i) => ({
      date: dates[i],
      sales: r.days.reduce((a, x) => a + x.sales, 0),
      items: Object.fromEntries(r.items.map((it) => [it.name, it.qty])),
    })),
  };
}

async function handle(req) {
  const who = await allowed(req);
  const b = req.body || {};
  if (b.action === "sales") return sales(String(b.from || ""), String(b.to || ""));
  if (b.action === "menu") return menu();
  if (b.action === "popupStats") return popupStats(String(b.date || ""));
  if (b.action === "scan") return scan(b.images, b.known);
  if (b.action === "categorize") return categorize(b.names);
  if (b.action === "history") return history(String(b.date || ""), b.weeks);
  if (b.action === "labor") return require("./labor").labor(String(b.from || ""), String(b.to || ""));
  if (b.action === "laborSettings") return require("./labor").laborSettingsGet();
  if (b.action === "laborSettingsSet") { if (who.role !== "owner") throw new BOError("Only owners can change pay settings."); return require("./labor").laborSettingsSet(b); }
  if (b.action === "reportGet") return require("./report").getSettings();
  if (b.action === "reportSet") { if (who.role !== "owner") throw new BOError("Only owners can change the daily email."); return require("./report").setSettings(b.emails, b.enabled, who.name); }
  if (b.action === "reportTest") {
    // Owner test: show the real reason if it fails, so it can be fixed.
    try { return await require("./report").send(require("./report").todayKey(), true); }
    catch (e) { if (e instanceof BOError) throw e; throw new BOError("Test didn't send: " + String(e.message || e).slice(0, 220)); }
  }
  if (b.action === "billRead") return billRead(b.files);
  if (b.action === "fees") return cardFees(String(b.from || ""), String(b.to || ""));
  throw new BOError("Unknown action.");
}

// ---------- bills (rent, insurance, utilities…) ----------
// The P&L categories a bill can go to. "cogs" ones are cost of goods; the rest follow the
// restaurant-standard layout: operating expenses, occupancy, and items that aren't P&L expenses.
const BILL_CATS = [
  ["Rent", "occupancy"], ["CAM / common area fees", "occupancy"], ["Insurance", "occupancy"], ["Property taxes", "occupancy"],
  ["Utilities", "operating"], ["Phone & internet", "operating"], ["Repairs & maintenance", "operating"], ["Smallwares & small equipment", "operating"],
  ["Cleaning & supplies", "operating"], ["Marketing & advertising", "operating"], ["Software & subscriptions", "operating"], ["Delivery app fees", "operating"],
  ["Card processing fees", "operating"], ["Accounting & legal", "operating"], ["Licenses & permits", "operating"], ["Pop-up & event fees", "operating"],
  ["Vehicle & fuel", "operating"], ["Uniforms", "operating"], ["Bank fees", "operating"], ["Office & admin", "operating"], ["Meals & travel", "operating"],
  ["Food purchases (not on an invoice)", "cogs"], ["Paper & packaging", "cogs"], ["Other operating", "operating"],
  ["Loan interest", "other"], ["Big equipment purchase (ask accountant)", "notpl"], ["Loan principal payment", "notpl"], ["Owner draw / personal", "notpl"],
];
async function billRead(files) {
  const cats = BILL_CATS.map((c) => c[0]);
  const schema = { type: "OBJECT", properties: {
    vendor: { type: "STRING" }, date: { type: "STRING", description: "Bill or receipt date YYYY-MM-DD" }, dueDate: { type: "STRING", description: "Due date YYYY-MM-DD if shown" },
    total: { type: "NUMBER", description: "Total amount due or paid, in dollars" }, servicePeriod: { type: "STRING", description: "Service period if shown, e.g. Nov 1-30" },
    description: { type: "STRING", description: "Short plain description, e.g. December rent, electric bill" },
    category: { type: "STRING", enum: cats },
  }, required: ["vendor", "total", "category"] };
  const out = await require("./docreader").read(files, "This is a bill, statement or receipt for a small restaurant/food business. Read the vendor, bill date, due date, total and service period, write a short description, and pick the best category. Never guess an amount that isn't printed. Dates as YYYY-MM-DD.", schema);
  const ok = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(x || "") ? x : "");
  return { vendor: String(out.vendor || "").slice(0, 60), date: ok(out.date), dueDate: ok(out.dueDate), total: Math.round((Number(out.total) || 0) * 100) / 100, servicePeriod: String(out.servicePeriod || "").slice(0, 40), description: String(out.description || "").slice(0, 120), category: cats.includes(out.category) ? out.category : "Other operating", categories: BILL_CATS };
}

// Square card processing fees on payments in a date range (shown on the P&L automatically).
async function cardFees(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new BOError("Pick a valid date range.");
  const begin = startOfDay(from).toISOString(), end = new Date(startOfDay(to).getTime() + 86400000).toISOString();
  let cursor, pages = 0, fees = 0, count = 0;
  do {
    const q = new URLSearchParams({ begin_time: begin, end_time: end, limit: "100", ...(cursor ? { cursor } : {}) });
    const d = await square("GET", "/payments?" + q.toString());
    for (const p of d.payments || []) {
      if (p.status !== "COMPLETED") continue;
      for (const f of p.processing_fee || []) fees += cents(f.amount_money);
      count++;
    }
    cursor = d.cursor; pages++;
  } while (cursor && pages < 60);
  return { from, to, fees, payments: count, partial: Boolean(cursor) };
}

// One pop-up day: sales and labor at the Pop Ups location only.
const POP_UPS = "{{brand.square.popupsLocation}}";
async function popupStats(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BOError("Pick a date.");
  const [s, lab] = await Promise.all([sales(date, date, [POP_UPS]), require("./labor").labor(date, date, { location: POP_UPS }).catch(() => null)]);
  const how = {};
  for (const k of ["pre", "online", "walkup"]) how[k] = s.days.reduce((a, d) => { const h = (d.how || {})[k]; return h ? { sales: a.sales + h.sales, orders: a.orders + h.orders } : a; }, { sales: 0, orders: 0 });
  return { date, how, sales: s.days.reduce((a, d) => a + d.sales, 0), orders: s.days.reduce((a, d) => a + d.orders, 0), tips: s.days.reduce((a, d) => a + (d.tips || 0), 0), items: s.items, labor: lab ? { hours: Math.round(lab.hours * 10) / 10, cents: lab.cents, overtime: lab.overtime, taxes: lab.taxes, missingRates: lab.missingRates } : null };
}

module.exports = { BILL_CATS, orderParts, paidOpenOrders, handle, BOError, sales, startOfDay, dayOf, popupStats, POP_UPS };
