// Owner comp codes: each owner sets a private 6-digit code in the team app. Typing it on the
// kiosk makes the whole order free (100% off), logged with who comped it. Codes are stored hashed.
// 5 wrong tries locks comps for 15 minutes.
const crypto = require("crypto");
const { getFirestore } = require("firebase-admin/firestore");
const { square } = require("./square");
const kiosk = require("./kiosk");

const db = () => getFirestore();
class CompError extends Error {}
const hash = (code, salt) => crypto.scryptSync(String(code), salt, 32).toString("hex");
const LOCK = () => db().collection("settings").doc("compLock");

async function status(who) {
  const s = await db().collection("compCodes").doc(who.uid).get();
  return { hasCode: s.exists };
}

async function setCode(who, code) {
  if (!/^\d{6}$/.test(String(code || ""))) throw new CompError("Comp codes are 6 numbers.");
  const others = await db().collection("compCodes").get();
  for (const d of others.docs) if (d.id !== who.uid && hash(code, d.data().salt) === d.data().hash) throw new CompError("Pick a different code.");
  const salt = crypto.randomBytes(8).toString("hex");
  await db().collection("compCodes").doc(who.uid).set({ name: who.name || "", salt, hash: hash(code, salt), setAt: Date.now() });
  return { ok: true };
}

// Which owner does this code belong to? Only active owners count.
async function check(code) {
  const lock = (await LOCK().get()).data() || {};
  if ((lock.until || 0) > Date.now()) throw new CompError("Too many wrong codes. Try again in a few minutes.");
  if (/^\d{6}$/.test(String(code || ""))) {
    const codes = await db().collection("compCodes").get();
    for (const d of codes.docs) {
      if (hash(code, d.data().salt) !== d.data().hash) continue;
      const staff = await db().collection("staff").doc(d.id).get();
      if (!staff.exists || staff.data().role !== "owner" || staff.data().active === false) break;
      await LOCK().set({ fails: 0, until: 0 });
      return { uid: d.id, name: staff.data().name || d.data().name || "Owner" };
    }
  }
  const fails = (lock.fails || 0) + 1;
  await LOCK().set({ fails: fails >= 5 ? 0 : fails, until: fails >= 5 ? Date.now() + 15 * 60000 : 0 });
  throw new CompError("That code didn't work.");
}

// Creates the kiosk order at $0 and settles it, like a free-sandwich voucher.
async function compOrder({ locationId, name, cart, code, key }) {
  if (typeof key !== "string" || !/^[A-Za-z0-9-]{8,40}$/.test(key)) throw new CompError("Please try again.");
  const owner = await check(code);
  const menu = await kiosk.getMenu(locationId);
  const lineItems = kiosk.buildLineItems(menu, cart);
  const who = kiosk.cleanName(name);
  const order = kiosk.orderDraft(locationId, who, lineItems);
  order.discounts = [{ uid: "comp", name: `Comp (${owner.name})`, type: "FIXED_PERCENTAGE", percentage: "100", scope: "ORDER" }];
  order.metadata = { comp: owner.name.slice(0, 60) };
  order.fulfillments[0].pickup_details.note = `COMP by ${owner.name}`.slice(0, 200);
  const created = (await square("POST", "/orders", { idempotency_key: `${key}-c`, order })).order;
  if (((created.total_money || {}).amount || 0) !== 0) throw new Error("Comp order total isn't $0");
  await square("POST", `/orders/${encodeURIComponent(created.id)}/pay`, { idempotency_key: `${key}-cp`, payment_ids: [] });
  const value = (created.line_items || []).reduce((a, l) => a + Number((l.gross_sales_money || {}).amount || 0), 0);
  await db().collection("comps").add({ at: Date.now(), by: owner.name, byUid: owner.uid, orderId: created.id, locationId, name: who, valueCents: value });
  return { orderNumber: created.id.slice(-4).toUpperCase(), name: who, comp: true, by: owner.name };
}

module.exports = { status, setCode, compOrder, CompError };
