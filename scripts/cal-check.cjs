// Read-only check of pop-up alert settings. Prints counts and on/off only (public repo).
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
(async () => {
  const sw = (await db.collection("settings").doc("email").get()).data() || {};
  console.log("automatic customer messages on:", !!sw.auto, "| rewards codes on:", !!sw.codes);
  const subs = (await db.collection("subscribers").where("active", "==", true).get()).docs.map((d) => d.data());
  console.log("email pop-up subscribers:", subs.length, "with ZIP:", subs.filter((s) => s.zip).length);
  const loy = (await db.collection("loyalty").get()).docs.map((d) => d.data());
  console.log("app members:", loy.length, "with push on:", loy.filter((m) => (m.pushTokens || m.push || m.tokens || []).length || m.pushToken || m.fcm).length, "with near ZIP:", loy.filter((m) => m.zip || (m.near && m.near.zip)).length);
  console.log("member fields sample:", Object.keys(loy[0] || {}).filter((k) => /push|token|near|zip|mile|alert|notif/i.test(k)).join(","));
  const ev = (await db.collection("events").where("popup", "==", true).get()).docs.map((d) => d.data()).filter((e) => e.date >= "2026-12-01");
  console.log("pop-ups since Dec 1:", ev.map((e) => `${e.date} announced=${!!e.announced} dayOf=${!!e.dayOfSent}`).join(" ; "));
})().catch((e) => { console.error(e.message); process.exit(1); });
