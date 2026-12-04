// Ships AI Team code changes an owner tapped "Go live" on: merges that card's pull request,
// starts the deploys, and marks the card done. Runs every 30 minutes from ai-golive.yml.
const { execFileSync } = require("child_process");
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
const REPO = process.env.GITHUB_REPOSITORY;
const gh = (...a) => execFileSync("gh", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

(async () => {
  const s = await db.collection("aiCards").where("goLive", "==", true).get();
  let shipped = 0;
  for (const d of s.docs) {
    const c = d.data();
    if (c.status !== "live") continue;
    const m = String(c.prUrl || "").match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/);
    if (!m || m[1].toLowerCase() !== REPO.toLowerCase()) { await d.ref.update({ goLive: false, techNote: "Couldn't go live: the code change link isn't for this website." }); continue; }
    try {
      const pr = JSON.parse(gh("pr", "view", m[2], "--repo", REPO, "--json", "state,isCrossRepository,mergeable"));
      if (pr.isCrossRepository) throw new Error("the change comes from outside this website's code");
      if (pr.state === "OPEN") gh("pr", "merge", m[2], "--repo", REPO, "--merge");
      else if (pr.state !== "MERGED") throw new Error(`the code change is ${pr.state.toLowerCase()}`);
      await d.ref.update({ status: "done", goLive: false, doneAt: Date.now(), techNote: `${c.techNote ? c.techNote + " · " : ""}Live ✓` });
      shipped++;
    } catch (e) {
      await d.ref.update({ goLive: false, techNote: `Couldn't go live: ${String(e.stderr || e.message).slice(0, 200)}. The team will look at it on the next run.` });
    }
  }
  if (shipped) for (const w of ["deploy-site.yml", "deploy-functions.yml", "deploy-rules.yml"]) { try { gh("workflow", "run", w, "--repo", REPO, "--ref", "main"); } catch (e) { console.log("dispatch failed", w); } }
  console.log(`shipped ${shipped}`);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
