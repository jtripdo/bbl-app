// App-only specials: made in the team app (App Specials), shown at the top of the customer app,
// and optionally sent as a phone notification to app users who turned notifications on.
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");

const SITE = "https://{{brand.domain}}";
const db = () => getFirestore();
class SpecialError extends Error {}
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
const LINKS = { order: "order.html?app=1", popups: "bbl.html#popups", catering: "bbl.html#catering", giftcards: "giftcards.html", none: "" };
const idOf = (token) => crypto.createHash("sha256").update(token).digest("hex").slice(0, 40);

// ---------- team ----------
async function list() {
  const s = await db().collection("appSpecials").get();
  const now = Date.now();
  const all = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.startMs || 0) - (a.startMs || 0)).slice(0, 40);
  const users = await db().collection("loyaltyTokens").where("kind", "==", "app").get().catch(() => ({ docs: [] }));
  const phones = new Set(users.docs.map((d) => d.data()).filter((t) => t.exp > now).map((t) => t.phone));
  const pushes = await db().collection("custPush").get().catch(() => ({ size: 0 }));
  return { specials: all.map((x) => ({ ...x, state: x.endMs && x.endMs < now ? "ended" : x.startMs > now ? "scheduled" : "live" })), appUsers: phones.size, notifyUsers: pushes.size };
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
  const doc = { title, body, img, link, button: clean(b.button, 24) || "Order it", startMs, endMs, notify: !!b.notify, by: who.name || "", updatedAt: Date.now() };
  if (!b.id) Object.assign(doc, { createdAt: Date.now(), sentAt: 0, sent: 0 });
  if (cur.sentAt && b.notify) doc.notify = true; // already sent: don't send twice
  await ref.set(doc, { merge: true });
  if (doc.notify && !cur.sentAt && startMs <= Date.now() + 60000) await sendOne(ref.id);
  return { id: ref.id, ...(await list()) };
}
async function remove(id) { await db().collection("appSpecials").doc(String(id)).delete(); return list(); }
async function endNow(id) { await db().collection("appSpecials").doc(String(id)).update({ endMs: Date.now() }); return list(); }

// ---------- customer app ----------
async function live() {
  const now = Date.now();
  const s = await db().collection("appSpecials").where("startMs", "<=", now).get();
  return { specials: s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => !x.endMs || x.endMs > now).sort((a, b) => b.startMs - a.startMs).slice(0, 6)
    .map((x) => ({ id: x.id, title: x.title, body: x.body, img: x.img || "", button: x.link === "none" ? "" : x.button, href: LINKS[x.link] || "", endMs: x.endMs || 0 })) };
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
async function notifyAll(title, body, link) {
  try {
    const { getMessaging } = require("firebase-admin/messaging");
    const rows = (await db().collection("custPush").get()).docs;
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

module.exports = { SpecialError, list, save, remove, endNow, live, pushOn, pushOff, sendDue };
