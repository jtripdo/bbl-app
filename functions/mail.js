// Sends email through Brevo (free plan: 300 emails/day). Needs BREVO_API_KEY.
// Sender: the old verified address (brand.emailSend) until Brevo verifies the new one; then settings/email.from
// (set by senddomain.js) switches every email to brand.email.
async function sender() {
  const sw = await switches().catch(() => ({}));
  return { name: "{{brand.name}}", email: process.env.MAIL_FROM || sw.from || "{{brand.emailSend}}" };
}
const ADDRESS = process.env.BUSINESS_ADDRESS || "{{brand.name}} · Tampa, FL";
const SITE = "https://{{brand.site}}";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Simple branded layout. `body` is HTML; `unsub` adds the unsubscribe footer (required for marketing emails).
function layout(title, body, unsub) {
  return `<!doctype html><html><body style="margin:0;background:#FBF8F2;font-family:-apple-system,Helvetica,Arial,sans-serif;color:#1F1A14">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border:1px solid #E4DCCB;border-radius:18px">
<tr><td style="padding:22px 24px 6px"><img src="${SITE}/logo-ink.png" alt="{{brand.name}}" height="56"></td></tr>
<tr><td style="padding:6px 24px 4px"><h1 style="margin:0;font-size:26px;line-height:1.1;text-transform:lowercase">${esc(title)}</h1></td></tr>
<tr><td style="padding:8px 24px 22px;font-size:16px;line-height:1.5">${body}</td></tr></table>
<p style="font-size:18px;font-weight:800;color:#1F1A14;max-width:520px;margin:16px auto 0"><a href="https://instagram.com/{{brand.instagram}}" style="color:#1F1A14;text-decoration:none">#{{brand.tagline}}</a></p>
<p style="font-size:12px;color:#7A7064;max-width:520px;margin:14px auto 0">${esc(ADDRESS)}${unsub ? ` · <a href="${unsub}" style="color:#7A7064">Unsubscribe</a>` : ""}</p>
</td></tr></table></body></html>`;
}
const button = (href, text) => `<p style="margin:18px 0 4px"><a href="${href}" style="background:#F4B931;color:#1F1A14;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:999px;display:inline-block">${esc(text)}</a></p>`;

// Turns a Brevo error into something readable ("Brevo 401: Key not found").
async function brevoError(r) {
  const t = await r.text().catch(() => "");
  let m = t;
  try { const j = JSON.parse(t); m = j.message || j.code || t; } catch (e) { /* not JSON */ }
  return `Brevo ${r.status}: ${String(m).slice(0, 200)}`;
}

class MailNotReady extends Error {}
class MailOff extends Error {}

// Owner switches in the team app (settings/email): codes = rewards sign-in codes,
// auto = everything else (welcome, birthday, credit, order ready, pop-up alerts).
// Both start OFF so nothing goes out until the owner is ready.
let switchCache = { at: 0, v: null };
async function switches() {
  if (Date.now() - switchCache.at < 60000 && switchCache.v) return switchCache.v;
  const { getFirestore } = require("firebase-admin/firestore");
  const s = await getFirestore().collection("settings").doc("email").get();
  const v = { codes: false, auto: false, ...(s.exists ? s.data() : {}) };
  switchCache = { at: Date.now(), v };
  return v;
}
function resetSwitches() { switchCache = { at: 0, v: null }; }
async function allowed(kind) {
  if (kind === "internal") return; // reports to the owner aren't customer emails
  if (kind === "manual") return; // a reply a team member typed and sent from the Inbox
  if (kind === "appcode") return; // BBL app sign-in code: only sent on request, to people allowed in the app (checked before)
  const sw = await switches();
  if (!(kind === "code" ? sw.codes : sw.auto)) throw new MailOff(kind === "code" ? "Rewards codes aren't turned on yet. Ask our team and they can check your points or use your rewards at the counter." : "Emails are switched off.");
}

async function send(to, subject, html, kind = "auto", opts = {}) {
  await allowed(kind);
  const key = process.env.BREVO_API_KEY;
  if (!key) throw new MailNotReady("Rewards emails aren't turned on yet. Please try again soon.");
  const list = (Array.isArray(to) ? to : [to]).filter((t) => t && t.email);
  if (!list.length) return { sent: 0 };
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ sender: await sender(), to: list.map((t) => ({ email: t.email, ...(t.name ? { name: t.name } : {}) })), subject, htmlContent: html, ...(opts.replyTo && opts.replyTo.email ? { replyTo: opts.replyTo } : {}), ...(Array.isArray(opts.attachments) && opts.attachments.length ? { attachment: opts.attachments.map((x) => ({ name: x.name, content: x.content })) } : {}) }),
  });
  if (!r.ok) throw new Error(await brevoError(r));
  await logOut({ to: list.map((t) => t.email), toName: list.length === 1 ? list[0].name || "" : "", subject, html, kind, files: (opts.attachments || []).map((x) => x.name) });
  return { sent: list.length };
}

// Every email we send is logged for the team app's Inbox → Sent tab (kept 120 days).
const plain = (html) => String(html || "").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<(br|\/p|\/div|\/tr|\/h\d)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n\s*\n+/g, "\n\n").trim();
async function logOut({ to, toName, subject, html, kind, files, count }) {
  try {
    const { getFirestore } = require("firebase-admin/firestore");
    await getFirestore().collection("outbox").add({
      at: Date.now(), to: (to || []).slice(0, 20), toName: toName || "", count: count || (to || []).length,
      subject: String(subject || "").slice(0, 200), kind: kind || "auto", files: (files || []).slice(0, 10),
      text: plain(html).slice(0, 4000), expireAt: new Date(Date.now() + 120 * 86400000),
    });
  } catch (e) { /* logging never blocks a send */ }
}

// Same message to many people, each with their own unsubscribe link (one request per 500).
async function broadcast(people, subject, title, body) {
  await allowed("auto");
  const key = process.env.BREVO_API_KEY;
  if (!key) throw new MailNotReady("Emails aren't turned on yet (BREVO_API_KEY missing).");
  let sent = 0;
  for (let i = 0; i < people.length; i += 500) {
    const chunk = people.slice(i, i + 500).filter((p) => p.email);
    if (!chunk.length) continue;
    const r = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: await sender(),
        subject,
        htmlContent: layout(title, body, "{{params.unsub}}"),
        messageVersions: chunk.map((p) => ({ to: [{ email: p.email }], params: { unsub: p.unsub } })),
      }),
    });
    if (!r.ok) throw new Error(await brevoError(r));
    sent += chunk.length;
  }
  if (sent) await logOut({ to: [], toName: `${sent} people`, count: sent, subject, html: layout(title, body), kind: "broadcast" });
  return { sent };
}

module.exports = { MailNotReady, MailOff, switches, resetSwitches, send, broadcast, layout, button, esc, SITE };
