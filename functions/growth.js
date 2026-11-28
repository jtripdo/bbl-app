// Catering inquiries (saved + follow-up), thank-you/review emails after catering,
// and the Monday summary email for the owner.
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");
const mail = require("./mail");
const push = require("./push");

const TZ = "America/New_York";
const db = () => getFirestore();
const todayKey = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const addDays = (k, n) => { const [y, m, d] = k.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const dayLong = (k) => new Date(k + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f<>]/g, " ").trim().slice(0, n);
const emailOk = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(String(e || "").trim());
const REVIEW_URL = process.env.REVIEW_URL || "https://maps.app.goo.gl/GqngMTFsYsLZFCTK8";
const FOLLOW_UP_DAYS = 2;
class GrowthError extends Error {}

// ---------- catering inquiries ----------
async function inquiry(b) {
  if (b.company) return { ok: true }; // spam bot filled the hidden field
  const d = {
    name: clean(b.name, 80), email: clean(b.email, 120).toLowerCase(), phone: clean(b.phone, 30),
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || "")) ? b.date : "", guests: Math.max(0, Math.min(100000, parseInt(b.guests, 10) || 0)),
    type: clean(b.type, 60), location: clean(b.location, 150), package: clean(b.package, 80), message: clean(b.message, 2000),
  };
  if (!d.name || !emailOk(d.email)) throw new GrowthError("Please add your name and a valid email.");
  // Same person sending twice in a row (double tap, resend) is saved once.
  const recent = await db().collection("inquiries").where("email", "==", d.email).get();
  const dup = recent.docs.find((x) => x.data().date === d.date && Date.now() - (x.data().atMs || 0) < 30 * 60000);
  if (dup) return { ok: true, id: dup.id };
  const ref = await db().collection("inquiries").add({ ...d, status: "new", atMs: Date.now(), at: FieldValue.serverTimestamp() });
  await push.notify("catering", "📋 New catering inquiry", `${d.name} · ${d.guests || "?"} guests${d.date ? " · " + dayLong(d.date) : ""}`, "/app.html");
  return { ok: true, id: ref.id };
}

// Has this person booked catering online since they asked?
async function bookedSince(email, sinceMs) {
  const s = await db().collection("events").where("contactEmail", "==", email).get();
  const ms = (x) => (x && x.toMillis ? x.toMillis() : x instanceof Date ? x.getTime() : 0);
  return s.docs.some((d) => d.data().catering && d.data().active !== false && ms(d.data().at) >= sinceMs - 86400000);
}

// Daily: a friendly nudge 2 days after an inquiry that hasn't booked.
async function inquiryFollowups() {
  const s = await db().collection("inquiries").where("status", "==", "new").get();
  const cutoff = Date.now() - FOLLOW_UP_DAYS * 86400000;
  const today = todayKey();
  let sent = 0;
  for (const d of s.docs) {
    const q = d.data();
    // Only nudge once, 2–14 days after they asked, and only before their event.
    if (q.followupSent || (q.atMs || 0) > cutoff || (q.atMs || 0) < Date.now() - 14 * 86400000 || (q.date && q.date <= today)) continue;
    if (await bookedSince(q.email, q.atMs || 0)) { await d.ref.update({ status: "booked" }); continue; }
    const first = (q.name || "there").split(" ")[0];
    try {
      await mail.send({ email: q.email, name: q.name }, `Still planning${q.date ? " for " + dayLong(q.date) : ""}?`,
        mail.layout("still hungry?", `<p>Hi ${mail.esc(first)}, it's Joe from Buttermilk Biscuit Lab. Thanks again for reaching out about your ${mail.esc((q.type || "event").toLowerCase())}${q.date ? ` on <b>${mail.esc(dayLong(q.date))}</b>` : ""}${q.guests ? ` for ${q.guests} guests` : ""}.</p>
        <p>If you're ready, you can book and pay online in a couple of minutes, or just reply to this email with any questions and we'll build a menu around your crowd.</p>
        ${mail.button(`${mail.SITE}/cater.html`, "Book catering online")}
        <p style="margin-top:16px;font-size:14px;color:#7A7064">Orders of $150+ earn 15% back in BBL credit. Prefer to talk? Call 813.906.5681.</p>`));
      await d.ref.update({ followupSent: true, followupAt: FieldValue.serverTimestamp() });
      sent++;
    } catch (e) {
      if (!(e instanceof mail.MailOff) && !(e instanceof mail.MailNotReady)) logger.error("Inquiry follow-up failed", { err: e.message });
      return { sent, stopped: e.message };
    }
  }
  return { sent };
}

// Daily: the day after a catering event, say thanks and ask for a Google review.
async function cateringThanks() {
  const y = addDays(todayKey(), -1);
  const s = await db().collection("events").where("date", "==", y).get();
  let sent = 0;
  for (const d of s.docs) {
    const e = d.data();
    if (!e.catering || e.active === false || e.thanksSent || !emailOk(e.contactEmail)) continue;
    const first = (e.contactName || "there").split(" ")[0];
    const credit = Number(e.total) >= 150;
    try {
      await mail.send({ email: e.contactEmail, name: e.contactName }, "Thanks for having us!",
        mail.layout("thanks for having us", `<p>Hi ${mail.esc(first)}, thank you for letting Buttermilk Biscuit Lab feed your crew${e.company ? " at " + mail.esc(e.company) : ""}. We hope everyone went back for seconds.</p>
        <p>If you have 30 seconds, a Google review helps our small team more than you know.</p>${mail.button(REVIEW_URL, "Leave a Google review")}
        ${credit ? `<p style="margin-top:18px">Your <b>15% catering credit</b> is now ready to use in store or at our pop-ups.</p>${mail.button(`${mail.SITE}/rewards.html`, "See my credit")}` : ""}`));
      await d.ref.update({ thanksSent: true });
      sent++;
    } catch (err) {
      if (!(err instanceof mail.MailOff) && !(err instanceof mail.MailNotReady)) logger.error("Catering thank-you failed", { err: err.message });
      return { sent, stopped: err.message };
    }
  }
  return { sent };
}

// ---------- Monday summary ----------
async function weeklyBuild(end = addDays(todayKey(), -1)) {
  const { sales } = require("./backoffice");
  const { labor } = require("./labor");
  const start = addDays(end, -6);
  const pStart = addDays(start, -7), pEnd = addDays(end, -7);
  const next = addDays(end, 7);
  const [s, sp, lab, inv, ev, inq, mem] = await Promise.all([
    sales(start, end), sales(pStart, pEnd).catch(() => null), labor(start, end).catch((e) => ({ error: e.message })),
    db().collection("boInvoices").where("date", ">=", start).get(),
    db().collection("events").where("date", ">", end).get(),
    db().collection("inquiries").where("atMs", ">=", Date.parse(start + "T00:00:00-05:00")).get(),
    db().collection("loyalty").where("joinedAt", ">=", new Date(start + "T00:00:00-05:00")).get().catch(() => ({ docs: [] })),
  ]);
  const sum = (x) => x.days.reduce((a, d) => a + d.sales, 0);
  const net = sum(s), prev = sp ? sum(sp) : null, orders = s.days.reduce((a, d) => a + d.orders, 0);
  const purchases = inv.docs.filter((d) => d.data().date <= end).reduce((a, d) => a + Math.round((Number(d.data().total) || 0) * 100), 0);
  const best = s.days.slice().sort((a, b) => b.sales - a.sales)[0];
  const coming = ev.docs.map((d) => d.data()).filter((e) => e.active !== false && e.date <= next).sort((a, b) => a.date.localeCompare(b.date));
  return { start, end, net, prev, orders, top: s.items.slice(0, 5), lab, laborCents: lab.error ? 0 : lab.cents, purchases, best, coming, inquiries: inq.docs.length, newMembers: (mem.docs || []).length };
}
function weeklyHtml(r) {
  const $ = (c) => "$" + Math.round((c || 0) / 100).toLocaleString("en-US");
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 + "%" : "—");
  const row = (k, v, sub) => `<tr><td style="padding:6px 0;color:#7A7064">${k}</td><td style="padding:6px 0;text-align:right;font-weight:700">${v}${sub ? `<div style="font-weight:400;font-size:12px;color:#7A7064">${sub}</div>` : ""}</td></tr>`;
  const short = (k) => new Date(k + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  return `<p style="margin:0 0 10px;color:#7A7064">${short(r.start)} – ${short(r.end)}</p><table width="100%" style="border-collapse:collapse;font-size:15px">
    ${row("Net sales", $(r.net), r.prev != null ? `${r.net >= r.prev ? "▲" : "▼"} ${pct(Math.abs(r.net - r.prev), r.prev || 1)} vs the week before (${$(r.prev)})` : "")}
    ${row("Orders", r.orders, r.orders ? `avg ${$(r.net / r.orders)}` : "")}
    ${r.best && r.best.sales ? row("Best day", short(r.best.date || r.best.day || r.start), $(r.best.sales)) : ""}
    ${row("Labor", r.lab.error ? "—" : $(r.laborCents), r.lab.error ? "Couldn't read Square time clock" : `${r.lab.hours} hrs · ${pct(r.laborCents, r.net)} of sales`)}
    ${row("Purchases (invoices)", $(r.purchases), `${pct(r.purchases, r.net)} of sales`)}
    ${row("Prime cost", pct(r.laborCents + r.purchases, r.net), "labor + purchases")}
    ${row("Catering inquiries", r.inquiries)}
    ${row("New rewards members", r.newMembers)}
  </table>
  ${r.top.length ? `<h3 style="margin:18px 0 6px;font-size:15px">Top sellers</h3><p style="margin:0">${r.top.map((i) => `${i.qty}× ${mail.esc(i.name)}`).join("<br>")}</p>` : ""}
  <h3 style="margin:18px 0 6px;font-size:15px">Coming up this week</h3>
  <p style="margin:0">${r.coming.length ? r.coming.map((e) => `${short(e.date)} · <b>${mail.esc(e.title)}</b>${e.catering && e.total ? ` · ${$(Number(e.total) * 100)}` : ""}`).join("<br>") : "Nothing on the calendar yet."}</p>
  ${mail.button("https://buttermilkbiscuitlab.com/app.html", "Open the team app")}`;
}
async function weeklySend(test = false) {
  const report = require("./report");
  const st = await report.getSettings();
  if (!test && (!st.enabled || st.weekly === false)) return { skipped: true };
  const r = await weeklyBuild();
  await mail.send(st.emails.map((email) => ({ email })), `${test ? "[Test] " : ""}BBL weekly · ${"$" + Math.round(r.net / 100).toLocaleString("en-US")} sales`,
    mail.layout("your week at bbl", weeklyHtml(r)), "internal");
  return { sent: st.emails.length };
}

module.exports = { inquiry, inquiryFollowups, cateringThanks, weeklyBuild, weeklyHtml, weeklySend, GrowthError };
