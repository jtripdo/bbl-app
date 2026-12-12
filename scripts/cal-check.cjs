// Read-only: public menu items + prices at Pasta Packs and Pop Ups (for the printed menus).
const sq = async (p) => (await fetch("https://connect.squareup.com/v2" + p, { headers: { Authorization: "Bearer " + process.env.SQUARE_ACCESS_TOKEN, "Square-Version": "2024-10-17" } })).json();
const at = (o, L) => o.present_at_all_locations === false ? (o.present_at_location_ids || []).includes(L) : !(o.absent_at_location_ids || []).includes(L);
(async () => {
  let objs = [], c; do { const r = await sq("/catalog/list?types=ITEM,CATEGORY,MODIFIER_LIST" + (c ? "&cursor=" + c : "")); objs.push(...(r.objects || [])); c = r.cursor; } while (c);
  const cat = (id) => ((objs.find((y) => y.id === id) || {}).category_data || {}).name || "";
  for (const o of objs.filter((o) => o.type === "ITEM" && !o.is_deleted && (at(o, "LTRDX64JHBHYM") || at(o, "LQZQVWG5RTABM")))) {
    const v = o.item_data.variations || [];
    console.log("item:", o.item_data.name, "|", (o.item_data.categories || []).map((z) => cat(z.id)).join(","), "|", v.map((x) => x.item_variation_data.name + " $" + ((x.item_variation_data.price_money || {}).amount || 0) / 100).join(" / "), "| PP:", at(o, "LTRDX64JHBHYM"), "PU:", at(o, "LQZQVWG5RTABM"), "| desc:", (o.item_data.description || "").slice(0, 90));
  }
  for (const m of objs.filter((o) => o.type === "MODIFIER_LIST")) console.log("mods:", m.modifier_list_data.name, "|", (m.modifier_list_data.modifiers || []).map((x) => x.modifier_data.name + " $" + ((x.modifier_data.price_money || {}).amount || 0) / 100).join(", "));
})().catch((e) => { console.error(e.message); process.exit(1); });
