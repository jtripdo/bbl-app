// Labor from Square's time clock (Labor API timecards): hours and pay by day.
const { square, getLocations } = require("./square");
const { startOfDay, dayOf } = require("./backoffice");

const VERSION = "2025-10-16"; // timecard endpoints need 2025-05-21 or later

async function timecards(from, to) {
  const locs = await getLocations();
  const start = startOfDay(from).toISOString();
  const end = new Date(startOfDay(to).getTime() + 86400000).toISOString();
  const out = [];
  let cursor;
  let pages = 0;
  do {
    let data;
    try {
      data = await square("POST", "/labor/timecards/search", {
        query: { filter: { location_ids: locs.map((l) => l.id), start: { start_at: start, end_at: end } } },
        limit: 200, cursor,
      }, VERSION);
      out.push(...(data.timecards || []));
    } catch (e) {
      // Older accounts: same data under the old "shifts" name.
      if (!/404|NOT_FOUND|VERSION/i.test(e.message)) throw e;
      data = await square("POST", "/labor/shifts/search", {
        query: { filter: { location_ids: locs.map((l) => l.id), start: { start_at: start, end_at: end } } },
        limit: 200, cursor,
      });
      out.push(...(data.shifts || []));
    }
    cursor = data.cursor;
    pages++;
  } while (cursor && pages < 20);
  return out;
}

// Worked hours (minus unpaid breaks) × hourly rate. Open timecards count up to now.
function costOf(tc, now = Date.now()) {
  const s = Date.parse(tc.start_at);
  const e = tc.end_at ? Date.parse(tc.end_at) : now;
  let ms = Math.max(0, e - s);
  for (const b of tc.breaks || []) {
    if (b.is_paid) continue;
    const bs = Date.parse(b.start_at);
    const be = b.end_at ? Date.parse(b.end_at) : now;
    ms -= Math.max(0, be - bs);
  }
  const hours = Math.max(0, ms) / 3600000;
  const rate = ((tc.wage && tc.wage.hourly_rate) || {}).amount || 0;
  return { hours, cents: Math.round(hours * rate), missingRate: !rate };
}

// ---------- full labor cost ----------
// Staff pay = clock hours × hourly rate, plus overtime (federal rule, which Florida follows: time-and-a-half
// past 40 hours in a workweek, using the workweek set in Square), plus employer payroll taxes (a % you set).
// Owners are kept apart: their Square timecards don't count as staff, and owner pay comes from settings.
// Tips are pass-through money, so they're reported but never counted as a cost.
const DOW = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 };
async function settings() {
  const { getFirestore } = require("firebase-admin/firestore");
  const d = (await getFirestore().collection("boSettings").doc("labor").get()).data() || {};
  return {
    taxPct: Number.isFinite(Number(d.taxPct)) ? Number(d.taxPct) : 7.65,
    owners: Array.isArray(d.owners) ? d.owners.map((o) => ({ name: String(o.name || "").slice(0, 40), weekly: Number(o.weekly) || 0, payroll: !!o.payroll })).filter((o) => o.name) : [],
    set: !!d.taxPct || Array.isArray(d.owners),
  };
}
async function weekStartDow() {
  try { const d = await square("GET", "/labor/workweek-configs"); const c = (d.workweek_configs || [])[0]; return DOW[String((c && c.start_of_week) || "MON").slice(0, 3)] ?? 1; } catch (e) { return 1; }
}
async function ownerIds() {
  const ids = new Set();
  try {
    let cursor, pages = 0;
    do { const d = await square("POST", "/team-members/search", { limit: 200, cursor }); for (const m of d.team_members || []) if (m.is_owner) ids.add(m.id); cursor = d.cursor; pages++; } while (cursor && pages < 5);
  } catch (e) { /* no team access: nobody treated as owner */ }
  return ids;
}
const addDays = (key, n) => dayOf(new Date(startOfDay(key).getTime() + n * 86400000 + 12 * 3600000).toISOString());
const dowOf = (key) => new Date(key + "T12:00:00Z").getUTCDay();

async function labor(from, to, opts = {}) {
  const [cfg, wsd, owners] = await Promise.all([settings(), weekStartDow(), ownerIds()]);
  // Overtime needs the whole workweek, so start at the beginning of the week that holds `from`.
  let wkFrom = from; while (dowOf(wkFrom) !== wsd) wkFrom = addDays(wkFrom, -1);
  // Shifts from the BBL app time clock, plus Square timecards from before the app clock started.
  const clock = require("./clock");
  const { getFirestore } = require("firebase-admin/firestore");
  const first = await getFirestore().collection("punches").orderBy("in").limit(1).get();
  const appStart = first.empty ? null : first.docs[0].data().in;
  const [appCards, sqCards] = await Promise.all([clock.asTimecards(wkFrom, to), timecards(wkFrom, to).catch(() => [])]);
  const list = [...appCards, ...sqCards.filter((t) => !appStart || Date.parse(t.start_at) < appStart)].sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
  const days = {};
  const weekHours = {};
  let missing = 0, ownerHours = 0;
  for (const tc of list) {
    const k = dayOf(tc.start_at);
    const who = tc.team_member_id || tc.employee_id || "?";
    let wk = k; while (dowOf(wk) !== wsd) wk = addDays(wk, -1);
    const c = costOf(tc);
    const inRange = k >= from && k <= to && (!opts.location || !tc.location_id || tc.location_id === opts.location);
    if (owners.has(who) || tc.role === "owner") { if (inRange) ownerHours += c.hours; continue; }
    // Overtime is counted across all locations for the week, then charged to the shift where it happened.
    const before = weekHours[who + wk] || 0;
    weekHours[who + wk] = before + c.hours;
    const otHours = Math.max(0, before + c.hours - 40) - Math.max(0, before - 40);
    if (!inRange) continue;
    const rate = c.hours ? c.cents / c.hours : 0;
    const d = (days[k] = days[k] || { date: k, hours: 0, wages: 0, otHours: 0, overtime: 0, people: new Set() });
    d.hours += c.hours; d.wages += c.cents; d.otHours += otHours; d.overtime += Math.round(otHours * rate * 0.5);
    d.people.add(who);
    if (c.missingRate) missing++;
  }
  const tax = cfg.taxPct / 100;
  const arr = Object.values(days).map((d) => {
    const taxes = Math.round((d.wages + d.overtime) * tax);
    return { date: d.date, hours: Math.round(d.hours * 100) / 100, otHours: Math.round(d.otHours * 100) / 100, wages: d.wages, overtime: d.overtime, taxes, cents: d.wages + d.overtime + taxes, people: d.people.size };
  }).sort((a, b) => a.date.localeCompare(b.date));
  const nDays = Math.round((startOfDay(to) - startOfDay(from)) / 86400000) + 1;
  const ownerPay = cfg.owners.map((o) => { const pay = Math.round(o.weekly * 100 * nDays / 7); return { name: o.name, pay, taxes: o.payroll ? Math.round(pay * tax) : 0 }; });
  const sum = (f) => arr.reduce((a, d) => a + d[f], 0);
  return {
    days: arr,
    hours: Math.round(sum("hours") * 100) / 100,
    otHours: Math.round(sum("otHours") * 100) / 100,
    wages: sum("wages"), overtime: sum("overtime"), taxes: sum("taxes"),
    cents: sum("cents"), // staff cost: wages + overtime + employer taxes
    ownerPay, ownerCents: ownerPay.reduce((a, o) => a + o.pay + o.taxes, 0), ownerHours: Math.round(ownerHours * 10) / 10,
    taxPct: cfg.taxPct, settingsSet: cfg.set,
    open: list.filter((t) => !t.end_at).length,
    missingRates: missing,
  };
}

async function laborSettingsGet() { return settings(); }
async function laborSettingsSet(b) {
  const { getFirestore } = require("firebase-admin/firestore");
  const taxPct = Math.min(30, Math.max(0, Number(b.taxPct) || 0));
  const owners = (Array.isArray(b.owners) ? b.owners : []).slice(0, 6).map((o) => ({ name: String(o.name || "").trim().slice(0, 40), weekly: Math.min(20000, Math.max(0, Math.round((Number(o.weekly) || 0) * 100) / 100)), payroll: !!o.payroll })).filter((o) => o.name);
  await getFirestore().collection("boSettings").doc("labor").set({ taxPct, owners }, { merge: false });
  return settings();
}

module.exports = { labor, costOf, timecards, laborSettingsGet, laborSettingsSet };
