// Catering quote follow-ups. Each open quote gets up to 3 nudges:
//   1) 2 days after the menu went out (or after our last message) with no answer,
//   2) 3 days after that, and
//   3) when the event is 4 days away and it still isn't paid.
// The app drafts each one and alerts the team; nothing goes to the customer until someone taps Send,
// unless "send follow-ups automatically" is switched on for that quote.
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const mail = require("./mail");

const DAY = 864e5;
const MAX = 3;
const col = () => getFirestore().collection("quotes");
const first = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
const dayOf = (q) => q.date ? new Date(`${q.date}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) : "your event";
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "{{brand.timezone}}" });

function stage(q) { return q.status === "paid" ? "paid" : q.approvedAt ? "approved" : q.viewedAt ? "viewed" : "sent"; }
const lastOut = (q) => Math.max(q.atMs || 0, ...(q.followups || []).map((f) => f.at || 0));
const lastIn = (q) => Math.max(q.replyAt || 0, q.changeAt || 0);

function draft(q, key) {
  const n = first(q.name), d = dayOf(q), s = stage(q);
  if (key === "soon") return s === "approved"
    ? `Hi ${n}, your event on ${d} is almost here! To lock it in, just use the pay link on your menu below. Once it's paid, you're all set and we'll take it from there.`
    : `Hi ${n}, your event on ${d} is coming up soon and we'd love to get it on the books for you. Take a look at the menu below, and if anything needs changing (items, headcount or timing), just reply and we'll update it today.`;
  if (s === "approved") return `Hi ${n}, thanks for approving the menu for ${d}! The last step is the secure pay link on your menu below, and then your date is locked in. Any questions, just reply here.`;
  if (s === "viewed") return `Hi ${n}, just checking in on the catering menu for ${d}. Happy to adjust anything: items, headcount, timing or budget. Just reply and let us know, or approve it below when it looks good.`;
  return key === "f2"
    ? `Hi ${n}, following up one more time on catering for ${d}. If your plans changed, no worries at all. If you'd still like us there, the menu is below and we can tweak anything you need.`
    : `Hi ${n}, just making sure our catering menu for ${d} reached you. You can see it and approve it with the button below. Happy to change anything.`;
}

// What follow-up (if any) is due for this quote right now.
function due(q, now = Date.now()) {
  if (q.archived || q.status === "paid" || !q.email || !q.date || q.date < today()) return null;
  const sent = q.followups || [], done = new Set([...sent.map((f) => f.key), ...(q.fuSkipped || [])]);
  if (sent.length >= MAX) return null;
  if (lastIn(q) > lastOut(q)) return { key: "answer", waiting: true }; // the customer wrote last: that needs a person, not a nudge
  const daysToEvent = (new Date(`${q.date}T12:00:00`).getTime() - now) / DAY;
  if (daysToEvent <= 4 && !done.has("soon") && now - lastOut(q) >= DAY) return { key: "soon" };
  const k = !done.has("f1") ? "f1" : !done.has("f2") ? "f2" : null;
  if (!k) return null;
  const wait = k === "f1" ? 2 : 3;
  if (now - Math.max(lastOut(q), q.approvedAt || 0, q.viewedAt || 0) < wait * DAY) return { key: k, at: Math.max(lastOut(q), q.approvedAt || 0, q.viewedAt || 0) + wait * DAY, later: true };
  return { key: k };
}

async function send(b, who, auto = false) {
  const ref = col().doc(String(b.id || "").slice(0, 40));
  const s = await ref.get();
  if (!s.exists) throw new Error("That quote is gone.");
  const q = s.data();
  if (q.archived) throw new Error("This quote was replaced or deleted.");
  if (!q.email) throw new Error("This quote has no customer email.");
  const text = String(b.text || "").replace(/\r/g, "").trim().slice(0, 4000);
  if (!text) throw new Error("Write the message first.");
  const replyAddr = await require("./quotereplies").replyAddress(ref.id, q.token).catch(() => "");
  const sig = `${mail.esc((who && who.name) || "")}${who && who.name ? "<br>" : ""}<b>{{brand.name}}</b> · {{brand.phone}}`;
  const html = mail.layout("about your catering", `<div style="white-space:pre-wrap">${mail.esc(text)}</div>
    ${q.status !== "paid" && q.view ? mail.button(q.view, q.approvedAt ? "Open my menu & pay" : "View menu & approve") : ""}<p style="margin-top:16px">${sig}</p>`);
  await mail.send({ email: q.email, name: q.name }, `Re: Your {{brand.name}} catering menu · ${dayOf(q)}`, html, "manual",
    replyAddr ? { replyTo: { email: replyAddr, name: "{{brand.name}}" } } : {});
  const d = due(q);
  await ref.update({ followups: FieldValue.arrayUnion({ at: Date.now(), by: (who && who.name) || "", text, auto, key: b.key || (d && !d.later && !d.waiting ? d.key : "msg") }), fuDue: FieldValue.delete() });
  return { ok: true };
}

async function skip(b) {
  const ref = col().doc(String(b.id || "").slice(0, 40));
  const s = await ref.get();
  if (!s.exists) throw new Error("That quote is gone.");
  const d = due(s.data());
  if (d && !d.later && !d.waiting) await ref.update({ fuSkipped: FieldValue.arrayUnion(d.key), fuDue: FieldValue.delete() });
  return { ok: true };
}
async function setAuto(b) { await col().doc(String(b.id || "").slice(0, 40)).update({ fuAuto: !!b.on }); return { ok: true }; }

// Every 10 minutes: flag quotes that need a follow-up, alert the team once per follow-up, auto-send if switched on.
async function run() {
  const snap = await col().where("atMs", ">", Date.now() - 90 * DAY).get();
  for (const doc of snap.docs) {
    const q = doc.data(), d = due(q);
    if (!d || d.later) { if (q.fuDue) await doc.ref.update({ fuDue: FieldValue.delete() }); continue; }
    if (q.fuDue && q.fuDue.key === d.key) continue;
    if (d.waiting) {
      await doc.ref.update({ fuDue: { key: d.key, at: Date.now(), waiting: true } });
      continue; // the reply itself already sent an alert
    }
    const text = draft(q, d.key);
    if (q.fuAuto) {
      await send({ id: doc.id, text, key: d.key }, { name: "" }, true).catch(() => {});
      await require("./push").notify("catering", `✉️ Follow-up sent to ${q.name}`, text.slice(0, 140), "/app.html?go=boquote").catch(() => {});
      continue;
    }
    await doc.ref.update({ fuDue: { key: d.key, at: Date.now(), text } });
    await require("./push").notify("catering", `⏰ Follow up with ${q.name}`, d.key === "soon" ? `Their event is ${dayOf(q)} and it isn't paid yet. Tap to send the drafted follow-up.` : "No answer yet. Tap to send the drafted follow-up.", "/app.html?go=boquote").catch(() => {});
  }
}

module.exports = { due, draft, send, skip, setAuto, run, stage };
