// App-only specials: made in the team app (App Specials), shown at the top of the customer app,
// and optionally sent as a phone notification to app users who turned notifications on.
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");

const SITE = "https://{{brand.site}}";
const db = () => getFirestore();
class SpecialError extends Error {}
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
const LINKS = { order: "order.html?app=1", popups: "bbl.html#popups", catering: "bbl.html#catering", giftcards: "giftcards.html", none: "" };
const idOf = (token) => crypto.createHash("sha256").update(token).digest("hex").slice(0, 40);

// ---------- launch switch (owner) ----------
// Until the owner taps "Go live", only tester phones can sign in to the app, and nothing public mentions it.
const phone10 = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : ""; };
let launchCache = null, launchAt = 0;
async function getLaunch() {
  if (launchCache && Date.now() - launchAt < 30000) return launchCache;
  const s = await db().collection("settings").doc("appLaunch").get().catch(() => null);
  launchCache = { live: false, testers: [], ...(s && s.exists ? s.data() : {}) }; launchAt = Date.now();
  return launchCache;
}
async function setLaunch(b, who) {
  const cur = await getLaunch();
  const testers = Array.isArray(b.testers) ? [...new Set(b.testers.map(phone10).filter(Boolean))].slice(0, 30) : cur.testers;
  const v = { live: b.live === undefined ? cur.live : !!b.live, testers };
  if (v.live && !cur.live) v.liveAt = Date.now();
  if (v.live) v.by = who.name || "";
  await db().collection("settings").doc("appLaunch").set(v, { merge: true });
  launchCache = null;
  return getLaunch();
}
async function canUseApp(phone) { const l = await getLaunch(); return l.live || l.testers.includes(phone10(phone)); }
async function isLive() { return (await getLaunch()).live; }

// ---------- app offer (owner settings) ----------
// First app order: firstPct% off, up to firstCap cents. After that: ongoingPct% off every app order (0 = none),
// double points in the app, and whatever deals the live App Specials carry.
const OFFER = { firstPct: 50, firstCap: 1000, ongoingPct: 0, doublePoints: false, doubleFrom: "", doubleUntil: "" };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "{{brand.timezone}}" });
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// Double points only runs between its dates (it always has an end date).
const doubleOn = (o) => !!(o.doublePoints && o.doubleUntil && today() <= o.doubleUntil && (!o.doubleFrom || today() >= o.doubleFrom));
const shortDay = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
let offerCache = null, offerAt = 0;
async function getOffer() {
  if (offerCache && Date.now() - offerAt < 60000) return offerCache;
  const s = await db().collection("settings").doc("appOffer").get().catch(() => null);
  offerCache = { ...OFFER, ...(s && s.exists ? s.data() : {}) }; offerAt = Date.now();
  return offerCache;
}
async function setOffer(b) {
  const n = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
  const o = { firstPct: n(b.firstPct, 0, 100), firstCap: n(Number(b.firstCapDollars) * 100, 0, 100000), ongoingPct: n(b.ongoingPct, 0, 50), doublePoints: !!b.doublePoints, doubleFrom: "", doubleUntil: "" };
  if (o.doublePoints) {
    const f = String(b.doubleFrom || ""), u = String(b.doubleUntil || "");
    if (!DAY.test(u)) throw new SpecialError("Pick the last day of double points.");
    if (f && !DAY.test(f)) throw new SpecialError("Pick a start date for double points, or leave it blank to start today.");
    if (f && u < f) throw new SpecialError("Double points can't end before it starts.");
    if (u < today()) throw new SpecialError("That end date already passed.");
    o.doubleFrom = f; o.doubleUntil = u;
  }
  await db().collection("settings").doc("appOffer").set(o);
  offerCache = null;
  return getOffer();
}
// What customers read about the app (install page, app home).
function offerText(o) {
  const first = o.firstPct ? `${o.firstPct}% off your first order${o.firstCap ? ` (up to $${(o.firstCap / 100).toFixed(0)} off)` : ""}` : "";
  const after = [o.ongoingPct ? `${o.ongoingPct}% off every order` : "", doubleOn(o) ? `double points through ${shortDay(o.doubleUntil)}` : "", "app-only deals"].filter(Boolean);
  return { first, after, headline: o.firstPct ? `${o.firstPct}% off your first order` : o.ongoingPct ? `${o.ongoingPct}% off every order` : "App-only deals" };
}
async function publicOffer() { const o = await getOffer(); return { ...o, live: await isLive(), doubleActive: doubleOn(o) || !!(await liveDouble()), ...offerText(o) }; }
// Is double points on for app orders right now? (app deal dates, or a live "double points" special)
async function liveDouble() { return (await liveDeals()).find((x) => x.deal.type === "points2x") || null; }
async function appDoubleNow() { return doubleOn(await getOffer()) || !!(await liveDouble()); }

// Deals on live specials, applied automatically to app orders. One deal per order (the biggest).
let dealCache = { at: 0, list: [] };
async function liveDeals() {
  if (Date.now() - dealCache.at < 30000) return dealCache.list;
  const now = Date.now();
  const s = await db().collection("appSpecials").where("startMs", "<=", now).get();
  dealCache = { at: now, list: s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => (!x.endMs || x.endMs > now) && x.deal && x.deal.type) };
  return dealCache.list;
}
// lineInfo(line) → { item, unit } from the order's menu; sub = cart subtotal in cents.
async function bestDeal(cart, lineInfo, sub) {
  let best = null;
  for (const x of await liveDeals()) {
    const d = x.deal;
    let amt = 0;
    if (d.type === "points2x") continue; // not money off: handled as double points
    if (d.type === "pct") amt = Math.round((sub * d.value) / 100);
    else if (d.type === "off") amt = sub >= (d.min || 0) ? Math.min(d.value, sub) : 0;
    else if (d.type === "item") for (const l of cart || []) { const li = lineInfo(l); if (li && li.item.id === d.itemId) amt += Math.min(li.unit, d.value) * Math.max(1, Math.min(99, Number(l.qty) || 1)); }
    if (amt > 0 && (!best || amt > best.amt)) best = { amt, name: `BBL App deal: ${x.title}`, id: x.id };
  }
  return best;
}
function dealText(d) {
  if (!d || !d.type) return "";
  if (d.type === "points2x") return "Double points on app orders";
  if (d.type === "pct") return `${d.value}% off your order`;
  if (d.type === "off") return `$${(d.value / 100).toFixed(2).replace(/\.00$/, "")} off your order${d.min ? ` of $${(d.min / 100).toFixed(0)}+` : ""}`;
  return `$${(d.value / 100).toFixed(2).replace(/\.00$/, "")} off ${d.itemName || "the special item"}`;
}

// ---------- team ----------
async function list() {
  const s = await db().collection("appSpecials").get();
  const now = Date.now();
  const all = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.startMs || 0) - (a.startMs || 0)).slice(0, 40);
  const users = await db().collection("loyaltyTokens").where("kind", "==", "app").get().catch(() => ({ docs: [] }));
  const phones = new Set(users.docs.map((d) => d.data()).filter((t) => t.exp > now).map((t) => t.phone));
  const pushes = await db().collection("custPush").get().catch(() => ({ size: 0 }));
  return { launch: await getLaunch(), offer: await getOffer(), specials: all.map((x) => ({ ...x, dealText: dealText(x.deal), state: x.endMs && x.endMs <= now ? "ended" : x.startMs > now ? "scheduled" : "live" })), appUsers: phones.size, notifyUsers: pushes.size };
}
async function save(b, who) {
  const title = clean(b.title, 60), body = clean(b.body, 280);
  if (!title) throw new SpecialError("Give the special a title.");
  const startMs = Number(b.startMs) || Date.now();
  const endMs = Number(b.endMs) || 0;
  if (endMs && endMs <= startMs) throw new SpecialError("The end time has to be after the start.");
  const img = String(b.img || "");
  if (img && (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(img) || img.length > 700000)) throw new SpecialError("That photo is too big. Try another one.");
  const link = Object.prototype.hasOwnProperty.call(LINKS, b.link) ? b.link : "order";
  const ref = b.id ? db().collection("appSpecials").doc(String(b.id)) : db().collection("appSpecials").doc();
  const cur = b.id ? (await ref.get()).data() || {} : {};
  let deal = null;
  if (b.deal && b.deal.type === "points2x") { if (!endMs) throw new SpecialError("A double points special needs an end time."); deal = { type: "points2x" }; }
  else if (b.deal && ["pct", "off", "item"].includes(b.deal.type)) {
    const v = Number(b.deal.value);
    if (b.deal.type === "pct") { if (!(v >= 1 && v <= 100)) throw new SpecialError("Pick a % off from 1 to 100."); deal = { type: "pct", value: Math.round(v) }; }
    else {
      const cents = Math.round(v * 100);
      if (!(cents >= 25 && cents <= 50000)) throw new SpecialError("Enter how many dollars off (like 2 or 2.50).");
      deal = { type: b.deal.type, value: cents };
      if (b.deal.type === "off" && Number(b.deal.min) > 0) deal.min = Math.round(Number(b.deal.min) * 100);
      if (b.deal.type === "item") { if (!b.deal.itemId) throw new SpecialError("Pick the menu item for the deal."); deal.itemId = clean(b.deal.itemId, 80); deal.itemName = clean(b.deal.itemName, 80); }
    }
  }
  const doc = { title, body, img, link, deal, button: clean(b.button, 24) || "Order it", startMs, endMs, notify: !!b.notify, by: who.name || "", updatedAt: Date.now() };
  if (!b.id) Object.assign(doc, { createdAt: Date.now(), sentAt: 0, sent: 0 });
  if (cur.sentAt && b.notify) doc.notify = true; // already sent: don't send twice
  await ref.set(doc, { merge: true });
  dealCache.at = 0;
  if (doc.notify && !cur.sentAt && startMs <= Date.now() + 60000) await sendOne(ref.id);
  return { id: ref.id, ...(await list()) };
}
async function remove(id) { await db().collection("appSpecials").doc(String(id)).delete(); return list(); }
async function endNow(id) { await db().collection("appSpecials").doc(String(id)).update({ endMs: Date.now() }); dealCache.at = 0; return list(); }

// ---------- customer app ----------
async function live() {
  const now = Date.now();
  const s = await db().collection("appSpecials").where("startMs", "<=", now).get();
  return { specials: s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => !x.endMs || x.endMs > now).sort((a, b) => b.startMs - a.startMs).slice(0, 6)
    .map((x) => ({ id: x.id, title: x.title, body: x.body, img: x.img || "", button: x.link === "none" ? "" : x.button, href: LINKS[x.link] || "", endMs: x.endMs || 0, deal: dealText(x.deal) })), offer: await publicOffer() };
}
async function pushOn(phone, token) {
  if (!token || typeof token !== "string" || token.length > 4096) throw new SpecialError("Couldn't turn on notifications.");
  await db().collection("custPush").doc(idOf(token)).set({ token, phone, at: FieldValue.serverTimestamp() });
  return { on: true };
}
async function pushOff(token) { if (token) await db().collection("custPush").doc(idOf(token)).delete().catch(() => {}); return { on: false }; }

// ---------- notifications ----------
async function sendOne(id) {
  const ref = db().collection("appSpecials").doc(id);
  const claimed = await db().runTransaction(async (t) => {
    const s = await t.get(ref);
    const x = s.data();
    if (!x || !x.notify || x.sentAt) return null;
    t.update(ref, { sentAt: Date.now() });
    return x;
  });
  if (!claimed) return 0;
  const n = await notifyAll(`📱 ${claimed.title}`, claimed.body || "App-only special. Tap to see it.", `/bbl.html?special=${encodeURIComponent(id)}#home`);
  await ref.update({ sent: n });
  return n;
}
// Same as notifyAll, but only to app members with these phone numbers.
async function notifyPhones(phones, title, body, link) {
  const want = new Set(phones);
  const rows = (await db().collection("custPush").get()).docs.filter((d) => want.has(d.data().phone));
  return sendTo(rows, title, body, link);
}
async function notifyAll(title, body, link) {
  return sendTo((await db().collection("custPush").get()).docs, title, body, link);
}
async function sendTo(rows, title, body, link) {
  try {
    const { getMessaging } = require("firebase-admin/messaging");
    let sent = 0;
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const res = await getMessaging().sendEachForMulticast({
        tokens: chunk.map((d) => d.data().token),
        notification: { title: String(title).slice(0, 80), body: String(body).slice(0, 180) },
        webpush: { fcmOptions: { link: SITE + link }, notification: { icon: SITE + "/bbl-icon-192.png", badge: SITE + "/bbl-icon-192.png" } },
      });
      sent += res.successCount;
      await Promise.all(res.responses.map((r, k) => {
        const c = r.error && r.error.code;
        return c === "messaging/registration-token-not-registered" || c === "messaging/invalid-registration-token" ? chunk[k].ref.delete() : null;
      }));
    }
    return sent;
  } catch (e) { logger.warn("App push failed", { err: e.message }); return 0; }
}
// Every 10 minutes: specials whose start time arrived get their notification.
async function sendDue() {
  const s = await db().collection("appSpecials").where("notify", "==", true).get();
  const now = Date.now();
  for (const d of s.docs) { const x = d.data(); if (!x.sentAt && x.startMs <= now && (!x.endMs || x.endMs > now)) await sendOne(d.id).catch(() => {}); }
}

module.exports = { notifyPhones, getLaunch, setLaunch, canUseApp, isLive, appDoubleNow, getOffer, setOffer, publicOffer, bestDeal, dealText, SpecialError, list, save, remove, endNow, live, pushOn, pushOff, sendDue };
