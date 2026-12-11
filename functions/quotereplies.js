// Customer email replies → the right catering quote.
// Quote emails use a reply address like q-<quoteId>-<code>@reply.<domain>. Brevo receives mail for that
// subdomain (two MX records) and posts it to quoteInbound, which files it on the quote and alerts the team.
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const mail = require("./mail");

const DOMAIN = "reply.{{brand.domain}}";
const FN_URL = "https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/quoteInbound";
const MX = ["inbound1.sendinblue.com", "inbound2.sendinblue.com"];
const secret = () => crypto.createHmac("sha256", process.env.BREVO_API_KEY || "none").update("quote-inbound").digest("hex").slice(0, 32);
const settings = () => getFirestore().collection("settings").doc("quoteReplies");

// The reply address for a quote, only once replies are switched on (otherwise replies would bounce).
async function replyAddress(id, token) {
  const s = await settings().get();
  if (!s.exists || !s.data().on) return "";
  return `q-${id}-${String(token).slice(0, 8)}@${DOMAIN}`;
}

async function status() {
  const s = await settings().get();
  return { on: !!(s.exists && s.data().on), pending: !!(s.exists && s.data().pending), domain: DOMAIN, mx: MX, checkedAt: (s.exists && s.data().checkedAt) || 0, error: (s.exists && s.data().error) || "" };
}

// Owner taps "Check & turn on": confirm the MX records are live, then register the Brevo inbound webhook.
async function setup(who) {
  const key = process.env.BREVO_API_KEY;
  if (!key) throw new Error("Email isn't set up yet (BREVO_API_KEY missing).");
  let found = [];
  try { found = (await require("dns").promises.resolveMx(DOMAIN)).map((r) => r.exchange.toLowerCase().replace(/\.$/, "")); } catch (e) { found = []; }
  if (!MX.some((m) => found.includes(m))) {
    await settings().set({ on: false, pending: true, checkedAt: Date.now(), error: "MX records not found yet" }, { merge: true });
    return { on: false, found, message: found.length ? `The reply address points somewhere else (${found.join(", ")}). Check the two MX records.` : "The MX records aren't showing yet. DNS can take a few hours after you add them. Try again later." };
  }
  await brevoAuthenticate().catch(() => {});
  const h = { "api-key": key, accept: "application/json", "content-type": "application/json" };
  const url = `${FN_URL}?k=${secret()}`;
  const list = await fetch("https://api.brevo.com/v3/webhooks?type=inbound", { headers: h }).then((r) => r.json()).catch(() => ({}));
  const have = (list.webhooks || []).find((w) => String(w.url || "").startsWith(FN_URL));
  if (!have) {
    const r = await fetch("https://api.brevo.com/v3/webhooks", { method: "POST", headers: h,
      body: JSON.stringify({ type: "inbound", events: ["inboundEmailProcessed"], url, domain: DOMAIN, description: "Catering quote replies" }) });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      const msg = d.message || `Brevo said ${r.status}`;
      await settings().set({ on: false, pending: true, checkedAt: Date.now(), error: msg }, { merge: true });
      return { on: false, pending: true, message: "Your records are in. Brevo just hasn't verified them yet (this can take a few hours). The app will keep trying on its own and send you a phone alert when replies are on. Nothing else to do." };
    }
  }
  await settings().set({ on: true, pending: false, checkedAt: Date.now(), error: "", by: (who && who.name) || "" }, { merge: true });
  return { on: true, message: "Email replies are on. New quote emails will bring replies into the app." };
}

// Add the reply address in Brevo (if it isn't there yet) and return its records, ready to copy into Squarespace.
const ROOT = "{{brand.domain}}";
function squareName(host) {
  let h = String(host || "").trim().replace(/\.$/, "").toLowerCase();
  if (!h || h === "@") return "reply";
  if (h === ROOT) return "@";
  if (h.endsWith("." + ROOT)) return h.slice(0, -(ROOT.length + 1));
  if (h === "reply" || h.endsWith(".reply")) return h;
  return h + ".reply"; // Brevo gives names relative to reply.<domain>
}
async function brevoRecords() {
  const key = process.env.BREVO_API_KEY;
  if (!key) throw new Error("Email isn't set up yet (BREVO_API_KEY missing).");
  const h = { "api-key": key, accept: "application/json", "content-type": "application/json" };
  const get = () => fetch(`https://api.brevo.com/v3/senders/domains/${DOMAIN}`, { headers: h });
  let r = await get();
  if (r.status === 404 || r.status === 400) {
    const c = await fetch("https://api.brevo.com/v3/senders/domains", { method: "POST", headers: h, body: JSON.stringify({ name: DOMAIN }) });
    if (!c.ok && c.status !== 400) { const d = await c.json().catch(() => ({})); throw new Error(`Brevo: ${d.message || c.status}`); }
    r = await get();
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Brevo: ${d.message || r.status}`);
  const recs = [];
  const walk = (o) => { for (const v of Object.values(o || {})) { if (v && typeof v === "object" && (v.value || v.host_name)) recs.push(v); else if (v && typeof v === "object") walk(v); } };
  walk(d.dns_records || d.dnsRecords || {});
  return {
    domain: DOMAIN, authenticated: !!(d.authenticated || d.verified),
    records: recs.map((x) => ({ type: String(x.type || "TXT").toUpperCase(), name: squareName(x.host_name || x.hostName), data: String(x.value || ""), ok: !!x.status })),
    mx: MX.map((m, i) => ({ type: "MX", name: "reply", priority: (i + 1) * 10, data: m })),
  };
}
async function brevoAuthenticate() {
  const key = process.env.BREVO_API_KEY;
  const r = await fetch(`https://api.brevo.com/v3/senders/domains/${DOMAIN}/authenticate`, { method: "PUT", headers: { "api-key": key, accept: "application/json" } });
  const d = await r.json().catch(() => ({}));
  return { ok: r.ok, message: d.message || "" };
}

async function turnOff() { await settings().set({ on: false, pending: false }, { merge: true }); return { on: false }; }

// Runs on a timer: while setup is waiting on Brevo, try again every 30 minutes (for up to 3 days) and alert the owner when it works.
async function retry() {
  const s = await settings().get();
  const v = s.exists ? s.data() : {};
  const waiting = v.pending || (v.error && !/^Stopped/.test(v.error)); // earlier failed tries count too
  if (v.on || !waiting) return;
  if (Date.now() - (v.checkedAt || 0) < 29 * 60e3) return;
  if (!v.pendingSince) await settings().set({ pendingSince: Date.now() }, { merge: true });
  if (Date.now() - (v.pendingSince || Date.now()) > 3 * 864e5) { await settings().set({ pending: false, error: "Stopped retrying after 3 days" }, { merge: true }); return; }
  const r = await setup({ name: "auto" }).catch(() => ({ on: false }));
  if (r.on) await require("./push").notify("catering", "✉️ Quote email replies are on", "Customer replies to quote emails now show up inside each quote.", "/app.html?go=boquote").catch(() => {});
}

const clip = (s, n) => String(s || "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, n);
// Drop the quoted original ("On Tue, ... wrote:" and "> " lines) if Brevo didn't already.
function replyOnly(t) {
  const lines = String(t || "").split("\n"), out = [];
  for (const l of lines) {
    if (/^\s*On .+wrote:\s*$/i.test(l) || /^-{2,}\s*Original Message/i.test(l) || /^\s*From:\s.+/i.test(l) && out.length) break;
    if (/^\s*>/.test(l)) continue;
    out.push(l);
  }
  return out.join("\n").trim();
}

// HTML email → readable text, keeping every link's real address ("Confirm (https://…)").
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
function htmlToText(h) {
  return String(h || "")
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, label) => {
      const l = label.replace(/<[^>]+>/g, "").trim();
      return !l || l === href ? ` ${href} ` : `${l} (${href})`;
    })
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#?\w+);/g, (m, e) => (ENT[e.toLowerCase()] ?? (e[0] === "#" ? String.fromCharCode(parseInt(e.slice(1).replace(/^x/i, "0x"))) : m)))
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
const looksHtml = (s) => /<(html|body|div|p|a|table|br)\b/i.test(String(s || ""));
// Text for the Inbox: the reply itself, and any link address that would otherwise be lost (confirmation links etc.).
function emailText(it) {
  const unmd = (t) => String(t || "").replace(/\\([\\`*_{}\[\]()#+\-.!>|~])/g, "$1"); // Markdown escapes ("\-\-\-")
  const raw = looksHtml(it.RawTextBody) ? htmlToText(it.RawTextBody) : String(it.RawTextBody || "");
  const md = unmd(looksHtml(it.ExtractedMarkdownMessage) ? htmlToText(it.ExtractedMarkdownMessage) : it.ExtractedMarkdownMessage);
  const fromHtml = htmlToText(it.RawHtmlBody || (looksHtml(it.RawTextBody) ? it.RawTextBody : ""));
  const full = (raw.trim().length >= fromHtml.trim().length * 0.5 ? raw : fromHtml) || raw || fromHtml;
  // A forwarded email IS the message: keep all of it. Otherwise show just the reply, unless that
  // leaves almost nothing (then show the whole email).
  const forward = /^\s*(fwd?|fw)\s*:/i.test(it.Subject || "") || /forwarded message|begin forwarded message/i.test(full + md);
  let text = forward ? full : replyOnly(md || full);
  const bare = (t) => t.replace(/-+\s*forwarded message\s*-+/gi, "").replace(/\s+/g, " ").trim();
  if (bare(text).length < 40 && bare(full).length > bare(text).length) text = full;
  text = clip(unmd(text), 20000);
  // Keep link addresses that would otherwise be lost (confirmation links etc.), unwrapping Google redirects.
  const unwrap = (u) => { try { const x = new URL(u); if (/(^|\.)google\.com$/.test(x.hostname) && x.pathname === "/url") return x.searchParams.get("q") || u; } catch (e) {} return u; };
  const links = [...new Set(((String(it.RawHtmlBody || "") + " " + String(it.RawTextBody || "")).match(/https?:\/\/[^\s"'<>)]+/g) || [])
    .map((u) => unwrap(u.replace(/&amp;/g, "&"))))]
    .filter((u) => u.length > 28 && !text.includes(u) && !/welovebbl\.com|buttermilkbiscuitlab\.com|instagram\.com\/welovebbl|maps\.app\.goo\.gl\/GqngMTFsYsLZFCTK8/i.test(u)).slice(0, 8);
  if (links.length) text += "\n\nLinks in this email:\n" + links.join("\n");
  return text;
}

// Brevo → here. Returns 200 for anything we can't use so Brevo doesn't retry forever.
async function inbound(req) {
  if (String(req.query.k || "") !== secret()) return { status: 403 };
  const items = Array.isArray(req.body && req.body.items) ? req.body.items.slice(0, 10) : [];
  const db = getFirestore();
  let filed = 0;
  for (const it of items) {
    const rcpts = [...(it.Recipients || []), ...((it.To || []).map((t) => t && t.Address))].filter(Boolean).map((x) => String(x).toLowerCase());
    // AI Team cards from the weekly run.
    if (rcpts.includes(require("./aiteam").TEAM_ADDR)) { filed += await require("./aiteam").inbound(it, it.RawTextBody || "").catch(() => 0); continue; }
    // Confirmed dates emailed by Claude or an owner → Events calendar.
    if (rcpts.includes(require("./eventmail").EVENTS_ADDR)) { filed += await require("./eventmail").inbound(it).catch(() => 0); continue; }
    // Pitch drafts from the lead scan → Inbox → Drafts.
    if (rcpts.includes(require("./drafts").LEADS_ADDR)) { filed += await require("./drafts").inbound(it, require("./aiteam").fromAllowed).catch(() => 0); continue; }
    const m = rcpts.map((r) => r.match(/^q-([a-z0-9]{10,40})-([a-f0-9]{8})@/i)).find(Boolean);
    const from = (it.From && it.From.Address) || "", name = (it.From && it.From.Name) || "";
    const text = clip(emailText(it), 6000) || "(no text, maybe just an attachment)";
    const files = (it.Attachments || []).map((a) => a.Name).filter(Boolean).slice(0, 10);
    const spam = Number((it.Spam && it.Spam.Score) ?? it.SpamScore ?? 0);
    let q = null, ref = null;
    if (m) {
      // Quote ids are case-sensitive; addresses get lower-cased by some mail apps, so match case-insensitively.
      const id = m[1];
      ref = db.collection("quotes").doc(id);
      let s = await ref.get();
      if (!s.exists) {
        const all = await db.collection("quotes").where("atMs", ">", Date.now() - 400 * 864e5).get();
        const hit = all.docs.find((d) => d.id.toLowerCase() === id.toLowerCase());
        if (hit) { ref = hit.ref; s = hit; }
      }
      if (s.exists && String(s.data().token || "").slice(0, 8) === m[2].toLowerCase()) q = s.data();
    }
    // Not a quote reply (or looks like spam): it goes to the team app's Inbox.
    if (!q || spam >= 8) { await require("./inbox").file(it, text, spam, null); continue; }
    const who = require("./inbox").sender(it) || { from, name };
    await ref.update({ replies: FieldValue.arrayUnion({ at: Date.now(), from: who.from, name: clip(who.name, 80), subject: clip(it.Subject, 160), text, files }), replyAt: Date.now() });
    filed++;
    await require("./inbox").file(it, text, 0, ref.id); // a copy in the Inbox, already marked done
    await require("./push").notify("catering", `✉️ ${q.name} replied`, clip(text.replace(/\s+/g, " "), 140), "/app.html?go=boquote").catch(() => {});
  }
  return { status: 200, filed };
}

module.exports = { emailText, htmlToText, replyAddress, status, setup, turnOff, retry, inbound, brevoRecords, brevoAuthenticate, DOMAIN };
