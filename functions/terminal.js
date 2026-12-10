// Square Terminal for the kiosk: the kiosk sends the total to the Terminal and the customer
// taps, inserts or swipes there. If the Terminal is off, dead or left at home, the kiosk
// falls back to "pay on your phone" (QR) or a card on the iPad screen.
// Pairing (a code typed on the Terminal) is done by managers in the team app.
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { square } = require("./square");
const kiosk = require("./kiosk");
const loyalty = require("./loyalty");

const db = () => getFirestore();
const ref = () => db().collection("settings").doc("terminal");
const ID_RE = /^[A-Za-z0-9_:-]{1,80}$/;

async function all() {
  const s = await ref().get();
  return (s.exists && s.data().byLoc) || {};
}
async function deviceFor(locationId) {
  const t = (await all())[locationId];
  return t && t.deviceId ? t.deviceId : "";
}

// ---------- team app (managers) ----------
async function status() {
  const byLoc = await all();
  const out = {};
  for (const [loc, t] of Object.entries(byLoc)) {
    out[loc] = { paired: !!t.deviceId, code: t.deviceId ? "" : (t.code || ""), pairBy: t.deviceId ? "" : (t.pairBy || ""), pairedAt: t.pairedAt || "" };
  }
  return { byLoc: out };
}

// Makes a sign-in code for the Terminal. The code is typed on the Terminal's sign-in screen.
async function pair(locationId, who) {
  if (!ID_RE.test(String(locationId))) throw new kiosk.UserError("Pick a location.");
  let d;
  try {
    d = await square("POST", "/devices/codes", {
      idempotency_key: crypto.randomUUID(),
      device_code: { name: "BBL Kiosk Terminal", product_type: "TERMINAL_API", location_id: locationId },
    });
  } catch (e) { throw new kiosk.UserError("Square didn't make a code: " + String(e.message || "").replace(/^Square [^:]+: /, "").slice(0, 200)); }
  const c = d.device_code;
  await ref().set({ byLoc: { [locationId]: { codeId: c.id, code: c.code, pairBy: c.pair_by || "", deviceId: "", by: (who && who.name) || "" } } }, { merge: true });
  return { code: c.code, pairBy: c.pair_by || "" };
}

// Checks whether the code was used on the Terminal yet.
async function check(locationId) {
  const t = (await all())[locationId];
  if (!t || !t.codeId) return { paired: !!(t && t.deviceId) };
  if (t.deviceId) return { paired: true };
  const d = await square("GET", `/devices/codes/${encodeURIComponent(t.codeId)}`);
  const c = d.device_code || {};
  if (c.status === "PAIRED" && c.device_id) {
    await ref().set({ byLoc: { [locationId]: { deviceId: c.device_id, code: "", pairedAt: new Date().toISOString() } } }, { merge: true });
    return { paired: true };
  }
  return { paired: false, expired: c.status === "EXPIRED", code: t.code };
}

async function unpair(locationId) {
  if (!ID_RE.test(String(locationId))) throw new kiosk.UserError("Pick a location.");
  await ref().set({ byLoc: { [locationId]: FieldValue.delete() } }, { merge: true });
  return { ok: true };
}

// ---------- kiosk ----------
async function available(locationId) {
  return { terminal: !!(await deviceFor(locationId)) };
}

// Creates the order, then sends its total to the Terminal.
async function start({ locationId, name, cart, key, rewards, giftCode, cashier }) {
  if (typeof key !== "string" || !/^[A-Za-z0-9-]{8,40}$/.test(key)) throw new kiosk.UserError("Please try again.");
  const deviceId = await deviceFor(locationId);
  if (!deviceId) throw new kiosk.UserError("The card reader isn't set up here.");
  const menu = await kiosk.getMenu(locationId);
  const lineItems = kiosk.buildLineItems(menu, cart);
  const who = kiosk.cleanName(name);
  const extra = await loyalty.forCheckout(rewards && { ...rewards, source: "kiosk" }, menu, cart);
  const draft = await kiosk.kitchenDraft(locationId, who, lineItems);
  if (extra.metadata) draft.metadata = { ...(draft.metadata || {}), ...extra.metadata };
  if (extra.discounts) draft.discounts = extra.discounts;
  kiosk.tagCashier(draft, cashier);
  const order = (await square("POST", "/orders", { idempotency_key: `${key}-to`, order: draft })).order;
  // Gift card first (typed code or the member's wallet); the reader takes the rest.
  let hold = null;
  if (giftCode || extra.giftPhone) {
    const gc = require("./giftcards");
    hold = await gc.splitHold({ order, code: giftCode, phone: giftCode ? "" : extra.giftPhone, key, locationId });
    if (hold.rest <= 0) {
      await gc.splitFinish(order.id, hold.ids, key);
      await remember(order, locationId, cart, extra);
      return { paid: true, orderNumber: order.id.slice(-4).toUpperCase(), name: who, giftLeft: hold.left };
    }
  }
  const amount = hold ? { amount: hold.rest, currency: order.total_money.currency } : order.total_money;
  let c;
  try {
    c = (await square("POST", "/terminals/checkouts", {
    idempotency_key: `${key}-tc`,
    checkout: {
      amount_money: amount,
      ...(hold ? { payment_options: { autocomplete: false } } : {}),
      order_id: order.id,
      reference_id: who.slice(0, 40),
      note: `BBL Kiosk - ${who}`,
      deadline_duration: "PT3M",
      device_options: { device_id: deviceId, skip_receipt_screen: false, collect_signature: false, tip_settings: { allow_tipping: false } },
    },
    })).checkout;
  } catch (e) {
    if (hold) await require("./giftcards").splitUndo(hold.ids, hold.parts);
    throw e;
  }
  if (hold) await pending(c.id).set({ orderId: order.id, ids: hold.ids, parts: hold.parts, key, left: hold.left, state: "open", at: Date.now() });
  await remember(order, locationId, cart, extra);
  return { checkoutId: c.id, orderId: order.id, name: who, total: amount.amount, giftPaid: hold ? hold.giftPaid : 0 };
}

const pending = (id) => db().collection("terminalPending").doc(id);

// Kiosk orders with a rewards phone show in the member's customer app.
async function remember(order, locationId, cart, extra) {
  if (!(extra.metadata && extra.metadata.loyaltyPhone)) return;
  let locName = "";
  try { locName = ((await square("GET", `/locations/${encodeURIComponent(locationId)}`)).location || {}).name || ""; } catch (e) {}
  await require("./online").remember(order.id, "", { id: locationId, name: locName }, false, cart, extra).catch(() => {});
}

// Gift card + reader: when the reader finishes, pay the order with both; if it's canceled,
// cancel the gift part and give the money back. Runs once per checkout.
async function settle(checkoutId, c) {
  const ref = pending(checkoutId);
  const claim = await db().runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists || s.data().state !== "open") return null;
    if (c.status !== "COMPLETED" && c.status !== "CANCELED") return null;
    tx.update(ref, { state: c.status === "COMPLETED" ? "paying" : "undoing" });
    return s.data();
  });
  if (!claim) return;
  const gc = require("./giftcards");
  if (c.status === "COMPLETED") {
    try {
      await gc.splitFinish(claim.orderId, [...claim.ids, ...(c.payment_ids || [])], claim.key);
      await ref.update({ state: "paid" });
    } catch (e) {
      await ref.update({ state: "failed", err: String(e.message || "").slice(0, 300) });
      throw e;
    }
  } else {
    await gc.splitUndo(claim.ids, claim.parts);
    await ref.update({ state: "undone" });
  }
}

// Safety net (runs every minute): settles gift card + reader payments nobody finished
// (for example the kiosk was closed mid-payment).
async function sweep() {
  const q = await db().collection("terminalPending").where("state", "==", "open").limit(20).get();
  for (const d of q.docs) {
    if (Date.now() - (d.data().at || 0) < 60000) continue;
    const c = (await square("GET", `/terminals/checkouts/${encodeURIComponent(d.id)}`).catch(() => ({}))).checkout;
    if (c) await settle(d.id, c).catch(() => {});
  }
}

function money(m) { return m ? Number(m.amount) : 0; }

async function checkStatus(checkoutId) {
  if (!ID_RE.test(String(checkoutId))) throw new kiosk.UserError("Unknown payment.");
  const c = (await square("GET", `/terminals/checkouts/${encodeURIComponent(checkoutId)}`)).checkout || {};
  if (c.status === "COMPLETED" || c.status === "CANCELED") await settle(checkoutId, c);
  return { status: c.status || "", reason: c.cancel_reason || "", orderNumber: String(c.order_id || "").slice(-4).toUpperCase() };
}

async function cancel(checkoutId) {
  if (!ID_RE.test(String(checkoutId))) return { ok: true };
  await square("POST", `/terminals/checkouts/${encodeURIComponent(checkoutId)}/cancel`).catch(() => {});
  // Wait briefly for the reader to confirm, so a held gift card amount is back before paying another way.
  for (let i = 0; i < 6; i++) {
    const c = (await square("GET", `/terminals/checkouts/${encodeURIComponent(checkoutId)}`).catch(() => ({}))).checkout || {};
    if (c.status === "COMPLETED" || c.status === "CANCELED") { await settle(checkoutId, c).catch(() => {}); break; }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { ok: true };
}

module.exports = { status, pair, check, unpair, available, start, checkStatus, cancel, sweep };
