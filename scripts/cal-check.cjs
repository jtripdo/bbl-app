// One-time (Joe OK'd Dec 12): add 3 menu items in Square. Adds only; changes nothing else.
const LOCS = ["LTRDX64JHBHYM", "LQZQVWG5RTABM"]; // Pasta Packs, Pop Ups
const sq = async (p, body) => { const r = await fetch("https://connect.squareup.com/v2" + p, { method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + process.env.SQUARE_ACCESS_TOKEN, "Square-Version": "2024-10-17", "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (j.errors) throw new Error(JSON.stringify(j.errors).slice(0, 500)); return j; };
(async () => {
  let objs = [], c; do { const r = await sq("/catalog/list?types=ITEM,CATEGORY" + (c ? "&cursor=" + c : "")); objs.push(...(r.objects || [])); c = r.cursor; } while (c);
  const items = objs.filter((o) => o.type === "ITEM" && !o.is_deleted);
  const have = (n) => items.some((o) => o.item_data.name.toLowerCase() === n.toLowerCase());
  const cats = objs.filter((o) => o.type === "CATEGORY");
  const sec = items.find((o) => { const n = o.item_data.name; return /sausage/i.test(n) && /egg/i.test(n) && /cheese/i.test(n) && !/bacon|dozen|cater/i.test(n) && (o.item_data.categories || []).some((x) => !/cater/i.test(((objs.find((y) => y.id === x.id) || {}).category_data || {}).name || "")); });
  if (!sec) { items.filter((o) => o.present_at_all_locations !== false || (o.present_at_location_ids || []).includes("LTRDX64JHBHYM")).forEach((o) => console.log("cand:", o.item_data.name, "|", (o.item_data.categories || []).map((z) => ((objs.find((y) => y.id === z.id) || {}).category_data || {}).name).join(","), "| locs:", o.present_at_all_locations === false ? (o.present_at_location_ids || []).join(",") : "all")); throw new Error("SEC not found"); }
  const catName = (id) => (cats.find((x) => x.id === id) || {}).category_data?.name || "";
  const secCats = (sec.item_data.categories || []).map((x) => x.id).filter((id) => !/cater/i.test(catName(id)));
  const caterCat = cats.find((x) => /cater/i.test(x.category_data.name));
  console.log("SEC:", sec.item_data.name, "| its categories:", secCats.map(catName).join(", "), "| catering category:", caterCat ? caterCat.category_data.name : "none", "| taxes:", (sec.item_data.tax_ids || []).length);
  const mk = (key, name, desc, cents, extraCats = [], mods = false) => ({
    type: "ITEM", id: "#" + key, present_at_all_locations: false, present_at_location_ids: LOCS,
    item_data: { name, description: desc, product_type: "FOOD_AND_BEV", tax_ids: sec.item_data.tax_ids || [],
      categories: [...secCats, ...extraCats].map((id) => ({ id })), ...(secCats[0] ? { reporting_category: { id: secCats[0] } } : {}),
      ...(mods && sec.item_data.modifier_list_info ? { modifier_list_info: sec.item_data.modifier_list_info } : {}),
      variations: [{ type: "ITEM_VARIATION", id: "#" + key + "v", present_at_all_locations: false, present_at_location_ids: LOCS,
        item_variation_data: { item_id: "#" + key, name: "Regular", pricing_type: "FIXED_PRICING", price_money: { amount: cents, currency: "USD" } } }] },
  });
  const want = [
    mk("drizzy", "BBL Drizzy", "Our Sausage, Egg & Cheese with a drizzle of our seasonal jam. Jam of the month: cranberry jalapeño.", 1200, [], true),
    mk("four", "4-Pack Toasted Biscuits + Jam", "Four BBL buttermilk biscuits, toasted, with a side of our jam of the month. Jam of the month: cranberry jalapeño.", 1000),
    mk("dozen", "Plain Dozen + Big Jam", "A dozen plain BBL buttermilk biscuits with a big side of our jam of the month. Jam of the month: cranberry jalapeño.", 3000, caterCat ? [caterCat.id] : []),
  ].filter((o) => { if (have(o.item_data.name)) { console.log("already there:", o.item_data.name); return false; } return true; });
  if (want.length) await sq("/catalog/batch-upsert", { idempotency_key: "bbl-new-items-dec12", batches: [{ objects: want }] });
  const after = []; c = null; do { const r = await sq("/catalog/list?types=ITEM" + (c ? "&cursor=" + c : "")); after.push(...(r.objects || [])); c = r.cursor; } while (c);
  for (const n of ["BBL Drizzy", "4-Pack Toasted Biscuits + Jam", "Plain Dozen + Big Jam"]) { const o = after.find((x) => x.item_data.name === n); console.log("now:", n, "|", o ? "$" + o.item_data.variations[0].item_variation_data.price_money.amount / 100 + " | cats " + (o.item_data.categories || []).length : "MISSING"); }
})().catch((e) => { console.error("error:", e.message); process.exit(1); });
