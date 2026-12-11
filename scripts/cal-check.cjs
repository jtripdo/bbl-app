// One-time (Joe OK'd, Dec 11): turn the catering items on at BBL @ Pasta Packs in Square. Adds the location; removes nothing.
const LOC = "LTRDX64JHBHYM";
const sq = async (path, body) => { const r = await fetch("https://connect.squareup.com/v2" + path, { method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + process.env.SQUARE_ACCESS_TOKEN, "Square-Version": "2024-10-17", "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (j.errors) throw new Error(JSON.stringify(j.errors).slice(0, 400)); return j; };
const at = (o) => o.present_at_all_locations === false ? (o.present_at_location_ids || []).includes(LOC) : !(o.absent_at_location_ids || []).includes(LOC);
const turnOn = (o) => { if (at(o)) return false; if (o.present_at_all_locations === false) o.present_at_location_ids = [...(o.present_at_location_ids || []), LOC]; o.absent_at_location_ids = (o.absent_at_location_ids || []).filter((x) => x !== LOC); return true; };
(async () => {
  let objs = [], cursor;
  do { const r = await sq("/catalog/list?types=ITEM,CATEGORY,TAX,MODIFIER_LIST" + (cursor ? "&cursor=" + cursor : "")); objs.push(...(r.objects || [])); cursor = r.cursor; } while (cursor);
  const byId = Object.fromEntries(objs.map((o) => [o.id, o]));
  const name = (id) => ((byId[id] || {}).category_data || {}).name || "";
  const cater = objs.filter((o) => o.type === "ITEM" && [...(o.item_data.categories || []).map((c) => c.id), o.item_data.category_id].some((id) => /cater/i.test(name(id))));
  const change = [];
  for (const it of cater) { let c = turnOn(it); for (const v of it.item_data.variations || []) c = turnOn(v) || c; if (c) change.push(it); console.log("item:", it.item_data.name, "| was on at Pasta Packs:", !c); }
  const extra = new Set(); for (const it of cater) { (it.item_data.tax_ids || []).forEach((t) => extra.add(t)); (it.item_data.modifier_list_info || []).forEach((m) => extra.add(m.modifier_list_id)); }
  for (const id of extra) { const o = byId[id]; if (o && turnOn(o)) { change.push(o); console.log("also turning on:", o.type); } }
  if (change.length) await sq("/catalog/batch-upsert", { idempotency_key: "cater-pp-" + Date.now(), batches: [{ objects: change }] });
  console.log("updated:", change.length);
  const r2 = []; let c2; do { const r = await sq("/catalog/list?types=ITEM" + (c2 ? "&cursor=" + c2 : "")); r2.push(...(r.objects || [])); c2 = r.cursor; } while (c2);
  console.log("now on at Pasta Packs:", r2.filter((o) => cater.some((c) => c.id === o.id) && at(o)).length, "of", cater.length);
})().catch((e) => { console.error("error:", e.message); process.exit(1); });
