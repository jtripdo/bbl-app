// One-off: load scripts/import-drafts.json into the team app's Inbox → Drafts (skips addresses already there).
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
const data = require("./import-drafts.json");
(async () => {
  let n = 0;
  for (const d of data.drafts) {
    const to = String(d.to).trim().toLowerCase();
    if (!(await db.collection("drafts").where("to", "==", to).limit(1).get()).empty) { console.log("skip", to); continue; }
    await db.collection("drafts").add({ at: Date.now(), runId: data.runId, to, toName: d.toName || "", org: d.org || "", category: d.category || "", why: d.why || "", source: d.source || "", subject: d.subject, html: d.html, text: d.text, status: "draft" });
    n++;
  }
  console.log(`Added ${n} drafts`);
})().catch((e) => { console.error(e.message); process.exit(1); });
