// Read-only: are catering items sold at each BBL location, and which recipes have full costs? Names/counts only.
const admin = require("firebase-admin");
admin.initializeApp({ projectId: process.env.PROJECT_ID });
const db = admin.firestore();
const sq = async (path, body) => (await fetch("https://connect.squareup.com/v2" + path, { method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + process.env.SQUARE_ACCESS_TOKEN, "Square-Version": "2024-10-17", "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
const at = (o, id) => o.present_at_all_locations === false ? (o.present_at_location_ids || []).includes(id) : !(o.absent_at_location_ids || []).includes(id);
(async () => {
  let objs = [], cursor;
  do { const r = await sq("/catalog/list?types=ITEM,CATEGORY" + (cursor ? "&cursor=" + cursor : "")); objs.push(...(r.objects || [])); cursor = r.cursor; } while (cursor);
  const cats = Object.fromEntries(objs.filter((o) => o.type === "CATEGORY").map((o) => [o.id, o.category_data.name]));
  const cater = objs.filter((o) => o.type === "ITEM" && ((o.item_data.categories || []).map((c) => cats[c.id]).concat(cats[o.item_data.category_id]).some((n) => /cater/i.test(n || ""))));
  for (const [n, id] of [["Pasta Packs", "LTRDX64JHBHYM"], ["Pop Ups", "LQZQVWG5RTABM"], ["Chicken & Pig", "LVAQYWK39WD9G"]]) console.log("catering items at", n, ":", cater.filter((o) => at(o, id)).length, "of", cater.length);
  const [prods, recs] = await Promise.all([db.collection("boProducts").get(), db.collection("boRecipes").get()]);
  const P = prods.docs.map((d) => ({ id: d.id, ...d.data() }));
  console.log("products:", P.length, "| with a price:", P.filter((p) => p.lastPrice).length);
  for (const d of recs.docs) { const r = d.data(); const ings = r.ingredients || []; const priced = ings.filter((i) => i.recipeId || (P.find((p) => p.id === i.productId) || {}).lastPrice).length; console.log("recipe:", r.type || "menu", "|", r.name, "| ingredients", ings.length, "| priced", priced, "| portions", r.portions, r.yieldUnit || ""); }
})().catch((e) => { console.error(e.message); process.exit(1); });
