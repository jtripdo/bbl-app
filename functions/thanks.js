// Catering wrap-up:
//  1) Pay by check: the customer can choose it on their menu; the team marks the quote paid once the
//     check is in hand. That puts the event on the calendar, records the sale in Back Office → Other
//     sales (so the P&L, reports and food cost see it) and earns the usual catering credit.
//  2) Mark complete: sends the thank-you email with a Google review link, Catering Rewards, and a
//     "come see us again" code for their team (15% off, once per person, online orders).
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const mail = require("./mail");
const kiosk = require("./kiosk");

const TZ = "{{brand.timezone}}";
const SITE = "https://{{brand.site}}";
const REVIEW_URL = "{{brand.reviewUrl}}";
const PCT = 15; // percent off
const GOOD_DAYS = 90; // how long a team code works
const UID = "bbl-thanks";

const db = () => getFirestore();
const todayKey = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const phone10 = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : ""; };
const clean = (v, max) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const normCode = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);
const quoteRef = (id) => db().collection("quotes").doc(String(id || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 40) || "x");

// ---------- the team code ----------
// One code per catering order. Anyone on their team can use it, once per phone number.
async function makeCode(src) {
  const abc = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  for (let n = 0; n < 6; n++) {
    const bytes = require("crypto").randomBytes(5);
    const code = "BBL" + [...bytes].map((x) => abc[x % abc.length]).join("");
    const ref = db().collection("thanksCodes").doc(code);
    const made = await db().runTransaction(async (t) => {
      if ((await t.get(ref)).exists) return false;
      t.set(ref, { code, pct: PCT, name: clean(src.name, 60), company: clean(src.company, 60), email: clean(src.email, 80).toLowerCase(), source: clean(src.key, 80),
        atMs: Date.now(), expiresAt: Date.now() + GOOD_DAYS * 864e5, uses: 0, usedBy: {} });
      return true;
    });
    if (made) return code;
  }
  throw new Error("Couldn't make a code.");
}
const expiryText = (ms) => new Date(ms).toLocaleDateString("en-US", { timeZone: TZ, month: "long", day: "numeric", year: "numeric" });

// Adds the 15% to an order being priced (dryRun) or placed. Returns "" or, when pricing, the reason it didn't apply.
async function apply(draft, raw, phone, menu, cart, dryRun) {
  const code = normCode(raw);
  if (!code) return "";
  const fail = (m) => { if (dryRun) return m; throw new kiosk.UserError(m); };
  const s = await db().collection("thanksCodes").doc(code).get();
  if (!s.exists) return fail("That code isn't valid. Check the spelling and try again.");
  const c = s.data();
  if (c.off) return fail("That code is no longer active.");
  if (c.expiresAt && c.expiresAt < Date.now()) return fail("That code has expired.");
  const p = phone10(phone);
  if (p && c.usedBy && c.usedBy[p]) return fail("That code was already used with this phone number. It's good once per person.");
  const loyalty = require("./loyalty");
  if (loyalty.hasCatering && loyalty.hasCatering(menu, cart)) return fail("That code can't be used on catering items.");
  draft.discounts = [...(draft.discounts || []).filter((d) => d.uid !== UID), { uid: UID, name: `Come see us again: ${c.pct || PCT}% off`, percentage: String(c.pct || PCT), scope: "ORDER" }];
  if (!dryRun) draft.metadata = { ...(draft.metadata || {}), thanksCode: code };
  return "";
}

// Paid order that used a code: remember the phone so the same person can't use it twice.
async function onOrder(order) {
  const code = normCode(order && order.metadata && order.metadata.thanksCode);
  if (!code || !((order.tenders || []).length || order.state === "COMPLETED")) return;
  const d = ((order.fulfillments || [])[0] || {}).pickup_details || {};
  const p = phone10(d.recipient && d.recipient.phone_number);
  if (!p) return;
  const ref = db().collection("thanksCodes").doc(code);
  await db().runTransaction(async (t) => {
    const s = await t.get(ref);
    if (!s.exists || (s.data().usedBy || {})[p]) return;
    t.update(ref, { [`usedBy.${p}`]: { at: Date.now(), orderId: order.id }, uses: FieldValue.increment(1) });
  });
}

// ---------- the thank-you email ----------
function thanksHtml({ first, company, code, expiresAt }) {
  const link = `${SITE}/order.html?code=${encodeURIComponent(code)}`;
  return mail.layout("thanks for having us", `<p>Hi ${mail.esc(first)}, thank you for letting {{brand.name}} feed your crew${company ? " at " + mail.esc(company) : ""}. We hope everyone went back for seconds.</p>
    <p style="margin:22px 0 4px;font-weight:700">A treat for your whole team: ${PCT}% off</p>
    <p style="margin:0">Come see us again. Everyone on your team can use this code <b>one time each</b> on an online order, for pickup at our counter or any pop-up.</p>
    <p style="margin:12px 0 0"><span style="display:inline-block;border:2px dashed #1F1A14;border-radius:12px;padding:10px 18px;font-size:22px;font-weight:800;letter-spacing:2px">${mail.esc(code)}</span></p>
    ${mail.button(link, "Order with the code")}
    <p style="margin:6px 0 0;font-size:13px;color:#7A7064">Forward this email to your staff, or share this link: <a href="${link}" style="color:#7A7064">${mail.esc(link.replace("https://", ""))}</a>. Good through ${mail.esc(expiryText(expiresAt))}. One use per person. Not for catering orders.</p>
    <p style="margin:24px 0 4px;font-weight:700">Get 15% back next time: Catering Rewards</p>
    <p style="margin:0">Planning another breakfast or lunch? Catering orders of $150 or more earn <b>15% back in BBL credit</b>, yours to spend on biscuits at our counter, online or at any pop-up. It's free, and it's our way of saying thanks for bringing us back.</p>
    <p style="margin:10px 0 0"><a href="${SITE}/catering-rewards.html" style="color:#1F1A14;font-weight:700">Sign up for Catering Rewards ›</a></p>
    <p style="margin:24px 0 4px;font-weight:700">Did we do a good job?</p>
    <p style="margin:0">A quick Google review helps a small Tampa kitchen more than you'd think. If your team enjoyed it, we'd love for them to leave one too.</p>
    <p style="margin:10px 0 0"><a href="${REVIEW_URL}" style="color:#1F1A14;font-weight:700">Leave a Google review ›</a></p>`);
}
// Makes the code and sends the email. kind "manual" = a team member tapped it; "auto" = the day-after email.
async function sendThanks({ email, name, company, key }, kind) {
  const code = await makeCode({ name, company, email, key });
  const expiresAt = Date.now() + GOOD_DAYS * 864e5;
  try {
    await mail.send({ email, name }, "Thank you from {{brand.name}} (and a treat for your team)", thanksHtml({ first: String(name || "there").trim().split(/\s+/)[0] || "there", company, code, expiresAt }), kind);
  } catch (e) {
    await db().collection("thanksCodes").doc(code).delete().catch(() => {});
    throw e;
  }
  // Keep it on the customer's catering card.
  await require("./caterlist").logContact({ email, name, company }, "Thank-you: review, Catering Rewards and team code " + code).catch(() => {});
  return { code, expiresAt };
}

// Kitchen ticket for catering paid by check (no Square payment, so no webhook makes one).
// Same shape tickets.js gives a catering order: catering location, due 90 minutes before pickup.
async function kitchenTicket(q, quoteId, items) {
  const id = "q_" + String(quoteId).replace(/[^A-Za-z0-9]/g, "").slice(0, 40);
  const tref = db().collection("kdsOrders").doc(id);
  if ((await tref.get()).exists) return;
  const loc = await require("./catering").cateringLocation();
  const { CATERING_READY_MIN } = require("./tickets");
  let dueAt = "";
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(q.date || ""), tm = /^(\d{1,2}):(\d{2})/.exec(q.time || "");
  if (dm) { const ts = require("./online").zoned(+dm[1], +dm[2], +dm[3], tm ? +tm[1] : 11, tm ? +tm[2] : 0, TZ); dueAt = new Date(ts - CATERING_READY_MIN * 60000).toISOString(); }
  await tref.set({
    squareOrderId: id, locationId: loc.id, squareLocationId: loc.id, locationName: loc.name || "",
    label: clean(q.company || q.name || "Catering", 24), source: "BBL Catering", customer: clean(q.name || "", 60),
    fulfillmentType: q.method === "delivery" ? "DELIVERY" : "PICKUP", dueAt,
    note: [`Paid by check`, q.people ? `${q.people} people` : "", q.method === "delivery" ? `DELIVER to ${q.address || ""}` : "Pickup", q.notes || ""].filter(Boolean).join(" · ").slice(0, 400),
    createdAt: new Date().toISOString(),
    items: items.map((l) => ({ name: l.name || "Item", qty: String(l.qty || 1), variation: l.size || "", modifiers: [], note: "" })),
    status: "open", paidBy: "check", quoteId, receivedAt: FieldValue.serverTimestamp(),
  });
}

// ---------- team: mark a quote paid by check ----------
async function paidByCheck(b, who) {
  const ref = quoteRef(b.id);
  const s = await ref.get();
  if (!s.exists || s.data().archived) throw new kiosk.UserError("That quote is gone.");
  const q = s.data();
  if (q.status === "paid") throw new kiosk.UserError("This quote is already marked paid.");
  const checkNo = clean(b.checkNo, 30);
  const total = Number(q.total) || 0, tax = Number(q.tax) || 0;
  const evId = `cat_${q.orderId || "q" + ref.id}`;
  const items = (q.items || q.lines || []).map((l) => ({ name: l.name || "", size: l.size || "", qty: Number(l.qty) || 0 }));
  // 1) Lock the quote first so two taps can't record it twice.
  const won = await db().runTransaction(async (t) => {
    const cur = (await t.get(ref)).data() || {};
    if (cur.status === "paid") return false;
    t.update(ref, { status: "paid", paidAt: Date.now(), paidBy: "check", checkNo, paidMarkedBy: who.name || "" });
    return true;
  });
  if (!won) throw new kiosk.UserError("This quote is already marked paid.");
  // 2) Back Office → Other sales: sales, P&L, reports and food cost all read from here.
  await db().collection("boOtherSales").doc(`quote_${ref.id}`).set({
    customer: q.company || q.name || "Catering", date: todayKey(), type: "Catering", amount: Math.round(total - tax) / 100, tax: tax / 100, tip: 0,
    method: "Check", ref: checkNo, note: `Catering quote · event ${q.date || ""}`.trim(), quoteId: ref.id, by: who.name || "", at: FieldValue.serverTimestamp(),
  });
  // 3) Events calendar (same shape as a card-paid catering order).
  await db().collection("events").doc(evId).set({
    title: `Catering: ${q.name}${q.people ? ` (${q.people} ppl)` : ""}`, date: q.date || "", time: q.time || "",
    location: q.method === "delivery" ? q.address || "Delivery" : "Pickup",
    notes: [`Quote · paid $${(total / 100).toFixed(2)} by check${checkNo ? " #" + checkNo : ""}`, [q.phone, q.email].filter(Boolean).join(" · "), items.map((l) => `${l.qty}× ${l.name}${l.size ? " (" + l.size + ")" : ""}`).join("\n")].filter(Boolean).join("\n"),
    catering: true, quoteId: ref.id, paidBy: "check", contactName: q.name || "", contactPhone: q.phone || "", contactEmail: (q.email || "").toLowerCase(), company: q.company || "",
    total: total / 100, people: Number(q.people) || 0, lineItems: items, active: true, popup: false, by: who.name || "", at: new Date(),
  }, { merge: true });
  // 3b) Kitchen screen: the same ticket a card-paid catering order gets (made once).
  await kitchenTicket(q, ref.id, items).catch((e) => console.warn("Check-paid catering ticket not made", e.message));
  // 4) The card pay link is no longer needed.
  if (q.linkId) await require("./square").square("DELETE", `/online-checkout/payment-links/${encodeURIComponent(q.linkId)}`).catch(() => {});
  // 5) Same 15% catering credit a card-paid order earns.
  const food = Math.max(0, (Number(q.subtotal) || 0) - (Number(q.discount) || 0));
  await require("./loyalty").creditForQuote({ id: q.orderId || "q" + ref.id, phone: q.phone, name: q.name, email: q.email, food, eventDay: q.date || todayKey() }).catch(() => {});
  await require("./push").notify("catering", "💰 Catering paid by check", `${q.name} · $${(total / 100).toFixed(2)} · ${q.date || ""}`, "/app.html?go=boquote").catch(() => {});
  return { ok: true, sale: Math.round(total - tax) / 100 };
}

// ---------- team: mark a catering complete and send the thank-you ----------
async function complete(b, who) {
  const ref = quoteRef(b.id);
  const s = await ref.get();
  if (!s.exists || s.data().archived) throw new kiosk.UserError("That quote is gone.");
  const q = s.data();
  if (q.status !== "paid") throw new kiosk.UserError("This quote isn't paid yet. Mark it paid first.");
  if (q.completedAt) throw new kiosk.UserError("This catering is already marked complete.");
  if (!q.email) throw new kiosk.UserError("There's no email on this quote to send the thank-you to.");
  let r;
  try { r = await sendThanks({ email: q.email, name: q.name, company: q.company, key: `quote:${ref.id}` }, "manual"); }
  catch (e) { throw new kiosk.UserError("The thank-you email didn't send, so nothing was changed: " + String(e.message || e).slice(0, 160)); }
  await ref.update({ completedAt: Date.now(), completedBy: who.name || "", thanksCode: r.code, thanksAt: Date.now() });
  // So the automatic day-after thank-you doesn't send a second one.
  await db().collection("events").doc(`cat_${q.orderId || "q" + ref.id}`).update({ thanksSent: true, completedAt: Date.now() }).catch(() => {});
  return { ok: true, code: r.code };
}

module.exports = { apply, onOrder, sendThanks, paidByCheck, complete, normCode, PCT, UID };
