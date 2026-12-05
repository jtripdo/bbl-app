// Business inbox: email to info@<site> lands in the team app instead of anyone's personal mailbox.
// Google Workspace sends info@ (a Google Group) to ADDR; Brevo receives it and posts it to quoteInbound,
// which files it here. Replies go out through Brevo from the business address.
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const mail = require("./mail");

const ADDR = "inbox@reply.{{brand.domain}}";
const col = () => getFirestore().collection("inbox");
const clip = (s, n) => String(s || "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, n);
// Our own business addresses (mail from these looping back is ignored). Team mailboxes like joe@ are NOT
// in this list, so a team member can forward a customer's email to the business address and it lands here.
const LOOP = ["{{brand.email}}", "{{brand.emailSend}}", "info@{{brand.domain}}", "info@{{brand.site}}"].map((x) => x.toLowerCase());
const OWN = { test: (a) => LOOP.includes(a) || a.endsWith("@reply.{{brand.domain}}") };
const addrOf = (s) => { const m = String(s || "").match(/[^\s<>"]+@[^\s<>"]+/); return m ? m[0].toLowerCase() : ""; };

// Who really sent it. Google Groups rewrites "From" to the group for senders with strict email policies
// ("Jane via info"), keeping the real sender in Reply-To / X-Original-Sender.
function sender(it) {
  let from = addrOf(it.From && it.From.Address), name = String((it.From && it.From.Name) || "").replace(/\s+via\s+.+$/i, "").replace(/^['"]|['"]$/g, "");
  if (!from || OWN.test(from)) {
    const h = it.Headers || {};
    const hdr = (k) => { const key = Object.keys(h).find((x) => x.toLowerCase() === k); const v = key ? h[key] : ""; return Array.isArray(v) ? v[0] : v || ""; };
    const real = addrOf(it.ReplyTo && it.ReplyTo.Address) || addrOf(hdr("x-original-sender")) || addrOf(hdr("x-original-from"));
    if (real && !OWN.test(real)) { from = real; if (it.ReplyTo && it.ReplyTo.Name) name = it.ReplyTo.Name; }
    else return null; // our own mail looping back: ignore
  }
  return { from, name: clip(name, 80) };
}

async function file(it, text, spam, quoteId) {
  const who = sender(it);
  if (!who) return null;
  const files = (it.Attachments || []).slice(0, 10).map((a) => ({ name: clip(a.Name, 120), type: a.ContentType || "", size: a.ContentLength || 0, token: a.DownloadToken || "" }));
  const ref = await col().add({
    at: Date.now(), from: who.from, name: who.name, subject: clip(it.Subject, 200) || "(no subject)", text: clip(text, 8000) || "(no text, maybe just an attachment)",
    files, spam: spam >= 5, status: spam >= 5 ? "spam" : quoteId ? "done" : "new", ...(quoteId ? { quoteId } : {}), replies: [],
  });
  if (spam < 5 && !quoteId) await require("./push").notify("inbox", `✉️ ${who.name || who.from}`, clip(`${it.Subject || ""} · ${text}`.replace(/\s+/g, " "), 140), "/app.html?go=inbox").catch(() => {});
  return ref.id;
}

async function reply(b, who) {
  const s = await col().doc(String(b.id || "")).get();
  if (!s.exists) throw new Error("That email is gone.");
  const e = s.data(), text = clip(b.text, 6000);
  if (!text) throw new Error("Write a reply first.");
  if (!e.from) throw new Error(e.phone ? `No email on this one. Call or text ${e.name || "them"} at ${e.phone}.` : "No email address to reply to.");
  const subject = /^re:/i.test(e.subject) ? e.subject : `Re: ${e.subject}`;
  const esc = mail.esc;
  const html = `<div style="font-family:-apple-system,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#1F1A14"><div style="white-space:pre-wrap">${esc(text)}</div>
<p style="margin-top:18px">${esc(who.name || "")}<br><b>{{brand.name}}</b><br><a href="https://{{brand.site}}">{{brand.site}}</a> · {{brand.phone}}</p>
<div style="margin-top:18px;padding-left:10px;border-left:3px solid #E4DCCB;color:#7A7064;font-size:13px"><p>On ${new Date(e.at).toLocaleString("en-US", { timeZone: "{{brand.timezone}}", dateStyle: "medium", timeStyle: "short" })}, ${esc(e.name || e.from)} wrote:</p><div style="white-space:pre-wrap">${esc(clip(e.text, 3000))}</div></div></div>`;
  await mail.send({ email: e.from, name: e.name }, subject, html, "manual", { replyTo: { email: "{{brand.email}}", name: "{{brand.name}}" } });
  await s.ref.update({ replies: FieldValue.arrayUnion({ at: Date.now(), by: who.name || "", text }), status: "done", doneBy: who.name || "" });
  return { ok: true };
}

async function setStatus(b, who) {
  const st = ["new", "done", "spam"].includes(b.status) ? b.status : "done";
  await col().doc(String(b.id || "")).update({ status: st, doneBy: who.name || "" });
  return { ok: true };
}
async function remove(b) { await col().doc(String(b.id || "")).delete(); return { ok: true }; }

// Attachment: fetched from Brevo when someone taps it (Brevo keeps inbound files for a limited time).
async function attachment(b) {
  const s = await col().doc(String(b.id || "")).get();
  const f = s.exists && (s.data().files || [])[Number(b.i)];
  if (!f || !f.token) throw new Error("That file isn't available.");
  const r = await fetch(`https://api.brevo.com/v3/inbound/attachments/${encodeURIComponent(f.token)}`, { headers: { "api-key": process.env.BREVO_API_KEY } });
  if (!r.ok) throw new Error("Brevo doesn't have this file anymore. Ask them to send it again.");
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 8e6) throw new Error("That file is too big to open here.");
  return { name: f.name, type: f.type || r.headers.get("content-type") || "application/octet-stream", data: buf.toString("base64") };
}

async function status() {
  const on = (await getFirestore().collection("settings").doc("quoteReplies").get()).data();
  return { on: !!(on && on.on), address: ADDR, email: "{{brand.email}}" };
}

module.exports = { ADDR, file, reply, setStatus, remove, attachment, status, sender };
