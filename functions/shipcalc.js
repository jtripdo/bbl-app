// Shipping shop rules: what we sell, what shipping costs, and which Monday an order goes out.
// No database or network in here, so the same rules run on the server and in the test version.
const TZ = "America/New_York";
const DAY = 86400000;
const MAX_DOZENS = 6, MAX_JARS = 6, DOZENS_PER_PARCEL = 2;
const CUTOFF_HOUR = 20; // Sunday 8 PM for Monday's shipment

const PRODUCTS = [
  { key: "box", name: "The Biscuit Box", what: "12 scratch buttermilk biscuits and a jar of our jam of the month", dozens: 1, jars: 1 },
  { key: "dozen", name: "Just the biscuits", what: "12 scratch buttermilk biscuits", dozens: 1, jars: 0 },
  { key: "jam", name: "Extra jam", what: "One jar of our jam of the month", dozens: 0, jars: 1 },
  { key: "hot", name: "BBL hot sauce", what: "One bottle", dozens: 0, jars: 1 },
];
// Everything starts OFF. Prices and rates are starting points until Joe sets them.
const DEFAULTS = {
  open: false, weeklyCap: 20, skip: [], jam: "cranberry jalapeño",
  items: { box: { price: 4500, on: false }, dozen: { price: 3600, on: false }, jam: { price: 1200, on: false }, hot: { price: 1000, on: false } },
  rates: { near: 1200, far: 2400 },
};

function settings(raw) {
  const r = raw || {}, items = {};
  for (const p of PRODUCTS) items[p.key] = { ...DEFAULTS.items[p.key], ...((r.items || {})[p.key] || {}) };
  return { ...DEFAULTS, ...r, items, rates: { ...DEFAULTS.rates, ...(r.rates || {}) }, skip: Array.isArray(r.skip) ? r.skip : [] };
}

// Wall-clock time in Tampa → timestamp (handles daylight saving).
function zoned(y, m, d, h) {
  const guess = Date.UTC(y, m - 1, d, h);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(guess).map((x) => [x.type, +x.value]));
  return guess - (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - guess);
}
const keyOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const label = (k, opts) => new Date(k + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", ...opts });
const addDays = (k, n) => keyOf(Date.parse(k + "T12:00:00Z") + n * DAY);

// The next Mondays that are still open. booked = { "2027-01-04": dozens already sold }
function shipDates(st, booked = {}, now = Date.now(), count = 4) {
  const today = new Date(now).toLocaleDateString("en-CA", { timeZone: TZ });
  const out = [];
  let k = today;
  for (let i = 0; i < 70 && out.length < count; i++, k = addDays(k, 1)) {
    if (new Date(k + "T12:00:00Z").getUTCDay() !== 1 || st.skip.includes(k)) continue;
    const [y, m, d] = addDays(k, -1).split("-").map(Number);
    if (now >= zoned(y, m, d, CUTOFF_HOUR)) continue;
    const left = Math.max(0, st.weeklyCap - (booked[k] || 0));
    if (left) out.push({ date: k, label: label(k), left });
  }
  return out;
}

// Which shipping rate a ZIP gets. near = Florida and Georgia (ground), far = the rest of the lower 48 (2-day air).
function zone(zip) {
  const z = String(zip || "").trim().slice(0, 5);
  if (!/^\d{5}$/.test(z)) return { error: "Enter a 5-digit ZIP code." };
  const p = +z.slice(0, 3);
  if (p < 5 || (p >= 6 && p <= 9) || (p >= 90 && p <= 98) || p === 340 || (p >= 962 && p <= 969) || p >= 995) return { error: "We only ship to the lower 48 states right now." };
  return { zip: z, zone: (p >= 300 && p <= 349) || p === 398 || p === 399 ? "near" : "far" };
}
const isPoBox = (s) => /\bp\.?\s*o\.?\s*box\b/i.test(String(s || ""));

// Prices an order. Throws an Error with a message the customer can read.
function price(st, lines, zip) {
  const out = [];
  let dozens = 0, jars = 0, subtotal = 0;
  for (const p of PRODUCTS) {
    const q = Math.floor(Number((lines || {})[p.key]) || 0);
    if (!q) continue;
    if (q < 0) throw new Error("Check your quantities.");
    if (!st.items[p.key].on) throw new Error(`${p.name} isn't shipping yet.`);
    const each = st.items[p.key].price;
    out.push({ key: p.key, name: p.name, qty: q, each });
    dozens += p.dozens * q; jars += p.jars * q; subtotal += each * q;
  }
  if (!out.length) throw new Error("Add something to your box first.");
  if (dozens > MAX_DOZENS) throw new Error(`The most we ship at once is ${MAX_DOZENS} dozen. For more, call us.`);
  if (jars > MAX_JARS) throw new Error(`The most we ship at once is ${MAX_JARS} jars. For more, call us.`);
  const parcels = Math.max(1, Math.ceil(dozens / DOZENS_PER_PARCEL));
  const r = { lines: out, dozens, jars, parcels, subtotal, shipping: null, total: null };
  if (zip) {
    const z = zone(zip);
    if (z.error) throw new Error(z.error);
    r.zone = z.zone; r.shipping = st.rates[z.zone] * parcels; r.total = subtotal + r.shipping;
  }
  return r;
}

const trackUrl = (t) => (/^1Z/i.test(t) ? "https://www.ups.com/track?tracknum=" : "https://tools.usps.com/go/TrackConfirmAction?tLabels=") + encodeURIComponent(t);

module.exports = { TZ, PRODUCTS, DEFAULTS, MAX_DOZENS, MAX_JARS, settings, shipDates, zone, isPoBox, price, label, addDays, trackUrl };
