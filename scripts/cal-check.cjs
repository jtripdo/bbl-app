// One-time (Joe asked Dec 12): catering dozens get the sandwich photos on the mustard background.
const fs = require("fs");
const H = { Authorization: "Bearer " + process.env.SQUARE_ACCESS_TOKEN, "Square-Version": "2024-10-17" };
const sq = async (p) => (await fetch("https://connect.squareup.com/v2" + p, { headers: H })).json();
(async () => {
  let objs = [], c; do { const r = await sq("/catalog/list?types=ITEM" + (c ? "&cursor=" + c : "")); objs.push(...(r.objects || [])); c = r.cursor; } while (c);
  for (const [name, file] of [["s.e.c. dozen", "menu-sec-mustard.jpg"], ["b.e.c. dozen", "menu-bec-mustard.jpg"], ["s.b.e.c. dozen", "menu-sbec-mustard.jpg"], ["e.c. dozen", "menu-ec-mustard.jpg"]]) {
    const it = objs.find((o) => !o.is_deleted && o.item_data.name.trim().toLowerCase() === name);
    if (!it) { console.log("not found:", name); continue; }
    const fd = new FormData();
    fd.append("request", JSON.stringify({ idempotency_key: "img-" + it.id + "-" + Date.now(), object_id: it.id, is_primary: true, image: { type: "IMAGE", id: "#img", image_data: { name, caption: name } } }));
    fd.append("image_file", new Blob([fs.readFileSync(file)], { type: "image/jpeg" }), file);
    const r = await (await fetch("https://connect.squareup.com/v2/catalog/images", { method: "POST", headers: H, body: fd })).json();
    console.log("photo:", name, r.errors ? "ERROR " + JSON.stringify(r.errors).slice(0, 200) : "set");
  }
})().catch((e) => { console.error("error:", e.message); process.exit(1); });
