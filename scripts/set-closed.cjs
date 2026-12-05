// Sets the counter closed days (site/closed). Run from GitHub Actions: "Set counter closed days".
const { initializeApp, applicationDefault } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const dates = String(process.env.DATES || "").split(",").map((s) => s.trim()).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s));
const note = String(process.env.NOTE || "").slice(0, 120);
initializeApp({ credential: applicationDefault(), projectId: process.env.PROJECT_ID });
(async () => {
  const ref = getFirestore().collection("site").doc("closed");
  const cur = await ref.get();
  const keep = cur.exists ? (cur.data().dates || []) : [];
  const all = [...new Set([...keep, ...dates])].sort();
  await ref.set({ dates: all, note, at: FieldValue.serverTimestamp(), by: "setup" });
  console.log("Closed days now:", all.join(", "), note ? `| note: ${note}` : "");
})().catch((e) => { console.error(e.message); process.exit(1); });
