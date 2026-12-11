// Read-only: did the Swell tasting move from Events to Our Calendars? Writes nothing.
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
(async () => {
  const s = await db.collection("settings").doc("eventsInbound").get();
  console.log("eventsInbound:", JSON.stringify(s.data()).slice(0, 600));
  const id = "mail_0de6dea15e1fa47121cb";
  console.log("on Events:", (await db.collection("events").doc(id).get()).exists);
  const c = await db.collection("ownerCal").doc(id).get();
  if (!c.exists) return console.log("on Our Calendars: missing");
  const x = c.data();
  console.log("on Our Calendars:", JSON.stringify({ title: x.title, date: x.date, start: x.start, who: x.who, location: x.location, emailOk: /^https:\/\/mail\.google\.com\//.test(x.emailLink || ""), noteLen: (x.note || "").length }));
})().catch((e) => { console.error(e.message); process.exit(1); });
