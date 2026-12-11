// Read-only: did the emailed Swell tasting reach the Events calendar? Prints fields only, writes nothing.
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
const show = (d) => { const e = d.data(); console.log(d.id, JSON.stringify({ title: e.title, date: e.date, time: e.time, active: e.active, popup: e.popup, source: e.source, emailLink: e.emailLink ? e.emailLink.slice(0, 60) + "…" : null, notesLen: (e.notes || "").length, notesStart: (e.notes || "").slice(0, 80) })); };
(async () => {
  const s = await db.collection("settings").doc("eventsInbound").get();
  console.log("eventsInbound:", s.exists ? JSON.stringify(s.data()).slice(0, 1500) : "NONE (no email ever reached the events address)");
  const one = await db.collection("events").doc("mail_0de6dea15e1fa47121cb").get();
  console.log("swell doc:", one.exists ? "" : "missing"); if (one.exists) show(one);
  const dec = await db.collection("events").where("date", "==", "2026-12-15").get();
  console.log("events on 2026-12-15:", dec.size); dec.docs.forEach(show);
  const em = await db.collection("events").where("source", "==", "email").get();
  console.log("email events:", em.size); em.docs.forEach(show);
})().catch((e) => { console.error(e.message); process.exit(1); });
