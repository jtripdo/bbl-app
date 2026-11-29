// BBL gift cards: our own, not Square's gift card plan.
// - Buying: a normal Square sale (untaxed "BBL Gift Card" line), then we issue a code and email it.
// - Spending: online and kiosk checkouts apply the code; at the counter the team deducts it in the
//   team app and tenders it in Square as "Other Gift Card". Online/kiosk record it in Square as an
//   external OTHER_GIFT_CARD payment, so sales tax is still charged on the full order.
// - No expiration and no fees.
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { square } = require("./square");
const mail = require("./mail");

const db = () => getFirestore();
const SITE = "https://{{brand.domain}}";
const TZ = "{{brand.timezone}}";
const SELL_AT = process.env.GIFT_LOCATION || "{{brand.square.counterLocation}}";
const MIN = 500, MAX = 50000; // $5 to $500
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

class GiftError extends Error {}

const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n);
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const money = (c) => "$" + (c / 100).toFixed(c % 100 ? 2 : 0);
const cleanCode = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^GIFT/, "");
const fmtCode = (raw) => `GIFT-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
const newRaw = () => Array.from(crypto.randomBytes(8), (b) => ALPHA[b % ALPHA.length]).join("");
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });

function parseCode(code) {
  const raw = cleanCode(code);
  if (!/^[A-Z0-9]{8}$/.test(raw)) throw new GiftError("That gift card code doesn't look right. It looks like GIFT-XXXX-XXXX.");
  return fmtCode(raw);
}

async function card(code) {
  const c = parseCode(code);
  const s = await db().collection("giftcards").doc(c).get();
  if (!s.exists) throw new GiftError("We couldn't find that gift card. Check the code and try again.");
  const g = s.data();
  if (g.status === "void") throw new GiftError("This gift card is no longer active. Call us at {{brand.phone}}.");
  return { ref: s.ref, code: c, g };
}

// ---------- emails ----------
function cardHtml(g, code) {
  return `<table width="100%" cellpadding="0" cellspacing="0" style="background:#1F1A14;border-radius:16px;margin:8px 0 14px"><tr><td style="padding:22px 22px 20px">
  <div style="color:#F4B931;font-size:12px;letter-spacing:.2em">BBL GIFT CARD</div>
  <div style="color:#FBF8F2;font-size:44px;font-weight:800;margin:6px 0 2px">${money(g.initial)}</div>
  ${g.to && g.to.name ? `<div style="color:#E3D6B6;font-size:15px">for ${mail.esc(g.to.name)}${g.from && g.from.name ? ` · from ${mail.esc(g.from.name)}` : ""}</div>` : ""}
  <div style="background:#F4B931;color:#1F1A14;border-radius:10px;padding:10px 12px;margin-top:16px;font-size:22px;font-weight:800;letter-spacing:.08em;text-align:center">${code}</div>
  </td></tr></table>`;
}

async function sendCard(ref, code, g) {
  if (!g.to || !emailOk(g.to.email || "")) return false;
  const first = g.to.name ? g.to.name.split(" ")[0] : "there";
  const body = `<p>Hi ${mail.esc(first)}! ${g.from && g.from.name ? `<b>${mail.esc(g.from.name)}</b> sent you` : "You've got"} a Buttermilk Biscuit Lab gift card.</p>
    ${g.message ? `<p style="font-size:17px;font-style:italic;border-left:3px solid #F4B931;padding-left:12px">“${mail.esc(g.message)}”</p>` : ""}
    ${cardHtml(g, code)}
    <p><b>How to use it:</b> enter the code when you order online or at our kiosk, or show this email at the counter at Pasta Packs or any pop-up.</p>
    ${mail.button(`${SITE}/order.html`, "Order now")}
    <p style="font-size:13px;color:#7A7064">No expiration and no fees. Check your balance anytime at ${SITE.replace("https://", "")}/giftcards.html. #{{brand.tagline}}</p>`;
  await mail.send({ email: g.to.email, name: g.to.name || "" }, `${g.from && g.from.name ? g.from.name + " sent you" : "You've got"} a {{brand.name}} gift card`, mail.layout("a gift for you", body), "internal");
  await ref.update({ sentAt: Date.now() });
  return true;
}

async function sendReceipt(g, code) {
  if (!g.from || !emailOk(g.from.email || "")) return;
  const when = g.sendOn && g.sendOn > today() ? `on ${new Date(g.sendOn + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" })}` : "just now";
  const body = `<p>Thanks for the gift! Your ${money(g.initial)} gift card ${g.to && g.to.email ? `will be emailed to <b>${mail.esc(g.to.name || g.to.email)}</b> ${when}` : "is ready"}.</p>
    ${cardHtml(g, code)}
    <p style="font-size:13px;color:#7A7064">Keep this email: the code above is the gift card. No expiration and no fees.</p>`;
  await mail.send({ email: g.from.email, name: g.from.name || "" }, `Your {{brand.name}} gift card (${money(g.initial)})`, mail.layout("gift card sent", body), "internal").catch(() => {});
}

// ---------- issuing ----------
async function issue({ amount, to, from, message, sendOn, source, orderId, by }) {
  let code = fmtCode(newRaw());
  for (let i = 0; i < 4 && (await db().collection("giftcards").doc(code).get()).exists; i++) code = fmtCode(newRaw());
  const g = {
    code, initial: amount, balance: amount, status: "active", source, orderId: orderId || "",
    to: to || {}, from: from || {}, message: message || "", sendOn: sendOn || "", sentAt: 0,
    createdMs: Date.now(), at: FieldValue.serverTimestamp(),
    history: [{ at: Date.now(), amt: amount, kind: "issue", by: by || source, orderId: orderId || "" }],
  };
  const ref = db().collection("giftcards").doc(code);
  await ref.set(g);
  return { ref, code, g };
}

// Public: start a purchase. Returns Square's secure checkout page.
async function buy(b) {
  const amount = Math.round(Number(b.amount) * 100);
  if (!(amount >= MIN && amount <= MAX)) throw new GiftError(`Pick an amount from ${money(MIN)} to ${money(MAX)}.`);
  const from = { name: clean(b.fromName, 60), email: clean(b.fromEmail, 120).toLowerCase() };
  const to = { name: clean(b.toName, 60), email: clean(b.toEmail, 120).toLowerCase() };
  if (!from.name) throw new GiftError("Please add your name.");
  if (!emailOk(from.email)) throw new GiftError("Please add your email for the receipt.");
  if (to.email && !emailOk(to.email)) throw new GiftError("That recipient email doesn't look right.");
  if (!to.email) { to.email = from.email; if (!to.name) to.name = from.name; }
  let sendOn = String(b.sendOn || "");
  if (sendOn && (!/^\d{4}-\d{2}-\d{2}$/.test(sendOn) || sendOn < today())) sendOn = "";
  const message = clean(b.message, 240);
  const id = crypto.randomBytes(9).toString("base64url");
  const data = await square("POST", "/online-checkout/payment-links", {
    idempotency_key: `gift-${id}`,
    order: {
      location_id: SELL_AT,
      source: { name: "BBL Gift Cards" },
      metadata: { giftcard: id },
      line_items: [{ name: "BBL Gift Card", quantity: "1", base_price_money: { amount, currency: "USD" }, note: `For ${to.name || to.email}`.slice(0, 200) }],
    },
    checkout_options: { redirect_url: `${SITE}/giftcards.html?done=${id}`, accepted_payment_methods: { apple_pay: true, google_pay: true, cash_app_pay: true } },
    pre_populated_data: { buyer_email: from.email },
    payment_note: `BBL Gift Card ${money(amount)}`,
  });
  await db().collection("giftOrders").doc(id).set({ amount, to, from, message, sendOn, orderId: data.payment_link.order_id, status: "pending", atMs: Date.now() });
  return { url: data.payment_link.url };
}

// Square webhook: a gift card purchase was paid → issue and email it (once).
async function onOrder(order) {
  const id = order && order.metadata && order.metadata.giftcard;
  if (!id) return;
  const paid = order.state === "COMPLETED" || (order.tenders || []).length > 0;
  if (!paid || order.state === "CANCELED") return;
  const ref = db().collection("giftOrders").doc(String(id).replace(/[^A-Za-z0-9_-]/g, ""));
  const claimed = await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists || s.data().status !== "pending" || s.data().orderId !== order.id) return null;
    tx.update(ref, { status: "issuing" });
    return s.data();
  });
  if (!claimed) return;
  const { ref: gref, code, g } = await issue({ amount: claimed.amount, to: claimed.to, from: claimed.from, message: claimed.message, sendOn: claimed.sendOn, source: "online", orderId: order.id });
  await ref.update({ status: "issued", code });
  if (!g.sendOn || g.sendOn <= today()) await sendCard(gref, code, g).catch(() => {});
  await sendReceipt(g, code);
}

// Daily: send gift cards scheduled for today.
async function sendDue() {
  const snap = await db().collection("giftcards").where("sentAt", "==", 0).get();
  let n = 0;
  for (const d of snap.docs) {
    const g = d.data();
    if (g.status !== "active" || !g.sendOn || g.sendOn > today()) continue;
    if (await sendCard(d.ref, d.id, g).catch(() => false)) n++;
  }
  return { sent: n };
}

// Public: after paying, and the balance checker.
async function purchaseStatus(id) {
  const s = await db().collection("giftOrders").doc(String(id || "").replace(/[^A-Za-z0-9_-]/g, "")).get();
  if (!s.exists) throw new GiftError("We couldn't find that purchase.");
  const o = s.data();
  return { status: o.status === "issued" ? "issued" : "pending", amount: o.amount, toName: o.to.name || "", toEmail: o.to.email ? o.to.email.replace(/^(.).*(@.*)$/, "$1•••$2") : "", sendOn: o.sendOn || "" };
}
async function balance(code) {
  const { code: c, g } = await card(code);
  return { code: c, balance: g.balance, initial: g.initial };
}

// ---------- spending ----------
// Takes up to `want` cents off the card (never below zero). Returns what was taken.
async function take(code, want, kind, orderId, by) {
  const { ref } = await card(code);
  return db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const g = s.data();
    if (g.status !== "active") throw new GiftError("This gift card is no longer active.");
    const amt = Math.min(g.balance, Math.max(0, Math.round(want)));
    if (amt <= 0) throw new GiftError("This gift card has no balance left.");
    tx.update(ref, { balance: g.balance - amt, history: FieldValue.arrayUnion({ at: Date.now(), amt: -amt, kind, by: by || kind, orderId: orderId || "" }) });
    return { amt, left: g.balance - amt };
  });
}
async function giveBack(code, amt, why) {
  if (!amt) return;
  const { ref } = await card(code).catch(() => ({}));
  if (!ref) return;
  await ref.update({ balance: FieldValue.increment(amt), history: FieldValue.arrayUnion({ at: Date.now(), amt, kind: "refund", by: why || "failed payment" }) });
}

// Records the gift card in Square as an external payment on the order.
async function externalPayment(orderId, locationId, code, amt, tip, key, autocomplete) {
  const p = {
    idempotency_key: key, source_id: "EXTERNAL", order_id: orderId, location_id: locationId, autocomplete,
    amount_money: { amount: amt, currency: "USD" },
    external_details: { type: "OTHER_GIFT_CARD", source: `BBL Gift Card ${code.slice(-4)}`, source_id: code },
  };
  if (tip) p.tip_money = { amount: tip, currency: "USD" };
  return (await square("POST", "/payments", p)).payment;
}

// Online checkout: pay the whole order with the gift card (Square's checkout page can't split).
async function payOrderOnline(order, code, key) {
  const c = parseCode(code);
  const calc = (await square("POST", "/orders/calculate", { order })).order;
  const total = Number(calc.total_money.amount);
  const { g } = await card(c);
  if (g.balance < total) throw new GiftError(`Your gift card has ${money(g.balance)}, not quite enough for this ${money(total)} order. You can use it at the kiosk (a card pays the rest) or at the counter.`);
  const created = (await square("POST", "/orders", { idempotency_key: `${key}-g`, order })).order;
  const { amt } = await take(c, Number(created.total_money.amount), "online", created.id);
  let pid = "";
  try {
    pid = (await externalPayment(created.id, created.location_id, c, amt, 0, `${key}-gp`, false)).id;
    await square("POST", `/orders/${encodeURIComponent(created.id)}/pay`, { idempotency_key: `${key}-go`, payment_ids: [pid] });
  } catch (e) {
    if (pid) await square("POST", `/payments/${encodeURIComponent(pid)}/cancel`, {}).catch(() => {});
    await giveBack(c, amt, "online payment failed");
    throw e;
  }
  return { orderId: created.id, paidWithGift: amt };
}

// Kiosk: gift card first, a card pays any rest. tip goes on the card, or on the gift card if no card is needed.
async function payOrderKiosk({ order, code, sourceId, tip, key, locationId }) {
  const c = parseCode(code);
  const total = Number(order.total_money.amount);
  const { g } = await card(c);
  const giftPart = Math.min(g.balance, total);
  const cardPart = total - giftPart;
  let giftTip = 0, cardTip = tip;
  if (cardPart === 0 && tip) {
    if (g.balance - giftPart >= tip) { giftTip = tip; cardTip = 0; }
    else throw new GiftError("Your gift card covers the order but not the tip. Pick a smaller tip or No tip.");
  }
  if (cardPart > 0 && !sourceId) throw new GiftError(`Your gift card covers ${money(giftPart)}. Please add a card for the other ${money(cardPart)}.`);
  const { amt } = await take(c, giftPart + giftTip, "kiosk", order.id);
  const ids = [];
  try {
    const gp = await externalPayment(order.id, locationId, c, amt - giftTip, giftTip, `${key}-gp`, false);
    ids.push(gp.id);
    if (cardPart > 0) {
      const cp = { idempotency_key: `${key}-cp`, source_id: sourceId, order_id: order.id, location_id: locationId, autocomplete: false, amount_money: { amount: cardPart, currency: "USD" } };
      if (cardTip) cp.tip_money = { amount: cardTip, currency: "USD" };
      ids.push((await square("POST", "/payments", cp)).payment.id);
    }
    await square("POST", `/orders/${encodeURIComponent(order.id)}/pay`, { idempotency_key: `${key}-po`, payment_ids: ids });
  } catch (e) {
    for (const id of ids) await square("POST", `/payments/${encodeURIComponent(id)}/cancel`, {}).catch(() => {});
    await giveBack(c, amt, "kiosk payment failed");
    throw e;
  }
  return { giftPaid: amt, cardPaid: cardPart + cardTip, left: g.balance - amt };
}

// ---------- team app ----------
async function lookup(code) {
  const { code: c, g } = await card(code);
  return { code: c, balance: g.balance, initial: g.initial, status: g.status, to: g.to, from: g.from, source: g.source, createdMs: g.createdMs, history: (g.history || []).slice(-30).reverse() };
}
async function useAtCounter(b, who) {
  const want = Math.round(Number(b.amount) * 100);
  if (!(want > 0)) throw new GiftError("Enter the amount to take off.");
  const c = parseCode(b.code);
  const { g } = await card(c);
  if (want > g.balance) throw new GiftError(`This card only has ${money(g.balance)}.`);
  const r = await take(c, want, "counter", "", who.name || "team");
  return { took: r.amt, left: r.left };
}
async function sellAtCounter(b, who) {
  const amount = Math.round(Number(b.amount) * 100);
  if (!(amount >= MIN && amount <= MAX)) throw new GiftError(`Pick an amount from ${money(MIN)} to ${money(MAX)}.`);
  const to = { name: clean(b.toName, 60), email: clean(b.toEmail, 120).toLowerCase() };
  if (to.email && !emailOk(to.email)) throw new GiftError("That email doesn't look right.");
  const { ref, code, g } = await issue({ amount, to, from: { name: clean(b.fromName, 60) }, message: clean(b.message, 240), source: "counter", by: who.name || "team" });
  let emailed = false;
  if (to.email) emailed = await sendCard(ref, code, g).catch(() => false);
  return { code, emailed };
}
async function adjust(b, who) {
  const c = parseCode(b.code);
  const { ref } = await card(c);
  if (b.void) { await ref.update({ status: "void", history: FieldValue.arrayUnion({ at: Date.now(), amt: 0, kind: "void", by: who.name || "owner", note: clean(b.note, 120) }) }); return { ok: true }; }
  const amt = Math.round(Number(b.amount) * 100);
  if (!amt) throw new GiftError("Enter an amount to add or remove (use - to remove).");
  await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const nb = s.data().balance + amt;
    if (nb < 0) throw new GiftError("That would take the balance below zero.");
    tx.update(ref, { balance: nb, history: FieldValue.arrayUnion({ at: Date.now(), amt, kind: "adjust", by: who.name || "owner", note: clean(b.note, 120) }) });
  });
  return { ok: true };
}
async function resend(b) {
  const { ref, code, g } = await card(b.code);
  if (b.email) { const e = clean(b.email, 120).toLowerCase(); if (!emailOk(e)) throw new GiftError("That email doesn't look right."); g.to = { ...(g.to || {}), email: e }; await ref.update({ to: g.to }); }
  if (!(await sendCard(ref, code, g))) throw new GiftError("Add an email address to send it to.");
  return { ok: true };
}
async function summary() {
  const snap = await db().collection("giftcards").orderBy("createdMs", "desc").limit(300).get();
  let out = 0, sold = 0, count = 0;
  const recent = [];
  snap.docs.forEach((d) => { const g = d.data(); if (g.status === "active") out += g.balance; sold += g.initial; count++;
    if (recent.length < 25) recent.push({ code: d.id, initial: g.initial, balance: g.balance, to: (g.to && g.to.name) || "", createdMs: g.createdMs, status: g.status, source: g.source }); });
  return { outstanding: out, sold, count, recent };
}

module.exports = { GiftError, buy, onOrder, sendDue, purchaseStatus, balance, payOrderOnline, payOrderKiosk, lookup, useAtCounter, sellAtCounter, adjust, resend, summary };
