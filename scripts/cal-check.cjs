// One-time (Joe asked Dec 12): turn website ordering back on for the Pasta Packs counter. Keeps the message.
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
const COUNTER = "LTRDX64JHBHYM";
(async () => {
  const ref = db.collection("settings").doc("ordering"), s = await ref.get(), v = s.exists ? s.data() : {};
  console.log("before: main on =", v.on !== false, "| counter off =", !!(v.off || {})[COUNTER], "| locations off =", Object.keys(v.off || {}).length);
  const off = { ...(v.off || {}) }; delete off[COUNTER];
  await ref.set({ on: true, off, by: "Claude (Joe asked)", at: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  const a = (await ref.get()).data();
  console.log("after: main on =", a.on, "| counter off =", !!(a.off || {})[COUNTER]);
})().catch((e) => { console.error(e.message); process.exit(1); });
