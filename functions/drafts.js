// Outreach drafts: the lead scan emails its pitches to leads@reply.<domain>; they land here as drafts
// in the team app Inbox (Drafts tab). A manager reviews, edits if needed, and taps Send: it goes out
// from the business address (info@), and replies land in the Inbox.
const { getFirestore } = require("firebase-admin/firestore");
const mail = require("./mail");
const db = () => getFirestore();
const LEADS_ADDR = "leads@reply.{{brand.domain}}";
const clip = (s, n) => String(s == null ? "" : s).slice(0, n);
const okEmail = (e) => /^[^\s@<>"]{1,64}@[^\s@<>"]+\.[a-z]{2,}$/i.test(String(e || "").trim());

// From the scheduled lead scan (only from our own mailboxes; checked by the caller like AI Team cards).
async function inbound(it, fromAllowed) {
  const note = (why) => db().collection("settings").doc("draftsInbound").set({ at: Date.now(), why, from: String((it.From && it.From.Address) || ""), len: String(it.RawTextBody || "").length, htmlLen: String(it.RawHtmlBody || "").length }).catch(() => {});
  if (!fromAllowed(it)) { await note("sender not allowed"); return 0; }
  const body = String(it.RawTextBody || "") || String(it.RawHtmlBody || "").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  const m = body.match(/BBL-LEADS-BEGIN([\s\S]*?)BBL-LEADS-END/);
  if (!m) { await note("no BBL-LEADS block"); return 0; }
  let data;
  try { const raw = Buffer.from(m[1].replace(/\s+/g, ""), "base64"); data = JSON.parse((raw[0] === 0x1f && raw[1] === 0x8b ? require("zlib").gunzipSync(raw) : raw).toString("utf8")); } catch (e) { try { data = JSON.parse(m[1].trim()); } catch (x) { try { data = JSON.parse(m[1].replace(/\r?\n/g, "").trim()); } catch (y) { await note("JSON did not parse: " + String(y.message).slice(0, 120)); return 0; } } }
  let n = 0;
  for (const d of (data.drafts || []).slice(0, 30)) {
    if (!d || !okEmail(d.to) || !d.subject) continue;
    const to = String(d.to).trim().toLowerCase();
    const dup = await db().collection("drafts").where("to", "==", to).limit(1).get();
    if (!dup.empty) {
      // A rewrite of a pitch that hasn't been sent yet: swap in the new words, keep everything else.
      const doc = dup.docs[0];
      if (data.replace && doc.data().status === "draft") {
        await doc.ref.update({ subject: clip(d.subject, 200), html: clip(d.html, 30000), text: clip(d.text, 8000), rewrittenAt: Date.now() });
        n++;
      }
      continue; // never pitch the same address twice
    }
    await db().collection("drafts").add({
      at: Date.now(), runId: clip(data.runId, 40), to, toName: clip(d.toName, 80), org: clip(d.org, 120), category: clip(d.category, 40),
      why: clip(d.why, 400), source: clip(d.source, 300), subject: clip(d.subject, 200), html: clip(d.html, 30000), text: clip(d.text, 8000), status: "draft",
    });
    n++;
  }
  await note(`ok: ${n} added`);
  if (n) await require("./push").notify("inbox", `✉️ ${n} new pitch draft${n > 1 ? "s" : ""}`, "Review and tap Send in Inbox → Drafts.", "/app.html?go=inbox").catch(() => {});
  return n;
}

const esc = mail.esc;
// Edited text → simple branded HTML (paragraphs + the food photo + signature).
function textToHtml(text, link) {
  const paras = String(text || "").trim().split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  return `${paras}<p><a href="${link}"><img src="https://{{brand.site}}/catering-email.jpg" width="520" alt="{{brand.name}} biscuit sandwiches" style="max-width:100%;height:auto;border-radius:12px"></a></p>`;
}

async function send(b, who) {
  const ref = db().collection("drafts").doc(clip(b.id, 40));
  const s = await ref.get();
  if (!s.exists) throw new Error("That draft is gone.");
  const d = s.data();
  if (d.status === "sent") throw new Error("Already sent.");
  const subject = clip(b.subject || d.subject, 200).trim();
  const edited = typeof b.text === "string" && b.text.trim() && b.text.trim() !== String(d.text || "").trim();
  const link = d.category === "wholesale" ? "https://{{brand.site}}/wholesale.html" : "https://{{brand.site}}/catering.html";
  const html = edited ? textToHtml(b.text, link) : (d.html || textToHtml(d.text, link));
  await mail.send({ email: d.to, ...(d.toName ? { name: d.toName } : {}) }, subject, html, "manual", { replyTo: { email: "{{brand.email}}", name: "{{brand.name}}" } });
  await ref.update({ status: "sent", sentAt: Date.now(), sentBy: (who && who.name) || "", ...(edited ? { text: clip(b.text, 8000) } : {}), subject });
  return { ok: true };
}

async function remove(b) {
  await db().collection("drafts").doc(clip(b.id, 40)).update({ status: "deleted", deletedAt: Date.now() });
  return { ok: true };
}

module.exports = { LEADS_ADDR, inbound, send, remove };
