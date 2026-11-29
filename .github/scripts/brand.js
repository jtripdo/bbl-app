// Fills {{brand.KEY}} placeholders from brand.json in every text file of a folder.
// Used when publishing: the website (from stamp.js) and the server functions (deploy-functions.yml).
// Usage: node .github/scripts/brand.js <folder> [brand.json]
const fs = require("fs"), path = require("path");
const TEXT = /\.(html|js|css|json|xml|txt|webmanifest)$|^CNAME$/;
function load(file) { return JSON.parse(fs.readFileSync(file || path.join(__dirname, "../../brand.json"), "utf8")); }
function get(b, key) { return key.split(".").reduce((o, k) => (o == null ? undefined : o[k]), b); }
function fill(text, b, where) {
  return text.replace(/\{\{brand\.([A-Za-z0-9_.]+)\}\}/g, (m, key) => {
    const v = get(b, key);
    if (v == null || typeof v === "object") throw new Error(`brand.json has no "${key}" (used in ${where})`);
    return String(v);
  });
}
function fillDir(dir, b) {
  let n = 0;
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (!fs.statSync(p).isFile() || !TEXT.test(f) || f === "brand.json" || f === "package-lock.json") continue;
    const s = fs.readFileSync(p, "utf8");
    if (!s.includes("{{brand.")) continue;
    fs.writeFileSync(p, fill(s, b, f)); n++;
  }
  return n;
}
module.exports = { load, fill, fillDir };
if (require.main === module) {
  const n = fillDir(process.argv[2], load(process.argv[3]));
  console.log(`brand: filled ${n} files in ${process.argv[2]}`);
}
