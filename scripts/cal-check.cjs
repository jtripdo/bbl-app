// Read-only check of the prep plan inputs. Prints counts only (this repo is public).
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
(async () => {
  const recs = (await db.collection("boRecipes").get()).docs.map((d) => d.data()).filter((r) => r.active !== false);
  const menu = recs.filter((r) => r.type !== "batch");
  console.log(`recipes: ${recs.length} (menu ${menu.length}, linked to Square ${menu.filter((r) => r.squareName).length}, batch ${recs.length - menu.length})`);
  console.log("linked name shapes:", menu.filter((r) => r.squareName).map((r) => r.squareName.replace(/[a-z]/gi, "x").slice(0, 20)).join(" | "));
  const ev = (await db.collection("events").get()).docs.map((d) => d.data()).filter((e) => e.active !== false && e.date >= "2026-12-07" && e.date <= "2026-12-20");
  console.log("events Dec 7-20:", ev.map((e) => `${e.date} popup=${!!e.popup} catering=${!!e.catering}`).join(" ; "));
  const pastPop = (await db.collection("events").where("popup", "==", true).get()).docs.map((d) => d.data()).filter((e) => e.active !== false && e.date < "2026-12-07");
  console.log(`past pop-ups: ${pastPop.length}`);
  for (const id of ["2026-12-07", "2026-12-14"]) {
    const p = (await db.collection("prepPlans").doc(id).get()).data();
    if (!p) { console.log(id, "no saved plan"); continue; }
    console.log(id, `v=${p.v} age=${Math.round((Date.now() - p.atMs) / 60000)}m sources=${(p.sources || []).map((s) => `${s.kind}:${(s.items || []).length}items`).join(",")} ingredients=${(p.ingredients || []).length} uncosted=${(p.uncosted || []).length}`);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
