// One-time (re-runnable) setup of the biscuit sandwich modifiers in Square.
//   "Leave off" (free): No cheese, No egg, No meat (e.c. gets just cheese/egg)
//   "Add extra": Extra bacon $3, Extra sausage $3, Extra egg $2, Extra cheese $1
// Attaches them to the 4 sandwiches: s.e.c, b.e.c, s.b.e.c, e.c. The kiosk, online ordering and the
// customer app read modifiers from Square, so they show up there by themselves.
const BASE = "https://connect.squareup.com/v2";
const VER = "2024-10-17";
const token = process.env.SQUARE_ACCESS_TOKEN;
if (!token) throw new Error("SQUARE_ACCESS_TOKEN is not set");

async function sq(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Square-Version": VER }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path} ${r.status}: ${(d.errors || []).map((e) => e.code + " " + (e.detail || "")).join("; ")}`);
  return d;
}
async function listAll(types) {
  const out = []; let cursor = "";
  do {
    const d = await sq("GET", `/catalog/list?types=${types}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    out.push(...(d.objects || [])); cursor = d.cursor || "";
  } while (cursor);
  return out;
}
const norm = (s) => String(s || "").trim().toLowerCase().replace(/\.+$/, "");
const SANDWICHES = ["s.e.c", "b.e.c", "s.b.e.c", "e.c"];
const MEAT = new Set(["s.e.c", "b.e.c", "s.b.e.c"]);

const LISTS = {
  leave: { name: "Leave off", mods: [["No cheese", 0], ["No egg", 0], ["No meat", 0]] },
  leaveEc: { name: "Leave off", mods: [["No cheese", 0], ["No egg", 0]] },
  extra: { name: "Add extra", mods: [["Extra bacon", 300], ["Extra sausage", 300], ["Extra egg", 200], ["Extra cheese", 100]] },
};

const items = (await listAll("ITEM")).filter((o) => !o.is_deleted);
const lists = (await listAll("MODIFIER_LIST")).filter((o) => !o.is_deleted);
const sandwiches = items.filter((o) => SANDWICHES.includes(norm((o.item_data || {}).name)) && !(o.item_data || {}).is_archived);
console.log("Sandwiches found:", sandwiches.map((o) => o.item_data.name).join(", "));
if (sandwiches.length < 4) console.log("WARNING: expected 4 sandwiches");

// Find our lists from an earlier run (by name + exact modifier names).
const modNames = (l) => ((l.modifier_list_data || {}).modifiers || []).map((m) => (m.modifier_data || {}).name).sort().join("|");
const found = {};
for (const [k, spec] of Object.entries(LISTS)) {
  const want = spec.mods.map((m) => m[0]).sort().join("|");
  found[k] = lists.find((l) => (l.modifier_list_data || {}).name === spec.name && modNames(l) === want);
}

const objects = [];
for (const [k, spec] of Object.entries(LISTS)) {
  const cur = found[k];
  const curMods = cur ? (cur.modifier_list_data.modifiers || []) : [];
  objects.push({
    type: "MODIFIER_LIST", id: cur ? cur.id : `#${k}`, ...(cur ? { version: cur.version } : {}), present_at_all_locations: true,
    modifier_list_data: {
      name: spec.name, selection_type: "MULTIPLE",
      modifiers: spec.mods.map(([name, cents], i) => {
        const m = curMods.find((x) => (x.modifier_data || {}).name === name);
        return { type: "MODIFIER", id: m ? m.id : `#${k}-${i}`, ...(m ? { version: m.version } : {}), present_at_all_locations: true,
          modifier_data: { name, price_money: { amount: cents, currency: "USD" }, ordinal: i + 1 } };
      }),
    },
  });
}
const ourIds = new Set(Object.values(found).filter(Boolean).map((l) => l.id));
for (const it of sandwiches) {
  const n = norm(it.item_data.name);
  const keep = (it.item_data.modifier_list_info || []).filter((i) => !ourIds.has(i.modifier_list_id));
  const add = [MEAT.has(n) ? "leave" : "leaveEc", "extra"].map((k) => ({
    modifier_list_id: found[k] ? found[k].id : `#${k}`, enabled: true, min_selected_modifiers: 0,
  }));
  objects.push({ ...it, item_data: { ...it.item_data, modifier_list_info: [...keep, ...add] } });
}
const d = await sq("POST", "/catalog/batch-upsert", { idempotency_key: crypto.randomUUID(), batches: [{ objects }] });
console.log(`Done: ${(d.objects || []).length} catalog objects saved.`);
for (const it of sandwiches) console.log(` - ${it.item_data.name}: ${MEAT.has(norm(it.item_data.name)) ? "Leave off (cheese/egg/meat)" : "Leave off (cheese/egg)"} + Add extra`);
