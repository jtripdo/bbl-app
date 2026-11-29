// Lists words on the site and in emails that are still about this business (menu, city,
// story, wording), so a new client's copy can be rewritten by hand.
// Usage: node .github/scripts/brand-check.js [word ...]
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "../..");
const words = process.argv.slice(2).length ? process.argv.slice(2) : ["BBL", "Tampa", "biscuit", "Pasta Packs", "buttermilk", "Manhattan"];
const files = [...fs.readdirSync(root).filter((f) => /\.(html|js|css|xml|txt|webmanifest)$/.test(f)),
  ...fs.readdirSync(path.join(root, "functions")).filter((f) => f.endsWith(".js")).map((f) => "functions/" + f)];
const re = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i");
const out = {};
for (const f of files) {
  fs.readFileSync(path.join(root, f), "utf8").split("\n").forEach((line, i) => {
    if (re.test(line.replace(/\{\{brand\.[^}]+\}\}/g, ""))) (out[f] = out[f] || []).push(i + 1);
  });
}
let total = 0;
for (const [f, lines] of Object.entries(out).sort((a, b) => b[1].length - a[1].length)) { total += lines.length; console.log(`${String(lines.length).padStart(4)}  ${f}`); }
console.log(`${total} lines in ${Object.keys(out).length} files mention: ${words.join(", ")}`);
