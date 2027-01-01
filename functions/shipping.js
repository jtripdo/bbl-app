// Shipping shop: biscuits, jam and hot sauce mailed to customers (ship.html), and the packing screen in the team app.
// Starts CLOSED. Owners open it in Back Office → Shipping. While it's closed, only the owner's private
// preview link can place an order, so a real card can be tested before launch.
const crypto = require("crypto");
const logger = require("firebase-functions/logger");
const { getFirestore } = require("firebase-admin/firestore");
const { square } = require("./square");
const mail = require("./mail");
const calc = require("./shipcalc");

const db = () => getFirestore();
const SITE = "https://{{brand.site}}";
const SOURCE = "BBL Shipping";
const SOLD = ["paid", "packed", "shipped"];
class ShipError extends Error {}
const clean = (v, n) => String(v || "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const emailOk = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e);
const setRef = () => db().collection("settings").doc("shipping");
const orders = () => db().collection("shipOrders");

async function load() { const s = await setRef().get(); return calc.settings(s.exists ? s.data() : {}); }
async function booked() {
  const s = await orders().where("status", "in", ["paid", "packed"]).get();
  const by = {};
  s.docs.forEach((d) => { const o = d.data(); by[o.shipDate] = (by[o.shipDate] || 0) + (o.dozens || 0); });
  return by;
}
const canBuy = (st, preview) => st.open || (!!st.previewKey && String(preview || "") === st.previewKey);

// ---------- customer ----------
async function view(b) {
  const st = await load();
  const open = canBuy(st, b.preview);
  return { open, jam: st.jam, items: calc.PRODUCTS.map((p) => ({ key: p.key, name: p.name, what: p.what, price: st.items[p.key].price, on: st.items[p.key].on })), rates: st.rates, dates: open ? calc.shipDates(st, await booked()) : [] };
}
function priced(st, b, zip) { try { return calc.price(st, b.lines, zip); } catch (e) { throw new ShipError(e.message); } }
async function quote(b) { return priced(await load(), b, b.zip); }

async function order(b) {
  const st = await load();
  if (!canBuy(st, b.preview)) throw new ShipError("Shipping isn't open yet. Check back soon.");
  if (typeof b.key !== "string" || !/^[A-Za-z0-9-]{8,40}$/.test(b.key)) throw new ShipError("Please try again.");
  const a = b.to || {};
  const to = { name: clean(a.name, 60), street: clean(a.street, 100), apt: clean(a.apt, 40), city: clean(a.city, 50), state: clean(a.state, 2).toUpperCase(), zip: clean(a.zip, 5) };
  const buyer = { email: clean(b.email, 120).toLowerCase(), phone: String(b.phone || "").replace(/\D/g, "").slice(-10) };
  if (!to.name || to.street.length < 4 || !to.city || !/^[A-Z]{2}$/.test(to.state)) throw new ShipError("Please fill in the full shipping address.");
  if (calc.isPoBox(to.street) || calc.isPoBox(to.apt)) throw new ShipError("We can't ship cold boxes to a PO Box. Please use a street address.");
  if (!emailOk(buyer.email)) throw new ShipError("Please add a valid email so we can send tracking.");
  if (buyer.phone.length !== 10) throw new ShipError("Please add a phone number in case the carrier needs it.");
  const p = priced(st, b, to.zip);
  if (p.total == null) throw new ShipError("Enter a 5-digit ZIP code.");
  const slot = calc.shipDates(st, await booked()).find((d) => d.date === b.shipDate);
  if (!slot) throw new ShipError("That ship day just closed. Please pick another.");
  if (p.dozens > slot.left) throw new ShipError(`Only ${slot.left} dozen left for ${slot.label}. Pick a later day or fewer biscuits.`);
  const gift = clean(b.gift, 200);
  const loc = await require("./catering").cateringLocation();
  const ref = orders().doc();
  const usd = (amount) => ({ amount, currency: "USD" });
  const line_items = p.lines.map((l) => ({ name: l.name, quantity: String(l.qty), base_price_money: usd(l.each), note: "Shipped" }));
  line_items.push({ name: "Shipping", quantity: "1", base_price_money: usd(p.shipping) });
  const data = await square("POST", "/online-checkout/payment-links", {
    idempotency_key: `ship-${b.key}`,
    order: {
      location_id: loc.id, source: { name: SOURCE }, line_items,
      fulfillments: [{ type: "SHIPMENT", state: "PROPOSED", shipment_details: {
        recipient: { display_name: to.name, email_address: buyer.email, phone_number: "+1" + buyer.phone,
          address: { address_line_1: to.street, ...(to.apt ? { address_line_2: to.apt } : {}), locality: to.city, administrative_district_level_1: to.state, postal_code: to.zip, country: "US" } },
        shipping_note: `Ships ${slot.label}` } }],
      metadata: { shipping: "1", shipOrderId: ref.id },
    },
    checkout_options: { allow_tipping: false, ask_for_shipping_address: false, redirect_url: `${SITE}/ship.html?paid=1`, accepted_payment_methods: { apple_pay: true, google_pay: true, cash_app_pay: true } },
    pre_populated_data: { buyer_email: buyer.email },
    payment_note: "BBL Shipping",
  });
  await ref.set({
    status: "unpaid", atMs: Date.now(), shipDate: slot.date, to, ...buyer, gift, lines: p.lines, dozens: p.dozens, jars: p.jars, parcels: p.parcels,
    zone: p.zone, subtotal: p.subtotal, shipping: p.shipping, total: p.total, jam: st.jam, test: !st.open,
    orderId: data.payment_link.order_id, linkId: data.payment_link.id,
  });
  return { url: data.payment_link.url };
}

// ---------- Square webhook ----------
const first = (o) => mail.esc((o.to.name || "there").split(" ")[0]);
async function onOrder(sq) {
  const meta = (sq && sq.metadata) || {};
  if (meta.shipping !== "1" || !meta.shipOrderId) return;
  const ref = orders().doc(String(meta.shipOrderId).slice(0, 40));
  if (sq.state === "CANCELED") { const s = await ref.get(); if (s.exists && s.data().status !== "shipped") await ref.update({ status: "canceled" }); return; }
  if (!((sq.tenders || []).length || sq.state === "COMPLETED")) return;
  // Square sends several notices at once: only the one that flips unpaid → paid sends the email and alert.
  const o = await db().runTransaction(async (t) => {
    const s = await t.get(ref);
    if (!s.exists || s.data().status !== "unpaid") return null;
    t.update(ref, { status: "paid", paidAt: Date.now() });
    return s.data();
  });
  if (!o) return;
  const list = o.lines.map((l) => `${l.qty} × ${l.name}`).join(", ");
  await require("./push").notify("catering", "📦 New shipping order", `${list} · ${o.to.city}, ${o.to.state} · ships ${calc.label(o.shipDate)}`, "/app.html?go=boship").catch(() => {});
  await mail.send({ email: o.email, name: o.to.name }, "Your biscuits are on the schedule",
    mail.layout("we got your order", `<p>Your box ships <b>${mail.esc(calc.label(o.shipDate, { weekday: "long", month: "long" }))}</b> to ${mail.esc(o.to.name)} in ${mail.esc(o.to.city)}, ${mail.esc(o.to.state)}.</p>
    <p>${o.lines.map((l) => `${l.qty} × ${mail.esc(l.name)}`).join("<br>")}</p>
    <p>We'll email tracking the day it leaves. Wrong address? Reply before Sunday at 8 PM Eastern and we'll fix it.</p>`)).catch((e) => logger.warn("Shipping confirmation not sent", { err: e.message }));
}

// ---------- team app (managers) ----------
async function admin(b, who) {
  const owner = who.role === "owner";
  if (b.op === "list") {
    const st = await load();
    const s = await orders().where("status", "in", SOLD).get();
    const all = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((x, y) => x.shipDate.localeCompare(y.shipDate) || x.atMs - y.atMs);
    return { orders: all.filter((o) => o.status !== "shipped").concat(all.filter((o) => o.status === "shipped").slice(-20).reverse()), settings: { ...st, previewKey: undefined }, owner,
      preview: owner && st.previewKey ? `${SITE}/ship.html?preview=${st.previewKey}` : "" };
  }
  if (b.op === "packed" || b.op === "unpack" || b.op === "shipped") {
    const ref = orders().doc(clean(b.id, 40)), s = await ref.get();
    if (!s.exists) throw new ShipError("That order is gone.");
    const o = s.data(), by = who.name || "";
    if (b.op === "unpack") { if (o.status !== "packed") throw new ShipError("Only a packed order can go back."); await ref.update({ status: "paid" }); return { ok: true }; }
    if (b.op === "packed") { if (o.status !== "paid") throw new ShipError("This order was already handled."); await ref.update({ status: "packed", packedAt: Date.now(), packedBy: by }); return { ok: true }; }
    if (o.status !== "packed") throw new ShipError("Mark it packed first.");
    const tracking = (Array.isArray(b.tracking) ? b.tracking : []).map((t) => String(t).replace(/\s/g, "").toUpperCase()).filter(Boolean);
    if (tracking.length !== o.parcels || tracking.some((t) => !/^[A-Z0-9]{10,34}$/.test(t))) throw new ShipError(`Add ${o.parcels === 1 ? "the tracking number" : `all ${o.parcels} tracking numbers`} from the label.`);
    await ref.update({ status: "shipped", shippedAt: Date.now(), shippedBy: by, tracking });
    try {
      await mail.send({ email: o.email, name: o.to.name }, "Your biscuits just left Tampa",
        mail.layout("they're on the way", `<p>${o.parcels > 1 ? `${o.parcels} boxes are` : "Your box is"} headed to ${mail.esc(o.to.name)} in ${mail.esc(o.to.city)}, ${mail.esc(o.to.state)}.</p>
        ${tracking.map((t, i) => mail.button(calc.trackUrl(t), tracking.length > 1 ? `Track box ${i + 1}` : "Track the box")).join("")}
        <p style="margin-top:16px"><b>When it lands:</b> open it that day and put the biscuits in the freezer, or the fridge if you'll eat them within 2 days. Cool to the touch is fine.</p>
        <p>Something not right? Reply with a photo within 24 hours and we'll take care of it.</p>`));
    } catch (e) { logger.warn("Tracking email not sent", { err: e.message }); return { ok: true, note: "Saved, but the tracking email didn't send. Text the customer the tracking number." }; }
    return { ok: true };
  }
  if (b.op === "settings") {
    if (!owner) throw new ShipError("Only owners can change the shop.");
    const cur = await load(), n = b.settings || {}, items = {};
    const amt = (v, name) => { const x = Math.round(Number(v)); if (!(x >= 0 && x <= 50000)) throw new ShipError(`Check the price for ${name}.`); return x; };
    for (const p of calc.PRODUCTS) { const i = (n.items || {})[p.key] || cur.items[p.key]; items[p.key] = { price: amt(i.price, p.name), on: !!i.on }; if (i.on && !items[p.key].price) throw new ShipError(`Set a price for ${p.name} first.`); }
    const cap = Math.floor(Number(n.weeklyCap));
    if (!(cap >= 0 && cap <= 2000)) throw new ShipError("Check the weekly limit.");
    const out = { open: !!n.open, weeklyCap: cap, jam: clean(n.jam, 60) || cur.jam, items, rates: { near: amt((n.rates || {}).near, "shipping"), far: amt((n.rates || {}).far, "shipping") },
      skip: (Array.isArray(n.skip) ? n.skip : []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 30), previewKey: cur.previewKey || crypto.randomBytes(12).toString("hex"), by: who.name || "", atMs: Date.now() };
    if (out.open && !Object.values(items).some((i) => i.on)) throw new ShipError("Turn on at least one item before opening the shop.");
    await setRef().set(out);
    return { ok: true };
  }
  throw new ShipError("Unknown request.");
}

module.exports = { ShipError, view, quote, order, onOrder, admin };
