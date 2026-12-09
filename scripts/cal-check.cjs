// One-time check that AI flyers work (Vertex image model). Prints only success, model and size.
const fs = require("fs"), path = require("path");
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
process.env.GCLOUD_PROJECT = process.env.PROJECT_ID;
const src = fs.readFileSync(path.join(__dirname, "..", "functions", "aiflyer.js"), "utf8").replace(/\{\{brand\.site\}\}/g, "welovebbl.com");
const tmp = path.join(require("os").tmpdir(), "aiflyer.js"); fs.writeFileSync(tmp, src);
const M = require("module"), o = M._load; M._load = function (r, ...a) { if (r === "firebase-functions/logger") return { warn: (...x) => console.log("warn", JSON.stringify(x).slice(0, 400)) }; return o.call(this, r, ...a); };
(async () => {
  const r = await require(tmp).make({ text: "New hot honey chicken biscuit. This Saturday only." });
  console.log("flyer ok:", r.model, Math.round(r.image.length / 1024) + "KB");
})().catch((e) => { console.error("flyer failed:", e.message); process.exit(1); });
