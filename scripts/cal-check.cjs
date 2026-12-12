// Read-only: counter menu prices at BBL @ Pasta Packs (public menu prices).
const LOC = "LTRDX64JHBHYM";
const sq = async (p) => (await fetch("https://connect.squareup.com/v2" + p, { headers: { Authorization: "Bearer " + process.env.SQUARE_ACCESS_TOKEN, "Square-Version": "2024-10-17" } })).json();
const at = (o) => o.present_at_all_locations === false ? (o.present_at_location_ids || []).includes(LOC) : !(o.absent_at_location_ids || []).includes(LOC);
(async () => {
  let objs = [], c; do { const r = await sq("/catalog/list?types=ITEM" + (c ? "&cursor=" + c : "")); objs.push(...(r.objects || [])); c = r.cursor; } while (c);
  for (const o of objs.filter((o) => at(o) && !o.is_deleted)) for (const v of o.item_data.variations || []) if (at(v)) console.log("item:", o.item_data.name, "|", v.item_variation_data.name, "|", ((v.item_variation_data.price_money || {}).amount || 0) / 100);
})().catch((e) => { console.error(e.message); process.exit(1); });
