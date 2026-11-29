// Stamps every local script/stylesheet link with the commit id so browsers always load the newest files.
const fs = require('fs'), path = require('path');
const dir = process.argv[2], v = process.argv[3];
// Fill in this business's details from brand.json first.
const brand = require('./brand.js');
console.log(`brand: filled ${brand.fillDir(dir, brand.load())} files`);
const local = (p) => !/^(https?:)?\/\//.test(p);
for (const f of fs.readdirSync(dir)) {
  const p = path.join(dir, f);
  let s = fs.readFileSync(p, 'utf8');
  if (f.endsWith('.html')) {
    s = s.replace(/((?:src|href)=")([^"?#]+\.(?:js|css))(\?v=[^"]*)?"/g, (m, a, u) => local(u) ? `${a}${u}?v=${v}"` : m);
    s = s.replace(/<meta name="bbl-version" content="[^"]*">/g, `<meta name="bbl-version" content="${v}">`);
  } else if (f.endsWith('.js')) {
    s = s.replace(/(from\s*|import\s*\(\s*)(['"])(\.\/[^'"?]+\.js)(\?v=[^'"]*)?\2/g, (m, a, q, u) => `${a}${q}${u}?v=${v}${q}`);
  } else continue;
  fs.writeFileSync(p, s);
}
fs.writeFileSync(path.join(dir, 'version.txt'), v + '\n');
// Sitemap: tell Google every page was updated with this deploy.
const sm = path.join(dir, 'sitemap.xml');
if (fs.existsSync(sm)) {
  const day = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(sm, fs.readFileSync(sm, 'utf8').replace(/<lastmod>[^<]*<\/lastmod>/g, '').replace(/<\/loc><\/url>/g, `</loc><lastmod>${day}</lastmod></url>`));
}
