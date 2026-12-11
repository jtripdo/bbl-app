// Read-only: which Square locations exist, and where did recent catering quotes go? Names and counts only.
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
(async () => {
  const r = await fetch("https://connect.squareup.com/v2/locations", { headers: { Authorization: "Bearer " + process.env.SQUARE_ACCESS_TOKEN, "Square-Version": "2024-10-17" } });
  const locs = (await r.json()).locations || [];
  for (const l of locs) console.log("location:", l.id, "|", l.name, "|", l.business_name, "|", l.status);
  const q = await db.collection("quotes").get().catch(() => null);
  if (q) { const by = {}; q.docs.forEach((d) => { const x = d.data(); const k = (x.locationId || x.locId || "?") + " " + (x.status || ""); by[k] = (by[k] || 0) + 1; }); console.log("quotes by location/status:", JSON.stringify(by)); }
})().catch((e) => { console.error(e.message); process.exit(1); });
