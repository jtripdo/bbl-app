// Read-only: who are the owners on Our Calendars, and can the server find them by email? Writes nothing.
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
(async () => {
  const p = await db.collection("ownerCalPeople").get();
  p.docs.forEach((d) => console.log("person", d.id, d.data().name));
  const s = await db.collection("staff").where("role", "==", "owner").get();
  s.docs.forEach((d) => { const x = d.data(); console.log("owner staff", d.id, x.name, Object.keys(x).filter((k) => /mail/i.test(k)).map((k) => k + "=" + String(x[k]).replace(/^(.).*@/, "$1…@")).join(",")); });
  for (const e of ["joe@welovebbl.com", "noel@welovebbl.com"]) {
    try { const u = await admin.auth().getUserByEmail(e); console.log("auth", e.split("@")[0], u.uid); } catch (x) { console.log("auth", e.split("@")[0], "ERR", x.code || x.message); }
  }
  const c = await db.collection("ownerCal").limit(3).get();
  c.docs.forEach((d) => console.log("cal keys", Object.keys(d.data()).join(",")));
})().catch((e) => { console.error(e.message); process.exit(1); });
