// Catering contacts: everyone who has had a paid catering with us, kept as one list.
//  - Each contact keeps a log of the catering emails we sent them (shown on their card in
//    Back Office → Catering Customers).
//  - Once a month the app drafts an "order again" email and alerts the owners. Nothing goes out
//    until someone reviews it and taps Send. Every email has an unsubscribe link.
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const crypto = require("crypto");
const mail = require("./mail");

const TZ = "{{brand.timezone}}";
const SITE = "https://{{brand.site}}";
const FN = "https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/growth";
class ListError extends Error {}

const db = () => getFirestore();
const emailOk = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(String(e || "").trim());
const norm = (e) => String(e || "").trim().toLowerCase();
const idOf = (email) => crypto.createHash("sha256").update(norm(email)).digest("hex").slice(0, 32);
const todayKey = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const monthName = (key) => new Date(`${key}-15T12:00:00`).toLocaleDateString("en-US", { month: "long" });
const col = () => db().collection("caterContacts");
const settings = () => db().collection("settings").doc("caterMonthly");

// One line in a contact's email log (newest 30 kept).
async function logContact({ email, name, company }, subject) {
  if (!emailOk(email)) return;
  const ref = col().doc(idOf(email));
  await db().runTransaction(async (t) => {
    const s = await t.get(ref), cur = s.exists ? s.data() : {};
    const emails = [...(cur.emails || []), { at: Date.now(), subject: String(subject || "").slice(0, 120) }].slice(-30);
    t.set(ref, { email: norm(email), name: cur.name || String(name || "").slice(0, 60), company: cur.company || String(company || "").slice(0, 60),
      token: cur.token || crypto.randomBytes(16).toString("hex"), active: cur.active !== false, emails }, { merge: true });
  });
}

// Past catering customers with an email, minus anyone who unsubscribed.
async function contacts() {
  const [evs, saved] = await Promise.all([db().collection("events").where("catering", "==", true).get(), col().get()]);
  const state = {};
  saved.docs.forEach((d) => { state[d.id] = d.data(); });
  const today = todayKey(), by = {};
  for (const d of evs.docs) {
    const e = d.data(), email = norm(e.contactEmail);
    if (e.active === false || !emailOk(email)) continue;
    const c = (by[email] = by[email] || { email, name: e.contactName || "", company: e.company || "", orders: 0, last: "", next: "" });
    c.orders++; c.name = c.name || e.contactName || ""; c.company = c.company || e.company || "";
    if (e.date <= today && e.date > c.last) c.last = e.date;
    if (e.date > today && (!c.next || e.date < c.next)) c.next = e.date;
  }
  return Object.values(by).map((c) => ({ ...c, id: idOf(c.email), off: (state[idOf(c.email)] || {}).active === false, token: (state[idOf(c.email)] || {}).token || "" }));
}

// What this month's email says until someone edits it.
function draftFor(month) {
  return {
    subject: `Feeding the team in ${monthName(month)}?`,
    message: `Thanks again for letting us feed your crew.\n\nGot a meeting, a birthday or a Friday that needs biscuits this month? The BBL Dozen feeds 8 to 12, and we can put just about anything on a biscuit.\n\nNo minimum · 24 hours notice · pickup or delivery. Orders of $150 or more earn 15% back in BBL credit.`,
  };
}
const bodyHtml = (message) => `<p style="margin:0 0 14px"><img src="${SITE}/catering-email.jpg" alt="The BBL Dozen: scratch-made biscuit sandwiches" width="472" style="width:100%;max-width:472px;height:auto;border-radius:14px;display:block"></p>
  ${String(message || "").trim().split(/\n{2,}/).map((p) => `<p>${mail.esc(p).replace(/\n/g, "<br>")}</p>`).join("")}
  ${mail.button(`${SITE}/cater.html`, "Order catering")}
  <p style="font-size:13px;color:#7A7064">Or just reply to this email, or call {{brand.phone}}.</p>`;
const TITLE = "feed the crew again";

async function status() {
  const month = todayKey().slice(0, 7);
  const [list, s] = await Promise.all([contacts(), settings().get()]);
  const st = s.exists ? s.data() : {};
  const on = list.filter((c) => !c.off);
  return { month, monthName: monthName(month), count: on.length, unsubscribed: list.length - on.length, sentThisMonth: st.month === month, lastSentAt: st.lastSentAt || 0, lastCount: st.lastCount || 0, lastSubject: st.lastSubject || "",
    draft: st.draftMonth === month && st.draft ? st.draft : draftFor(month) };
}
function cleanDraft(b) {
  const subject = String(b.subject || "").replace(/\s+/g, " ").trim().slice(0, 90), message = String(b.message || "").trim().slice(0, 3000);
  if (!subject || message.length < 10) throw new ListError("Add a subject and a message.");
  return { subject, message };
}
async function saveDraft(b) {
  const d = cleanDraft(b);
  await settings().set({ draft: d, draftMonth: todayKey().slice(0, 7) }, { merge: true });
  return { ok: true };
}
// A copy to the owners only, so they can see exactly what customers will get.
async function test(b) {
  const d = cleanDraft(b);
  await mail.send(["{{brand.teamEmail}}", "{{brand.teamEmail2}}"].filter(emailOk).map((email) => ({ email })), `[Test] ${d.subject}`, mail.layout(TITLE, bodyHtml(d.message), `${SITE}`), "internal");
  return { ok: true };
}
async function send(b, who) {
  const d = cleanDraft(b);
  const month = todayKey().slice(0, 7);
  const st = (await settings().get()).data() || {};
  if (st.month === month && !b.again) throw new ListError(`This month's email already went out (${st.lastCount || 0} people). Tap again to send another one anyway.`);
  const list = (await contacts()).filter((c) => !c.off);
  if (!list.length) throw new ListError("No catering customers with an email yet.");
  // Everyone needs their own unsubscribe link before anything goes out.
  for (const c of list) if (!c.token) { c.token = crypto.randomBytes(16).toString("hex"); await col().doc(c.id).set({ email: c.email, name: c.name, company: c.company, token: c.token, active: true }, { merge: true }); }
  const people = list.map((c) => ({ email: c.email, unsub: `${FN}?action=caterUnsub&id=${c.id}&t=${c.token}` }));
  const r = await mail.broadcast(people, d.subject, TITLE, bodyHtml(d.message));
  await settings().set({ month, lastSentAt: Date.now(), lastCount: r.sent, lastSubject: d.subject, lastBy: who.name || "", draft: FieldValue.delete(), draftMonth: FieldValue.delete() }, { merge: true });
  for (const c of list) await logContact(c, d.subject).catch(() => {});
  return { sent: r.sent };
}
// 1st of the month: tell the owners the email is ready to review. It never sends by itself.
async function monthly() {
  const today = todayKey(), month = today.slice(0, 7);
  if (today.slice(8) !== "01") return;
  const st = (await settings().get()).data() || {};
  if (st.remindedMonth === month || st.month === month) return;
  const n = (await contacts()).filter((c) => !c.off).length;
  if (!n) return;
  await settings().set({ remindedMonth: month }, { merge: true });
  await require("./push").notify("catering", "📬 Monthly catering email is ready", `Review it and send to ${n} catering customer${n === 1 ? "" : "s"}.`, "/app.html?go=bocater");
}
async function unsub(q) {
  const ref = col().doc(String(q.id || "").replace(/[^a-f0-9]/g, "").slice(0, 32) || "x");
  const s = await ref.get();
  if (!s.exists || !s.data().token || s.data().token !== String(q.t || "")) return false;
  await ref.update({ active: false, unsubAt: Date.now() });
  return true;
}

module.exports = { logContact, contacts, status, saveDraft, test, send, monthly, unsub, ListError, bodyHtml, draftFor, TITLE };
