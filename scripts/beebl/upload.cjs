// Puts bee•bl's videos in Firebase Storage and keeps one Training card per video
// (category "Using the app", made by bee•bl). Runs in GitHub Actions only.
const admin = require("firebase-admin");
const fs = require("fs"), path = require("path"), crypto = require("crypto");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "videos.json"), "utf8"));
(async () => {
  let bucket = admin.storage().bucket(`${process.env.PROJECT_ID}.firebasestorage.app`);
  if (!(await bucket.exists())[0]) bucket = admin.storage().bucket(`${process.env.PROJECT_ID}.appspot.com`);
  for (const v of cfg.videos) {
    const file = path.join(__dirname, "out", v.id + ".mp4");
    if (!fs.existsSync(file)) { console.log("skip (not made):", v.id); continue; }
    const buf = fs.readFileSync(file);
    const ver = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 10);
    const dest = `training/beebl/${v.id}.mp4`, f = bucket.file(dest);
    let token = crypto.randomUUID();
    try { const [m] = await f.getMetadata(); token = (m.metadata && m.metadata.firebaseStorageDownloadTokens) || token; } catch (e) {}
    await f.save(buf, { contentType: "video/mp4", resumable: false, metadata: { cacheControl: "public,max-age=300", metadata: { firebaseStorageDownloadTokens: token } } });
    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(dest)}?alt=media&token=${token}&v=${ver}`;
    await db.collection("training").doc("beebl-" + v.id).set({
      type: "sop", title: v.title, category: "Using the app", video: url, beebl: true,
      steps: v.steps.map((s) => s.say.replace(/bee-bul/g, "bee•bl")).join("\n"),
      notes: "Made by bee•bl. This video updates by itself whenever the app changes.",
      by: "bee•bl", active: true, at: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
    console.log("updated:", v.id, ver);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
