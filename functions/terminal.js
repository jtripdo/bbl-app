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
async function start({ locationId, name, cart, key, rewards }) {
  if (typeof key !== "string" || !/^[A-Za-z0-9-]{8,40}$/.test(key)) throw new kiosk.UserError("Please try again.");
  const deviceId = await deviceFor(locationId);
  if (!deviceId) throw new kiosk.UserError("The card reader isn't set up here.");
  const menu = await kiosk.getMenu(locationId);
  const lineItems = kiosk.buildLineItems(menu, cart);
  const who = kiosk.cleanName(name);
  const extra = await loyalty.forCheckout(rewards && { ...rewards, source: "kiosk" }, menu, cart);
  const draft = kiosk.orderDraft(locationId, who, lineItems);
  if (extra.metadata) draft.metadata = { ...(draft.metadata || {}), ...extra.metadata };
  if (extra.discounts) draft.discounts = extra.discounts;
  const order = (await square("POST", "/orders", { idempotency_key: `${key}-to`, order: draft })).order;
  const c = (await square("POST", "/terminals/checkouts", {
    idempotency_key: `${key}-tc`,
    checkout: {
      amount_money: order.total_money,
      order_id: order.id,
      reference_id: who.slice(0, 40),
      note: `BBL Kiosk - ${who}`,
      deadline_duration: "PT3M",
      device_options: { device_id: deviceId, skip_receipt_screen: false, collect_signature: false, tip_settings: { allow_tipping: false } },
    },
  })).checkout;
  // Kiosk orders with a rewards phone show in the member's customer app.
  if (extra.metadata && extra.metadata.loyaltyPhone) {
    let locName = "";
    try { locName = ((await square("GET", `/locations/${encodeURIComponent(locationId)}`)).location || {}).name || ""; } catch (e) {}
    await require("./online").remember(order.id, "", { id: locationId, name: locName }, false, cart, extra).catch(() => {});
  }
  return { checkoutId: c.id, orderId: order.id, name: who, total: money(order.total_money) };
}

function money(m) { return m ? Number(m.amount) : 0; }

async function checkStatus(checkoutId) {
  if (!ID_RE.test(String(checkoutId))) throw new kiosk.UserError("Unknown payment.");
  const c = (await square("GET", `/terminals/checkouts/${encodeURIComponent(checkoutId)}`)).checkout || {};
  return { status: c.status || "", reason: c.cancel_reason || "", orderNumber: String(c.order_id || "").slice(-4).toUpperCase() };
}

async function cancel(checkoutId) {
  if (!ID_RE.test(String(checkoutId))) return { ok: true };
  await square("POST", `/terminals/checkouts/${encodeURIComponent(checkoutId)}/cancel`).catch(() => {});
  return { ok: true };
}

module.exports = { status, pair, check, unpair, available, start, checkStatus, cancel };
