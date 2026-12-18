// Online ordering: only BBL @ Pasta Packs and BBL Pop Ups, only during their
// Square business hours, pickup ASAP or later today. Payment happens on
// Square's hosted checkout page (Apple Pay, Google Pay, Cash App, card).
const { square } = require("./square");
const kiosk = require("./kiosk");
const loyalty = require("./loyalty");

const ONLINE_LOCATIONS = ["{{brand.square.counterLocation}}", "{{brand.square.popupsLocation}}"]; // Pasta Packs, Pop Ups
const POP_UPS = "{{brand.square.popupsLocation}}";
const PREORDER_DAYS = 365;         // pop-ups can be pre-ordered as soon as they are on the calendar
const DEFAULT_POPUP_HOURS = 3;     // used when a pop-up has no end time
const PREP_MIN = 15;      // earliest pickup = now + this
const SLOT_MIN = 15;      // pickup times every 15 minutes
const ASAP_CUTOFF_MIN = 5; // stop ASAP orders this close to closing
const SITE = "https://{{brand.site}}/order.html";
const APP_RETURN = "https://{{brand.site}}/order.html?app=1&paid=1";
const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

// ---------- time zone helpers ----------
function parts(ts, tz) {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", weekday: "short",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
  const p = Object.fromEntries(f.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return {
    y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute,
    dow: DAYS[["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday)],
  };
}

function offsetAt(ts, tz) {
  const p = parts(ts, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Math.floor(ts / 60000) * 60000;
}

// Local wall time in `tz` -> UTC milliseconds.
function zoned(y, m, d, h, mi, tz) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let ts = guess - offsetAt(guess, tz);
  ts = guess - offsetAt(ts, tz);
  return ts;
}

function hm(str) {
  const [h, m] = String(str || "0:0").split(":").map(Number);
  return [h || 0, m || 0];
}

function label(ts, tz, withDay) {
  return new Date(ts).toLocaleString("en-US", {
    timeZone: tz, hour: "numeric", minute: "2-digit",
    ...(withDay ? { weekday: "short" } : {}),
  });
}

// Open windows (UTC ms) for the local day that is `offsetDays` from today.
function windowsForDayRaw(periods, tz, now, offsetDays) {
  const today = parts(now, tz);
  const base = Date.UTC(today.y, today.m - 1, today.d) + offsetDays * 86400000;
  const day = new Date(base);
  const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate();
  const dow = DAYS[day.getUTCDay()];
  return periods
    .filter((p) => p.day_of_week === dow)
    .map((p) => {
      const [sh, sm] = hm(p.start_local_time);
      const [eh, em] = hm(p.end_local_time);
      const start = zoned(y, m, d, sh, sm, tz);
      let end = zoned(y, m, d, eh, em, tz);
      if (end <= start) end += 86400000; // closes after midnight
      return { start, end };
    })
    .sort((a, b) => a.start - b.start);
}

// What a customer can do at this location right now.
function availability(loc, now = Date.now(), closed = []) {
  const tz = loc.timezone || "{{brand.timezone}}";
  const periods = (loc.business_hours && loc.business_hours.periods) || [];
  // Days the owners marked closed (team app → Online ordering → Closed days) are skipped.
  const dk = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(t));
  const windowsForDay = (p, z, n, i) => windowsForDayRaw(p, z, n, i).filter((w) => !closed.includes(dk(w.start)));
  const today = windowsForDay(periods, tz, now, 0);
  // Late-night windows that started yesterday and are still going.
  const spill = windowsForDay(periods, tz, now, -1).filter((w) => w.end > now);
  const windows = [...spill, ...today];

  const openNow = windows.some((w) => now >= w.start && now < w.end);
  const asap = windows.some((w) => now >= w.start && now < w.end - ASAP_CUTOFF_MIN * 60000);

  const slots = [];
  const step = SLOT_MIN * 60000;
  for (const w of windows) {
    let t = Math.max(w.start, now + PREP_MIN * 60000);
    t = Math.ceil(t / step) * step;
    for (; t < w.end; t += step) {
      if (!slots.some((s) => s.at === t)) slots.push({ at: t, label: label(t, tz) });
    }
  }

  // Pre-order ahead: the next few open days (within two weeks), each slot labeled with its day.
  // Days the owners marked closed are already skipped by windowsForDay.
  const AHEAD_OPEN_DAYS = 4;
  let aheadDay = "", openDays = 0;
  for (let i = 1; i < 15 && openDays < AHEAD_OPEN_DAYS; i++) {
    const before = slots.length;
    for (const w of windowsForDay(periods, tz, now, i)) {
      let t = Math.ceil(Math.max(w.start, now + PREP_MIN * 60000) / step) * step;
      for (; t < w.end; t += step) if (!slots.some((s) => s.at === t)) slots.push({ at: t, label: label(t, tz), day: dayLabel(t, tz) });
    }
    if (slots.length > before) { openDays++; if (!aheadDay && !before) aheadDay = dayLabel(slots[before].at, tz); }
  }

  let nextOpen = "";
  if (!openNow) {
    for (let i = 0; i < 15 && !nextOpen; i++) {
      const w = windowsForDay(periods, tz, now, i).find((x) => x.start > now);
      if (w) nextOpen = i === 0 ? "Today " + label(w.start, tz) : i === 1 ? label(w.start, tz, true) : `${dayLabel(w.start, tz)}, ${label(w.start, tz)}`;
    }
  }

  const hoursToday = today.map((w) => `${label(w.start, tz)} – ${label(w.end, tz)}`).join(", ");

  return {
    openNow,
    asap,
    canOrder: asap || slots.length > 0,
    slots: slots.map((s) => ({ at: new Date(s.at).toISOString(), label: s.label, ...(s.day ? { day: s.day } : {}) })),
    aheadDay,
    nextOpen,
    hoursToday,
    hasHours: periods.length > 0,
  };
}

// ---------- Pop-ups: hours come from the pop-up calendar in the BBL app ----------
let evCache = { at: 0, list: [] };
// Closed days: public doc site/closed {dates:["YYYY-MM-DD"], note}, set from the team app.
let closedCache = { at: 0, dates: [] };
async function closedDates() {
  if (Date.now() - closedCache.at < 60000) return closedCache.dates;
  const { getFirestore } = require("firebase-admin/firestore");
  const d = await getFirestore().collection("site").doc("closed").get().catch(() => null);
  const dates = (d && d.exists && Array.isArray(d.data().dates)) ? d.data().dates.filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)) : [];
  closedCache = { at: Date.now(), dates };
  return dates;
}
const atCounter = (e) => /pasta\s*packs|4334\s+s\.?\s+manhattan/i.test(`${e.location || ""} ${e.title || ""}`);

async function popupEvents() {
  const closed = await closedDates().catch(() => []);
  if (Date.now() - evCache.at < 60000) return evCache.list.filter((e) => !(closed.includes(e.date) && atCounter(e)));
  const { getFirestore } = require("firebase-admin/firestore");
  const snap = await getFirestore().collection("events").where("popup", "==", true).get();
  evCache = {
    at: Date.now(),
    list: snap.docs.map((d) => d.data())
      .filter((e) => e.active !== false && e.preorder !== false && !e.soldOut && /^\d{4}-\d{2}-\d{2}$/.test(e.date || "") && /^\d{1,2}:\d{2}$/.test(e.time || "")),
  };
  return evCache.list.filter((e) => !(closed.includes(e.date) && atCounter(e)));
}

// A Pasta Packs "pop-up" on a day the counter is normally open is just the counter: people order it
// under Pasta Packs, so it isn't listed again as a pop-up. Special events there on other days still are.
const WD = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
async function notCounterDays(list) {
  const counter = (await onlineLocations().catch(() => [])).find((l) => l.id === COUNTER);
  const open = new Set(((counter && counter.business_hours && counter.business_hours.periods) || []).map((p) => p.day_of_week));
  if (!open.size) return list;
  return list.filter((e) => !(atCounter(e) && e.kds !== "popups" && open.has(WD[new Date(e.date + "T12:00:00Z").getUTCDay()])));
}

function dayLabel(ts, tz) {
  return new Date(ts).toLocaleDateString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" });
}

// Which kitchen screen gets a pop-up's tickets. A pop-up at Pasta Packs is cooked in the Pasta Packs
// kitchen, so its orders go to that KDS. The team app can override it per pop-up (e.kds "counter" / "popups").
const COUNTER = "{{brand.square.counterLocation}}";
function kitchenFor(e) {
  if (e.kds === "counter") return COUNTER;
  if (e.kds === "popups") return "";
  return /pasta\s*packs|4334\s+s\.?\s+manhattan/i.test(`${e.location || ""} ${e.title || ""}`) ? COUNTER : "";
}

// Kiosk and register at the Pop Ups location: which kitchen screen gets today's tickets.
// A pop-up held at Pasta Packs today → the Pasta Packs KDS (same rule as online pre-orders). "" = its own.
async function kitchenNow(locId, now = Date.now()) {
  if (locId !== POP_UPS) return "";
  const { getFirestore } = require("firebase-admin/firestore");
  const tz = "{{brand.timezone}}";
  const day = new Date(now).toLocaleDateString("en-CA", { timeZone: tz });
  const snap = await getFirestore().collection("events").where("date", "==", day).get();
  const list = snap.docs.map((d) => d.data()).filter((e) => e.popup && e.active !== false);
  if (!list.length) return "";
  const p = parts(now, tz), mins = p.h * 60 + p.mi;
  const m = (t) => { const [h, mi] = String(t || "").split(":").map(Number); return isNaN(h) ? null : h * 60 + (mi || 0); };
  const live = list.find((e) => { const a = m(e.time), b = m(e.endTime); return a != null && mins >= a - 60 && mins <= (b != null ? b : a + 240) + 30; });
  return kitchenFor(live || list[0]);
}

function popupAvailability(loc, events, now = Date.now(), full = {}) {
  const tz = loc.timezone || "{{brand.timezone}}";
  const today = parts(now, tz);
  const todayKey = `${today.y}-${String(today.m).padStart(2, "0")}-${String(today.d).padStart(2, "0")}`;
  const lastKey = new Date(Date.UTC(today.y, today.m - 1, today.d) + PREORDER_DAYS * 86400000).toISOString().slice(0, 10);
  const step = SLOT_MIN * 60000;
  let asap = false;
  let asapPlace = "";
  let asapId = "";

  const popups = events
    .filter((e) => e.date >= todayKey && e.date <= lastKey)
    .map((e) => {
      const [y, m, d] = e.date.split("-").map(Number);
      const [sh, sm] = hm(e.time);
      const start = zoned(y, m, d, sh, sm, tz);
      let end = start + DEFAULT_POPUP_HOURS * 3600000;
      if (e.endTime) {
        const [eh, em] = hm(e.endTime);
        end = zoned(y, m, d, eh, em, tz);
        if (end <= start) end += 86400000;
      }
      if (now >= start && now < end - ASAP_CUTOFF_MIN * 60000) { asap = true; asapPlace = e.location || ""; asapId = `${e.date}T${e.time}`; }
      const slots = [];
      let t = Math.ceil(Math.max(start, now + PREP_MIN * 60000) / step) * step;
      for (; t < end; t += step) { const iso = new Date(t).toISOString(); if (!full[iso]) slots.push({ at: iso, label: label(t, tz) }); }
      return {
        id: `${e.date}T${e.time}`,
        date: e.date,
        today: e.date === todayKey,
        day: e.date === todayKey ? "Today" : dayLabel(start, tz),
        place: e.location || "",
        title: e.title || "Pop-up",
        hours: `${label(start, tz)} – ${label(end, tz)}`,
        extras: Array.isArray(e.extraItems) ? e.extraItems.map(String).slice(0, 50) : [],
        kitchen: kitchenFor(e),
        start,
        slots,
      };
    })
    .filter((p) => p.slots.length)
    .sort((a, b) => a.start - b.start);

  const next = popups[0];
  return {
    openNow: asap,
    asap,
    asapPlace,
    asapId,
    canOrder: popups.length > 0,
    popups: popups.map(({ start, ...rest }) => rest),
    slots: popups.flatMap((p) => p.slots.map((s) => ({ ...s, label: `${p.day} · ${s.label}`, popupId: p.id }))),
    nextOpen: next && !asap ? `${next.day} ${next.hours.split(" – ")[0]}` : "",
    hoursToday: popups.filter((p) => p.today).map((p) => p.hours).join(", "),
    hasHours: true,
  };
}

// ---------- pop-up pickup limits ----------
// Paid pre-orders per 15-minute pickup time are counted (slotCounts). When a time hits the
// limit (settings/slots.perSlot, set in the team app; 0 = no limit) it disappears from checkout.
const db = () => require("firebase-admin/firestore").getFirestore();
async function slotLimit() {
  const s = await db().collection("settings").doc("slots").get().catch(() => null);
  const n = s && s.exists ? Number(s.data().perSlot) : 0;
  return n > 0 ? Math.floor(n) : 0;
}
async function fullSlots() {
  const cap = await slotLimit();
  if (!cap) return {};
  const snap = await db().collection("slotCounts").where("loc", "==", POP_UPS).get();
  const out = {};
  for (const d of snap.docs) { const x = d.data(); if (Object.keys(x.orders || {}).length >= cap) out[x.at] = true; }
  return out;
}
// Called from the Square webhook for every order: counts paid, scheduled pop-up pre-orders.
async function countSlot(order) {
  if (!order || (order.location_id !== POP_UPS && !(order.metadata && order.metadata.popup === "1"))) return;
  const d = ((order.fulfillments || [])[0] || {}).pickup_details || {};
  if (d.schedule_type !== "SCHEDULED" || !d.pickup_at) return;
  const paid = order.state === "COMPLETED" || (order.tenders || []).length > 0;
  const at = new Date(Date.parse(d.pickup_at)).toISOString();
  const ref = db().collection("slotCounts").doc(`${POP_UPS}_${at.replace(/[:.]/g, "-")}`);
  const { FieldValue } = require("firebase-admin/firestore");
  if (paid && order.state !== "CANCELED") await ref.set({ loc: POP_UPS, at, orders: { [order.id]: true } }, { merge: true });
  else if (order.state === "CANCELED") await ref.set({ orders: { [order.id]: FieldValue.delete() } }, { merge: true }).catch(() => {});
}

// ---------- on/off switch (team app): all online ordering, or one location ----------
// settings/ordering: { on: true|false, off: { [locationId]: true }, message }
let swCache = { at: 0, v: null };
async function orderingSwitch() {
  if (swCache.v && Date.now() - swCache.at < 15000) return swCache.v;
  const s = await db().collection("settings").doc("ordering").get().catch(() => null);
  const d = s && s.exists ? s.data() : {};
  swCache = { at: Date.now(), v: { on: d.on !== false, off: d.off || {}, message: d.message || "" } };
  return swCache.v;
}
async function setOrdering(b, who) {
  const cur = await orderingSwitch();
  const v = { on: b.on === undefined ? cur.on : !!b.on, off: { ...cur.off }, message: b.message === undefined ? cur.message : String(b.message || "").trim().slice(0, 160) };
  if (b.locationId) { if (b.locationOn === false) v.off[b.locationId] = true; else delete v.off[b.locationId]; }
  const { FieldValue } = require("firebase-admin/firestore");
  await db().collection("settings").doc("ordering").set({ ...v, by: (who && who.name) || "", at: FieldValue.serverTimestamp() });
  swCache = { at: 0, v: null };
  return getOrdering();
}
async function getOrdering() {
  const sw = await orderingSwitch();
  const locs = await onlineLocations().catch(() => []);
  return { ...sw, locations: locs.map((l) => ({ id: l.id, name: l.name || "", on: !sw.off[l.id] })) };
}
async function availabilityFor(loc) {
  const sw = await orderingSwitch();
  // The main switch pauses the counter, not pop-ups: scheduled pop-ups keep taking orders
  // unless the Pop Ups location itself is turned off.
  const pausedHere = sw.off[loc.id] || (!sw.on && loc.id !== POP_UPS);
  if (pausedHere) {
    return { openNow: false, asap: false, canOrder: false, slots: [], popups: [], nextOpen: "", hoursToday: "", hasHours: true, paused: true,
      pauseMessage: sw.message || "Online ordering is paused right now. Come see us in person!" };
  }
  if (loc.id === POP_UPS) return popupAvailability(loc, await withSpecials(await notCounterDays(await popupEvents().catch(() => []))), Date.now(), await fullSlots().catch(() => ({})));
  return availability(loc, Date.now(), await closedDates().catch(() => []));
}

// ---------- Square location details ----------
let locCache = { at: 0, list: [] };
async function onlineLocations() {
  if (Date.now() - locCache.at < 5 * 60000 && locCache.list.length) return locCache.list;
  const list = [];
  for (const id of ONLINE_LOCATIONS) {
    const data = await square("GET", `/locations/${id}`);
    const l = data.location || {};
    if (l.status && l.status !== "ACTIVE") continue;
    list.push(l);
  }
  locCache = { at: Date.now(), list };
  return list;
}

function addressText(a) {
  if (!a) return "";
  return [a.address_line_1, a.locality].filter(Boolean).join(", ");
}

async function stores() {
  const locs = await onlineLocations();
  return Promise.all(locs.map(async (l) => ({
    id: l.id,
    name: l.name || "",
    address: addressText(l.address),
    ...(await availabilityFor(l)),
  })));
}

// ---------- pop-up specials ----------
// The regular menu is on every pop-up. A special is anything sold only at the Pop Ups location
// (not on the Pasta Packs menu, like the pulled pork biscuit). Specials show only at the
// pop-ups they were added to. Nobody keeps a list: add the item in Square and it is a special.
async function popupLimited() {
  const [pop, counter] = await Promise.all([kiosk.getMenu(POP_UPS), kiosk.getMenu(COUNTER).catch(() => null)]);
  if (!counter || !(counter.items || []).length) return []; // can't tell: hide nothing
  const regular = new Set(counter.items.map((i) => i.id));
  return pop.items.filter((i) => !regular.has(i.id)).map((i) => i.id);
}
// The old hand-kept list (settings/popupMenu.limited). Only used for pop-ups saved before specials
// became automatic, so nothing that was showing on them disappears: see withSpecials.
async function oldLimited() {
  const s = await db().collection("settings").doc("popupMenu").get().catch(() => null);
  return s && s.exists && Array.isArray(s.data().limited) ? s.data().limited.map(String) : [];
}
// Specials that were showing on every pop-up before the change (they weren't on the old list).
async function legacySpecials() {
  const old = new Set(await oldLimited());
  return (await popupLimited()).filter((id) => !old.has(id));
}
// Pop-ups not yet saved the new way keep the specials they were already showing.
async function withSpecials(events) {
  if (!events.some((e) => !e.specialsSet)) return events;
  const keep = await legacySpecials().catch(() => []);
  return events.map((e) => (e.specialsSet ? e : { ...e, extraItems: [...new Set([...(Array.isArray(e.extraItems) ? e.extraItems : []), ...keep])] }));
}
async function checkPopupItems(menu, cart, pop) {
  const limited = new Set(await popupLimited());
  if (!limited.size) return;
  const extras = new Set((pop && pop.extras) || []);
  for (const line of Array.isArray(cart) ? cart : []) {
    const item = menu.items.find((i) => i.variations.some((v) => v.id === line.variationId));
    if (item && limited.has(item.id) && !extras.has(item.id)) throw new kiosk.UserError(`${item.name} isn't on the menu at this pop-up. Please remove it or pick another pop-up.`);
  }
}

// ---------- checkout ----------
async function checkout(b) {
  const loc = (await onlineLocations()).find((l) => l.id === b.locationId);
  if (!loc) throw new kiosk.UserError("Please choose a location.");
  const av = await availabilityFor(loc);
  if (!av.canOrder) throw new kiosk.UserError(`${loc.name} isn't taking orders right now.`);

  let pickup;
  let popupNote = "";
  if (b.pickupAt === "ASAP") {
    if (!av.asap) throw new kiosk.UserError("ASAP isn't available right now. Please pick a time.");
    pickup = { schedule_type: "ASAP", prep_time_duration: `PT${PREP_MIN}M` };
    if (loc.id === POP_UPS && av.asapPlace) popupNote = `Pop-up: ${av.asapPlace} (today)`;
  } else {
    const slot = av.slots.find((s) => s.at === b.pickupAt && (!b.popupId || !s.popupId || s.popupId === b.popupId));
    if (!slot) throw new kiosk.UserError("That pickup time just filled up or is no longer available. Please pick another.");
    pickup = { schedule_type: "SCHEDULED", pickup_at: slot.at };
    const pop = (av.popups || []).find((p) => p.id === slot.popupId);
    if (pop) popupNote = `Pop-up: ${pop.place || pop.title} (${pop.day})`;
  }

  if (typeof b.key !== "string" || !/^[A-Za-z0-9-]{8,40}$/.test(b.key)) throw new kiosk.UserError("Please try again.");
  const name = kiosk.cleanName(b.name);
  const digits = String(b.phone || "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 11) throw new kiosk.UserError("Please enter a 10-digit phone number.");
  const phone = `+1${digits.slice(-10)}`;

  // A pop-up at Pasta Packs is a Pasta Packs order: its menu, prices, sales and kitchen screen.
  let orderLoc = loc, atCounter = false;
  if (loc.id === POP_UPS) {
    const popId = b.pickupAt === "ASAP" ? av.asapId : ((av.slots.find((s) => s.at === b.pickupAt) || {}).popupId || b.popupId);
    const thePop = (av.popups || []).find((p) => p.id === popId);
    if (thePop && thePop.kitchen === COUNTER) {
      atCounter = true;
      orderLoc = (await onlineLocations()).find((l) => l.id === COUNTER) || { id: COUNTER, name: "Pasta Packs" };
    } else await checkPopupItems(await kiosk.getMenu(loc.id), b.cart, thePop);
  }
  const menu = await kiosk.getMenu(orderLoc.id);
  const lineItems = kiosk.buildLineItems(menu, b.cart);
  const order = kiosk.orderDraft(orderLoc.id, name, lineItems);
  order.source = { name: "BBL Online" };
  const extra = await loyalty.forCheckout({ ...(b.rewards || {}), phone: digits, source: "online" }, menu, b.cart);
  const fromApp = !!(extra.metadata && extra.metadata.app);
  if (fromApp) order.source = { name: "BBL App" };
  if (extra.metadata) order.metadata = extra.metadata;
  if (atCounter) order.metadata = { ...(order.metadata || {}), popup: "1" }; // still a pop-up order: double points, pickup-time limits
  // The return link carries this checkout's key, so the done screen finds the order even when the
  // browser that comes back from Square isn't the one that started (home-screen app → Safari, Cash App).
  const ck = /^[A-Za-z0-9_-]{8,64}$/.test(String(b.key || "")) ? String(b.key) : "";
  const back = (fromApp ? APP_RETURN : `${SITE}?paid=1`) + (ck ? `&k=${ck}` : "");
  const keep = (orderId) => ck && orderId ? db().collection("checkoutKeys").doc(ck).set({ orderId, atMs: Date.now() }).catch(() => {}) : null;
  if (extra.discounts) order.discounts = extra.discounts;
  if (b.thanksCode) await require("./thanks").apply(order, b.thanksCode, digits, menu, b.cart);
  order.fulfillments[0].pickup_details = {
    recipient: { display_name: name, phone_number: phone },
    ...pickup,
    ...(popupNote ? { note: popupNote.slice(0, 200) } : {}),
  };

  if (b.giftCode || extra.giftPhone) {
    const r = await require("./giftcards").payOrderOnline(order, b.giftCode ? { code: b.giftCode } : { phone: extra.giftPhone }, b.key, typeof b.sourceId === "string" ? b.sourceId : "", b.tip);
    await remember(r.orderId, digits, orderLoc, fromApp, b.cart, extra);
    await keep(r.orderId);
    return { url: back, orderId: r.orderId, paidWithGift: r.paidWithGift };
  }

  const data = await square("POST", "/online-checkout/payment-links", {
    idempotency_key: `${b.key}-w`,
    order,
    checkout_options: {
      allow_tipping: true,
      redirect_url: back,
      accepted_payment_methods: { apple_pay: true, google_pay: true, cash_app_pay: true },
    },
    pre_populated_data: { buyer_phone_number: phone },
    payment_note: `BBL Online - ${name}`,
  });
  const link = data.payment_link;
  await remember(link.order_id, digits, orderLoc, fromApp, b.cart, extra);
  await keep(link.order_id);
  return { url: link.url, orderId: link.order_id };
}

// Every online order from a rewards member is remembered so the customer app can show "My orders"
// (only paid ones are listed) and "Order again".
async function remember(orderId, digits, loc, fromApp, cart, extra) {
  const p = (extra && extra.metadata && extra.metadata.loyaltyPhone) || "";
  if (!orderId || !p) return;
  const lines = (Array.isArray(cart) ? cart : []).slice(0, 40).map((l) => ({ variationId: String(l.variationId || ""), qty: Math.max(1, Math.min(99, Number(l.qty) || 1)), modifierIds: (l.modifierIds || []).slice(0, 20).map(String), note: String(l.note || "").slice(0, 120) }));
  await db().collection("custOrders").doc(orderId).set({ phone: p, atMs: Date.now(), locationId: loc.id, location: loc.name || "", app: fromApp, cart: lines }).catch(() => {});
}

// The customer app's "My orders": the member's paid orders, newest first, with live status.
async function myOrders(phone) {
  const snap = await db().collection("custOrders").where("phone", "==", phone).get();
  const recs = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((r) => Date.now() - r.atMs < 180 * 86400000).sort((a, b) => b.atMs - a.atMs).slice(0, 25);
  if (!recs.length) return { orders: [] };
  const data = await square("POST", "/orders/batch-retrieve", { order_ids: recs.map((r) => r.id) }).catch(() => ({ orders: [] }));
  const byId = Object.fromEntries((data.orders || []).map((o) => [o.id, o]));
  const tickets = await Promise.all(recs.map((r) => db().collection("kdsOrders").doc(r.id).get().catch(() => null)));
  const out = [];
  recs.forEach((r, i) => {
    const o = byId[r.id];
    if (!o) return;
    const paid = o.state === "COMPLETED" || (o.tenders || []).length > 0;
    if (!paid || o.state === "CANCELED") return;
    const t = tickets[i] && tickets[i].exists ? tickets[i].data() : null;
    const f = (o.fulfillments || [])[0] || {};
    const d = f.pickup_details || {};
    out.push({
      id: r.id, number: r.id.slice(-4).toUpperCase(), atMs: r.atMs, location: r.location, app: !!r.app,
      total: Number((o.total_money || {}).amount || 0) + Number((o.total_tip_money || {}).amount || 0),
      saved: Number(((o.discounts || []).find((x) => x.uid === "bbl-app") || {}).applied_money?.amount || 0),
      items: (o.line_items || []).map((li) => ({ qty: Number(li.quantity) || 1, name: li.name || "" })),
      status: t ? (t.status === "done" ? "ready" : t.status === "canceled" ? "canceled" : "cooking") : (f.state === "COMPLETED" ? "ready" : "received"),
      pickupAt: d.schedule_type === "SCHEDULED" ? d.pickup_at || "" : "",
      canReorder: (r.cart || []).length > 0 && r.locationId,
    });
  });
  return { orders: out };
}
async function reorderCart(phone, orderId) {
  const s = await db().collection("custOrders").doc(String(orderId)).get();
  if (!s.exists || s.data().phone !== phone) throw new kiosk.UserError("We couldn't find that order.");
  return { locationId: s.data().locationId, cart: s.data().cart || [] };
}

async function status(orderId, key) {
  // Coming back from Square with only the checkout key (?k=): look up which order it made.
  if (!orderId && /^[A-Za-z0-9_-]{8,64}$/.test(String(key || ""))) { const k = await db().collection("checkoutKeys").doc(String(key)).get(); if (k.exists) orderId = k.data().orderId; }
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(orderId))) throw new kiosk.UserError("Unknown order.");
  const data = await square("GET", `/orders/${encodeURIComponent(orderId)}`);
  const o = data.order || {};
  if (!ONLINE_LOCATIONS.includes(o.location_id)) throw new kiosk.UserError("Unknown order.");
  const f = (o.fulfillments || [])[0] || {};
  const d = f.pickup_details || {};
  const loc = (await onlineLocations()).find((l) => l.id === o.location_id) || {};
  const tz = loc.timezone || "{{brand.timezone}}";
  let pickupText = "ASAP";
  if (d.schedule_type === "SCHEDULED" && d.pickup_at) {
    const ts = Date.parse(d.pickup_at);
    const sameDay = dayLabel(ts, tz) === dayLabel(Date.now(), tz);
    pickupText = sameDay ? `today at ${label(ts, tz)}` : `${dayLabel(ts, tz)} at ${label(ts, tz)}`;
  }
  return {
    orderId: o.id || orderId,
    paid: o.state === "COMPLETED" || (o.tenders || []).length > 0,
    orderNumber: String(o.id || "").slice(-4).toUpperCase(),
    location: loc.name || "",
    address: addressText(loc.address),
    pickup: pickupText,
    popupNote: String(d.note || "").startsWith("Pop-up: ") ? d.note.replace(/^Pop-up: /, "") : "",
    name: (d.recipient && d.recipient.display_name) || "",
  };
}

module.exports = { kitchenNow, remember, popupLimited, legacySpecials, myOrders, reorderCart, getOrdering, setOrdering, stores, checkout, status, availability, popupAvailability, ONLINE_LOCATIONS, zoned, label, dayLabel, countSlot, slotLimit, onlineLocations, availabilityFor, POP_UPS, PREP_MIN };
