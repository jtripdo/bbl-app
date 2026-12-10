// Phone alerts for the team (web push through Firebase Cloud Messaging).
// Each phone that turns alerts on is saved in "pushTokens" with the kinds it wants.
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const logger = require("firebase-functions/logger");

const SITE = "https://{{brand.site}}";
const db = () => getFirestore();
// Kinds of alerts. managers: only owners/managers can get these.
const KINDS = {
  temps: { label: "Temps out of range", managers: false },
  handoff: { label: "Shift handoff notes", managers: false },
  // ownerAlways: things someone has to answer. Owners always get these on every phone with alerts on.
  catering: { label: "Catering: orders, inquiries, quote replies, feedback", managers: true, ownerAlways: true },
  inbox: { label: "New emails to {{brand.email}}", managers: true, ownerAlways: true },
  team: { label: "AI Team cards to approve", managers: true, ownerAlways: true },
  marketing: { label: "Marketing approvals ready", managers: true, ownerDefault: true },
  prices: { label: "Invoice price changes", managers: true, ownerDefault: true },
};
const isMgr = (r) => r === "owner" || r === "manager";
// Owner alerts go to Joe only. Other owners (Noel) get no owner/manager alerts; Joe recaps with him weekly.
const PRIMARY = /^joe\b/i;
const ownerOk = (x) => x.role !== "owner" || PRIMARY.test(x.name || "");
const idOf = (token) => crypto.createHash("sha256").update(token).digest("hex").slice(0, 40);

async function register(who, token, kinds) {
  if (!token || typeof token !== "string" || token.length > 4096) throw new Error("Missing phone token.");
  const want = {};
  for (const k of Object.keys(KINDS)) want[k] = (!!(kinds && kinds[k]) || (KINDS[k].ownerAlways && who.role === "owner")) && (!KINDS[k].managers || isMgr(who.role));
  await db().collection("pushTokens").doc(idOf(token)).set({ token, uid: who.uid, name: who.name || "", role: who.role, kinds: want, at: FieldValue.serverTimestamp() });
  return { ok: true, kinds: want };
}
async function unregister(who, token) {
  if (token) await db().collection("pushTokens").doc(idOf(token)).delete().catch(() => {});
  return { ok: true };
}
async function status(who, token) {
  const s = token ? await db().collection("pushTokens").doc(idOf(token)).get() : null;
  const kinds = s && s.exists ? { ...s.data().kinds } : null;
  if (kinds && who.role === "owner") for (const [k, v] of Object.entries(KINDS)) if (v.ownerAlways || (v.ownerDefault && kinds[k] === undefined)) kinds[k] = true;
  return { on: !!(s && s.exists), kinds, options: Object.entries(KINDS).filter(([, v]) => !v.managers || isMgr(who.role)).map(([k, v]) => ({ kind: k, label: v.label, always: !!(v.ownerAlways && who.role === "owner") })) };
}

// Send to every phone that wants this kind. Never throws (alerts are a bonus, not critical).
async function notify(kind, title, body, link = "/app.html") {
  try {
    const s = await db().collection("pushTokens").get();
    const rows = s.docs.filter((d) => {
      const x = d.data();
      // Owners get marketing approvals unless they turned that alert off.
      const k = KINDS[kind] || {};
      const wants = x.kinds && (x.kinds[kind] || (x.role === "owner" && (k.ownerAlways || (k.ownerDefault && x.kinds[kind] === undefined))));
      return wants && (!KINDS[kind] || !KINDS[kind].managers || (isMgr(x.role) && ownerOk(x)));
    });
    if (!rows.length) return { sent: 0 };
    const res = await getMessaging().sendEachForMulticast({
      tokens: rows.map((d) => d.data().token),
      notification: { title: String(title).slice(0, 80), body: String(body).slice(0, 200) },
      webpush: { fcmOptions: { link: SITE + link }, notification: { icon: SITE + "/logo.png" } },
    });
    // Forget phones that uninstalled or turned alerts off.
    await Promise.all(res.responses.map((r, i) => {
      const c = r.error && r.error.code;
      return c === "messaging/registration-token-not-registered" || c === "messaging/invalid-registration-token" ? rows[i].ref.delete() : null;
    }));
    return { sent: res.successCount };
  } catch (e) {
    logger.warn("Push alert failed", { kind, err: e.message });
    return { sent: 0 };
  }
}

// "Send a test" only goes to the phone that asked.
class PushError extends Error {}
async function testOne(token) {
  if (!token) throw new PushError("Turn alerts on first.");
  try {
    await getMessaging().send({ token, notification: { title: "🔔 BBL alerts are on", body: "You'll get alerts like this on this phone." }, webpush: { fcmOptions: { link: SITE + "/app.html" } } });
  } catch (e) {
    logger.warn("Test alert failed", { code: e.code, err: e.message });
    throw new PushError(`Google couldn't deliver it (${e.code || e.message}). Send this message to Claude.`);
  }
  return { sent: 1 };
}

// Called by the team app right after saving something. The server reads the saved
// record itself, so the alert text can't be made up.
async function alertFor(who, kind, id) {
  id = String(id || "").slice(0, 100);
  if (!id) return { sent: 0 };
  if (kind === "temps") {
    const s = await db().collection("tempLogs").doc(id).get();
    if (!s.exists || s.data().ok !== false || s.data().alerted) return { sent: 0 };
    const l = s.data();
    await s.ref.update({ alerted: true }).catch(() => {});
    return notify("temps", `🌡️ ${l.unitName} is ${l.temp}°F`, `Out of range, logged by ${l.by}.${l.action ? " Action: " + l.action : ""}`, "/app.html?go=temps");
  }
  if (kind === "handoff") {
    const s = await db().collection("handoffs").doc(id).get();
    if (!s.exists || s.data().alerted) return { sent: 0 };
    const h = s.data();
    await s.ref.update({ alerted: true }).catch(() => {});
    return notify("handoff", `📝 Handoff from ${h.by}`, String(h.text || "New shift note").slice(0, 160), "/app.html?go=handoff");
  }
  if (kind === "prices") {
    const s = await db().collection("boInvoices").doc(id).get();
    if (!s.exists || s.data().alerted) return { sent: 0 };
    const v = s.data(), ch = Array.isArray(v.changes) ? v.changes : [];
    if (!ch.length) return { sent: 0 };
    await s.ref.update({ alerted: true }).catch(() => {});
    const up = ch.filter((c) => c.pct > 0), down = ch.filter((c) => c.pct < 0);
    const net = ch.reduce((a, c) => a + (Number(c.impact) || 0), 0);
    const top = [...ch].sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)).slice(0, 3).map((c) => `${c.name} ${c.pct > 0 ? "▲" : "▼"}${Math.abs(c.pct).toFixed(1)}%`).join(", ");
    return notify("prices", `💲 ${v.vendor || "Invoice"}: ${up.length} up, ${down.length} down`, `${net >= 0 ? "+" : "-"}$${Math.abs(net).toFixed(2)} on this invoice. ${top}`, "/app.html?go=boprod");
  }
  return { sent: 0 };
}

module.exports = { register, unregister, status, notify, alertFor, testOne, KINDS, PushError };
