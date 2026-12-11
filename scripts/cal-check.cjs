// One-time fix Joe asked for: these are ingredients, not prepped items. Switch them off the prepped list
// (not deleted: active false, so they can come back). Prints counts only.
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
const NOT_PREPPED = ["baking powder", "jimmy dean sausage", "buttermilk", "flour", "salt", "baking soda", "sugar"];
(async () => {
  const s = await db.collection("stockItems").get();
  let n = 0;
  for (const d of s.docs) {
    const x = d.data();
    if (x.active === false || !NOT_PREPPED.includes(String(x.name || "").trim().toLowerCase())) continue;
    await d.ref.update({ active: false, removedWhy: "ingredient", removedBy: "Joe (asked in chat)", removedAt: Date.now() });
    n++;
  }
  console.log("moved off the prepped list:", n, "of", NOT_PREPPED.length);
})().catch((e) => { console.error(e.message); process.exit(1); });
