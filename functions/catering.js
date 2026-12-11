// Catering orders from the website (ezCater-style): menu from the Square "Catering"
// category, date/time at least 24 hours out, pickup or delivery, paid in full on
// Square's checkout page. Paid orders become an Event in the team app.
const { square, getLocations } = require("./square");
const kiosk = require("./kiosk");
const online = require("./online");
const loyalty = require("./loyalty");

const TZ = "{{brand.timezone}}";
const LEAD_HOURS = Number(process.env.CATERING_LEAD_HOURS || 24);
const MAX_DAYS = 120;
// Delivery fee by straight-line miles from our counter (ZIP 33611), every catering order:
// free up to 10 mi, then $20 / $35 / $50; free on food orders of $300+; past 40 mi = custom quote.
const ORIGIN = { lat: 27.8935, lng: -82.5113 }; // {{brand.street}}, Tampa {{brand.zip}}
const FREE_MILES = 10, MAX_MILES = 40, FREE_OVER = 30000;
const TIERS = [[10, 0], [20, 2000], [30, 3500], [40, 5000]];
const DELIVERY_FEE = 0; // shown before an address is entered
const FEE_TEXT = "Free delivery within 10 miles of our South Tampa counter, then $20 (10–20 mi), $35 (20–30 mi) or $50 (30–40 mi). Free delivery on food orders of $300 or more.";

// { miles, fee (cents), free, far } for an address. Throws if the address can't be found.
async function deliveryFor(address, subtotal) {
  const geo = require("./geo");
  const p = await geo.point(cleanText(address, 160));
  if (!p) throw new kiosk.UserError("We couldn't find that delivery address. Pick it from the suggestions, or call us at {{brand.phone}}.");
  const mi = Math.round(geo.miles(ORIGIN, p) * 10) / 10;
  if (mi > MAX_MILES) return { miles: mi, fee: 0, far: true, free: false, text: FEE_TEXT };
  const tier = TIERS.find(([m]) => mi <= m)[1];
  const free = tier > 0 && (Number(subtotal) || 0) >= FREE_OVER;
  return { miles: mi, fee: free ? 0 : tier, free: free || tier === 0, far: false, text: FEE_TEXT };
}
const FAR = "That address is more than 40 miles from us. Request a custom quote and we'll make it work: {{brand.site}}/catering.html#inquire";
const FIRST_SLOT = 7 * 60;   // 7:00 AM
const LAST_SLOT = 20 * 60;   // 8:00 PM
const SLOT_MIN = 30;
const MAX_QTY = 500;
const SITE = "https://{{brand.site}}/cater.html";
const SOURCE = "BBL Catering";
const catMatch = (n) => /cater/i.test(n || "");

// The Square location catering orders go to: CATERING_LOCATION_ID if set,
// else one named like catering/kitchen/commissary, else the first location
// that isn't Pasta Packs or Pop Ups.
let locPick = null;
async function cateringLocation() {
  if (locPick) return locPick;
  const locs = await getLocations();
  const want = process.env.CATERING_LOCATION_ID || "{{brand.square.counterLocation}}"; // BBL @ Pasta Packs
  locPick = (want && locs.find((l) => l.id === want))
    || locs.find((l) => /cater|kitchen|commissary/i.test(l.name))
    || locs.find((l) => !online.ONLINE_LOCATIONS.includes(l.id))
    || locs[0];
  if (!locPick) throw new kiosk.UserError("Catering ordering isn't set up yet. Please call us.");
  return locPick;
}

async function cateringMenu() {
  const loc = await cateringLocation();
  const menu = await kiosk.getMenu(loc.id, { catering: true });
  const items = menu.items.filter((i) => (i.categoryNames || []).some(catMatch));
  // The BBL Dozen first, then the other dozens, then add-ons.
  const rank = (n) => (/bbl dozen/i.test(n) ? 0 : /dozen/i.test(n) ? 1 : 2);
  items.sort((a, b) => rank(a.name) - rank(b.name));
  return { loc, menu: { categories: [{ id: "catering", name: "Catering" }], items: items.map((i) => ({ ...i, categoryId: "catering" })) } };
}

// Days and times customers can pick (local time), starting LEAD_HOURS from now.
function slotsFor(dateKey, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return [];
  const [y, m, d] = dateKey.split("-").map(Number);
  const out = [];
  for (let t = FIRST_SLOT; t <= LAST_SLOT; t += SLOT_MIN) {
    const ts = online.zoned(y, m, d, Math.floor(t / 60), t % 60, TZ);
    if (ts - now >= LEAD_HOURS * 3600000 && ts - now <= MAX_DAYS * 86400000) {
      out.push({ at: new Date(ts).toISOString(), label: online.label(ts, TZ) });
    }
  }
  return out;
}

async function menu() {
  const { loc, menu: m } = await cateringMenu();
  return {
    location: loc.name,
    categories: m.categories,
    items: m.items,
    leadHours: LEAD_HOURS,
    maxDays: MAX_DAYS,
    deliveryFee: DELIVERY_FEE,
    deliveryText: FEE_TEXT,
  };
}

function cleanText(v, max) {
  return String(v || "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function details(b) {
  const name = kiosk.cleanName(b.name);
  const digits = String(b.phone || "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 11) throw new kiosk.UserError("Please enter a 10-digit phone number.");
  const email = cleanText(b.email, 80);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new kiosk.UserError("Please enter your email.");
  const people = Math.floor(Number(b.people));
  if (!(people >= 1 && people <= 5000)) throw new kiosk.UserError("Please enter how many people you're feeding.");
  const delivery = b.method === "delivery";
  const address = cleanText(b.address, 160);
  if (delivery && address.length < 8) throw new kiosk.UserError("Please enter the full delivery address.");
  const slot = slotsFor(String(b.date || "")).find((s) => s.at === b.at);
  if (!slot) throw new kiosk.UserError(`Please pick a date and time at least ${LEAD_HOURS} hours from now.`);
  return {
    name, phone: `+1${digits.slice(-10)}`, email, people, delivery, address, slot,
    company: cleanText(b.company, 60), notes: cleanText(b.notes, 400),
  };
}

function buildOrder(locId, d, lineItems, fee) {
  const order = kiosk.orderDraft(locId, d.name, lineItems);
  order.source = { name: SOURCE };
  if (d.delivery && fee > 0) {
    order.line_items.push({ name: "Delivery fee", quantity: "1", base_price_money: { amount: fee, currency: "USD" } });
  }
  const note = [
    `CATERING · ${d.people} people`,
    d.delivery ? `DELIVER to ${d.address}` : "Pickup",
    d.company,
    d.notes,
  ].filter(Boolean).join(" · ").slice(0, 500);
  order.fulfillments[0].pickup_details = {
    recipient: { display_name: d.name, phone_number: d.phone, email_address: d.email },
    schedule_type: "SCHEDULED",
    pickup_at: d.slot.at,
    note,
  };
  order.metadata = { catering: "1", people: String(d.people), method: d.delivery ? "delivery" : "pickup" };
  return order;
}

// Food subtotal (before tax) of a cart, from Square.
async function foodSubtotal(locId, lineItems) {
  const data = await square("POST", "/orders/calculate", { order: { location_id: locId, line_items: lineItems, pricing_options: { auto_apply_taxes: true } } });
  const o = data.order, c = (x) => (x && x.amount) || 0;
  return { sub: c(o.total_money) - c(o.total_tax_money), o };
}

async function quote(b) {
  const { loc, menu: m } = await cateringMenu();
  const delivery = b.method === "delivery";
  const lineItems = kiosk.buildLineItems(m, b.cart, MAX_QTY);
  const { sub, o: food } = await foodSubtotal(loc.id, lineItems);
  const cents = (x) => (x && x.amount) || 0;
  let d = null;
  if (delivery && cleanText(b.address, 160).length >= 8) d = await deliveryFor(b.address, sub);
  if (d && d.far) throw new kiosk.UserError(FAR);
  const fee = d ? d.fee : 0;
  let o = food;
  if (fee > 0) o = (await square("POST", "/orders/calculate", { order: { location_id: loc.id, line_items: [...lineItems, { name: "Delivery fee", quantity: "1", base_price_money: { amount: fee, currency: "USD" } }], pricing_options: { auto_apply_taxes: true } } })).order;
  return {
    subtotal: sub,
    delivery: fee,
    deliveryMiles: d ? d.miles : null,
    deliveryFree: !!(d && d.free),
    needAddress: delivery && !d,
    deliveryText: FEE_TEXT,
    tax: cents(o.total_tax_money),
    total: cents(o.total_money),
  };
}

async function checkout(b) {
  if (typeof b.key !== "string" || !/^[A-Za-z0-9-]{8,40}$/.test(b.key)) throw new kiosk.UserError("Please try again.");
  const d = details(b);
  const { loc, menu: m } = await cateringMenu();
  const lineItems = kiosk.buildLineItems(m, b.cart, MAX_QTY);
  let fee = 0;
  if (d.delivery) {
    const { sub } = await foodSubtotal(loc.id, lineItems);
    const df = await deliveryFor(d.address, sub);
    if (df.far) throw new kiosk.UserError(FAR);
    fee = df.fee;
  }
  const order = buildOrder(loc.id, d, lineItems, fee);
  const extra = await loyalty.forCheckout({ phone: d.phone, join: b.rewards && b.rewards.join, source: "catering" }, m, b.cart);
  if (extra.metadata) order.metadata = { ...order.metadata, ...extra.metadata };
  const data = await square("POST", "/online-checkout/payment-links", {
    idempotency_key: `${b.key}-c`,
    order,
    checkout_options: {
      allow_tipping: true,
      redirect_url: `${SITE}?paid=1`,
      accepted_payment_methods: { apple_pay: true, google_pay: true, cash_app_pay: true },
    },
    pre_populated_data: { buyer_phone_number: d.phone }, // email is on the pickup details (Square rejects buyer_email with a pickup)
    payment_note: `BBL Catering - ${d.name}`,
  });
  return { url: data.payment_link.url, orderId: data.payment_link.order_id };
}

function isCatering(order) {
  return !!order && ((order.source && order.source.name === SOURCE) || (order.metadata && order.metadata.catering === "1"));
}

async function status(orderId, quoteId) {
  // A team quote paid on Square comes back with ?quote=<id>: find the order it made.
  if (!orderId && /^[A-Za-z0-9]{10,40}$/.test(String(quoteId || ""))) {
    const { getFirestore } = require("firebase-admin/firestore");
    const q = await getFirestore().collection("quotes").doc(String(quoteId)).get();
    if (q.exists) orderId = q.data().orderId;
  }
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(orderId))) throw new kiosk.UserError("Unknown order.");
  const o = (await square("GET", `/orders/${encodeURIComponent(orderId)}`)).order || {};
  if (!isCatering(o)) throw new kiosk.UserError("Unknown order.");
  const d = ((o.fulfillments || [])[0] || {}).pickup_details || {};
  const ts = Date.parse(d.pickup_at);
  return {
    paid: o.state === "COMPLETED" || (o.tenders || []).length > 0,
    orderNumber: String(o.id || "").slice(-4).toUpperCase(),
    when: ts ? `${online.dayLabel(ts, TZ)} at ${online.label(ts, TZ)}` : "",
    method: (o.metadata && o.metadata.method) || "pickup",
    people: (o.metadata && o.metadata.people) || "",
    name: (d.recipient && d.recipient.display_name) || "",
  };
}

// Paid catering order -> Event in the team app (id "cat_<orderId>", created once, kept updated).
async function syncEvent(db, order) {
  if (!isCatering(order) || !((order.tenders || []).length || order.state === "COMPLETED")) return;
  const d = ((order.fulfillments || [])[0] || {}).pickup_details || {};
  const ts = Date.parse(d.pickup_at);
  if (!ts) return;
  const local = new Date(ts).toLocaleString("en-CA", { timeZone: TZ, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const [date, time] = local.split(", ");
  const meta = order.metadata || {};
  const name = (d.recipient && d.recipient.display_name) || "Catering";
  const items = (order.line_items || []).filter((li) => li.name !== "Delivery fee")
    .map((li) => `${li.quantity}× ${li.name}${li.variation_name && li.variation_name !== "Regular" ? " (" + li.variation_name + ")" : ""}${(li.modifiers || []).length ? " – " + li.modifiers.map((m) => m.name).join(", ") : ""}`);
  const contact = [d.recipient && d.recipient.phone_number, d.recipient && d.recipient.email_address].filter(Boolean).join(" · ");
  const ref = db.collection("events").doc(`cat_${order.id}`);
  const cur = await ref.get();
  const data = {
    title: `Catering: ${name}${meta.people ? ` (${meta.people} ppl)` : ""}`,
    date,
    time: time.slice(0, 5),
    location: meta.method === "delivery" ? (String(d.note || "").match(/DELIVER to ([^·]+)/) || [])[1]?.trim() || "Delivery" : "Pickup",
    notes: [`Order #${order.id.slice(-4).toUpperCase()} · paid $${((order.total_money || {}).amount || 0) / 100}`, contact, items.join("\n"), d.note].filter(Boolean).join("\n"),
    catering: true,
    squareOrderId: order.id,
    contactName: name,
    contactPhone: (d.recipient && d.recipient.phone_number) || "",
    contactEmail: ((d.recipient && d.recipient.email_address) || "").toLowerCase(),
    company: (String(d.note || "").split(" · ").find((x, i) => i >= 2 && !/^DELIVER|^Pickup|people$/i.test(x)) || ""),
    total: ((order.total_money || {}).amount || 0) / 100,
    people: Number(meta.people) || 0,
    lineItems: (order.line_items || []).filter((li) => li.name !== "Delivery fee").map((li) => ({ name: li.name || "", size: li.variation_name && li.variation_name !== "Regular" ? li.variation_name : "", qty: Number(li.quantity) || 0 })),
    active: order.state !== "CANCELED",
  };
  if (meta.quoteId && data.active) await db.collection("quotes").doc(String(meta.quoteId).slice(0, 40)).update({ status: "paid", paidAt: Date.now() }).catch(() => {});
  if (cur.exists) {
    // After the event exists, staff may have fixed its title, notes, place, items or time.
    // Square only updates payment and status, so those edits stay. It can cancel an event, never bring a removed one back.
    await ref.update({ total: data.total, ...(data.active ? {} : { active: false }), squareOrderId: data.squareOrderId, ...(order.state === "COMPLETED" && !cur.data().completedAt ? { completedAt: Date.now() } : {}) });
  } else {
    await ref.set({ ...data, popup: false, by: "Website", at: new Date() });
    if (data.active) await require("./push").notify("catering", "🧺 New catering order", `${name} · $${data.total} · ${date} ${time.slice(0, 5)}`, "/app.html");
  }
}

// ---------- Team quote builder ----------
// A manager builds a custom catering quote in the team app; the customer gets a Square
// payment link. Once paid, it flows in like any catering order (calendar, KDS, credit).
async function teamMenu() {
  const { menu: m } = await cateringMenu();
  // Simple picks only: items whose choices are all optional.
  return { items: m.items.filter((i) => i.modifierLists.every((l) => !l.min)).map((i) => ({ id: i.id, name: i.name, variations: i.variations.filter((v) => !v.soldOut).map((v) => ({ id: v.id, name: v.name, price: v.price })) })).filter((i) => i.variations.length), deliveryFee: DELIVERY_FEE, deliveryText: FEE_TEXT };
}
async function teamQuote(b, who) {
  const name = kiosk.cleanName(b.name);
  const digits = String(b.phone || "").replace(/\D/g, "");
  const email = cleanText(b.email, 80).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new kiosk.UserError("Add the customer's email.");
  if (digits && (digits.length < 10 || digits.length > 11)) throw new kiosk.UserError("Check the phone number (10 digits).");
  const people = Math.max(1, Math.min(5000, Math.floor(Number(b.people)) || 0));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date || "")) || !/^\d{2}:\d{2}$/.test(String(b.time || ""))) throw new kiosk.UserError("Pick the event date and time.");
  const [y, mo, d] = b.date.split("-").map(Number), [h, mi] = b.time.split(":").map(Number);
  const ts = online.zoned(y, mo, d, h, mi, TZ);
  if (ts < Date.now()) throw new kiosk.UserError("The event time has already passed.");
  const delivery = b.method === "delivery";
  const address = cleanText(b.address, 160);
  if (delivery && address.length < 8) throw new kiosk.UserError("Add the delivery address.");
  const { loc, menu: m } = await cateringMenu();
  const lines = [];
  for (const l of Array.isArray(b.items) ? b.items.slice(0, 40) : []) {
    const qty = Math.floor(Number(l.qty));
    if (!(qty >= 1 && qty <= MAX_QTY)) continue;
    if (l.variationId) {
      const item = m.items.find((i) => i.variations.some((v) => v.id === l.variationId));
      if (!item) throw new kiosk.UserError("A menu item is no longer available. Refresh and try again.");
      lines.push({ quantity: String(qty), catalog_object_id: l.variationId });
    } else {
      const price = Math.round(Number(l.price) * 100);
      const nm = cleanText(l.name, 80);
      if (!nm || !(price >= 0 && price <= 1000000)) throw new kiosk.UserError("Each custom item needs a name and price.");
      lines.push({ name: nm, quantity: String(qty), base_price_money: { amount: price, currency: "USD" } });
    }
  }
  if (!lines.length) throw new kiosk.UserError("Add at least one item.");
  const fee = delivery ? Math.max(0, Math.round(Number(b.deliveryFee ?? DELIVERY_FEE / 100) * 100)) : 0;
  const det = { name, phone: digits ? `+1${digits.slice(-10)}` : "", email, people, delivery, address, slot: { at: new Date(ts).toISOString() }, company: cleanText(b.company, 60), notes: cleanText(b.notes, 400) };
  const order = buildOrder(loc.id, det, lines);
  order.line_items = order.line_items.filter((li) => li.name !== "Delivery fee");
  if (fee) order.line_items.push({ name: "Delivery fee", quantity: "1", base_price_money: { amount: fee, currency: "USD" } });
  const off = Math.round(Number(b.discount || 0) * 100);
  if (off > 0) order.discounts = [{ name: cleanText(b.discountName, 40) || "Discount", amount_money: { amount: off, currency: "USD" }, scope: "ORDER" }];
  if (!det.phone) delete order.fulfillments[0].pickup_details.recipient.phone_number;
  const { getFirestore, FieldValue } = require("firebase-admin/firestore");
  const qref = getFirestore().collection("quotes").doc();
  order.metadata = { ...order.metadata, quoteId: qref.id };
  const calc = (await square("POST", "/orders/calculate", { order: { location_id: loc.id, line_items: order.line_items, discounts: order.discounts, pricing_options: { auto_apply_taxes: true } } })).order;
  const data = await square("POST", "/online-checkout/payment-links", {
    idempotency_key: `q-${qref.id}`,
    order,
    checkout_options: { allow_tipping: true, redirect_url: `${SITE}?paid=1&quote=${qref.id}`, accepted_payment_methods: { apple_pay: true, google_pay: true, cash_app_pay: true } },
    ...(det.phone ? { pre_populated_data: { buyer_phone_number: det.phone } } : {}),
    payment_note: `BBL Catering quote - ${name}`,
  });
  const total = (calc.total_money || {}).amount || 0;
  const token = require("crypto").randomBytes(18).toString("hex");
  const info = (vid) => { for (const i of m.items) { const v = i.variations.find((x) => x.id === vid); if (v) return { item: i, v }; } return null; };
  const items = (calc.line_items || []).filter((li) => li.name !== "Delivery fee").map((li, ix) => {
    const src = order.line_items.filter((x) => x.name !== "Delivery fee")[ix] || {};
    const f = src.catalog_object_id ? info(src.catalog_object_id) : null;
    return { variationId: src.catalog_object_id || "", name: (f && f.item.name) || li.name || src.name || "Item", size: f && f.v.name && f.v.name !== "Regular" ? f.v.name : "",
      qty: Number(li.quantity) || 0, unit: (li.base_price_money || {}).amount || 0, total: (li.gross_sales_money || li.total_money || {}).amount || 0,
      desc: cleanText(f && f.item.description, 240), image: (f && f.item.image) || "", price: src.catalog_object_id ? null : ((src.base_price_money || {}).amount || 0) / 100 };
  });
  const money = (k) => ((calc[k] || {}).amount || 0);
  const q = { name, email, phone: det.phone, company: det.company, people, date: b.date, time: b.time, method: delivery ? "delivery" : "pickup", address, total, url: data.payment_link.url, linkId: data.payment_link.id || "", orderId: data.payment_link.order_id, status: "sent", by: who.name || "", at: FieldValue.serverTimestamp(), atMs: Date.now(),
    lines: order.line_items.map((li) => ({ name: li.name || (m.items.find((i) => i.variations.some((v) => v.id === li.catalog_object_id)) || {}).name || "Item", qty: Number(li.quantity) })),
    items, token, intro: cleanText(b.intro, 600), deliveryFee: fee, discount: off > 0 ? off : 0, tax: money("total_tax_money"), subtotal: items.reduce((a, x) => a + x.total, 0),
    status: "sent", replaces: cleanText(b.replaces, 40) };
  await qref.set(q);
  let emailed = false;
  if (b.sendEmail !== false) {
    const mail = require("./mail");
    const when = `${online.dayLabel(ts, TZ)} at ${online.label(ts, TZ)}`;
    const view = `https://{{brand.site}}/menu-proposal.html?q=${qref.id}&t=${token}`;
    q.view = view;
    const row = (l) => `<tr><td style="padding:8px 0;border-top:1px solid #E4DCCB"><b>${l.qty}× ${mail.esc(l.name)}</b>${l.size ? ` <span style="color:#7A7064">(${mail.esc(l.size)})</span>` : ""}${l.desc ? `<br><span style="font-size:13px;color:#7A7064">${mail.esc(l.desc)}</span>` : ""}</td><td align="right" style="padding:8px 0;border-top:1px solid #E4DCCB;white-space:nowrap">$${(l.total / 100).toFixed(2)}</td></tr>`;
    const replyAddr = await require("./quotereplies").replyAddress(qref.id, token).catch(() => "");
    await mail.send({ email, name }, `Your {{brand.name}} catering menu · ${online.dayLabel(ts, TZ)}`,
      mail.layout("your catering menu", `<p>Hi ${mail.esc(name.split(" ")[0])},</p>${q.intro ? `<p>${mail.esc(q.intro)}</p>` : ""}
      <p style="margin:0 0 4px"><b>${mail.esc(when)}</b>${people ? ` · ${people} people` : ""}<br>${delivery ? "Delivered to " + mail.esc(address) : "Pickup at {{brand.street}}"}</p>
      <table width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;margin-top:10px">${items.map(row).join("")}
      ${fee ? `<tr><td style="padding:6px 0;border-top:1px solid #E4DCCB">Delivery</td><td align="right" style="border-top:1px solid #E4DCCB">$${(fee / 100).toFixed(2)}</td></tr>` : ""}
      ${q.discount ? `<tr><td style="padding:6px 0">Discount</td><td align="right">−$${(q.discount / 100).toFixed(2)}</td></tr>` : ""}
      <tr><td style="padding:6px 0">Tax</td><td align="right">$${(q.tax / 100).toFixed(2)}</td></tr>
      <tr><td style="padding:10px 0 0;font-size:20px;border-top:2px solid #1F1A14"><b>Total</b></td><td align="right" style="padding:10px 0 0;font-size:20px;border-top:2px solid #1F1A14"><b>$${(total / 100).toFixed(2)}</b></td></tr></table>
      ${mail.button(view, "View menu & approve")}
      <p style="font-size:13px;color:#7A7064">Approve the menu, then pay with the secure link (or choose pay by check on the menu) to lock in your date. Want changes? Use "Request changes" on the menu or reply to this email. Questions? Call {{brand.phone}}.</p>`), "internal", replyAddr ? { replyTo: { email: replyAddr, name: "{{brand.name}}" } } : {}).then(() => { emailed = true; }).catch((e) => { q.emailError = e.message; });
    await qref.update({ emailed, view: q.view || "", ...(q.emailError ? { emailError: q.emailError } : {}) });
  }
  if (q.replaces) await deleteQuote(q.replaces, who).catch(() => {});
  return { id: qref.id, url: q.url, view: q.view || `https://{{brand.site}}/menu-proposal.html?q=${qref.id}&t=${token}`, total, emailed, emailError: q.emailError || "" };
}

// Delete (archive) a quote: turns off its Square pay link if unpaid; the record stays so the
// customer's contact info remains in Catering Customers.
async function deleteQuote(id, who) {
  const { getFirestore } = require("firebase-admin/firestore");
  const ref = getFirestore().collection("quotes").doc(String(id || "").slice(0, 40));
  const s = await ref.get();
  if (!s.exists) throw new kiosk.UserError("That quote is already gone.");
  const q = s.data();
  if (q.status !== "paid" && q.linkId) await square("DELETE", `/online-checkout/payment-links/${encodeURIComponent(q.linkId)}`).catch(() => {});
  await ref.update({ archived: true, archivedBy: who.name || "", archivedAt: Date.now() });
  return { ok: true };
}

// ---------- Quote from a customer's email ----------
// A manager pastes the customer's email (or a screenshot); AI fills in the event details and a
// suggested order from the catering menu. Nothing is sent: the manager edits and approves it.
async function draftFromEmail(b) {
  const text = String(b.text || "").replace(/[\u0000-\u0008]/g, "").slice(0, 15000).trim();
  const files = Array.isArray(b.files) ? b.files.slice(0, 4) : [];
  if (text.length < 15 && !files.length) throw new kiosk.UserError("Paste the customer's email (or add a screenshot) first.");
  const { menu: m } = await cateringMenu();
  const picks = m.items.filter((i) => i.modifierLists.every((l) => !l.min));
  const list = picks.flatMap((i) => i.variations.filter((v) => !v.soldOut).map((v) => ({ variationId: v.id, item: i.name, size: v.name, price: (v.price || 0) / 100, description: cleanText(i.description, 300) })));
  const today = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
  const S = (d) => ({ type: "STRING", description: d }), N = (d) => ({ type: "NUMBER", description: d });
  const schema = { type: "OBJECT", properties: {
    name: S("Customer's full name"), email: S("Customer's email address"), phone: S("Phone, digits only, or empty"), company: S("Company or organization, or empty"),
    date: S("Event date YYYY-MM-DD, or empty if not given"), time: S("Food ready time HH:MM 24-hour, or empty"), people: N("Headcount, 0 if not given"),
    method: { type: "STRING", enum: ["pickup", "delivery"] }, address: S("Delivery address, or empty"),
    notes: S("Kitchen notes: allergies, dietary needs, setup, utensils, timing. Empty if none."),
    lines: { type: "ARRAY", items: { type: "OBJECT", properties: { variationId: S("Exactly one variationId from the menu list"), qty: N("Quantity"), why: S("Short reason") }, required: ["variationId", "qty"] } },
    custom: { type: "ARRAY", items: { type: "OBJECT", properties: { name: S("Item the customer asked for that is not on the menu"), qty: N("Quantity"), why: S("Short reason") }, required: ["name", "qty"] } },
    summary: S("One or two sentences: what they asked for"),
    questions: { type: "ARRAY", items: S("Something missing or unclear to confirm with the customer") },
    intro: S("A warm 1-2 sentence note to the customer for the top of their menu, in a friendly local-business voice, mentioning their event. No prices. Don't invent facts."),
  }, required: ["name", "method", "lines", "summary", "questions", "intro"] };
  const prompt = `You help {{brand.name}}, a biscuit restaurant in Tampa, turn a customer's catering request email into a draft quote. Today is ${today} (America/New_York).
Use ONLY items from this catering menu, by variationId. Pick sizes and quantities that fit the headcount using the item names, sizes and descriptions (e.g. a tray that serves 10 for 10 people). Catering is sold by the dozen: plan 1 dozen per 8–12 people, rounding up, and default to The BBL Dozen (the mixed dozen) unless they ask for specific biscuits. If they asked for specific items, include those. If they asked for something not on the menu, put it in "custom" (no price) and add a question about it.
If the year is not given, use the next upcoming date. If a detail is missing, leave it empty and add a question. Delivery only if they ask for it or give an address.
MENU (JSON): ${JSON.stringify(list)}
${text ? `CUSTOMER EMAIL:\n"""\n${text}\n"""` : "The customer's email is in the attached image(s)."}`;
  const docreader = require("./docreader");
  let r;
  try { r = await docreader.read(files, prompt, schema, { textOnly: true }); }
  catch (e) { if (e instanceof docreader.ReadError) throw new kiosk.UserError(e.message); throw e; }
  const ok = new Set(list.map((x) => x.variationId));
  const lines = (r.lines || []).filter((l) => ok.has(l.variationId)).map((l) => ({ variationId: l.variationId, qty: Math.max(1, Math.min(MAX_QTY, Math.round(Number(l.qty) || 1))), why: cleanText(l.why, 120) }));
  const custom = (r.custom || []).map((c) => ({ name: cleanText(c.name, 80), qty: Math.max(1, Math.min(MAX_QTY, Math.round(Number(c.qty) || 1))), why: cleanText(c.why, 120) })).filter((c) => c.name);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(r.date || "") ? r.date : "", time = /^\d{2}:\d{2}$/.test(r.time || "") ? r.time : "";
  return { name: cleanText(r.name, 60), email: cleanText(r.email, 80).toLowerCase(), phone: String(r.phone || "").replace(/\D/g, "").slice(-10), company: cleanText(r.company, 60),
    date, time, people: Math.max(0, Math.round(Number(r.people) || 0)), method: r.method === "delivery" ? "delivery" : "pickup", address: cleanText(r.address, 160), notes: cleanText(r.notes, 400),
    lines, custom, summary: cleanText(r.summary, 400), questions: (r.questions || []).map((x) => cleanText(x, 200)).filter(Boolean).slice(0, 8), intro: cleanText(r.intro, 600) };
}

// ---------- The customer's branded menu (public, by link with a secret token) ----------
async function proposalRef(id, t) {
  const { getFirestore } = require("firebase-admin/firestore");
  const ref = getFirestore().collection("quotes").doc(String(id || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 40) || "x");
  const s = await ref.get();
  const q = s.exists ? s.data() : null;
  const a = Buffer.from(String((q && q.token) || "")), c = Buffer.from(String(t || ""));
  if (!q || !q.token || a.length !== c.length || !require("crypto").timingSafeEqual(a, c)) throw new kiosk.UserError("This menu link isn't valid. Ask us for a new one.");
  return { ref, q };
}
async function proposal(b) {
  const { ref, q } = await proposalRef(b.id, b.t);
  if (!q.viewedAt && !b.preview) await ref.update({ viewedAt: Date.now() }).catch(() => {});
  const [y, mo, d] = String(q.date).split("-").map(Number), [h, mi] = String(q.time).split(":").map(Number);
  const ts = online.zoned(y, mo, d, h, mi, TZ);
  return { name: q.name, company: q.company || "", people: q.people, when: `${online.dayLabel(ts, TZ)} at ${online.label(ts, TZ)}`, method: q.method, address: q.method === "delivery" ? q.address : "",
    intro: q.intro || "", items: (q.items || q.lines || []).map((l) => ({ name: l.name, size: l.size || "", qty: l.qty, total: l.total ?? null, desc: l.desc || "", image: l.image || "" })),
    deliveryFee: q.deliveryFee || 0, discount: q.discount || 0, tax: q.tax || 0, total: q.total, status: q.archived ? "closed" : q.status === "paid" ? "paid" : q.approvedAt ? "approved" : "open",
    payBy: q.paidBy || q.payBy || "", changes: (q.changes || []).slice(-3).map((c) => ({ at: c.at, text: c.text })) };
}
// The customer chooses to pay by check: the menu is approved and the team is told. The date is
// locked in once the team marks the check received (team app → Catering Quotes → Mark paid by check).
async function proposalCheck(b) {
  const { ref, q } = await proposalRef(b.id, b.t);
  if (q.archived) throw new kiosk.UserError("This menu was replaced or closed. Check your email for the newest one.");
  if (q.status === "paid") return { paid: true };
  if (q.payBy !== "check") {
    await ref.update({ payBy: "check", payByAt: Date.now(), ...(q.approvedAt ? {} : { approvedAt: Date.now() }) });
    await require("./push").notify("catering", "✉️ Catering: paying by check", `${q.name} · $${(q.total / 100).toFixed(2)} · ${q.date}. Mark it paid when the check arrives.`, "/app.html?go=boquote").catch(() => {});
  }
  return { ok: true };
}
async function proposalApprove(b) {
  const { ref, q } = await proposalRef(b.id, b.t);
  if (q.archived) throw new kiosk.UserError("This menu was replaced or closed. Check your email for the newest one.");
  if (q.status === "paid") return { paid: true };
  if (!q.approvedAt) {
    await ref.update({ approvedAt: Date.now() });
    await require("./push").notify("catering", "✅ Catering menu approved", `${q.name} · $${(q.total / 100).toFixed(2)} · ${q.date}. Waiting on payment.`, "/app.html?go=boquote").catch(() => {});
  }
  return { url: q.url };
}
async function proposalChanges(b) {
  const { ref, q } = await proposalRef(b.id, b.t);
  const text = cleanText(b.text, 800);
  if (text.length < 3) throw new kiosk.UserError("Tell us what you'd like to change.");
  if ((q.changes || []).length >= 20) throw new kiosk.UserError("We've got your notes. We'll be in touch soon.");
  const { FieldValue } = require("firebase-admin/firestore");
  await ref.update({ changes: FieldValue.arrayUnion({ at: Date.now(), text }), changeAt: Date.now() });
  await require("./push").notify("catering", "✏️ Menu change request", `${q.name}: ${text.slice(0, 120)}`, "/app.html?go=boquote").catch(() => {});
  return { ok: true };
}

module.exports = { cateringLocation, menu, quote, checkout, deliveryFor, status, syncEvent, isCatering, slotsFor, LEAD_HOURS, teamMenu, teamQuote, deleteQuote, draftFromEmail, proposal, proposalApprove, proposalChanges, proposalCheck };
