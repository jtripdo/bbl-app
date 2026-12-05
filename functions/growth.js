// Catering inquiries (saved + follow-up), thank-you/review emails after catering,
// and the Monday summary email for the owner.
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");
const mail = require("./mail");
const push = require("./push");

const TZ = "{{brand.timezone}}";
const db = () => getFirestore();
const todayKey = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const addDays = (k, n) => { const [y, m, d] = k.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const dayLong = (k) => new Date(k + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f<>]/g, " ").trim().slice(0, n);
const emailOk = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(String(e || "").trim());
const REVIEW_URL = "{{brand.reviewUrl}}";
const FOLLOW_UP_DAYS = 2;
class GrowthError extends Error {}

// ---------- "How was it?" feedback ----------
// Emails carry 1–5 links. 4–5 go straight to Google reviews; 1–3 open a private note to us.
const crypto = require("crypto");
const FN = "https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/growth";
const sig = (id) => crypto.createHmac("sha256", process.env.SQUARE_WEBHOOK_SIGNATURE_KEY || "bbl").update("fb:" + id).digest("base64url").slice(0, 16);
function ratingBlock(orderId, kind = "order") {
  const id = String(orderId || "").slice(0, 64);
  if (!id) return "";
  const t = sig(id);
  const faces = ["😞", "😕", "😐", "🙂", "😍"];
  return `<p style="margin:20px 0 6px;font-weight:700">How was it?</p><p style="margin:0">${faces.map((f, i) => `<a href="${FN}?action=rate&o=${encodeURIComponent(id)}&k=${kind}&r=${i + 1}&t=${t}" style="font-size:30px;text-decoration:none;margin-right:8px">${f}</a>`).join("")}</p><p style="margin:4px 0 0;font-size:12px;color:#7A7064">Tap one. It takes a second.</p>`;
}
async function rate(q) {
  const id = String(q.o || "").slice(0, 64), r = Math.max(1, Math.min(5, parseInt(q.r, 10) || 0));
  if (!id || q.t !== sig(id)) return { redirect: mail.SITE };
  await db().collection("feedback").doc(id.replace(/[^A-Za-z0-9_-]/g, "")).set({ orderId: id, kind: q.k === "catering" ? "catering" : "order", rating: r, atMs: Date.now(), at: FieldValue.serverTimestamp() }, { merge: true });
  if (r >= 4) return { redirect: REVIEW_URL };
  return { redirect: `${mail.SITE}/feedback.html?o=${encodeURIComponent(id)}&t=${q.t}&r=${r}` };
}
async function feedbackNote(b) {
  const id = String(b.o || "").slice(0, 64);
  if (!id || b.t !== sig(id)) throw new GrowthError("This link expired. Please email {{brand.email}}.");
  const note = clean(b.note, 1500);
  if (!note) throw new GrowthError("Tell us what happened.");
  const ref = db().collection("feedback").doc(id.replace(/[^A-Za-z0-9_-]/g, ""));
  const cur = await ref.get();
  await ref.set({ orderId: id, note, name: clean(b.name, 60), contact: clean(b.contact, 100), noteAt: Date.now(), ...(cur.exists ? {} : { rating: Math.max(1, Math.min(5, parseInt(b.r, 10) || 3)), atMs: Date.now() }) }, { merge: true });
  await push.notify("catering", `💬 Feedback (${(cur.exists && cur.data().rating) || b.r || "?"}/5)`, note.slice(0, 140), "/app.html");
  return { ok: true };
}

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
        mail.layout("still hungry?", `<p>Hi ${mail.esc(first)}, it's Joe from {{brand.name}}. Thanks again for reaching out about your ${mail.esc((q.type || "event").toLowerCase())}${q.date ? ` on <b>${mail.esc(dayLong(q.date))}</b>` : ""}${q.guests ? ` for ${q.guests} guests` : ""}.</p>
        <p>If you're ready, you can book and pay online in a couple of minutes, or just reply to this email with any questions and we'll build a menu around your crowd.</p>
        ${mail.button(`${mail.SITE}/cater.html`, "Book catering online")}
        <p style="margin-top:16px;font-size:14px;color:#7A7064">Orders of $150+ earn 15% back in BBL credit. Prefer to talk? Call {{brand.phone}}.</p>`));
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
        mail.layout("thanks for having us", `<p>Hi ${mail.esc(first)}, thank you for letting {{brand.name}} feed your crew${e.company ? " at " + mail.esc(e.company) : ""}. We hope everyone went back for seconds.</p>
        ${ratingBlock(e.squareOrderId || d.id, "catering")}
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
  return { start, end, net, prev, orders, top: s.items.slice(0, 5).map((it) => ({ ...it, name: it.size ? it.name + " · " + it.size : it.name })), lab, laborCents: lab.error ? 0 : lab.cents, purchases, best, coming, inquiries: inq.docs.length, newMembers: (mem.docs || []).length };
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
  ${mail.button("https://{{brand.site}}/app.html", "Open the team app")}`;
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

// ---------- Pop-up load-out forecast ----------
// Average of what sold at the last 4 pop-ups (Square, Pop Ups location), +15% cushion.
async function popupForecast() {
  const cref = db().collection("cache").doc("popupForecast");
  const c = await cref.get();
  if (c.exists && Date.now() - (c.data().atMs || 0) < 6 * 3600000) return c.data().v;
  const { popupStats } = require("./backoffice");
  const today = todayKey();
  const ev = await db().collection("events").where("popup", "==", true).get();
  const dates = [...new Set(ev.docs.map((d) => d.data()).filter((e) => e.active !== false && e.date && e.date < today).map((e) => e.date))].sort().reverse().slice(0, 4);
  const per = [];
  for (const d of dates) { try { const s = await popupStats(d); if (s.orders) per.push(s); } catch (e) { /* skip */ } }
  const items = {};
  for (const s of per) for (const it of s.items) { const k = it.name.toLowerCase(); (items[k] = items[k] || { name: it.name, qtys: [] }).qtys.push(it.qty); }
  const n = per.length;
  const list = Object.values(items).map((it) => { const total = it.qtys.reduce((a, b) => a + b, 0); const avg = n ? total / n : 0; return { name: it.name, avg: Math.round(avg * 10) / 10, max: Math.max(...it.qtys), bring: Math.ceil(avg * 1.15) }; })
    .filter((x) => x.bring > 0).sort((a, b) => b.avg - a.avg);
  const v = { popups: n, dates: per.map((s) => s.date), avgSales: n ? Math.round(per.reduce((a, s) => a + s.sales, 0) / n) : 0, avgOrders: n ? Math.round(per.reduce((a, s) => a + s.orders, 0) / n) : 0, items: list };
  await cref.set({ v, atMs: Date.now() });
  return v;
}

// ---------- One-tap vendor orders ----------
async function vendorOrder(b, who) {
  const vendor = clean(b.vendor, 80), to = clean(b.email, 120).toLowerCase();
  if (!vendor || !emailOk(to)) throw new GrowthError("Add the vendor's email first.");
  const lines = (Array.isArray(b.lines) ? b.lines : []).slice(0, 80).map((l) => ({ name: clean(l.name, 80), unit: clean(l.unit, 20), qty: Math.max(0, Number(l.qty) || 0) })).filter((l) => l.name && l.qty > 0);
  if (!lines.length) throw new GrowthError("Nothing to order.");
  const note = clean(b.note, 500);
  const html = mail.layout("order from bbl", `<p>Hi ${mail.esc(vendor)} team, here's our next order:</p>
    <table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:15px">${lines.map((l) => `<tr><td style="padding:7px 0;border-top:1px solid #E4DCCB">${mail.esc(l.name)}</td><td style="padding:7px 0;border-top:1px solid #E4DCCB;text-align:right;font-weight:700">${l.qty} ${mail.esc(l.unit)}</td></tr>`).join("")}</table>
    ${note ? `<p style="margin-top:14px"><b>Note:</b> ${mail.esc(note)}</p>` : ""}
    <p style="margin-top:14px">Please reply to confirm and let us know the delivery day. Thank you!<br>${mail.esc(who.name || "Joe")}, {{brand.name}} · {{brand.phone}}</p>`);
  await mail.send([{ email: to, name: vendor }, { email: "{{brand.teamEmail}}", name: "BBL (copy)" }], `Order from {{brand.name}} · ${new Date().toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric" })}`, html, "internal");
  await db().collection("boOrders").add({ vendor, email: to, lines, note, by: who.name || "", atMs: Date.now(), at: FieldValue.serverTimestamp() });
  return { sent: true };
}


// ---------- wholesale inquiries (website form) -> team app Inbox ----------
async function wholesale(b) {
  const d = { business: clean(b.business, 100), name: clean(b.name, 80), phone: clean(b.phone, 30) };
  if (!d.business || !d.name || !d.phone) throw new GrowthError("Please fill in all three.");
  const col = db().collection("inbox");
  const recent = await col.where("phone", "==", d.phone).get();
  if (recent.docs.some((x) => x.data().kind === "wholesale" && Date.now() - (x.data().at || 0) < 30 * 60000)) return { ok: true };
  await col.add({
    at: Date.now(), kind: "wholesale", from: "", phone: d.phone, name: d.name,
    subject: `Wholesale tasting request: ${d.business}`,
    text: `Wholesale tasting request from the website.\n\nBusiness: ${d.business}\nName: ${d.name}\nPhone: ${d.phone}\n\nCall or text them to set up a tasting.`,
    files: [], spam: false, status: "new", replies: [],
  });
  await push.notify("inbox", `🥯 Wholesale: ${d.business}`, `${d.name} · ${d.phone} wants a tasting`, "/app.html?go=inbox").catch(() => {});
  return { ok: true };
}

module.exports = { vendorOrder, popupForecast, ratingBlock, rate, feedbackNote, inquiry, wholesale, inquiryFollowups, cateringThanks, weeklyBuild, weeklyHtml, weeklySend, GrowthError };
