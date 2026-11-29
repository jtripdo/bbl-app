// Live extras for the TV menu board: how many are left (for items Square counts)
// and what's selling today. Cached briefly so many screens don't hit Square.
const { getFirestore } = require("firebase-admin/firestore");
const { square } = require("./square");
const kiosk = require("./kiosk");

const TZ = "{{brand.timezone}}";
const cache = new Map(); // loc -> { at, data }

function startOfTodayIso() {
  const now = new Date();
  const local = new Date(now.toLocaleString("en-US", { timeZone: TZ }));
  const offset = now.getTime() - local.getTime();
  local.setHours(0, 0, 0, 0);
  return new Date(local.getTime() + offset).toISOString();
}

async function stockLeft(loc, menu) {
  const ids = [];
  for (const i of menu.items) for (const v of i.variations) if (v.tracked && !v.soldOut) ids.push(v.id);
  const left = {};
  for (let k = 0; k < ids.length; k += 100) {
    const d = await square("POST", "/inventory/counts/batch-retrieve", { catalog_object_ids: ids.slice(k, k + 100), location_ids: [loc], states: ["IN_STOCK"] });
    for (const c of d.counts || []) left[c.catalog_object_id] = Math.max(0, Math.floor(Number(c.quantity) || 0));
  }
  return left;
}

async function soldToday(loc) {
  const since = startOfTodayIso();
  const snap = await getFirestore().collection("kdsOrders").where("createdAt", ">=", since).get();
  const n = {};
  snap.docs.forEach((d) => {
    const o = d.data();
    if (o.locationId !== loc || o.status === "canceled") return;
    for (const it of o.items || []) { const q = Number(it.qty) || 1; n[it.name] = (n[it.name] || 0) + q; }
  });
  return Object.entries(n).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 8);
}

async function info(loc) {
  const c = cache.get(loc);
  if (c && Date.now() - c.at < 2 * 60000) return c.data;
  const menu = await kiosk.getMenu(loc);
  const [left, popular] = await Promise.all([stockLeft(loc, menu).catch(() => ({})), soldToday(loc).catch(() => [])]);
  const data = { left, popular, at: Date.now() };
  cache.set(loc, { at: Date.now(), data });
  return data;
}

module.exports = { info };
