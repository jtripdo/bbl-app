// Read-only check of Our Calendars: who is an owner, who has a color, and how many dates each has.
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
(async () => {
  const staff = await db.collection("staff").get();
  const ppl = await db.collection("ownerCalPeople").get();
  const cal = await db.collection("ownerCal").get();
  const count = {}; cal.docs.forEach((d) => { const u = d.data().uid || "?"; count[u] = (count[u] || 0) + 1; });
  const names = {}; ppl.docs.forEach((d) => { names[d.id] = d.data(); });
  for (const s of staff.docs) {
    const x = s.data();
    if (!["owner", "manager"].includes(x.role)) continue;
    console.log(`${x.name || "?"} | role=${x.role} | active=${x.active !== false} | calColor=${(names[s.id] || {}).color || "none"} | dates=${count[s.id] || 0} | uid=${s.id.slice(0, 6)}`);
  }
  const dr = await db.collection("drafts").get();
  console.log(`drafts: ${dr.size} (waiting: ${dr.docs.filter((d) => d.data().status === "draft").length})`);
  console.log("draftsInbound:", JSON.stringify((await db.collection("settings").doc("draftsInbound").get()).data() || null));
  for (const [u, n] of Object.entries(count)) if (!staff.docs.some((s) => s.id === u)) console.log(`dates from unknown uid ${u.slice(0, 6)}: ${n}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
