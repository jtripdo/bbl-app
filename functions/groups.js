// Office group orders: one person starts a group, shares a link, everyone adds their own
// food (with their name), and the organizer pays once. Each item reaches the kitchen
// labeled "For <name>". Stored in "groups" (server-only).
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { square } = require("./square");
const kiosk = require("./kiosk");
const online = require("./online");

const db = () => getFirestore();
const SITE = "https://{{brand.site}}";
const MAX_ENTRIES = 60;
const MAX_LINES = 90;
class GroupError extends Error {}
const tok = (n = 12) => crypto.randomBytes(n).toString("base64url");
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const okId = (s) => /^[A-Za-z0-9_-]{6,40}$/.test(String(s || ""));

async function getGroup(id) {
  if (!okId(id)) throw new GroupError("This group link isn't right.");
  const s = await db().collection("groups").doc(id).get();
  if (!s.exists) throw new GroupError("This group order doesn't exist (or was deleted).");
  return { ref: s.ref, g: s.data() };
}
const isAdmin = (g, a) => !!a && a === g.admin;

async function create(b) {
  const name = kiosk.cleanName(b.name);
  const digits = String(b.phone || "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 11) throw new GroupError("Please enter a 10-digit phone number.");
  const loc = (await online.onlineLocations()).find((l) => l.id === b.locationId);
  if (!loc) throw new GroupError("Please choose where you'll pick up.");
  const id = tok(9), admin = tok(18);
  const title = clean(b.title, 60) || `${name}'s group order`;
  await db().collection("groups").doc(id).set({
    title, organizer: name, phone: `+1${digits.slice(-10)}`, locationId: loc.id, locationName: loc.name || "",
    deadline: clean(b.deadline, 40), note: clean(b.note, 200), admin, status: "open", entries: [], atMs: Date.now(), at: FieldValue.serverTimestamp(),
  });
  return { id, admin, share: `${SITE}/group.html?g=${id}`, manage: `${SITE}/group.html?g=${id}&a=${admin}` };
}

async function pickupOptions(locId) {
  const loc = (await online.onlineLocations()).find((l) => l.id === locId);
  if (!loc) return { asap: false, slots: [] };
  const a = await online.availabilityFor(loc).catch(() => null);
  return a ? { asap: a.asap, slots: a.slots } : { asap: false, slots: [] };
}

// What anyone with the link sees (the organizer also gets totals per person).
async function view(q) {
  const { g } = await getGroup(q.g);
  const admin = isAdmin(g, q.a);
  const menu = await kiosk.getMenu(g.locationId);
  return {
    title: g.title, organizer: g.organizer, locationName: g.locationName, locationId: g.locationId, deadline: g.deadline, note: g.note, status: g.status,
    admin,
    entries: (g.entries || []).map((e) => ({ id: e.id, name: e.name, items: e.items, subtotal: e.subtotal, mine: !!q.e && q.e === e.edit })),
    menu: { categories: menu.categories, items: menu.items.filter((i) => !(i.categoryNames || []).some((n) => /cater/i.test(n))) },
    ...(admin ? { orderId: g.orderId || "", pickup: await pickupOptions(g.locationId) } : {}),
  };
}

// Someone adds their food. Validated against the live menu (prices come from Square).
async function add(b) {
  const { ref, g } = await getGroup(b.g);
  if (g.status !== "open") throw new GroupError("This group order is closed.");
  const name = clean(b.name, 30);
  if (!name) throw new GroupError("Please enter your name.");
  const menu = await kiosk.getMenu(g.locationId);
  kiosk.buildLineItems(menu, b.cart, 10); // throws if anything is invalid or sold out
  const items = b.cart.map((l) => {
    const it = menu.items.find((i) => i.variations.some((v) => v.id === l.variationId));
    const v = it.variations.find((x) => x.id === l.variationId);
    const mods = it.modifierLists.flatMap((m) => m.modifiers).filter((m) => (l.modifierIds || []).includes(m.id));
    return { variationId: l.variationId, modifierIds: (l.modifierIds || []).slice(0, 20), qty: Math.floor(Number(l.qty)), name: it.name, variation: v.name !== "Regular" ? v.name : "", mods: mods.map((m) => m.name), each: v.price + mods.reduce((a, m) => a + (m.price || 0), 0) };
  });
  const subtotal = items.reduce((a, i) => a + i.each * i.qty, 0);
  const edit = tok(9);
  const entry = { id: tok(6), name, items, subtotal, edit, atMs: Date.now() };
  await db().runTransaction(async (t) => {
    const cur = (await t.get(ref)).data();
    if (cur.status !== "open") throw new GroupError("This group order is closed.");
    if ((cur.entries || []).length >= MAX_ENTRIES) throw new GroupError("This group order is full.");
    t.update(ref, { entries: [...(cur.entries || []), entry] });
  });
  return { ok: true, entryId: entry.id, edit };
}

async function remove(b) {
  const { ref, g } = await getGroup(b.g);
  if (g.status !== "open") throw new GroupError("This group order is closed.");
  const e = (g.entries || []).find((x) => x.id === b.entryId);
  if (!e) return { ok: true };
  if (!isAdmin(g, b.a) && b.e !== e.edit) throw new GroupError("Only the organizer (or the person who added it) can remove this.");
  await ref.update({ entries: g.entries.filter((x) => x.id !== b.entryId) });
  return { ok: true };
}

// Organizer pays for everything in one Square checkout.
async function checkout(b) {
  const { ref, g } = await getGroup(b.g);
  if (!isAdmin(g, b.a)) throw new GroupError("Only the organizer can check out.");
  if (g.status === "paid") throw new GroupError("This group order is already paid.");
  // A checkout was started before: if it got paid (organizer closed the tab), say so instead of charging twice.
  if (g.orderId) {
    const prev = ((await square("GET", `/orders/${encodeURIComponent(g.orderId)}`).catch(() => null)) || {}).order || {};
    if (prev.state === "COMPLETED" || (prev.tenders || []).length > 0) { await ref.update({ status: "paid" }); throw new GroupError("This group order is already paid."); }
  }
  const entries = g.entries || [];
  if (!entries.length) throw new GroupError("No one has added anything yet.");
  const loc = (await online.onlineLocations()).find((l) => l.id === g.locationId);
  if (!loc) throw new GroupError("That location isn't taking online orders.");
  const av = await online.availabilityFor(loc);
  let pickup;
  if (b.pickupAt === "ASAP") {
    if (!av.asap) throw new GroupError("ASAP isn't available right now. Please pick a time.");
    pickup = { schedule_type: "ASAP", prep_time_duration: `PT${Math.max(online.PREP_MIN, 20)}M` };
  } else {
    const slot = (av.slots || []).find((s) => s.at === b.pickupAt);
    if (!slot) throw new GroupError("That pickup time is no longer available. Please pick another.");
    pickup = { schedule_type: "SCHEDULED", pickup_at: slot.at };
  }
  const menu = await kiosk.getMenu(loc.id);
  const lines = [];
  for (const e of entries) {
    const lis = kiosk.buildLineItems(menu, e.items.map((i) => ({ variationId: i.variationId, modifierIds: i.modifierIds, qty: i.qty })), 10);
    lis.forEach((li) => { li.note = `For ${e.name}`.slice(0, 50); lines.push(li); });
  }
  if (lines.length > MAX_LINES) throw new GroupError("This group order is too big for one checkout. Remove a few items or call us for catering.");
  const order = kiosk.orderDraft(loc.id, g.organizer, lines);
  order.source = { name: "BBL Online" };
  order.metadata = { group: ref.id, loyaltyPhone: g.phone.slice(-10) };
  order.fulfillments[0].pickup_details = {
    recipient: { display_name: `${g.organizer} (group)`, phone_number: g.phone },
    ...pickup,
    note: `GROUP ORDER · ${entries.length} people · ${g.title}`.slice(0, 200),
  };
  const data = await square("POST", "/online-checkout/payment-links", {
    idempotency_key: `g-${ref.id}-${entries.length}-${lines.length}-${String(b.pickupAt).slice(0, 20)}`.slice(0, 45),
    order,
    checkout_options: { allow_tipping: true, redirect_url: `${SITE}/group.html?g=${ref.id}&a=${g.admin}&paid=1`, accepted_payment_methods: { apple_pay: true, google_pay: true, cash_app_pay: true } },
    pre_populated_data: { buyer_phone_number: g.phone },
    payment_note: `BBL Group order - ${g.organizer}`,
  });
  // Only one live checkout link per group: close the old one (unpaid, checked above).
  if (g.linkId && g.linkId !== data.payment_link.id) await square("DELETE", `/online-checkout/payment-links/${encodeURIComponent(g.linkId)}`).catch(() => {});
  await ref.update({ status: "checkout", orderId: data.payment_link.order_id, linkId: data.payment_link.id || "" });
  return { url: data.payment_link.url, orderId: data.payment_link.order_id };
}

// Back to open if they left Square checkout without paying; marks paid once Square says so.
async function paid(q) {
  const { ref, g } = await getGroup(q.g);
  if (!isAdmin(g, q.a)) throw new GroupError("Only the organizer can see this.");
  if (!g.orderId) return { paid: false };
  const o = ((await square("GET", `/orders/${encodeURIComponent(g.orderId)}`)) || {}).order || {};
  const isPaid = o.state === "COMPLETED" || (o.tenders || []).length > 0;
  if (isPaid && g.status !== "paid") await ref.update({ status: "paid" });
  if (!isPaid && g.status === "checkout" && q.reopen) await ref.update({ status: "open" });
  return { paid: isPaid, orderId: g.orderId, orderNumber: String(g.orderId).slice(-4).toUpperCase() };
}

// Square's payment notice (webhook): mark the group paid even if the organizer never came back to the page.
async function onOrder(order) {
  const id = order && order.metadata && order.metadata.group;
  if (!id || !okId(id)) return;
  const isPaid = order.state === "COMPLETED" || (order.tenders || []).length > 0;
  if (!isPaid) return;
  const ref = db().collection("groups").doc(id), s = await ref.get();
  if (s.exists && s.data().status !== "paid" && s.data().orderId === order.id) await ref.update({ status: "paid", paidAt: Date.now() });
}

module.exports = { create, view, add, remove, checkout, paid, onOrder, GroupError };
