// Read-only: wholesale prices, encrypted to a one-time key so they never show in the public log.
const admin = require("firebase-admin"); const crypto = require("crypto");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
const PUB = "-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAlbNAAZ8N2GyMYVmetnnf\nDL5Y5q+ev9Ug9Kr7+It8q/Yqv1P+6kPmT8UG0p1OzDoZQbX/Gtfvrd6HbCkyuVni\n9eQV+wez4DeRtoMY0gj5+nAEF0/r16AnvF2ozYm+3BrxxM+xTWY3PI/2bZBXDncl\nlKglI6A69ILSZP/0U1aCmsE1hfZgfhfR7zqJeJHDqk7roUgtrmN1HMiu+9XkGKMw\n6CoL8y1Clm1EM8hnTjOdedKjAwhRUPpGVqfoe87AGe5Sz/ejwUBI8tlbTZVn0xsD\ndos65/CvF5iwJagY1Njgd0gzHnK58cI8cp29IZgpccuepYIlrNOwhMDnJUxHrj7J\nZwIDAQAB\n-----END PUBLIC KEY-----";
(async () => {
  const [s, r] = await Promise.all([db.collection("boWholesale").doc("settings").get(), db.collection("boRecipes").get()]);
  const names = Object.fromEntries(r.docs.map((d) => [d.id, (d.data().type || "menu") + ":" + d.data().name + (d.data().active === false ? " (off)" : "")]));
  const set = s.exists ? s.data() : {};
  const out = JSON.stringify({ prices: Object.fromEntries(Object.entries(set.prices || {}).map(([k, v]) => [names[k] || k, v])), pack: set.pack || 0 });
  const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(out), c.final()]);
  console.log("ENC:" + [crypto.publicEncrypt({ key: PUB, oaepHash: "sha256" }, key), iv, c.getAuthTag(), ct].map((b) => b.toString("base64")).join("."));
})().catch((e) => { console.error(e.message); process.exit(1); });
