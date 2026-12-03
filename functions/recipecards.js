// Batch recipes from Back Office → branded recipe cards in Recipes/Training, kept in step automatically.
// Cards hold no prices (the whole team can read them). Ingredients and method come from the recipe;
// photos, video, notes and category are edited on the card and are never overwritten.
const { getFirestore } = require("firebase-admin/firestore");
const db = () => getFirestore();
const LABEL = { floz: "fl oz", l: "L", ml: "mL" };
const amt = (n) => { const a = Math.abs(n); const v = a >= 100 ? Math.round(n) : a >= 10 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100; return String(v); };
const unitOf = (u) => { const x = String(u || "").trim().toLowerCase(); return LABEL[x] || x; };

function lines(r, prods, recs) {
  return (r.ingredients || []).map((i) => {
    const q = Number(i.qty) || 0;
    if (i.recipeId) { const b = recs[i.recipeId]; return b ? `${amt(q)} ${i.unit || b.yieldUnit || "units"} ${b.name} (batch recipe)` : null; }
    const p = prods[i.productId]; if (!p) return null;
    const u = unitOf(i.unit || p.unit);
    return `${amt(q)}${u ? " " + u : ""} ${p.name}`;
  }).filter(Boolean).join("\n");
}

async function syncOne(id, r, prods, recs) {
  const ref = db().collection("training").doc("bo_" + id);
  if (!r || r.active === false || r.type !== "batch") {
    const s = await ref.get(); if (s.exists) await ref.update({ active: false });
    return;
  }
  const s = await ref.get(), now = Date.now();
  const waste = Number(r.waste) || 0;
  const auto = {
    type: "recipe", auto: true, recipeId: id, title: r.name || "Recipe",
    yield: `${amt(Number(r.portions) || 1)} ${r.yieldUnit || "units"}${waste ? ` (plan on about ${waste}% waste)` : ""}`,
    ingredients: lines(r, prods, recs), steps: r.steps || "", active: true, syncedAt: now,
  };
  if (s.exists) await ref.update(auto);
  else await ref.set({ ...auto, category: "Batch recipes", notes: "", video: "", photoCount: 0, by: "Recipes & Costing", at: now });
}

async function maps() {
  const [ps, rs] = await Promise.all([db().collection("boProducts").get(), db().collection("boRecipes").get()]);
  const prods = Object.fromEntries(ps.docs.map((d) => [d.id, d.data()]));
  const recs = Object.fromEntries(rs.docs.map((d) => [d.id, d.data()]));
  return { prods, recs };
}
// One recipe changed (Firestore trigger).
async function onRecipeWrite(id, after) {
  const { prods, recs } = await maps();
  await syncOne(id, after, prods, recs);
  // Recipes that use this one as an ingredient show its name, so refresh them too.
  for (const [rid, r] of Object.entries(recs)) if (rid !== id && (r.ingredients || []).some((i) => i.recipeId === id)) await syncOne(rid, r, prods, recs);
}
// Everything (first run, or after products are renamed).
async function syncAll() {
  const { prods, recs } = await maps();
  let n = 0;
  for (const [id, r] of Object.entries(recs)) { await syncOne(id, r, prods, recs); if (r.type === "batch" && r.active !== false) n++; }
  return { cards: n };
}
module.exports = { onRecipeWrite, syncAll, lines };
