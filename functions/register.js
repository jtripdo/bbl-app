// Cashier mode ("register"): any staff member rings up orders on a phone or iPad.
// - Each person sets their own 4-number cashier PIN in the team app (separate from the time clock PIN).
// - Signing in on a device opens a session: who, which device, which location. Every order rung
//   during it is tagged with the cashier's name (Square order + kitchen ticket note).
// - Owners can comp a check with their private 6-number owner code; reason VIP; logged.
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { square } = require("./square");
const kiosk = require("./kiosk");

const db = () => getFirestore();
class RegError extends Error {}
const hash = (code, salt) => crypto.scryptSync(String(code), salt, 32).toString("hex");
const SESSION_HOURS = 14;

// ---------- cashier PINs (team app) ----------
async function pinStatus(who) {
  return { hasPin: (await db().collection("cashierPins").doc(who.uid).get()).exists };
}
async function setPin(who, pin) {
  if (!/^\d{4}$/.test(String(pin || ""))) throw new RegError("Cashier PINs are 4 numbers.");
  const all = await db().collection("cashierPins").get();
  for (const d of all.docs) if (d.id !== who.uid && hash(pin, d.data().salt) === d.data().hash) throw new RegError("That PIN is taken. Pick a different one.");
  const salt = crypto.randomBytes(8).toString("hex");
  await db().collection("cashierPins").doc(who.uid).set({ name: who.name || "", salt, hash: hash(pin, salt), setAt: Date.now() });
  return { ok: true };
}
async function clearPin(uid) {
  await db().collection("cashierPins").doc(String(uid || "x")).delete();
  const s = await db().collection("cashierSessions").where("uid", "==", String(uid || "x")).where("active", "==", true).get();
  await Promise.all(s.docs.map((d) => d.ref.update({ active: false, endedAt: Date.now(), endedBy: "PIN reset" })));
  return { ok: true };
}
// Managers: who has a PIN, and who is signed in where right now.
async function overview() {
  const [staff, pins, sess] = await Promise.all([
    db().collection("staff").get(),
    db().collection("cashierPins").get(),
    db().collection("cashierSessions").where("active", "==", true).get(),
  ]);
  const has = new Set(pins.docs.map((d) => d.id));
  const cutoff = Date.now() - SESSION_HOURS * 3600e3;
  return {
    team: staff.docs.filter((d) => d.data().active !== false).map((d) => ({ uid: d.id, name: d.data().name || "", hasPin: has.has(d.id) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    now: sess.docs.map((d) => ({ id: d.id, ...d.data() })).filter((s) => (s.lastAt || 0) > cutoff)
      .map((s) => ({ name: s.name, device: s.device, location: s.locationName || "", start: s.start, lastAt: s.lastAt, orders: s.orders || 0 }))
      .sort((a, b) => b.lastAt - a.lastAt),
  };
}

// ---------- sessions (register device) ----------
async function login({ pin, locationId, locationName, device }) {
  if (!/^\d{4}$/.test(String(pin || ""))) throw new RegError("Type your 4-number cashier PIN.");
  const pins = await db().collection("cashierPins").get();
  const hit = pins.docs.find((d) => hash(pin, d.data().salt) === d.data().hash);
  if (!hit) throw new RegError("That PIN didn't work.");
  const st = await db().collection("staff").doc(hit.id).get();
  if (!st.exists || st.data().active === false) throw new RegError("That PIN didn't work.");
  const name = String(st.data().name || hit.data().name || "Team").slice(0, 40);
  const dev = String(device || "Register").slice(0, 40);
  // One cashier per device: end whoever was signed in on this device before.
  const prev = await db().collection("cashierSessions").where("device", "==", dev).where("active", "==", true).get();
  await Promise.all(prev.docs.map((d) => d.ref.update({ active: false, endedAt: Date.now(), endedBy: "next cashier" })));
  const ref = await db().collection("cashierSessions").add({
    uid: hit.id, name, device: dev, locationId: String(locationId || ""), locationName: String(locationName || "").slice(0, 60),
    start: Date.now(), lastAt: Date.now(), orders: 0, active: true,
  });
  return { session: ref.id, name };
}
async function logout(id) {
  if (!/^[A-Za-z0-9]{10,40}$/.test(String(id || ""))) return { ok: true };
  await db().collection("cashierSessions").doc(id).update({ active: false, endedAt: Date.now(), endedBy: "signed out" }).catch(() => {});
  return { ok: true };
}
// Checks the session on every order call; returns the cashier, or throws so the device asks for the PIN again.
async function session(id, locationId) {
  if (!/^[A-Za-z0-9]{10,40}$/.test(String(id || ""))) throw new RegError("Please sign in again.");
  const ref = db().collection("cashierSessions").doc(id);
  const s = await ref.get();
  const d = s.exists ? s.data() : null;
  if (!d || !d.active || Date.now() - (d.lastAt || 0) > SESSION_HOURS * 3600e3 || (locationId && d.locationId && d.locationId !== locationId)) {
    throw new RegError("Please sign in again.");
  }
  await ref.update({ lastAt: Date.now() }).catch(() => {});
  return { id, uid: d.uid, name: d.name, device: d.device };
}
async function counted(id) { await db().collection("cashierSessions").doc(id).update({ orders: FieldValue.increment(1), lastAt: Date.now() }).catch(() => {}); }

// ---------- owner comp codes ----------
const LOCK = () => db().collection("settings").doc("compLock");
async function compStatus(who) { return { hasCode: (await db().collection("compCodes").doc(who.uid).get()).exists }; }
async function setCompCode(who, code) {
  if (!/^\d{6}$/.test(String(code || ""))) throw new RegError("Owner codes are 6 numbers.");
  const others = await db().collection("compCodes").get();
  for (const d of others.docs) if (d.id !== who.uid && hash(code, d.data().salt) === d.data().hash) throw new RegError("Pick a different code.");
  const salt = crypto.randomBytes(8).toString("hex");
  await db().collection("compCodes").doc(who.uid).set({ name: who.name || "", salt, hash: hash(code, salt), setAt: Date.now() });
  return { ok: true };
}
async function checkOwner(code) {
  const lock = (await LOCK().get()).data() || {};
  if ((lock.until || 0) > Date.now()) throw new RegError("Too many wrong codes. Try again in a few minutes.");
  if (/^\d{6}$/.test(String(code || ""))) {
    const codes = await db().collection("compCodes").get();
    for (const d of codes.docs) {
      if (hash(code, d.data().salt) !== d.data().hash) continue;
      const st = await db().collection("staff").doc(d.id).get();
      if (!st.exists || st.data().role !== "owner" || st.data().active === false) break;
      await LOCK().set({ fails: 0, until: 0 });
      return { uid: d.id, name: st.data().name || d.data().name || "Owner" };
    }
  }
  const fails = (lock.fails || 0) + 1;
  await LOCK().set({ fails: fails >= 5 ? 0 : fails, until: fails >= 5 ? Date.now() + 15 * 60000 : 0 });
  throw new RegError("That owner code didn't work.");
}
const REASONS = ["VIP"];
// Creates the order at $0 (100% off) and settles it; shows on the kitchen screen like any paid order.
async function comp({ locationId, name, cart, code, reason, key, cashier }) {
  if (typeof key !== "string" || !/^[A-Za-z0-9-]{8,40}$/.test(key)) throw new RegError("Please try again.");
  if (!REASONS.includes(reason)) throw new RegError("Pick a reason.");
  const owner = await checkOwner(code);
  const menu = await kiosk.getMenu(locationId);
  const lineItems = kiosk.buildLineItems(menu, cart);
  const who = kiosk.cleanName(name);
  const order = kiosk.tagCashier(await kiosk.kitchenDraft(locationId, who, lineItems), cashier, `COMP (${reason}) by ${owner.name}`);
  order.discounts = [{ uid: "comp", name: `Comp: ${reason} (${owner.name})`, type: "FIXED_PERCENTAGE", percentage: "100", scope: "ORDER" }];
  order.metadata = { ...(order.metadata || {}), comp: owner.name.slice(0, 60), compReason: reason };
  const created = (await square("POST", "/orders", { idempotency_key: `${key}-c`, order })).order;
  if (Number((created.total_money || {}).amount || 0) !== 0) throw new Error("Comp order total isn't $0");
  await square("POST", `/orders/${encodeURIComponent(created.id)}/pay`, { idempotency_key: `${key}-cp`, payment_ids: [] });
  const value = (created.line_items || []).reduce((a, l) => a + Number((l.gross_sales_money || {}).amount || 0), 0);
  await db().collection("comps").add({ at: Date.now(), by: owner.name, byUid: owner.uid, reason, orderId: created.id, locationId, name: who, valueCents: value, cashier: cashier ? cashier.name : "" });
  if (cashier) await counted(cashier.id);
  return { orderNumber: created.id.slice(-4).toUpperCase(), name: who, comp: true, by: owner.name };
}

module.exports = { RegError, pinStatus, setPin, clearPin, overview, login, logout, session, counted, compStatus, setCompCode, comp, REASONS };
