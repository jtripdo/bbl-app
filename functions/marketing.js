// Marketing hub: learns from Square sales, Rewards members and Instagram, drafts the week's
// posts and app specials, and holds them for the owner to approve. Nothing goes out unapproved.
const { getFirestore } = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");
const { square, getLocations } = require("./square");
const { startOfDay, dayOf } = require("./backoffice");

const TZ = "{{brand.timezone}}";
const COUNTER = "{{brand.square.counterLocation}}";
const db = () => getFirestore();
class MktError extends Error {}
const cents = (m) => (m && typeof m.amount === "number" ? m.amount : 0);
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, n);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CHANNEL = { "BBL App": "app", "BBL Online": "online", "BBL Kiosk": "kiosk", "BBL Catering": "catering", "BBL Gift Cards": "giftcards" };

// Weekday (0-6) and hour (0-23) of a time, in Tampa.
function local(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", hour: "numeric", hourCycle: "h23" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { dow: DAYS.indexOf(p.weekday), hour: Number(p.hour) % 24 };
}
// A Tampa clock time on a Tampa date, as a timestamp.
function at(dateKey, hhmm) {
  const [h, m] = String(hhmm || "11:30").split(":").map(Number);
  return startOfDay(dateKey).getTime() + ((h || 0) * 60 + (m || 0)) * 60000;
}
const addDays = (key, n) => dayOf(new Date(startOfDay(key).getTime() + n * 86400000 + 12 * 3600000).toISOString());

// ---------- what customers do ----------
async function squareStats(days) {
  const now = Date.now();
  const curStart = now - days * 86400000, prevStart = now - 2 * days * 86400000;
  const locs = await getLocations();
  const names = Object.fromEntries(locs.map((l) => [l.id, l.name]));
  const cur = { sales: 0, orders: 0, items: {}, dow: DAYS.map((d) => ({ day: d, sales: 0, orders: 0 })), hours: Array.from({ length: 24 }, () => 0), channels: {}, locations: {}, perDay: {} };
  const prev = { sales: 0, orders: 0, channels: {} };
  let cursor, pages = 0;
  do {
    const data = await square("POST", "/orders/search", {
      location_ids: locs.slice(0, 10).map((l) => l.id), limit: 500, cursor,
      query: { filter: { state_filter: { states: ["COMPLETED"] }, date_time_filter: { closed_at: { start_at: new Date(prevStart).toISOString(), end_at: new Date(now).toISOString() } } }, sort: { sort_field: "CLOSED_AT", sort_order: "ASC" } },
    });
    for (const o of data.orders || []) {
      const t = Date.parse(o.closed_at || o.created_at);
      const n = o.net_amounts || {};
      const net = cents(n.total_money || o.total_money) - cents(n.tax_money || o.total_tax_money) - cents(n.tip_money || o.total_tip_money);
      const ch = CHANNEL[(o.source && o.source.name) || ""] || "register";
      if (ch === "giftcards") continue;
      const b = t >= curStart ? cur : prev;
      b.sales += net; b.orders += 1; b.channels[ch] = (b.channels[ch] || 0) + 1;
      if (b !== cur) continue;
      const { dow, hour } = local(t);
      cur.dow[dow].sales += net; cur.dow[dow].orders += 1; cur.hours[hour] += 1;
      const ln = names[o.location_id] || "Other";
      const L = (cur.locations[ln] = cur.locations[ln] || { name: ln, sales: 0, orders: 0 });
      L.sales += net; L.orders += 1;
      const dk = dayOf(new Date(t).toISOString());
      const D = (cur.perDay[dk] = cur.perDay[dk] || { orders: 0, digital: 0 });
      D.orders += 1; if (ch === "app" || ch === "online" || ch === "kiosk") D.digital += 1;
      for (const li of o.line_items || []) {
        const name = (li.name || "Custom amount").trim();
        if (/custom amount/i.test(name)) continue;
        const it = (cur.items[name.toLowerCase()] = cur.items[name.toLowerCase()] || { name, qty: 0, sales: 0 });
        it.qty += Number(li.quantity) || 0; it.sales += cents(li.total_money) - cents(li.total_tax_money);
      }
    }
    cursor = data.cursor; pages += 1;
  } while (cursor && pages < 40);
  const items = Object.values(cur.items).sort((a, b) => b.qty - a.qty);
  return {
    sales: cur.sales, orders: cur.orders, prevSales: prev.sales, prevOrders: prev.orders,
    avgTicket: cur.orders ? Math.round(cur.sales / cur.orders) : 0,
    top: items.slice(0, 8), slow: items.filter((i) => i.qty > 0).slice(-4).reverse(),
    dow: cur.dow, hours: cur.hours, channels: cur.channels, prevChannels: prev.channels,
    locations: Object.values(cur.locations).sort((a, b) => b.sales - a.sales), perDay: cur.perDay,
  };
}

async function memberStats(days) {
  const s = await db().collection("loyalty").get();
  const now = Date.now(), D = 86400000;
  const out = { total: 0, newInPeriod: 0, regulars: 0, active: 0, slipping: 0, lost: 0, neverOrdered: 0, birthdaysNextMonth: 0 };
  const nextMonth = new Date(new Date().toLocaleString("en-US", { timeZone: TZ })).getMonth() + 2; // 1-12
  for (const d of s.docs) {
    const m = d.data();
    out.total += 1;
    const joined = m.joinedAt?.toMillis?.() || 0, last = m.lastVisit?.toMillis?.() || 0;
    if (joined >= now - days * D) out.newInPeriod += 1;
    if (Number(m.birthMonth) === ((nextMonth - 1) % 12) + 1) out.birthdaysNextMonth += 1;
    if (!last) { out.neverOrdered += 1; continue; }
    const ago = now - last;
    if (ago <= 30 * D) { out.active += 1; if ((m.visits || 0) >= 3) out.regulars += 1; }
    else if (ago <= 90 * D) out.slipping += 1;
    else out.lost += 1;
  }
  return out;
}

// Instagram posts with their likes/comments (and reach/saves/shares when Instagram allows it),
// matched to how many website/app/kiosk orders came in that day.
async function igStats(perDay) {
  const c = (await db().collection("private").doc("instagram").get()).data();
  if (!c || !c.token) return { connected: false, posts: [] };
  const G = c.via === "fb" ? "https://graph.facebook.com/v24.0" : "https://graph.instagram.com";
  const get = async (u) => { const r = await fetch(u); const d = await r.json().catch(() => ({})); if (!r.ok || d.error) throw new Error((d.error && d.error.message) || "Instagram " + r.status); return d; };
  const d = await get(`${G}/${c.userId}/media?` + new URLSearchParams({ fields: "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count", limit: "12", access_token: c.token }));
  let insightsOk = false;
  const vals = Object.values(perDay);
  const avgDigital = vals.length ? vals.reduce((a, x) => a + x.digital, 0) / vals.length : 0;
  const posts = await Promise.all((d.data || []).map(async (m) => {
    const t = Date.parse(m.timestamp || "") || 0, day = t ? dayOf(new Date(t).toISOString()) : "";
    const p = { id: String(m.id), link: m.permalink || "", img: m.media_type === "VIDEO" ? m.thumbnail_url || "" : m.media_url || "", video: m.media_type === "VIDEO", cap: clean(m.caption, 140), t, likes: m.like_count || 0, comments: m.comments_count || 0, reach: null, saves: null, shares: null, ordersThatDay: day && perDay[day] ? perDay[day].digital : null };
    try {
      const metrics = c.via === "fb" ? "reach,saved,shares" : "reach,saved,shares";
      const r = await get(`${G}/${m.id}/insights?` + new URLSearchParams({ metric: metrics, access_token: c.token }));
      for (const x of r.data || []) { const v = (x.values && x.values[0] && x.values[0].value) ?? (x.total_value && x.total_value.value); if (x.name === "reach") p.reach = v; if (x.name === "saved") p.saves = v; if (x.name === "shares") p.shares = v; }
      insightsOk = true;
    } catch (e) { /* needs the insights permission: reconnect Instagram */ }
    return p;
  }));
  const score = (p) => (p.saves || 0) * 3 + (p.shares || 0) * 3 + p.comments * 2 + p.likes;
  posts.forEach((p) => { p.score = score(p); });
  return { connected: true, insightsOk, avgDigital: Math.round(avgDigital * 10) / 10, posts };
}

async function insights(force) {
  const ref = db().collection("marketing").doc("insights");
  const cur = await ref.get();
  if (!force && cur.exists && Date.now() - (cur.data().atMs || 0) < 60 * 60000) return cur.data();
  const days = 28;
  const [sq, members] = await Promise.all([squareStats(days), memberStats(days)]);
  const ig = await igStats(sq.perDay).catch((e) => { logger.warn("Instagram stats failed", { err: e.message }); return { connected: true, error: e.message, posts: [] }; });
  delete sq.perDay;
  const out = { days, atMs: Date.now(), square: sq, members, ig };
  await ref.set(out);
  return out;
}

// ---------- the weekly plan + drafts ----------
async function upcoming(days) {
  const today = dayOf(new Date().toISOString()), until = addDays(today, days);
  const s = await db().collection("events").where("date", ">=", today).where("date", "<=", until).get();
  return s.docs.map((d) => d.data()).filter((e) => e.active !== false && e.popup).map((e) => ({ name: e.title || "Pop-up", date: e.date, time: e.time || "", location: e.location || "" })).sort((a, b) => a.date.localeCompare(b.date));
}

function parseJson(text) {
  const s = String(text).replace(/^```(?:json)?/i, "").replace(/```\s*$/, "").trim();
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b < a) throw new MktError("The AI didn't give a usable plan. Try again.");
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { throw new MktError("The AI's plan came back garbled. Try again."); }
}

async function draftWeek(who) {
  const ai = require("./ai");
  const kiosk = require("./kiosk");
  const [ins, events, menu] = await Promise.all([insights(false), upcoming(10), kiosk.getMenu(COUNTER).catch(() => ({ items: [] }))]);
  const items = (menu.items || []).filter((i) => i.name);
  const $ = (c) => "$" + (c / 100).toFixed(0);
  const sq = ins.square, m = ins.members;
  const best = ins.ig.posts && ins.ig.posts.length ? [...ins.ig.posts].sort((a, b) => b.score - a.score).slice(0, 3).map((p) => `"${p.cap.slice(0, 80)}" (${p.likes} likes, ${p.comments} comments${p.saves != null ? `, ${p.saves} saves` : ""})`) : [];
  const facts = [
    `Last ${ins.days} days: ${sq.orders} orders, ${$(sq.sales)} sales (previous ${ins.days} days: ${sq.prevOrders} orders, ${$(sq.prevSales)}).`,
    `Best sellers: ${sq.top.slice(0, 6).map((i) => `${i.name} (${i.qty})`).join(", ") || "none yet"}.`,
    `Slowest sellers: ${sq.slow.map((i) => i.name).join(", ") || "none"}.`,
    `Orders by weekday: ${sq.dow.map((d) => `${d.day} ${d.orders}`).join(", ")}.`,
    `Order channels: ${Object.entries(sq.channels).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}.`,
    `Rewards members: ${m.total} total, ${m.newInPeriod} new, ${m.active} ordered in the last 30 days, ${m.slipping} haven't ordered in 30-90 days.`,
    best.length ? `Best recent Instagram posts: ${best.join("; ")}.` : "No Instagram results yet.",
    events.length ? `Upcoming pop-ups (they already get their own automatic posts): ${events.map((e) => `${e.name} on ${e.date} ${e.time} at ${e.location}`).join("; ")}.` : "No pop-ups on the calendar in the next 10 days.",
    `Menu items you may feature (use the exact name): ${items.slice(0, 40).map((i) => i.name).join(", ")}.`,
  ].join("\n");
  const prompt =
    "You run marketing for {{brand.name}} (@{{brand.instagram}}), a Tampa biscuit sandwich spot with a counter inside Pasta Packs (4334 S Manhattan Ave), pop-ups around Tampa Bay, catering, online ordering at {{brand.domain}}, a customer app and BBL Rewards. " +
    "Using ONLY the facts below, plan this week's marketing. Never invent prices, discounts, deals, dates, times, places or menu items. " +
    "Reply with JSON only, no other text, in this shape:\n" +
    '{"plan":["3 to 5 short bullet points: what the numbers say and this week\'s focus"],' +
    '"posts":[{"item":"exact menu item name to photograph, or empty","day":"Mon|Tue|Wed|Thu|Fri|Sat|Sun","time":"HH:MM 24h","caption":"Instagram caption with a few emojis, ending with a blank line and #{{brand.tagline}} #buttermilkbiscuitlab #tampa #tampafood #tampaeats #biscuits","why":"one short sentence"}],' +
    '"special":{"title":"max 40 characters, may include one emoji","body":"max 120 characters","day":"Mon..Sun","why":"one short sentence"}}\n' +
    "Make exactly 3 posts on different days, timed before busy hours, each with a different angle (a best seller, something slow selling more, rewards/app/catering). The special is an app-only shout-out with no discount.\n\nFacts:\n" + facts;
  const out = parseJson(await ai.generate([{ text: prompt }], { temperature: 0.8, maxTokens: 2500 }));
  const today = dayOf(new Date().toISOString());
  const nextDay = (name, hhmm) => {
    const want = Math.max(0, DAYS.indexOf(String(name || "").slice(0, 3)));
    for (let i = 1; i <= 7; i++) { const k = addDays(today, i); if (local(startOfDay(k).getTime() + 12 * 3600000).dow === want) return at(k, /^\d{1,2}:\d{2}$/.test(hhmm || "") ? hhmm : "11:30"); }
    return at(addDays(today, 1), "11:30");
  };
  const batch = db().batch();
  const weekOf = today, now = Date.now();
  let n = 0;
  for (const p of (out.posts || []).slice(0, 3)) {
    const it = p.item ? items.find((i) => i.name.toLowerCase() === String(p.item).toLowerCase()) : null;
    batch.set(db().collection("mktQueue").doc(), { kind: "ig", status: "pending", weekOf, caption: clean(p.caption, 2200), item: it ? it.name : clean(p.item, 80), imgUrl: it && it.image ? it.image : "", postAt: nextDay(p.day, p.time), why: clean(p.why, 200), createdAt: now, by: (who && who.name) || "Marketing AI" });
    n++;
  }
  if (out.special && out.special.title) {
    batch.set(db().collection("mktQueue").doc(), { kind: "special", status: "pending", weekOf, title: clean(out.special.title, 60), body: clean(out.special.body, 280), startMs: nextDay(out.special.day, "10:30"), why: clean(out.special.why, 200), createdAt: now, by: (who && who.name) || "Marketing AI" });
    n++;
  }
  batch.set(db().collection("marketing").doc("plan"), { weekOf, atMs: now, plan: (out.plan || []).slice(0, 5).map((x) => clean(x, 240)) });
  await batch.commit();
  if (n) await require("./push").notify("marketing", "📣 Marketing approvals ready", `${n} draft${n === 1 ? " is" : "s are"} waiting for your OK in the team app.`, "/app.html?go=marketing");
  return queue();
}

// Monday morning: make the week's drafts once (skip if this week's are already waiting).
async function weekly() {
  const p = (await db().collection("marketing").doc("plan").get()).data();
  if (p && Date.now() - (p.atMs || 0) < 5 * 86400000) return { skipped: true };
  await insights(true);
  return draftWeek(null);
}

// ---------- approvals ----------
async function queue() {
  const [s, plan] = await Promise.all([db().collection("mktQueue").orderBy("createdAt", "desc").limit(40).get(), db().collection("marketing").doc("plan").get()]);
  const all = s.docs.map((d) => ({ id: d.id, ...d.data() }));
  return { plan: plan.exists ? plan.data() : null, pending: all.filter((x) => x.status === "pending").sort((a, b) => (a.postAt || a.startMs || 0) - (b.postAt || b.startMs || 0)), done: all.filter((x) => x.status !== "pending").slice(0, 15) };
}

async function jpegFrom(url) {
  const r = await fetch(url);
  if (!r.ok) throw new MktError("Couldn't load the menu photo. Pick a photo instead.");
  const type = (r.headers.get("content-type") || "").split(";")[0];
  if (type !== "image/jpeg") throw new MktError("That menu photo isn't a JPEG. Pick a photo instead.");
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 700000) throw new MktError("That menu photo is too big. Pick a photo instead.");
  return "data:image/jpeg;base64," + buf.toString("base64");
}

async function decide(b, who) {
  const ref = db().collection("mktQueue").doc(clean(b.id, 40));
  const s = await ref.get();
  if (!s.exists) throw new MktError("That draft is gone.");
  const x = s.data();
  if (x.status !== "pending") throw new MktError("That draft was already handled.");
  if (b.decision === "skip") { await ref.update({ status: "skipped", decidedBy: who.name || "", decidedAt: Date.now() }); return queue(); }
  if (b.decision !== "approve") throw new MktError("Approve or skip?");
  if (x.kind === "ig") {
    const caption = clean(b.caption ?? x.caption, 2200);
    const postAt = Math.max(Number(b.postAt) || x.postAt || 0, Date.now() + 5 * 60000);
    const image = b.image ? String(b.image) : x.imgUrl ? await jpegFrom(x.imgUrl) : "";
    if (!image) throw new MktError("Add a photo for this post first.");
    const r = await require("./insta").save({ caption, image, postAt }, who);
    await ref.update({ status: "approved", caption, postAt, igPostId: r.id, decidedBy: who.name || "", decidedAt: Date.now() });
  } else if (x.kind === "special") {
    const startMs = Math.max(Number(b.startMs) || x.startMs || 0, Date.now());
    const r = await require("./appspecials").save({ title: clean(b.title ?? x.title, 60), body: clean(b.body ?? x.body, 280), link: "order", startMs, endMs: startMs + 2 * 86400000, notify: b.notify !== false }, who);
    await ref.update({ status: "approved", title: clean(b.title ?? x.title, 60), body: clean(b.body ?? x.body, 280), startMs, specialId: r.id, decidedBy: who.name || "", decidedAt: Date.now() });
  } else throw new MktError("Unknown draft.");
  return queue();
}

module.exports = { insights, draftWeek, weekly, queue, decide, MktError };
