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
const SITE = "https://{{brand.site}}";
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

// ---------- bonus cards (holiday promo): may only work between validFrom and validTo ----------
const fmtDay = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
function unusable(g) {
  if (g.status !== "active") return "This gift card is no longer active.";
  if (g.validFrom && today() < g.validFrom) return `This bonus card can be used starting ${fmtDay(g.validFrom)}.`;
  if (g.validTo && today() > g.validTo) return `This bonus card expired on ${fmtDay(g.validTo)}.`;
  return "";
}
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Defaults until the owner saves: 20%, sold through Dec 31, bonus usable right away through Mar 31.
const PROMO_DEFAULT = () => { const y = Number(today().slice(0, 4)); return { on: false, pct: 20, endsOn: `${y}-12-31`, useFrom: "", useTo: `${y + 1}-03-31` }; };
let promoCache = null, promoAt = 0;
async function promo() {
  if (promoCache && Date.now() - promoAt < 60000) return promoCache;
  const s = await db().collection("settings").doc("giftBonus").get();
  promoCache = { ...PROMO_DEFAULT(), ...(s.exists ? s.data() : {}) }; promoAt = Date.now();
  return promoCache;
}
const promoLive = (p) => !!(p.on && p.pct > 0 && (!p.endsOn || today() <= p.endsOn));
async function promoPublic() {
  const p = await promo();
  return promoLive(p) ? { on: true, pct: p.pct, endsOn: p.endsOn, useFrom: p.useFrom, useTo: p.useTo } : { on: false };
}
async function promoGet() { return { ...(await promo()), live: promoLive(await promo()) }; }
async function promoSet(b) {
  const pct = Math.round(Number(b.pct));
  if (!(pct >= 1 && pct <= 100)) throw new GiftError("Pick a bonus from 1% to 100%.");
  const d = (v) => { v = String(v || ""); if (v && !DAY.test(v)) throw new GiftError("Dates should look like 2026-12-31."); return v; };
  const p = { on: !!b.on, pct, endsOn: d(b.endsOn), useFrom: d(b.useFrom), useTo: d(b.useTo) };
  if (p.useFrom && p.useTo && p.useTo < p.useFrom) throw new GiftError("The bonus can't stop working before it starts.");
  await db().collection("settings").doc("giftBonus").set(p);
  promoCache = null;
  return promoGet();
}
// Make the buyer's bonus card. Saved to their BBL Rewards when we know their phone and they're a member.
async function giveBonus({ base, pct, useFrom, useTo, buyer, phone, orderId, by }) {
  const amount = Math.round((base * pct) / 100);
  if (amount < 100) return null;
  let owner = "";
  if (phone && (await require("./loyalty").peek(phone).catch(() => ({}))).member) owner = phone;
  const r = await issue({ amount, to: buyer, from: { name: "{{brand.name}}" }, source: "bonus", orderId, by, ownerPhone: owner, extra: { bonus: true, validFrom: useFrom || "", validTo: useTo || "", forBase: base } });
  await sendBonus(r.ref, r.code, r.g).catch(() => {});
  return r;
}
function bonusWhen(g) {
  if (g.validFrom && g.validTo) return `Use it ${fmtDay(g.validFrom)} through ${fmtDay(g.validTo)}.`;
  if (g.validFrom) return `Use it starting ${fmtDay(g.validFrom)}.`;
  if (g.validTo) return `Use it by ${fmtDay(g.validTo)}.`;
  return "Use it anytime.";
}
async function sendBonus(ref, code, g) {
  if (!g.to || !emailOk(g.to.email || "")) return false;
  const first = g.to.name ? g.to.name.split(" ")[0] : "there";
  const body = `<p>Hi ${mail.esc(first)}! Thanks for giving biscuits. Here's a <b>${money(g.initial)} bonus card</b> for you, on us.</p>
    ${cardHtml(g, code)}
    <p><b>${bonusWhen(g)}</b> ${g.ownerPhone ? "It's saved to your BBL Rewards, so at checkout just verify your rewards and pick <b>Pay with my gift card balance</b>." : "Enter the code online or at our kiosk, or show this email at the counter. You can also save it to BBL Rewards."}</p>
    ${g.ownerPhone ? "" : mail.button(`${SITE}/rewards.html?gift=${encodeURIComponent(code)}`, "Save it to BBL Rewards")}
    <p style="font-size:13px;color:#7A7064">Promotional bonus card: free with a gift card purchase, no cash value, can't be reloaded or exchanged for cash. #{{brand.tagline}}</p>`;
  await mail.send({ email: g.to.email, name: g.to.name || "" }, `Your ${money(g.initial)} {{brand.name}} bonus card`, mail.layout("a bonus for you", body), "internal");
  await ref.update({ sentAt: Date.now() });
  return true;
}

// ---------- emails ----------
function cardHtml(g, code) {
  return `<table width="100%" cellpadding="0" cellspacing="0" style="background:#1F1A14;border-radius:16px;margin:8px 0 14px"><tr><td style="padding:22px 22px 20px">
  <div style="color:#F4B931;font-size:12px;letter-spacing:.2em">${g.bonus ? "BBL BONUS CARD" : "BBL GIFT CARD"}</div>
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
    <p><b>How to use it:</b> ${g.ownerPhone ? "it's already saved to your BBL Rewards, so at checkout just verify your rewards and pick <b>Pay with my gift card balance</b>. Or" : "save it to your free BBL Rewards account and pay with your balance at checkout (you'll earn points too). Or"} enter the code when you order online or at our kiosk, or show this email at the counter at Pasta Packs or any pop-up.</p>
    ${g.ownerPhone ? "" : mail.button(`${SITE}/rewards.html?gift=${encodeURIComponent(code)}`, "Save it to BBL Rewards")}
    ${mail.button(`${SITE}/order.html`, "Order now")}
    <p style="font-size:13px;color:#7A7064">No expiration and no fees. Check your balance anytime at ${SITE.replace("https://", "")}/giftcards.html. #{{brand.tagline}}</p>`;
  await mail.send({ email: g.to.email, name: g.to.name || "" }, `${g.from && g.from.name ? g.from.name + " sent you" : "You've got"} a {{brand.name}} gift card`, mail.layout("a gift for you", body), "internal");
  await ref.update({ sentAt: Date.now() });
  return true;
}

async function sendReceipt(g, code) {
  if (!g.from || !emailOk(g.from.email || "")) return;
  const when = g.sendOn && g.sendOn > today() ? `on ${new Date(g.sendOn + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric" })}` : "just now";
  const mine = g.ownerPhone && g.to && g.from && g.to.email === g.from.email;
  const lead = mine
    ? `Your ${money(g.initial)} gift card is saved to your <b>BBL Rewards</b>. At checkout, verify your rewards and pick <b>Pay with my gift card balance</b>, or show the code below at the counter.`
    : `Thanks for the gift! Your ${money(g.initial)} gift card ${g.to && g.to.email ? `will be emailed to <b>${mail.esc(g.to.name || g.to.email)}</b> ${when}` : "is ready"}${g.ownerPhone ? ", and it's already saved to their BBL Rewards" : ""}.`;
  const body = `<p>${lead}</p>
    ${cardHtml(g, code)}
    <p style="font-size:13px;color:#7A7064">Keep this email: the code above is the gift card. No expiration and no fees.</p>`;
  await mail.send({ email: g.from.email, name: g.from.name || "" }, `Your {{brand.name}} gift card (${money(g.initial)})`, mail.layout("gift card sent", body), "internal").catch(() => {});
}

// ---------- issuing ----------
async function issue({ amount, to, from, message, sendOn, source, orderId, by, ownerPhone, extra }) {
  let code = fmtCode(newRaw());
  for (let i = 0; i < 4 && (await db().collection("giftcards").doc(code).get()).exists; i++) code = fmtCode(newRaw());
  const g = {
    code, initial: amount, balance: amount, status: "active", source, orderId: orderId || "", ownerPhone: "",
    to: to || {}, from: from || {}, message: message || "", sendOn: sendOn || "", sentAt: 0,
    createdMs: Date.now(), at: FieldValue.serverTimestamp(),
    history: [{ at: Date.now(), amt: amount, kind: "issue", by: by || source, orderId: orderId || "" }],
  };
  if (ownerPhone) g.ownerPhone = phone10(ownerPhone);
  if (extra) Object.assign(g, extra);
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
  const forMe = !!b.forMe;
  const myPhone = phone10(b.fromPhone);
  if (forMe && !myPhone) throw new GiftError("Add your phone number to save it to your BBL Rewards.");
  if (forMe) { to.email = from.email; to.name = from.name; }
  if (!to.email) { to.email = from.email; if (!to.name) to.name = from.name; }
  const toPhone = forMe ? myPhone : phone10(b.toPhone);
  const pr = await promo();
  const bonus = promoLive(pr) ? { pct: pr.pct, useFrom: pr.useFrom, useTo: pr.useTo } : null;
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
  await db().collection("giftOrders").doc(id).set({ amount, to, from, message, sendOn, forMe, toPhone, joinRewards: myPhone ? { phone: myPhone, name: from.name, email: from.email } : null, bonus, orderId: data.payment_link.order_id, status: "pending", atMs: Date.now() });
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
  // Saved to a rewards account: the buyer's own ("for me", joining them if needed), or the recipient's if they're already a member.
  let owner = "";
  const loyalty = require("./loyalty");
  if (claimed.joinRewards) await loyalty.join({ ...claimed.joinRewards, source: "giftcard" }).catch(() => {});
  if (claimed.forMe && claimed.joinRewards) {
    owner = claimed.joinRewards.phone;
  } else if (claimed.toPhone && (await loyalty.peek(claimed.toPhone).catch(() => ({}))).member) owner = claimed.toPhone;
  const { ref: gref, code, g } = await issue({ amount: claimed.amount, to: claimed.to, from: claimed.from, message: claimed.message, sendOn: claimed.forMe ? "" : claimed.sendOn, source: "online", orderId: order.id, ownerPhone: owner });
  await ref.update({ status: "issued", code, owner });
  if (!claimed.forMe && (!g.sendOn || g.sendOn <= today())) await sendCard(gref, code, g).catch(() => {});
  await sendReceipt(g, code);
  if (claimed.bonus) {
    const bz = await giveBonus({ base: claimed.amount, ...claimed.bonus, buyer: { name: claimed.from.name, email: claimed.from.email }, phone: claimed.joinRewards && claimed.joinRewards.phone, orderId: order.id, by: "online" }).catch(() => null);
    if (bz) await ref.update({ bonusCode: bz.code, bonusAmount: bz.g.initial });
  }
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
  return { status: o.status === "issued" ? "issued" : "pending", amount: o.amount, toName: o.to.name || "", toEmail: o.to.email ? o.to.email.replace(/^(.).*(@.*)$/, "$1•••$2") : "", sendOn: o.sendOn || "", forMe: !!o.forMe, bonusAmount: o.bonusAmount || (o.bonus ? Math.round((o.amount * o.bonus.pct) / 100) : 0), bonusWhen: o.bonus ? bonusWhen({ validFrom: o.bonus.useFrom, validTo: o.bonus.useTo }) : "" };
}
async function balance(code) {
  const { code: c, g } = await card(code);
  const why = unusable(g);
  return { code: c, balance: g.balance, initial: g.initial, bonus: !!g.bonus, validFrom: g.validFrom || "", validTo: g.validTo || "", usable: !why, note: why };
}

// ---------- spending ----------
// Takes up to `want` cents off the card (never below zero). Returns what was taken.
async function take(code, want, kind, orderId, by) {
  const { ref } = await card(code);
  return db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const g = s.data();
    const why = unusable(g);
    if (why) throw new GiftError(why);
    const amt = Math.min(g.balance, Math.max(0, Math.round(want)));
    if (amt <= 0) throw new GiftError("This gift card has no balance left.");
    tx.update(ref, { balance: g.balance - amt, history: FieldValue.arrayUnion({ at: Date.now(), amt: -amt, kind, by: by || kind, orderId: orderId || "" }) });
    return { amt, left: g.balance - amt, bonus: !!g.bonus };
  });
}
async function giveBack(code, amt, why) {
  if (!amt) return;
  const { ref } = await card(code).catch(() => ({}));
  if (!ref) return;
  await ref.update({ balance: FieldValue.increment(amt), history: FieldValue.arrayUnion({ at: Date.now(), amt, kind: "refund", by: why || "failed payment" }) });
}

// ---------- wallet: gift cards saved to a BBL Rewards member (by phone) ----------
const phone10 = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : ""; };
async function walletCards(phone) {
  const p = phone10(phone);
  if (!p) return [];
  const snap = await db().collection("giftcards").where("ownerPhone", "==", p).get();
  return snap.docs.map((d) => ({ ref: d.ref, code: d.id, ...d.data() })).filter((g) => g.balance > 0 && !unusable(g))
    .sort((a, b) => (b.bonus ? 1 : 0) - (a.bonus ? 1 : 0) || String(a.validTo || "9").localeCompare(String(b.validTo || "9")) || a.createdMs - b.createdMs);
}
async function walletUpcoming(phone) {
  const p = phone10(phone);
  if (!p) return [];
  const snap = await db().collection("giftcards").where("ownerPhone", "==", p).get();
  return snap.docs.map((d) => ({ code: d.id, ...d.data() })).filter((g) => g.status === "active" && g.balance > 0 && g.validFrom && today() < g.validFrom)
    .map((g) => ({ code: g.code, balance: g.balance, bonus: true, validFrom: g.validFrom, validTo: g.validTo || "" }));
}
async function walletBalance(phone) { return (await walletCards(phone)).reduce((a, g) => a + g.balance, 0); }
async function wallet(phone) {
  const cards = await walletCards(phone);
  return { balance: cards.reduce((a, g) => a + g.balance, 0), cards: cards.map((g) => ({ code: g.code, full: g.code, balance: g.balance, initial: g.initial, from: (g.from && g.from.name) || "", createdMs: g.createdMs, bonus: !!g.bonus, validTo: g.validTo || "" })), upcoming: await walletUpcoming(phone) };
}
// A "source" is either { code } or { phone } (wallet).
async function srcBalance(src) {
  if (src.phone) return walletBalance(src.phone);
  const { g } = await card(src.code);
  const why = unusable(g);
  if (why) throw new GiftError(why);
  return g.balance;
}
async function srcTake(src, want, kind, orderId) {
  if (!src.phone) { const r = await take(src.code, want, kind, orderId); return { amt: r.amt, parts: [{ code: parseCode(src.code), amt: r.amt, bonus: r.bonus }] }; }
  const cards = await walletCards(src.phone);
  return db().runTransaction(async (tx) => {
    const snaps = await Promise.all(cards.map((c) => tx.get(c.ref)));
    let left = Math.round(want); const parts = [];
    snaps.forEach((s, i) => {
      const g = s.data();
      if (left <= 0 || unusable(g) || g.balance <= 0 || g.ownerPhone !== phone10(src.phone) || (src.noBonus && g.bonus)) return;
      const amt = Math.min(g.balance, left); left -= amt;
      tx.update(cards[i].ref, { balance: g.balance - amt, history: FieldValue.arrayUnion({ at: Date.now(), amt: -amt, kind, by: kind, orderId: orderId || "" }) });
      parts.push({ code: cards[i].code, amt, bonus: !!g.bonus });
    });
    const amt = parts.reduce((a, x) => a + x.amt, 0);
    if (!amt) throw new GiftError("Your gift card balance is empty.");
    return { amt, parts };
  });
}
async function srcGiveBack(parts, why) { for (const x of parts || []) await giveBack(x.code, x.amt, why); }
const srcLabel = (src) => (src.phone ? "BBL Gift Card (Rewards)" : `BBL Gift Card ${parseCode(src.code).slice(-4)}`);

// Records the gift card in Square as an external payment on the order.
async function externalPayment(orderId, locationId, label, parts, amt, tip, key, autocomplete) {
  const p = {
    idempotency_key: key, source_id: "EXTERNAL", order_id: orderId, location_id: locationId, autocomplete,
    amount_money: { amount: amt, currency: "USD" },
    external_details: { type: "OTHER_GIFT_CARD", source: label, source_id: parts.map((x) => x.code).join(",").slice(0, 255) },
  };
  if (tip) p.tip_money = { amount: tip, currency: "USD" };
  return (await square("POST", "/payments", p)).payment;
}

// Gift card money and bonus (promo) money go in Square as separate payments so reports can tell them apart.
async function giftPays(orderId, locationId, src, parts, tip, key) {
  const paid = parts.filter((x) => !x.bonus), bonus = parts.filter((x) => x.bonus);
  const groups = [[paid, srcLabel(src), "gp"], [bonus, "BBL Bonus Card (promo)", "bp"]].filter((g) => g[0].length);
  const sums = groups.map((g) => g[0].reduce((a, x) => a + x.amt, 0));
  const tipAt = sums.findIndex((v) => v > tip);
  const ids = [];
  try {
    for (let i = 0; i < groups.length; i++) {
      const t = i === (tipAt < 0 ? 0 : tipAt) ? tip : 0;
      ids.push((await externalPayment(orderId, locationId, groups[i][1], groups[i][0], sums[i] - t, t, `${key}-${groups[i][2]}`, false)).id);
    }
  } catch (e) {
    for (const id of ids) await square("POST", `/payments/${encodeURIComponent(id)}/cancel`, {}).catch(() => {});
    throw e;
  }
  return ids;
}

// Online checkout with gift card money. If the balance is short, a card (sourceId from the
// card box on the order page) pays the rest, same as the kiosk. src: { code } or { phone }.
async function payOrderOnline(order, src, key, sourceId, tip) {
  if (typeof src === "string") src = { code: src };
  if (src.code) src.code = parseCode(src.code);
  const calc = (await square("POST", "/orders/calculate", { order })).order;
  const total = Number(calc.total_money.amount);
  const bal = await srcBalance(src);
  if (bal <= 0) throw new GiftError("Your gift card balance is empty.");
  if (bal < total) {
    if (!sourceId) throw new GiftError(`Your gift card covers ${money(bal)}. Add a card below for the other ${money(total - bal)}.`);
    const made = (await square("POST", "/orders", { idempotency_key: `${key}-g`, order })).order;
    const r = await payOrderKiosk({ order: made, code: src.code, phone: src.phone, sourceId, tip: Math.max(0, Math.round(Number(tip) || 0)), key, locationId: made.location_id, kind: "online" });
    return { orderId: made.id, paidWithGift: r.giftPaid, paidWithCard: r.cardPaid };
  }
  const created = (await square("POST", "/orders", { idempotency_key: `${key}-g`, order })).order;
  const { amt, parts } = await srcTake(src, Number(created.total_money.amount), "online", created.id);
  let pids = [];
  try {
    pids = await giftPays(created.id, created.location_id, src, parts, 0, key);
    await square("POST", `/orders/${encodeURIComponent(created.id)}/pay`, { idempotency_key: `${key}-go`, payment_ids: pids });
  } catch (e) {
    for (const pid of pids) await square("POST", `/payments/${encodeURIComponent(pid)}/cancel`, {}).catch(() => {});
    await srcGiveBack(parts, "online payment failed");
    throw e;
  }
  return { orderId: created.id, paidWithGift: amt };
}

// Kiosk: gift card money first, a card pays any rest. Tip goes on the card, or on the gift card if no card is needed.
async function payOrderKiosk({ order, code, phone, sourceId, tip, key, locationId, kind }) {
  const src = phone ? { phone } : { code: parseCode(code) };
  const total = Number(order.total_money.amount);
  const bal = await srcBalance(src);
  const giftPart = Math.min(bal, total);
  const cardPart = total - giftPart;
  let giftTip = 0, cardTip = tip;
  if (cardPart === 0 && tip) {
    if (bal - giftPart >= tip) { giftTip = tip; cardTip = 0; }
    else throw new GiftError("Your gift card covers the order but not the tip. Pick a smaller tip or No tip.");
  }
  if (cardPart > 0 && !sourceId) throw new GiftError(`Your gift card covers ${money(giftPart)}. Please add a card for the other ${money(cardPart)}.`);
  const { amt, parts } = await srcTake(src, giftPart + giftTip, kind || "kiosk", order.id);
  const ids = [];
  try {
    ids.push(...(await giftPays(order.id, locationId, src, parts, giftTip, key)));
    if (cardPart > 0) {
      const cp = { idempotency_key: `${key}-cp`, source_id: sourceId, order_id: order.id, location_id: locationId, autocomplete: false, amount_money: { amount: cardPart, currency: "USD" } };
      if (cardTip) cp.tip_money = { amount: cardTip, currency: "USD" };
      ids.push((await square("POST", "/payments", cp)).payment.id);
    }
    await square("POST", `/orders/${encodeURIComponent(order.id)}/pay`, { idempotency_key: `${key}-po`, payment_ids: ids });
  } catch (e) {
    for (const id of ids) await square("POST", `/payments/${encodeURIComponent(id)}/cancel`, {}).catch(() => {});
    await srcGiveBack(parts, `${kind || "kiosk"} payment failed`);
    throw e;
  }
  return { giftPaid: amt, cardPaid: cardPart + cardTip, left: bal - amt };
}

// ---------- members: add to wallet, send to someone ----------
async function addToWallet(phone, code) {
  const p = phone10(phone);
  if (!p) throw new GiftError("Please sign in to BBL Rewards first.");
  const { ref, code: c, g } = await card(code);
  if (g.ownerPhone && g.ownerPhone !== p) throw new GiftError("This gift card is already saved to another BBL Rewards account.");
  if (g.balance <= 0) throw new GiftError("This gift card has no balance left.");
  await ref.update({ ownerPhone: p, history: FieldValue.arrayUnion({ at: Date.now(), amt: 0, kind: "saved", by: "rewards" }) });
  return { code: c, balance: g.balance };
}
// Send some (or all) of a wallet card to someone by email: a new card is made for them.
async function sendFromWallet(phone, b, sender) {
  const p = phone10(phone);
  const amount = Math.round(Number(b.amount) * 100);
  const to = { name: clean(b.toName, 60), email: clean(b.toEmail, 120).toLowerCase() };
  if (!emailOk(to.email)) throw new GiftError("Add their email so we can send it.");
  if (!(amount >= 100)) throw new GiftError("Send at least $1.");
  const sendable = (await walletCards(p)).filter((g) => !g.bonus).reduce((a, g) => a + g.balance, 0);
  if (amount > sendable) throw new GiftError(sendable ? `You can send up to ${money(sendable)}. Bonus cards stay with you.` : "Bonus cards can't be sent, but you can spend them anytime they're valid.");
  const { parts } = await srcTake({ phone: p, noBonus: true }, amount, "sent", "");
  try {
    const { ref, code, g } = await issue({ amount, to, from: { name: sender || "" }, message: clean(b.message, 240), source: "sent", by: "rewards", sendOn: "" });
    await sendCard(ref, code, g);
    return { sent: true, code: code.slice(-4) };
  } catch (e) {
    await srcGiveBack(parts, "send failed");
    throw e;
  }
}

// ---------- team app ----------
async function lookup(code) {
  const { code: c, g } = await card(code);
  return { code: c, balance: g.balance, initial: g.initial, status: g.status, bonus: !!g.bonus, validFrom: g.validFrom || "", validTo: g.validTo || "", note: unusable(g), to: g.to, from: g.from, source: g.source, createdMs: g.createdMs, history: (g.history || []).slice(-30).reverse() };
}
async function useAtCounter(b, who) {
  const want = Math.round(Number(b.amount) * 100);
  if (!(want > 0)) throw new GiftError("Enter the amount to take off.");
  const c = parseCode(b.code);
  const { g } = await card(c);
  const why = unusable(g); if (why) throw new GiftError(why);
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
  // Holiday bonus for the buyer
  const pr = await promo();
  let bonus = null;
  if (promoLive(pr)) {
    const buyer = { name: clean(b.fromName, 60), email: clean(b.buyerEmail, 120).toLowerCase() };
    if (buyer.email && !emailOk(buyer.email)) buyer.email = "";
    const bz = await giveBonus({ base: amount, pct: pr.pct, useFrom: pr.useFrom, useTo: pr.useTo, buyer, phone: phone10(b.buyerPhone), orderId: code, by: who.name || "team" });
    if (bz) bonus = { code: bz.code, amount: bz.g.initial, emailed: !!buyer.email, saved: !!bz.g.ownerPhone, when: bonusWhen(bz.g) };
  }
  return { code, emailed, bonus };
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
  let out = 0, sold = 0, count = 0, bonusOut = 0, bonusGiven = 0, bonusCount = 0;
  const recent = [];
  snap.docs.forEach((d) => { const g = d.data();
    if (g.bonus) { bonusGiven += g.initial; bonusCount++; if (g.status === "active" && !(g.validTo && today() > g.validTo)) bonusOut += g.balance; }
    else if (g.source !== "sent") { if (g.status === "active") out += g.balance; sold += g.initial; count++; }
    else if (g.status === "active") out += g.balance;
    if (recent.length < 25) recent.push({ code: d.id, initial: g.initial, balance: g.balance, to: (g.to && g.to.name) || "", createdMs: g.createdMs, status: g.status, source: g.source, bonus: !!g.bonus }); });
  return { outstanding: out, sold, count, bonusOut, bonusGiven, bonusCount, recent, promo: await promoGet() };
}


// Kiosk + card reader: hold the gift card part on the order now, the reader pays the rest,
// then splitFinish pays the order with both. splitUndo cancels and puts the gift money back.
async function splitHold({ order, code, phone, key, locationId }) {
  const src = phone ? { phone } : { code: parseCode(code) };
  const total = Number(order.total_money.amount);
  const bal = await srcBalance(src);
  const giftPart = Math.min(bal, total);
  if (!(giftPart > 0)) throw new GiftError("This gift card has no balance left.");
  const { amt, parts } = await srcTake(src, giftPart, "kiosk", order.id);
  try {
    const ids = await giftPays(order.id, locationId, src, parts, 0, key);
    return { ids, parts, giftPaid: amt, rest: total - amt, left: bal - amt };
  } catch (e) { await srcGiveBack(parts, "kiosk payment failed"); throw e; }
}
async function splitFinish(orderId, ids, key) {
  await square("POST", `/orders/${encodeURIComponent(orderId)}/pay`, { idempotency_key: `${key}-po`, payment_ids: ids });
}
async function splitUndo(ids, parts) {
  for (const id of ids || []) await square("POST", `/payments/${encodeURIComponent(id)}/cancel`, {}).catch(() => {});
  await srcGiveBack(parts, "kiosk payment canceled");
}

module.exports = { promoPublic, promoGet, promoSet, GiftError, buy, onOrder, sendDue, purchaseStatus, balance, payOrderOnline, payOrderKiosk, splitHold, splitFinish, splitUndo, wallet, walletBalance, addToWallet, sendFromWallet, lookup, useAtCounter, sellAtCounter, adjust, resend, summary };
