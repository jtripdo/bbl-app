// Time clock in the BBL team app. Every punch is written by the server with the server's own clock,
// so a phone's time can't be changed to fake hours. Each punch keeps where it happened (GPS, if
// allowed) and a full history of any manager fixes. Pay rates are snapshotted at clock-in.
const { getFirestore } = require("firebase-admin/firestore");

const TZ = "{{brand.timezone}}";
const PLACES = { counter: "{{brand.square.counterLocation}}", popup: "{{brand.square.popupsLocation}}" };
class ClockError extends Error {}
const db = () => getFirestore();
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n);
const r2 = (n) => Math.round(n * 100) / 100;
const dayOf = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: TZ });

// ---------- settings: pay rates, work spots, pay periods ----------
async function settings() {
  const d = (await db().collection("settings").doc("clock").get()).data() || {};
  return {
    periodStart: /^\d{4}-\d{2}-\d{2}$/.test(d.periodStart || "") ? d.periodStart : "2026-11-30", // a Monday that starts a 2-week pay period
    periodDays: 14,
    spots: Array.isArray(d.spots) ? d.spots : [], // [{name, lat, lng, radius}]
    accountantEmail: d.accountantEmail || "",
    tipMethod: d.tipMethod === "none" ? "none" : "hours", // card tips split by hours worked
  };
}
async function rates() {
  const s = await db().collection("payRates").get();
  return Object.fromEntries(s.docs.map((d) => [d.id, d.data()]));
}
async function staffList() {
  const s = await db().collection("staff").get();
  return s.docs.map((d) => ({ uid: d.id, name: d.data().name || "", role: d.data().role || "staff", active: d.data().active !== false }));
}

// Distance in meters between two GPS points.
function meters(a, b) {
  const R = 6371000, t = (x) => (x * Math.PI) / 180;
  const dLat = t(b.lat - a.lat), dLng = t(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(t(a.lat)) * Math.cos(t(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function where(geo, spots) {
  if (!geo || !Number.isFinite(Number(geo.lat)) || !Number.isFinite(Number(geo.lng))) return { shared: false };
  const g = { lat: Number(geo.lat), lng: Number(geo.lng), acc: Math.round(Number(geo.acc) || 0) };
  let best = null;
  for (const s of spots) { const m = meters(g, s); if (!best || m < best.m) best = { name: s.name, m, ok: m <= (Number(s.radius) || 150) + Math.min(g.acc, 100) }; }
  return { shared: true, ...g, spot: best ? best.name : "", dist: best ? Math.round(best.m) : null, atSpot: best ? best.ok : null };
}

// ---------- punches ----------
async function openPunch(uid) {
  const s = await db().collection("punches").where("uid", "==", uid).where("out", "==", null).limit(1).get();
  return s.empty ? null : { id: s.docs[0].id, ...s.docs[0].data() };
}
function paidMs(p, now = Date.now()) {
  const end = p.out || now;
  let ms = Math.max(0, end - p.in);
  for (const b of p.breaks || []) ms -= Math.max(0, (b.end || now) - b.start);
  return Math.max(0, ms);
}

async function status(who) {
  const [p, st] = await Promise.all([openPunch(who.uid), settings()]);
  const per = period(st, dayOf(Date.now()));
  const mine = await punchesBetween(per.from, per.to, who.uid);
  const onBreak = p && (p.breaks || []).some((b) => !b.end);
  return {
    now: Date.now(), open: p ? { id: p.id, in: p.in, onBreak, breaks: p.breaks || [], place: p.place || "counter" } : null,
    period: per, periodHours: r2(mine.reduce((a, x) => a + paidMs(x), 0) / 3600000),
    recent: mine.slice(-10).reverse().map((x) => ({ id: x.id, day: dayOf(x.in), in: x.in, out: x.out, hours: r2(paidMs(x) / 3600000), fixed: (x.edits || []).length > 0 })),
  };
}

async function clockIn(who, geo, place, meta = {}) {
  if (await openPunch(who.uid)) throw new ClockError("You're already clocked in.");
  const [st, rs] = await Promise.all([settings(), rates()]);
  const r = rs[who.uid] || {};
  const now = Date.now();
  await db().collection("punches").add({
    uid: who.uid, name: who.name || "", role: who.role || "staff", in: now, out: null, breaks: [],
    rate: Number(r.rate) || 0, place: place === "popup" ? "popup" : "counter", inAt: where(geo, st.spots), edits: meta.by ? [{ by: meta.by, at: now, why: "clocked in by manager", change: "clock in" }] : [], createdAt: now, ...(meta.station ? { station: true } : {}),
  });
  return status(who);
}
async function clockOut(who, geo, meta = {}) {
  const p = await openPunch(who.uid);
  if (!p) throw new ClockError("You're not clocked in.");
  const st = await settings(), now = Date.now();
  const breaks = (p.breaks || []).map((b) => (b.end ? b : { ...b, end: now }));
  await db().collection("punches").doc(p.id).update({ out: now, breaks, outAt: where(geo, st.spots), ...(meta.by ? { edits: [...(p.edits || []), { by: meta.by, at: now, why: "clocked out by manager", change: "clock out" }] } : {}), ...(meta.station ? { outStation: true } : {}) });
  return status(who);
}
async function breakToggle(who) {
  const p = await openPunch(who.uid);
  if (!p) throw new ClockError("Clock in first.");
  const now = Date.now(), breaks = [...(p.breaks || [])];
  const open = breaks.findIndex((b) => !b.end);
  if (open >= 0) breaks[open] = { ...breaks[open], end: now };
  else breaks.push({ start: now, end: null });
  await db().collection("punches").doc(p.id).update({ breaks });
  return status(who);
}

// ---------- pay periods ----------
function period(st, day) {
  const start = Date.parse(st.periodStart + "T12:00:00Z"), d = Date.parse(day + "T12:00:00Z");
  const n = Math.floor((d - start) / (st.periodDays * 86400000));
  const from = new Date(start + n * st.periodDays * 86400000).toISOString().slice(0, 10);
  const to = new Date(start + ((n + 1) * st.periodDays - 1) * 86400000).toISOString().slice(0, 10);
  return { from, to };
}
async function punchesBetween(from, to, uid) {
  const a = Date.parse(from + "T00:00:00Z") - 86400000, b = Date.parse(to + "T23:59:59Z") + 86400000;
  let q = db().collection("punches").where("in", ">=", a).where("in", "<=", b);
  const s = await q.get();
  return s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => !p.deleted && (!uid || p.uid === uid) && dayOf(p.in) >= from && dayOf(p.in) <= to).sort((x, y) => x.in - y.in);
}

// ---------- managers ----------
async function board(who, from, to) {
  const st = await settings();
  const per = from && to ? { from, to } : period(st, dayOf(Date.now()));
  const [list, team, rs] = await Promise.all([punchesBetween(per.from, per.to), staffList(), rates()]);
  const open = (await db().collection("punches").where("out", "==", null).get()).docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => !p.deleted);
  const owner = who.role === "owner";
  const sal = owner ? await require("./labor").laborSettingsGet() : { owners: [] };
  const salOf = (name) => (sal.owners || []).find((o) => o.name.toLowerCase() === String(name || "").toLowerCase());
  return {
    period: per, now: Date.now(), settings: owner ? st : { periodStart: st.periodStart },
    onNow: open.map((p) => ({ id: p.id, uid: p.uid, name: p.name, in: p.in, onBreak: (p.breaks || []).some((b) => !b.end), inAt: p.inAt })),
    punches: list.map((p) => ({ id: p.id, uid: p.uid, name: p.name, place: p.place || "counter", in: p.in, out: p.out, breaks: p.breaks || [], hours: r2(paidMs(p) / 3600000), inAt: p.inAt || null, outAt: p.outAt || null, edits: p.edits || [], ...(owner ? { rate: p.rate } : {}) })),
    team: team.filter((t) => t.active).map((t) => ({ uid: t.uid, name: t.name, role: t.role, ...(owner ? (t.role === "owner" ? { salary: (salOf(t.name) || {}).weekly || 0 } : { rate: (rs[t.uid] || {}).rate || 0, tips: (rs[t.uid] || {}).tips !== false }) : {}) })),
  };
}

const toMs = (v) => { const n = Number(v); if (!(n > 1e12)) throw new ClockError("Pick a time."); return n; };
// Fix a punch (or add a missed one). Every change is kept with who, when and why.
async function fix(who, b) {
  const why = clean(b.why, 160);
  if (!why) throw new ClockError("Add a short reason (e.g. forgot to clock out).");
  const now = Date.now();
  if (b.id) {
    const ref = db().collection("punches").doc(clean(b.id, 40));
    const s = await ref.get();
    if (!s.exists) throw new ClockError("That shift is gone.");
    const p = s.data();
    if (b.remove) { await ref.update({ deleted: true, edits: [...(p.edits || []), { by: who.name, at: now, why, change: "removed" }] }); return { ok: true }; }
    const inMs = toMs(b.in), outMs = b.out ? toMs(b.out) : null;
    if (outMs && outMs <= inMs) throw new ClockError("Clock-out has to be after clock-in.");
    const breakMin = Math.max(0, Math.min(600, Number(b.breakMin) || 0));
    const breaks = breakMin ? [{ start: inMs + 60000, end: inMs + 60000 + breakMin * 60000, manual: true }] : [];
    await ref.update({ in: inMs, out: outMs, breaks, edits: [...(p.edits || []), { by: who.name, at: now, why, change: `in ${p.in}→${inMs}, out ${p.out}→${outMs}, break ${Math.round((p.breaks || []).reduce((a, x) => a + ((x.end || now) - x.start), 0) / 60000)}→${breakMin} min` }] });
    return { ok: true };
  }
  const uid = clean(b.uid, 60);
  const person = (await db().collection("staff").doc(uid).get()).data();
  if (!person) throw new ClockError("Pick a team member.");
  const inMs = toMs(b.in), outMs = toMs(b.out);
  if (outMs <= inMs) throw new ClockError("Clock-out has to be after clock-in.");
  const breakMin = Math.max(0, Math.min(600, Number(b.breakMin) || 0));
  const rs = await rates();
  await db().collection("punches").add({ uid, name: person.name || "", role: person.role || "staff", in: inMs, out: outMs, breaks: breakMin ? [{ start: inMs + 60000, end: inMs + 60000 + breakMin * 60000, manual: true }] : [], rate: Number((rs[uid] || {}).rate) || 0, edits: [{ by: who.name, at: now, why, change: "added by manager" }], createdAt: now, manual: true });
  return { ok: true };
}

async function setRates(list) {
  const own = (Array.isArray(list) ? list : []).filter((r) => r && r.salary != null);
  if (own.length) {
    const L = require("./labor"), cur = await L.laborSettingsGet(), team = await staffList();
    const owners = [...(cur.owners || [])];
    for (const r of own) {
      const t = team.find((x) => x.uid === clean(r.uid, 60)); if (!t) continue;
      const weekly = Math.max(0, Math.min(20000, r2(Number(r.salary) || 0)));
      const i = owners.findIndex((o) => o.name.toLowerCase() === t.name.toLowerCase());
      if (i >= 0) owners[i] = { ...owners[i], weekly }; else owners.push({ name: t.name, weekly, payroll: true });
    }
    await L.laborSettingsSet({ taxPct: cur.taxPct, owners });
  }
  list = (Array.isArray(list) ? list : []).filter((r) => r && r.salary == null);
  const batch = db().batch();
  for (const r of (Array.isArray(list) ? list : []).slice(0, 60)) {
    const uid = clean(r.uid, 60); if (!uid) continue;
    batch.set(db().collection("payRates").doc(uid), { rate: Math.max(0, Math.min(200, r2(Number(r.rate) || 0))), tips: r.tips !== false }, { merge: true });
  }
  await batch.commit();
  // Shifts this pay period that were clocked before a rate was set get the new rate.
  const st = await settings(), per = period(st, dayOf(Date.now()));
  const rs = await rates(), plist = await punchesBetween(per.from, per.to);
  const b2 = db().batch(); let n = 0;
  for (const p of plist) if (!(Number(p.rate) > 0) && rs[p.uid] && rs[p.uid].rate > 0) { b2.update(db().collection("punches").doc(p.id), { rate: rs[p.uid].rate }); n++; }
  if (n) await b2.commit();
  return { ok: true, updated: n };
}
async function setSettings(b) {
  const cur = await settings();
  const out = {
    periodStart: /^\d{4}-\d{2}-\d{2}$/.test(b.periodStart || "") ? b.periodStart : cur.periodStart,
    accountantEmail: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.accountantEmail || "").trim()) ? String(b.accountantEmail).trim().slice(0, 120) : "",
    tipMethod: b.tipMethod === "none" ? "none" : "hours",
    spots: (Array.isArray(b.spots) ? b.spots : cur.spots).slice(0, 10).map((s) => ({ name: clean(s.name, 40), lat: Number(s.lat), lng: Number(s.lng), radius: Math.max(30, Math.min(2000, Number(s.radius) || 150)) })).filter((s) => s.name && Number.isFinite(s.lat) && Number.isFinite(s.lng)),
  };
  await db().collection("settings").doc("clock").set(out);
  return settings();
}

// Punches shaped like Square timecards, so the labor math (overtime, taxes) works the same.
async function asTimecards(from, to) {
  const list = await punchesBetween(from, to);
  return list.map((p) => ({
    team_member_id: p.uid, start_at: new Date(p.in).toISOString(), end_at: p.out ? new Date(p.out).toISOString() : null,
    breaks: (p.breaks || []).map((b) => ({ start_at: new Date(b.start).toISOString(), end_at: b.end ? new Date(b.end).toISOString() : null, is_paid: false })),
    wage: { hourly_rate: { amount: Math.round((Number(p.rate) || 0) * 100) } }, location_id: PLACES[p.place] || PLACES.counter, source: "app", role: p.role, name: p.name,
  }));
}

// ---------- clocking in someone else ----------
async function person(uid) {
  const d = await db().collection("staff").doc(clean(uid, 60)).get();
  if (!d.exists || d.data().active === false) throw new ClockError("Pick someone on the team.");
  return { uid: d.id, name: d.data().name || "", role: d.data().role || "staff" };
}
// A manager or owner clocks someone in/out right now (forgot their phone). Marked with the manager's name.
async function punchFor(mgr, b) {
  const p = await person(b.uid), meta = { by: mgr.name || "manager" };
  if (b.op === "in") await clockIn(p, null, b.place, meta);
  else if (b.op === "out") await clockOut(p, null, meta);
  else if (b.op === "break") await breakToggle(p);
  else throw new ClockError("Clock in or out?");
  return board(mgr);
}

// ---------- shared iPad time clock (Device Mode) with 4-digit PINs ----------
const crypto = require("crypto");
const hashPin = (pin, salt) => crypto.createHash("sha256").update(salt + ":" + pin).digest("hex");
function checkPinFormat(pin) { if (!/^\d{4}$/.test(String(pin || ""))) throw new ClockError("PINs are 4 numbers."); return String(pin); }
async function setPin(uid, pin) {
  const salt = crypto.randomBytes(8).toString("hex");
  await db().collection("clockPins").doc(uid).set({ salt, hash: hashPin(checkPinFormat(pin), salt), setAt: Date.now(), fails: 0, lockUntil: 0 });
  return { ok: true };
}
async function stationList() {
  const [team, open, pins] = await Promise.all([staffList(), db().collection("punches").where("out", "==", null).get(), db().collection("clockPins").get()]);
  const on = {}; open.docs.forEach((d) => { const p = d.data(); if (!p.deleted) on[p.uid] = (p.breaks || []).some((b) => !b.end) ? "break" : "on"; });
  const has = new Set(pins.docs.map((d) => d.id));
  return { people: team.filter((t) => t.active).map((t) => ({ uid: t.uid, name: t.name, status: on[t.uid] || "off", pin: has.has(t.uid) })).sort((a, b) => a.name.localeCompare(b.name)) };
}
async function stationPunch(b) {
  const p = await person(b.uid);
  const ref = db().collection("clockPins").doc(p.uid), s = await ref.get();
  if (!s.exists) throw new ClockError("No PIN yet. Set one in the team app: Time Clock → My iPad PIN.");
  const x = s.data(), now = Date.now();
  if (x.lockUntil && x.lockUntil > now) throw new ClockError(`Too many wrong PINs. Try again in ${Math.ceil((x.lockUntil - now) / 60000)} min, or ask a manager.`);
  if (hashPin(String(b.pin || ""), x.salt) !== x.hash) {
    const fails = (x.fails || 0) + 1;
    await ref.update({ fails: fails >= 5 ? 0 : fails, lockUntil: fails >= 5 ? now + 10 * 60000 : 0 });
    throw new ClockError(fails >= 5 ? "Too many wrong PINs. Locked for 10 minutes." : "Wrong PIN. Try again.");
  }
  if (x.fails) await ref.update({ fails: 0 });
  const meta = { station: true };
  let st;
  if (b.op === "in") st = await clockIn(p, b.geo, b.place, meta);
  else if (b.op === "out") st = await clockOut(p, b.geo, meta);
  else if (b.op === "break") st = await breakToggle(p);
  else throw new ClockError("Clock in or out?");
  return { name: p.name, open: st.open, periodHours: st.periodHours };
}

module.exports = { punchFor, setPin, stationList, stationPunch, person, status, clockIn, clockOut, breakToggle, board, fix, setRates, setSettings, settings, period, punchesBetween, paidMs, asTimecards, rates, staffList, ClockError };
