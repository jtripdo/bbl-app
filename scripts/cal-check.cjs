// Read-only check: did the press drafts land in the app? Prints counts only (public repo).
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
(async () => {
  const n = (await db.collection("settings").doc("draftsInbound").get()).data();
  console.log("draftsInbound:", n ? JSON.stringify({ note: n.note || n.last || n.msg, at: n.at }) : "none");
  for (const dom of ["cwolf@cltampa.com", "rroa@cltampa.com"]) {
    const s = await db.collection("drafts").where("to", "==", dom).get();
    console.log(dom.split("@")[0].slice(0, 2) + "…:", s.docs.map((d) => `${d.data().status} runId=${d.data().runId}`).join(", ") || "not in app");
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
