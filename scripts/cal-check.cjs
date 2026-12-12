// One-time (Joe asked Dec 12): sandwich photos on the mustard background everywhere in Square,
// and take the old "s.e.c. cranberry special" off every location (it's the bbl drizzy). Nothing is deleted.
const fs = require("fs");
const H = { Authorization: "Bearer " + process.env.SQUARE_ACCESS_TOKEN, "Square-Version": "2024-10-17" };
const sq = async (p, body) => { const r = await fetch("https://connect.squareup.com/v2" + p, { method: body ? "POST" : "GET", headers: { ...H, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (j.errors) throw new Error(JSON.stringify(j.errors).slice(0, 300)); return j; };
(async () => {
  let objs = [], c; do { const r = await sq("/catalog/list?types=ITEM" + (c ? "&cursor=" + c : "")); objs.push(...(r.objects || [])); c = r.cursor; } while (c);
  const find = (n) => objs.find((o) => !o.is_deleted && o.item_data.name.trim().toLowerCase() === n);
  for (const [name, file] of [["s.e.c", "menu-sec-mustard.jpg"], ["b.e.c", "menu-bec-mustard.jpg"], ["s.b.e.c", "menu-sbec-mustard.jpg"], ["e.c.", "menu-ec-mustard.jpg"]]) {
    const it = find(name); if (!it) { console.log("not found:", name); continue; }
    const fd = new FormData();
    fd.append("request", JSON.stringify({ idempotency_key: "img-" + it.id + "-" + Date.now(), object_id: it.id, is_primary: true, image: { type: "IMAGE", id: "#img", image_data: { name, caption: name } } }));
    fd.append("image_file", new Blob([fs.readFileSync(file)], { type: "image/jpeg" }), file);
    const r = await (await fetch("https://connect.squareup.com/v2/catalog/images", { method: "POST", headers: H, body: fd })).json();
    console.log("photo:", name, r.errors ? "ERROR " + JSON.stringify(r.errors).slice(0, 200) : "set");
  }
  const old = find("s.e.c. cranberry special");
  if (old) {
    const off = (o) => { o.present_at_all_locations = false; o.present_at_location_ids = []; delete o.absent_at_location_ids; };
    off(old); (old.item_data.variations || []).forEach(off);
    await sq("/catalog/batch-upsert", { idempotency_key: "hide-cran-" + Date.now(), batches: [{ objects: [old] }] });
    console.log("hidden: s.e.c. cranberry special (off all locations, not deleted)");
  } else console.log("not found: s.e.c. cranberry special");
})().catch((e) => { console.error("error:", e.message); process.exit(1); });
