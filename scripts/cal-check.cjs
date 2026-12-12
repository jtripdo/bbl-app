// Read-only: upcoming pop-up events (public calendar info) and the counter's Square hours.
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
(async () => {
  const r = await fetch("https://connect.squareup.com/v2/locations/LTRDX64JHBHYM", { headers: { Authorization: "Bearer " + process.env.SQUARE_ACCESS_TOKEN, "Square-Version": "2024-10-17" } });
  const l = (await r.json()).location || {};
  console.log("hours:", JSON.stringify((l.business_hours || {}).periods || []));
  const s = await db.collection("events").where("popup", "==", true).get();
  const today = new Date().toISOString().slice(0, 10);
  s.docs.map((d) => d.data()).filter((e) => (e.date || "") >= today && e.date <= "2026-12-31").sort((a, b) => a.date.localeCompare(b.date))
    .forEach((e) => console.log("ev:", e.date, e.time, "|", e.title, "|", e.location, "| kds:", e.kds || "", "| active:", e.active !== false, "| preorder:", e.preorder !== false));
})().catch((e) => { console.error(e.message); process.exit(1); });
