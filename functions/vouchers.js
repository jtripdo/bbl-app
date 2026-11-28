// "Make it right" vouchers: a code for one free biscuit sandwich, sent from Customer Feedback.
// The customer redeems it online (redeem.html): picks a sandwich and pickup time; we create a
// $0 Square order (100% off, so no tax) and settle it with no payment (so no tip). It goes
// straight to the kitchen screen. Staff can also mark a code used for in-person redemption.
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { square } = require("./square");
const kiosk = require("./kiosk");
const online = require("./online");
const mail = require("./mail");

const db = () => getFirestore();
const SITE = "https://buttermilkbiscuitlab.com";
const DAYS = 90;
const MATCH = new RegExp(process.env.REWARD_MATCH || "sandwich", "i");
class VoucherError extends Error {}
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => "BBL-" + Array.from(crypto.randomBytes(6), (b) => ALPHA[b % ALPHA.length]).join("");
const cleanCode = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 16);
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n);
const emailOk = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(String(e || "").trim());

async function get(code) {
  const c = cleanCode(code);
  if (!/^BBL-[A-Z0-9]{6}$/.test(c)) throw new VoucherError("That code doesn't look right. It starts with BBL-.");
  const s = await db().collection("vouchers").doc(c).get();
  if (!s.exists) throw new VoucherError("We couldn't find that code.");
  const v = s.data();
  if (v.status === "used") throw new VoucherError("This code was already used. Enjoy!");
  if (v.status === "void") throw new VoucherError("This code is no longer active.");
  if (v.expMs < Date.now()) throw new VoucherError("This code has expired. Call us at 813.906.5681 and we'll take care of you.");
  return { ref: s.ref, code: c, v };
}

// Manager sends one from Customer Feedback.
async function create(b, who) {
  const name = clean(b.name, 60);
  const email = clean(b.email, 120).toLowerCase();
  const note = clean(b.note, 300);
  let code = newCode();
  for (let i = 0; i < 3 && (await db().collection("vouchers").doc(code).get()).exists; i++) code = newCode();
  const v = { type: "sandwich", name, email: emailOk(email) ? email : "", feedbackId: clean(b.feedbackId, 80), note, status: "active", expMs: Date.now() + DAYS * 86400000, by: who.name || "", atMs: Date.now(), at: FieldValue.serverTimestamp() };
  await db().collection("vouchers").doc(code).set(v);
  if (v.feedbackId) await db().collection("feedback").doc(v.feedbackId.replace(/[^A-Za-z0-9_-]/g, "")).set({ voucher: code, voucherAt: Date.now() }, { merge: true }).catch(() => {});
  let emailed = false, emailError = "";
  if (v.email) {
    const link = `${SITE}/redeem.html?c=${code}`;
    await mail.send({ email: v.email, name }, "A biscuit sandwich on us",
      mail.layout("let us make it right", `<p>Hi ${mail.esc(name ? name.split(" ")[0] : "there")}, thank you for telling us how we did. We're sorry we missed the mark, and we'd love another shot.</p>
      ${note ? `<p>${mail.esc(note)}</p>` : ""}
      <p>Here's a <b>free biscuit sandwich</b> on us, no tax and no tip:</p>
      <p style="font-size:26px;font-weight:800;letter-spacing:.08em;margin:6px 0">${code}</p>
      ${mail.button(link, "Order my free sandwich")}
      <p style="font-size:13px;color:#7A7064">Order it online for pickup at Pasta Packs or a pop-up, or show this code at the counter. Good until ${new Date(v.expMs).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "long", day: "numeric" })}. One sandwich, one time.</p>`), "internal")
      .then(() => { emailed = true; }).catch((e) => { emailError = e.message; });
  }
  return { code, link: `${SITE}/redeem.html?c=${code}`, emailed, emailError, expMs: v.expMs };
}

// Public: what can they pick, and where/when.
async function info(q) {
  const { code, v } = await get(q.c);
  const stores = [];
  for (const loc of await online.onlineLocations()) {
    const av = await online.availabilityFor(loc).catch(() => null);
    if (!av || !av.canOrder) continue;
    const menu = await kiosk.getMenu(loc.id);
    const items = menu.items.filter((i) => MATCH.test([i.name, ...(i.categoryNames || [])].join(" ")) && i.variations.some((x) => !x.soldOut));
    if (!items.length) continue;
    stores.push({ id: loc.id, name: loc.name || "", asap: av.asap, slots: av.slots, popups: av.popups || null, items });
  }
  return { code, name: v.name, expMs: v.expMs, stores };
}

// Public: redeem online → $0 kitchen ticket.
async function redeem(b) {
  const { ref, code } = await get(b.c);
  const name = kiosk.cleanName(b.name);
  const digits = String(b.phone || "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 11) throw new VoucherError("Please enter a 10-digit phone number.");
  const loc = (await online.onlineLocations()).find((l) => l.id === b.locationId);
  if (!loc) throw new VoucherError("Please choose where you'll pick up.");
  const av = await online.availabilityFor(loc);
  let pickup;
  if (b.pickupAt === "ASAP") {
    if (!av.asap) throw new VoucherError("ASAP isn't available right now. Please pick a time.");
    pickup = { schedule_type: "ASAP", prep_time_duration: "PT15M" };
  } else {
    const slot = (av.slots || []).find((s) => s.at === b.pickupAt);
    if (!slot) throw new VoucherError("That pickup time isn't available. Please pick another.");
    pickup = { schedule_type: "SCHEDULED", pickup_at: slot.at };
  }
  const menu = await kiosk.getMenu(loc.id);
  const line = { variationId: b.variationId, modifierIds: Array.isArray(b.modifierIds) ? b.modifierIds.slice(0, 20) : [], qty: 1 };
  const item = menu.items.find((i) => i.variations.some((x) => x.id === line.variationId));
  if (!item || !MATCH.test([item.name, ...(item.categoryNames || [])].join(" "))) throw new VoucherError("Please pick a biscuit sandwich.");
  const [li] = kiosk.buildLineItems(menu, [line], 1);
  li.uid = "free1";
  // Lock the code first so it can't be used twice.
  await db().runTransaction(async (t) => {
    const cur = (await t.get(ref)).data();
    if (cur.status !== "active") throw new VoucherError("This code was already used.");
    t.update(ref, { status: "used", usedAtMs: Date.now(), usedHow: "online", usedBy: name });
  });
  try {
    const order = kiosk.orderDraft(loc.id, name, [li]);
    order.source = { name: "BBL Online" };
    order.discounts = [{ uid: "voucher", name: `Free sandwich (${code})`, type: "FIXED_PERCENTAGE", percentage: "100", scope: "LINE_ITEM" }];
    order.line_items[0].applied_discounts = [{ discount_uid: "voucher" }];
    order.metadata = { voucher: code };
    order.fulfillments[0].pickup_details = { recipient: { display_name: name, phone_number: `+1${digits.slice(-10)}` }, ...pickup, note: `FREE: voucher ${code}`.slice(0, 200) };
    const created = (await square("POST", "/orders", { idempotency_key: `v-${code}`, order })).order;
    if (((created.total_money || {}).amount || 0) !== 0) throw new Error("Order total isn't $0");
    await square("POST", `/orders/${encodeURIComponent(created.id)}/pay`, { idempotency_key: `vp-${code}`, payment_ids: [] });
    await ref.update({ orderId: created.id });
    return { ok: true, orderId: created.id, orderNumber: created.id.slice(-4).toUpperCase(), item: item.name, location: loc.name || "" };
  } catch (e) {
    await ref.update({ status: "active", usedAtMs: FieldValue.delete(), usedHow: FieldValue.delete(), usedBy: FieldValue.delete(), lastError: e.message }).catch(() => {});
    throw new VoucherError("We couldn't place your free order online. Show your code at the counter, or call 813.906.5681.");
  }
}

// Staff: redeemed in person (ring it up as a comp in Square).
async function useInPerson(b, who) {
  const { ref, code, v } = await get(b.c);
  await ref.update({ status: "used", usedAtMs: Date.now(), usedHow: "in person", usedBy: who.name || "" });
  return { ok: true, code, name: v.name };
}

module.exports = { create, info, redeem, useInPerson, VoucherError };
