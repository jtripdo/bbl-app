// Dates by email: Claude (or an owner) emails a confirmed date to EVENTS_ADDR and it lands on the
// owners' "Our Calendars" page right away (Joe's calendar unless the email names another owner), so nobody
// has to type it in. Tapping it in the app shows the details and a button to open the email about it.
// Brevo receives mail for reply.<domain> and posts it to quoteInbound, which hands it here.
//
// Only the owners' own Workspace mailboxes can add dates, and the mail must be signed by our domain
// when the receiving server reports it. The email body holds one or more blocks like:
//
//   BBL-EVENT-BEGIN
//   Title: Swell Coffee tasting with Will and Sarah
//   Date: 2026-12-15
//   Start: 10:00 AM          (optional; no start = all day)
//   End: 11:00 AM            (optional)
//   Location: Swell Coffee, Starkey Road, Largo
//   For: Joe                 (optional; whose calendar, by first name. Joe if left out)
//   Notes: anything for the owners (optional; may run over several lines)
//   Email: https://mail.google.com/... (optional; the email thread about it, shown as a tappable button)
//   Key: swell-tasting       (optional; same key = same entry, so a later email can move or fix it)
//   Cancel: no               (optional; "yes" takes it off the calendar)
//   BBL-EVENT-END
//
// Sending the same date twice changes nothing. A date the owner already typed in by hand
// (same day, same name, same person) is left alone instead of being added a second time.
// Nothing here touches the BBL Events page, the website or customers.
const crypto = require("crypto");
const { getFirestore } = require("firebase-admin/firestore");

const EVENTS_ADDR = "events@reply.{{brand.domain}}";
const SENDERS = ["{{brand.teamEmail}}", "{{brand.teamEmail2}}"].map((x) => x.toLowerCase()).filter((x) => x.includes("@"));
const db = () => getFirestore();
const clip = (s, n) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n);
const yes = (v) => /^(y|yes|true|1|on)$/i.test(String(v || "").trim());
// Only links to our own mail or our own site are kept as the event's email link.
const okLink = (u) => /^https:\/\/(mail\.google\.com|(www\.)?{{brand.site}}|(www\.)?{{brand.domain}})\/[^\s<>"']*$/i.test(String(u || "").trim()) && String(u).trim().length <= 400;
// The email link, however mail software mangled it on the way: Gmail rewrites links as
// https://www.google.com/url?q=<real link>&..., some mail adds <...> around them, and long lines get split.
// A Gmail thread id ("thread-f:123…") anywhere in the value is enough to build the link ourselves.
function unwrap(u) {
  const t = String(u || "").replace(/=\r?\n/g, "").replace(/\s*\r?\n\s*/g, "").trim();
  // A Gmail thread id anywhere in it: build the link ourselves, so it always opens.
  let dec = t; try { dec = decodeURIComponent(t); } catch (e) {}
  const th = dec.match(/thread-f:(\d{6,25})(?:\|msg-f:(\d{6,25}))?/);
  if (th) return `https://mail.google.com/mail/?authuser=${GMAIL_USER}#all/thread-f:${th[1]}${th[2] ? "|msg-f:" + th[2] : ""}`;
  const g = t.match(/https:\/\/(?:www\.)?google\.com\/url\?[^\s<>"']+/i);
  let real = t;
  if (g) { try { real = new URL(g[0].replace(/&amp;/g, "&")).searchParams.get("q") || ""; } catch (e) { real = ""; } }
  const direct = real.match(/https:\/\/[^\s<>"']+/);
  return direct ? direct[0] : "";
}
const GMAIL_USER = "{{brand.teamEmail}}";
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
const FIELDS = ["title", "name", "event", "date", "start", "time", "starts", "end", "ends", "endtime", "location", "where", "popup", "catering", "preorder", "notes", "email", "emaillink", "link", "key", "id", "cancel", "for", "who", "calendar", "owner"];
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
      else if (["email", "emaillink", "link"].includes(last) && line.trim()) f[last] += "\n" + line.trim(); // a long link split over lines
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
  const link = unwrap(f.email || f.emaillink || f.link);
  return {
    title, date, time, endTime: endTime || "",
    location: clip(f.location || f.where, 150),
    notes: String(f.notes || "").replace(/\r/g, "").trim().slice(0, 1500),
    owner: clip(f.for || f.who || f.calendar || f.owner, 40),
    emailLink: okLink(link) ? link : "",
    linkDropped: !okLink(link) && (f.email || f.emaillink || f.link) ? clip(f.email || f.emaillink || f.link, 160) : "",
    cancel: yes(f.cancel), key: clip(f.key || f.id, 60),
  };
}

// The calendar entry's id: from the Key if one is given, otherwise from the date and name.
// Same id = same event, so sending it again updates it instead of adding a copy.
const idFor = (e) => "mail_" + crypto.createHash("sha256").update(e.key ? `key|${e.key.toLowerCase()}` : `${e.date}|${norm(e.title)}`).digest("hex").slice(0, 20);

// Whose calendar: the owner whose first name matches For:, or the main owner (the first team mailbox's name).
const DEFAULT_OWNER = "{{brand.teamEmail}}".split("@")[0];
const first = (n) => String(n || "").trim().split(/\s+/)[0].toLowerCase();
async function ownerFor(name) {
  const want = first(name) || first(DEFAULT_OWNER);
  const people = await db().collection("ownerCalPeople").get();
  const hit = people.docs.find((d) => first(d.data().name) === want);
  return hit ? { uid: hit.id, who: hit.data().name } : null;
}

async function save(e, by) {
  const ref = db().collection("ownerCal").doc(idFor(e));
  const cur = await ref.get();
  // Older emails put this date on the BBL Events page: take that copy off so it's in one place only.
  const moveOff = async () => {
    const old = db().collection("events").doc(idFor(e)), o = await old.get();
    if (o.exists && o.data().source === "email") { await old.delete(); return true; }
    return false;
  };
  if (e.cancel) {
    const moved = await moveOff();
    if (!cur.exists) return moved ? { what: "cancelled", e } : { what: "nothing to cancel", e };
    await ref.delete();
    return { what: "cancelled", e };
  }
  const who = cur.exists && !e.owner ? { uid: cur.data().uid, who: cur.data().who } : await ownerFor(e.owner);
  if (!who) return { what: `skipped: no owner named "${clip(e.owner || DEFAULT_OWNER, 40)}" on Our Calendars`, e };
  if (!cur.exists) {
    // Already on that owner's calendar, typed in by hand (same day, same name)? Leave it alone.
    const same = await db().collection("ownerCal").where("date", "==", e.date).get();
    const dup = same.docs.find((d) => d.data().uid === who.uid && norm(d.data().title) === norm(e.title));
    if (dup) { await moveOff(); return { what: "already on the calendar", e }; }
  }
  const data = {
    title: e.title, date: e.date, endDate: "", allDay: !e.time, start: e.time, end: e.time ? e.endTime : "",
    location: e.location, note: e.notes, emailLink: e.emailLink, uid: who.uid, who: who.who,
    source: "email", by, updatedAt: Date.now(),
  };
  const moved = await moveOff();
  if (cur.exists) {
    const c = cur.data();
    const same = ["title", "date", "allDay", "start", "end", "location", "note", "emailLink", "uid"].every((k) => (c[k] ?? "") === (data[k] ?? ""));
    if (same) return { what: moved ? "moved to Our Calendars" : "no change", e, who: who.who };
    await ref.set(data, { merge: true });
    return { what: moved ? "moved to Our Calendars" : "updated", e, who: who.who };
  }
  await ref.set({ ...data, at: new Date() });
  return { what: moved ? "moved to Our Calendars" : "added", e, who: who.who };
}

const t12 = (t) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const when = (e) => `${new Date(e.date + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })}${e.time ? " " + t12(e.time) : ""}`;

// From quoteInbound. Returns how many dates were added, changed or cancelled.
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
    if (e.linkDropped) results.push({ what: "email link not used: " + e.linkDropped });
    results.push(await save(e, by).catch((x) => ({ what: "failed: " + clip(x.message, 120), e })));
  }
  await note("ok", { results: results.map((r) => `${r.what}${r.e ? ` · ${r.e.title} · ${r.e.date}` : ""}`).slice(0, 10) });
  const changed = results.filter((r) => ["added", "updated", "cancelled", "moved to Our Calendars"].includes(r.what));
  if (changed.length) {
    const r = changed[0];
    const title = changed.length > 1 ? `📅 ${changed.length} dates updated on Our Calendars` : `📅 ${r.what === "added" ? "On your calendar" : r.what === "cancelled" ? "Taken off your calendar" : "Calendar updated"}: ${r.e.title}`;
    const text = changed.length > 1 ? changed.map((x) => `${x.e.title} (${when(x.e)})`).join(" · ") : `${when(r.e)}${r.e.location ? " · " + r.e.location : ""}${r.who ? " · " + r.who : ""}`;
    const link = changed.length === 1 && r.what !== "cancelled" ? `/app.html?go=ownercal&arg=${idFor(r.e)}` : "/app.html?go=ownercal";
    await require("./push").notify("catering", title, clip(text, 140), link).catch(() => {});
  }
  return changed.length;
}

module.exports = { EVENTS_ADDR, inbound, blocks, toEvent, parseDate, parseTime, idFor, check, okLink, unwrap };
