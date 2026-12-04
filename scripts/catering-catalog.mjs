// One-time (re-runnable) setup of the catering menu in Square: sold by the dozen.
// Creates or updates these items in the "Catering" category at the catering location.
// Run from GitHub Actions ("Set up catering menu in Square"); the token comes from GitHub secrets.
const BASE = "https://connect.squareup.com/v2";
const VER = "2024-10-17";
const token = process.env.SQUARE_ACCESS_TOKEN;
if (!token) throw new Error("SQUARE_ACCESS_TOKEN is not set");
const ONLINE = ["LTRDX64JHBHYM", "LQZQVWG5RTABM"]; // Pasta Packs counter, Pop Ups

async function sq(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Square-Version": VER }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path} ${r.status}: ${(d.errors || []).map((e) => e.code + " " + (e.detail || "")).join("; ")}`);
  return d;
}

const ITEMS = [
  { key: "bbl-dozen", name: "The BBL Dozen", size: "Dozen", cents: 11200, img: "s.b.e.c",
    desc: "Our pick. 12 biscuit sandwiches: 4 s.e.c., 4 b.e.c., 2 s.b.e.c., 2 e.c. Feeds 8–12." },
  { key: "sec-dozen", name: "s.e.c. dozen", size: "Dozen", cents: 11500, img: "s.e.c",
    desc: "12 sweet garlic sausage, egg, cheese biscuits." },
  { key: "bec-dozen", name: "b.e.c. dozen", size: "Dozen", cents: 11500, img: "b.e.c",
    desc: "12 bacon, egg, cheese biscuits." },
  { key: "sbec-dozen", name: "s.b.e.c. dozen", size: "Dozen", cents: 13500, img: "s.b.e.c",
    desc: "12 sweet garlic sausage, bacon, egg, cheese biscuits." },
  { key: "ec-dozen", name: "e.c. dozen", size: "Dozen", cents: 7200, img: "e.c.",
    desc: "12 egg and cheese biscuits." },
  { key: "fts-tray", name: "french toast sticks tray", size: "Tray (feeds 8–12)", cents: 4200, img: "french toast sticks",
    desc: "Biscuit bread pudding french toast sticks with thyme maple syrup. One tray feeds 8–12." },
];

const norm = (s) => String(s || "").trim().toLowerCase().replace(/\.+$/, "");

const { locations = [] } = await sq("GET", "/locations");
const loc = (process.env.CATERING_LOCATION_ID && locations.find((l) => l.id === process.env.CATERING_LOCATION_ID))
  || locations.find((l) => /cater|kitchen|commissary/i.test(l.name))
  || locations.find((l) => !ONLINE.includes(l.id)) || locations[0];
console.log(`Catering location: ${loc.name}`);

const objects = [];
let cursor;
do {
  const d = await sq("GET", `/catalog/list?types=ITEM,CATEGORY${cursor ? "&cursor=" + encodeURIComponent(cursor) : ""}`);
  objects.push(...(d.objects || [])); cursor = d.cursor;
} while (cursor);
const items = objects.filter((o) => o.type === "ITEM" && !o.is_deleted);

let cat = objects.find((o) => o.type === "CATEGORY" && /cater/i.test(o.category_data?.name || ""));
const batch = [];
const catId = cat ? cat.id : "#catering";
if (!cat) batch.push({ type: "CATEGORY", id: "#catering", category_data: { name: "Catering" } });
console.log(cat ? `Using category: ${cat.category_data.name}` : "Creating category: Catering");

ITEMS.forEach((it, i) => {
  const src = items.find((o) => norm(o.item_data?.name) === norm(it.img) && !/dozen|tray/i.test(o.item_data?.name || ""));
  const old = items.find((o) => norm(o.item_data?.name) === norm(it.name));
  const ov = old?.item_data?.variations?.[0];
  batch.push({
    type: "ITEM", id: old ? old.id : `#${it.key}`, ...(old ? { version: old.version } : {}),
    present_at_all_locations: false, present_at_location_ids: [loc.id],
    item_data: {
      ...(old ? old.item_data : {}),
      name: it.name, description: it.desc,
      categories: [{ id: catId, ordinal: i }], reporting_category: { id: catId },
      ...(src?.item_data?.image_ids?.length ? { image_ids: src.item_data.image_ids } : {}),
      variations: [{
        type: "ITEM_VARIATION", id: ov ? ov.id : `#${it.key}-v`, ...(ov ? { version: ov.version } : {}),
        present_at_all_locations: false, present_at_location_ids: [loc.id],
        item_variation_data: { item_id: old ? old.id : `#${it.key}`, name: it.size, pricing_type: "FIXED_PRICING", price_money: { amount: it.cents, currency: "USD" } },
      }],
    },
  });
});

const res = await sq("POST", "/catalog/batch-upsert", { idempotency_key: `bbl-catering-${Date.now()}`, batches: [{ objects: batch }] });
const made = (res.objects || []).filter((o) => o.type === "ITEM");
const lines = made.map((o) => `- ${o.item_data.name}: $${(o.item_data.variations[0].item_variation_data.price_money.amount / 100).toFixed(2)} / ${o.item_data.variations[0].item_variation_data.name}${o.item_data.image_ids?.length ? " (photo)" : ""}`);
console.log(lines.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY) {
  const fs = await import("node:fs");
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Catering menu in Square (${loc.name})\n${lines.join("\n")}\n`);
}
