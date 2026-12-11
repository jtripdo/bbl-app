// Owner calendar feed: a private link each owner adds to Apple Calendar or Google Calendar.
// It shows BBL events (pop-ups, catering, specials) plus every owner's personal dates, and the
// phone's calendar re-checks it on its own, so changes in the team app show up there too.
// One-way: app → phone calendar. The link works like a password; owners can reset it anytime.
const crypto = require("crypto");
const { getFirestore } = require("firebase-admin/firestore");
const db = () => getFirestore();
const FN = "https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/calFeed";

async function link(who, reset) {
  const ref = db().collection("calFeeds").doc(who.uid);
  const cur = (await ref.get()).data();
  let token = cur && cur.token;
  if (!token || reset) {
    token = crypto.randomBytes(24).toString("base64url");
    await ref.set({ token, name: who.name || "", at: Date.now() });
  }
  const https = `${FN}?t=${token}`;
  return { https, webcal: https.replace(/^https:/, "webcal:") };
}

const esc = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const fold = (l) => { const out = []; let s = l; while (s.length > 73) { out.push(s.slice(0, 73)); s = " " + s.slice(73); } out.push(s); return out.join("\r\n"); };
const ymd = (d) => String(d || "").replace(/-/g, "");
const hm = (t) => String(t || "").replace(":", "").padEnd(4, "0") + "00";
const nextDay = (d) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
const addMin = (d, t, m) => { const [h, mi] = String(t).split(":").map(Number); const x = new Date(Date.UTC(...d.split("-").map((v, i) => i === 1 ? v - 1 : +v), h, mi + m)); return [x.toISOString().slice(0, 10), x.toISOString().slice(11, 16)]; };
const VTZ = ["BEGIN:VTIMEZONE", "TZID:America/New_York",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "TZNAME:EDT", "DTSTART:19700308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "TZNAME:EST", "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD",
  "END:VTIMEZONE"];

function vevent({ uid, title, date, endDate, start, end, location, note, defaultMin }) {
  const L = ["BEGIN:VEVENT", `UID:${uid}@welovebbl`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`, `SUMMARY:${esc(title)}`];
  if (!start) {
    L.push(`DTSTART;VALUE=DATE:${ymd(date)}`, `DTEND;VALUE=DATE:${ymd(nextDay(endDate && endDate > date ? endDate : date))}`);
  } else {
    const ed = endDate && endDate > date ? endDate : date;
    let [d2, t2] = end ? [ed, end] : addMin(date, start, defaultMin);
    if (`${d2}${t2}` <= `${date}${start}`) [d2, t2] = addMin(date, start, defaultMin);
    L.push(`DTSTART;TZID=America/New_York:${ymd(date)}T${hm(start)}`, `DTEND;TZID=America/New_York:${ymd(d2)}T${hm(t2)}`);
  }
  if (location) L.push(`LOCATION:${esc(location)}`);
  if (note) L.push(`DESCRIPTION:${esc(note)}`);
  L.push("END:VEVENT");
  return L.map(fold).join("\r\n");
}

async function feed(token) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token || ""))) return null;
  const f = await db().collection("calFeeds").where("token", "==", token).limit(1).get();
  if (f.empty) return null;
  const staff = await db().collection("staff").doc(f.docs[0].id).get();
  if (!staff.exists || staff.data().role !== "owner" || staff.data().active === false) return null;
  const from = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const [evs, cal, people] = await Promise.all([
    db().collection("events").where("date", ">=", from).get(),
    db().collection("ownerCal").get(),
    db().collection("ownerCalPeople").get(),
  ]);
  const names = {}; people.docs.forEach((d) => { names[d.id] = d.data().name; });
  const out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Buttermilk Biscuit Lab//Team app//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:BBL", "X-WR-TIMEZONE:America/New_York", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H", ...VTZ];
  for (const d of evs.docs) {
    const e = d.data();
    if (e.active === false || !e.date) continue;
    const kind = e.catering ? "Catering" : e.popup ? "Pop-up" : "BBL";
    out.push(vevent({ uid: `ev-${d.id}`, title: `${kind}: ${e.title || "BBL event"}`, date: e.date, start: e.time, end: e.endTime, location: e.location, note: [e.notes || e.note || "", e.emailLink && !String(e.notes || "").includes(e.emailLink) ? `Email: ${e.emailLink}` : "", "From the BBL team app"].filter(Boolean).join("\n"), defaultMin: 120 }));
  }
  for (const d of cal.docs) {
    const i = d.data();
    if (!i.date || (i.endDate || i.date) < from) continue;
    const who = names[i.uid] || i.who || "Owner";
    out.push(vevent({ uid: `oc-${d.id}`, title: `${who}: ${i.title || "Busy"}`, date: i.date, endDate: i.endDate, start: i.allDay ? "" : i.start, end: i.allDay ? "" : i.end, location: i.location, note: [i.note || "", i.emailLink && !String(i.note || "").includes(i.emailLink) ? `Email: ${i.emailLink}` : ""].filter(Boolean).join("\n"), defaultMin: 60 }));
  }
  out.push("END:VCALENDAR");
  return out.join("\r\n") + "\r\n";
}

module.exports = { link, feed };
