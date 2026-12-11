// Events by email: Claude (or an owner) emails a confirmed date to EVENTS_ADDR and it lands on the
// team app's Events calendar right away, so nobody has to type it in.
// Brevo receives mail for reply.<domain> and posts it to quoteInbound, which hands it here.
//
// Only the owners' own Workspace mailboxes can add events, and the mail must be signed by our domain
// when the receiving server reports it. The email body holds one or more blocks like:
//
//   BBL-EVENT-BEGIN
//   Title: Swell Coffee tasting with Will and Sarah
//   Date: 2026-12-15
//   Start: 10:00 AM
//   End: 11:00 AM            (optional)
//   Location: Swell Coffee, Starkey Road, Largo
//   Popup: no                (optional; only "yes" puts it on the website pop-up calendar)
//   Catering: no             (optional; "yes" counts it in prep)
//   Notes: anything for the team (optional, never on the website)
//   Email: https://mail.google.com/... (optional; the email thread about it, shown as a tappable button)
//   Key: swell-tasting       (optional; same key = same event, so a later email can move or fix it)
//   Cancel: no               (optional; "yes" takes the event off the calendar)
//   BBL-EVENT-END
//
// Sending the same event twice changes nothing. An event the team already typed in by hand
// (same date, same name) is left alone instead of being added a second time.
const crypto = require("crypto");
const { getFirestore } = require("firebase-admin/firestore");

const EVENTS_ADDR = "events@reply.{{brand.domain}}";
const SENDERS = ["{{brand.teamEmail}}", "{{brand.teamEmail2}}"].map((x) => x.toLowerCase()).filter((x) => x.includes("@"));
const db = () => getFirestore();
const clip = (s, n) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n);
const yes = (v) => /^(y|yes|true|1|on)$/i.test(String(v || "").trim());
// Only links to our own mail or our own site are kept as the event's email link.
const okLink = (u) => /^https:\/\/(mail\.google\.com|(www\.)?{{brand.site}}|(www\.)?{{brand.domain}})\/[^\s<>"']*$/i.test(String(u || "").trim()) && String(u).trim().length <= 400;
const norm = (t) => String(t || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "");

// Who may add events, and whether their domain signature was checked and passed.
function check(it) {
  const from = String((it.From && it.From.Address) || "").toLowerCase();
  if (!SENDERS.includes(from)) return { ok: false, why: "sender not allowed" };
  const h = it.Headers || {}, key = Object.keys(h).find((k) => k.toLowerCase() === "authentication-results");
  const ar = key ? String(Array.isArray(h[key]) ? h[key].join(" ") : h[key]).toLowerCase() : "";
  if (!ar) return { ok: true, signed: false };
  const signed = /dkim=pass[^;]*{{brand.site}}|dmarc=pass/.test(ar);
  return signed ? { ok: true, signed: true } : { ok: false, why: "not signed by our domain" };
}

// "2026-12-15", "12/15/2026", "Dec 15 2026", "Tuesday, December 15, 2026" -> "2026-12-15"
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function parseDate(s) {
  const t = String(s || "").trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1");
  let y, m, d, x;
  if ((x = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) [m, d, y] = [+x[1], +x[2], +x[3]];
  else if ((x = t.match(/([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/)) && MONTHS.includes(x[1])) [m, d, y] = [MONTHS.indexOf(x[1]) + 1, +x[2], +x[3]];
  else return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return "";
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
// "10:00", "10 AM", "10:30pm", "noon" -> "10:00" (24-hour, like the app's time boxes). "" if none or unreadable.
function parseTime(s) {
  const t = String(s || "").trim().toLowerCase().replace(/\./g, "");
  if (!t || /^(none|n\/a|-|tbd)$/.test(t)) return "";
  if (t === "noon") return "12:00";
  const x = t.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!x) return null;
  let h = +x[1]; const min = +(x[2] || 0), ap = x[3] ? x[3][0] : "";
  if (min > 59 || h > 23 || (ap && (h < 1 || h > 12))) return null;
  if (ap === "p" && h < 12) h += 12;
  if (ap === "a" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

// Body text -> list of { fields } from each BBL-EVENT block.
// Only these names start a field, so a note line like "https://…" or "Parking: back lot" stays in the notes.
const FIELDS = ["title", "name", "event", "date", "start", "time", "starts", "end", "ends", "endtime", "location", "where", "popup", "catering", "preorder", "notes", "email", "emaillink", "link", "key", "id", "cancel"];
function blocks(body) {
  const out = [];
  const re = /BBL-EVENT-BEGIN([\s\S]*?)BBL-EVENT-END/g;
  let m;
  while ((m = re.exec(body)) && out.length < 10) {
    const f = {};
    let last = "";
    for (const raw of m[1].split(/\r?\n/)) {
      const line = raw.replace(/^[>\s]+/, "").trimEnd();
      const kv = line.match(/^([A-Za-z ]{2,20}):\s*(.*)$/), k = kv && kv[1].toLowerCase().replace(/\s+/g, "");
      if (kv && FIELDS.includes(k)) { last = k; f[last] = kv[2].trim(); }
      else if (last === "notes" && line.trim()) f.notes += "\n" + line.trim(); // notes may run over several lines
    }
    out.push(f);
  }
  return out;
}

// One block -> an event (or an error saying what's wrong with it).
function toEvent(f) {
  const title = clip(f.title || f.name || f.event, 120);
  const date = parseDate(f.date);
  const time = parseTime(f.start || f.time || f.starts);
  const endTime = parseTime(f.end || f.ends || f.endtime);
  if (!title) return { error: "no Title" };
  if (!date) return { error: `Date not readable ("${clip(f.date, 40)}")` };
  if (time === null) return { error: `Start not readable ("${clip(f.start || f.time, 20)}")` };
  if (endTime === null) return { error: `End not readable ("${clip(f.end, 20)}")` };
  const link = String(f.email || f.emaillink || f.link || "").trim();
  return {
    title, date, time, endTime: endTime || "",
    location: clip(f.location || f.where, 150),
    notes: String(f.notes || "").replace(/\r/g, "").trim().slice(0, 500),
    popup: yes(f.popup), catering: yes(f.catering), preorder: f.preorder == null || f.preorder === "" ? true : yes(f.preorder),
    emailLink: okLink(link) ? link : "",
    cancel: yes(f.cancel), key: clip(f.key || f.id, 60),
  };
}

// The calendar entry's id: from the Key if one is given, otherwise from the date and name.
// Same id = same event, so sending it again updates it instead of adding a copy.
const idFor = (e) => "mail_" + crypto.createHash("sha256").update(e.key ? `key|${e.key.toLowerCase()}` : `${e.date}|${norm(e.title)}`).digest("hex").slice(0, 20);

async function save(e, by, signed) {
  const ref = db().collection("events").doc(idFor(e));
  const cur = await ref.get();
  if (e.cancel) {
    if (!cur.exists) return { what: "nothing to cancel", e };
    await ref.update({ active: false, cancelledAt: Date.now(), cancelledBy: by });
    return { what: "cancelled", e };
  }
  if (!cur.exists) {
    // Already on the calendar, typed in by hand (same day, same name)? Leave it alone.
    const same = await db().collection("events").where("date", "==", e.date).get();
    const dup = same.docs.find((d) => d.data().active !== false && norm(d.data().title) === norm(e.title));
    if (dup) return { what: "already on the calendar", e };
  }
  // Website pop-ups only from a mailbox whose signature was checked; the new-pop-up alert to customers
  // is never sent from here (an owner taps "Send pop-up alert now" on the event).
  const popup = e.popup && signed;
  const data = {
    title: e.title, date: e.date, time: e.time, endTime: e.endTime, location: e.location, notes: e.notes, emailLink: e.emailLink,
    popup, preorder: popup ? e.preorder : true, catering: e.catering, active: true,
    source: "email", by, updatedAt: Date.now(),
    ...(cur.exists ? {} : { at: new Date(), needsAnnounce: false, ...(e.catering ? { lineItems: [] } : {}) }),
  };
  if (cur.exists) {
    const c = cur.data();
    const same = ["title", "date", "time", "endTime", "location", "notes", "emailLink", "popup", "catering"].every((k) => (c[k] ?? "") === (data[k] ?? "")) && c.active !== false;
    if (same) return { what: "no change", e };
    await ref.set(data, { merge: true });
    return { what: "updated", e, popupHeld: e.popup && !popup };
  }
  await ref.set(data);
  return { what: "added", e, popupHeld: e.popup && !popup };
}

const t12 = (t) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const when = (e) => `${new Date(e.date + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })}${e.time ? " " + t12(e.time) : ""}`;

// From quoteInbound. Returns how many events were added, changed or cancelled.
async function inbound(it) {
  const note = (why, extra) => db().collection("settings").doc("eventsInbound").set({ at: Date.now(), why, from: String((it.From && it.From.Address) || ""), subject: clip(it.Subject, 160), ...(extra || {}) }).catch(() => {});
  const ok = check(it);
  if (!ok.ok) { await note(ok.why); return 0; }
  const body = String(it.RawTextBody || "") || String(it.RawHtmlBody || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div)>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const list = blocks(body);
  if (!list.length) { await note("no BBL-EVENT block"); return 0; }
  const by = `${String(it.From.Address).split("@")[0].replace(/^./, (c) => c.toUpperCase())} (email)`;
  const results = [];
  for (const f of list) {
    const e = toEvent(f);
    if (e.error) { results.push({ what: "skipped: " + e.error }); continue; }
    results.push(await save(e, by, ok.signed).catch((x) => ({ what: "failed: " + clip(x.message, 120), e })));
  }
  await note("ok", { results: results.map((r) => `${r.what}${r.e ? ` · ${r.e.title} · ${r.e.date}` : ""}`).slice(0, 10) });
  const changed = results.filter((r) => ["added", "updated", "cancelled"].includes(r.what));
  if (changed.length) {
    const r = changed[0], held = changed.some((x) => x.popupHeld);
    const title = changed.length > 1 ? `📅 ${changed.length} events updated on the calendar` : `📅 ${r.what === "added" ? "On the calendar" : r.what === "cancelled" ? "Taken off the calendar" : "Calendar updated"}: ${r.e.title}`;
    const text = changed.length > 1 ? changed.map((x) => `${x.e.title} (${when(x.e)})`).join(" · ") : `${when(r.e)}${r.e.location ? " · " + r.e.location : ""}${held ? " · kept off the website, check it" : ""}`;
    await require("./push").notify("catering", title, clip(text, 140), "/app.html?go=events").catch(() => {});
  }
  return changed.length;
}

module.exports = { EVENTS_ADDR, inbound, blocks, toEvent, parseDate, parseTime, idFor, check, okLink };
