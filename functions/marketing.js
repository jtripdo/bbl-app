// Marketing hub: learns from Square sales, Rewards members and Instagram, drafts the week's
// posts and app specials, and holds them for the owner to approve. Nothing goes out unapproved.
const { getFirestore } = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");
const { square, getLocations } = require("./square");
const { startOfDay, dayOf, orderParts, paidOpenOrders } = require("./backoffice");

const TZ = "{{brand.timezone}}";
const COUNTER = "{{brand.square.counterLocation}}";
const db = () => getFirestore();
class MktError extends Error {}
// Biscuit brands BBL studies and wants to sound like. The owner can change this list in the app.
const INSPO = ["Callie's Hot Little Biscuit", "Bird Bird Biscuit", "Bomb Biscuit Co (@bombbiscuitsatl)", "Alamo Biscuit Co", "Biscuit Love", "Biscuit brunch spots"];
async function inspo() { const s = await db().collection("marketing").doc("settings").get(); const l = s.exists && s.data().inspo; return Array.isArray(l) && l.length ? l : INSPO; }
async function setInspo(list) {
  const l = String(Array.isArray(list) ? list.join("\n") : list || "").split(/\n|,(?![^()]*\))/).map((x) => clean(x, 80).trim()).filter(Boolean).slice(0, 12);
  await db().collection("marketing").doc("settings").set({ inspo: l.length ? l : INSPO }, { merge: true });
  return queue();
}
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
  const locIds = locs.slice(0, 10).map((l) => l.id);
  // Paid website, app, kiosk and catering orders that Square still lists as open (see backoffice.js).
  const openPaid = (await paidOpenOrders(locIds, new Date(prevStart), new Date(now))).map((f) => ({ ...f.order, saleAt: f.at, keep: f.keep }));
  let cursor, pages = 0;
  do {
    const data = await square("POST", "/orders/search", {
      location_ids: locIds, limit: 500, cursor,
      query: { filter: { state_filter: { states: ["COMPLETED"] }, date_time_filter: { closed_at: { start_at: new Date(prevStart).toISOString(), end_at: new Date(now).toISOString() } } }, sort: { sort_field: "CLOSED_AT", sort_order: "ASC" } },
    });
    for (const o of [...(pages ? [] : openPaid), ...(data.orders || [])]) {
      const t = o.saleAt || Date.parse(o.closed_at || o.created_at);
      // Same sale definition as Back Office: gift cards out, catering kept but labeled.
      const x = orderParts(o);
      if (!x.food) continue;
      const net = Math.round(x.net * (o.keep == null ? 1 : o.keep));
      const ch = x.catering ? "catering" : CHANNEL[(o.source && o.source.name) || ""] || "register";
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
      for (const li of x.lines) {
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
  const today = dayOf(new Date().toISOString());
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
  const brands = await inspo();
  const research = await researchWeek(sq, brands).catch((e) => { logger.warn("Research failed", { err: e.message }); return null; });
  const prompt =
    "You are the ad agency for {{brand.name}} (@{{brand.instagram}}), a Tampa biscuit sandwich spot with a counter inside Pasta Packs (4334 S Manhattan Ave), pop-ups around Tampa Bay, catering for any size event, online ordering at {{brand.site}}, a customer app and BBL Rewards. " +
    "Using ONLY the facts below, plan this week's marketing. Never invent prices, discounts, deals, dates, times, places or menu items. Today is " + today + ". " +
    "Reply with JSON only, no other text, in this shape:\n" +
    '{"plan":["3 to 5 short bullets: what the numbers say and this week\'s focus"],' +
    '"shots":["5 to 8 photos/videos for the team to capture this week, each specific: what, how, when (e.g. 10-sec slow-mo honey drizzle on Hot Honey Chicken, Saturday pop-up, natural light)"],' +
    '"reels":[{"hook":"first 2 seconds on screen","shots":"3-5 quick shots in order","caption":"short caption"}],' +
    '"stories":["one Instagram story idea per day Mon-Sun, e.g. Mon: poll \'sweet or savory?\'"],' +
    '"seasonal":["holidays, game days or local events in the next 6 weeks worth planning for, and the idea for each"],' +
    '"posts":[{"item":"exact menu item name to photograph, or empty","day":"Mon|Tue|Wed|Thu|Fri|Sat|Sun","time":"HH:MM 24h","caption":"Instagram caption with a few emojis, ending with a blank line and #{{brand.tagline}} #buttermilkbiscuitlab #tampa #tampafood #tampaeats #biscuits","why":"one short sentence"}],' +
    '"special":{"title":"max 40 characters, may include one emoji","body":"max 120 characters","day":"Mon..Sun","why":"one short sentence"},' +
    '"google":{"item":"exact menu item name or empty","text":"a Google Business post, 2-3 sentences, plain, mentions ordering online","why":"one short sentence"},' +
    '"newsletter":{"subject":"max 60 characters","body":"a short friendly email, 3 short paragraphs separated by blank lines, no prices or deals","why":"one short sentence"},' +
    '"winback":{"message":"one or two sentences to Rewards members who haven\'t visited in a while, saying a credit is waiting (do not state the amount)","why":"one short sentence"}}\n' +
    `BBL wants to market like the biscuit brands it looks up to: ${brands.join(", ")}. Match that energy: confident, playful, craveable food-first content with a strong personality. Borrow their ideas, never their names or slogans. ` +
    (research && research.inspiration.length ? "What those brands are doing lately: " + research.inspiration.join(" | ") + ". " : "") +
    "Make exactly 3 posts on different days, timed before busy hours, each with a different angle (a best seller, something slow selling more, rewards/app/catering). 2 reels. The special is an app-only shout-out with no discount.\n\nFacts:\n" + facts;
  const out = parseJson(await ai.generate([{ text: prompt }], { temperature: 0.8, maxTokens: 5000 }));
  const nextDay = (name, hhmm) => {
    const want = Math.max(0, DAYS.indexOf(String(name || "").slice(0, 3)));
    for (let i = 1; i <= 7; i++) { const k = addDays(today, i); if (local(startOfDay(k).getTime() + 12 * 3600000).dow === want) return at(k, /^\d{1,2}:\d{2}$/.test(hhmm || "") ? hhmm : "11:30"); }
    return at(addDays(today, 1), "11:30");
  };
  const batch = db().batch();
  const weekOf = today, now = Date.now(), by = (who && who.name) || "Marketing AI";
  const add = (doc) => { batch.set(db().collection("mktQueue").doc(), { status: "pending", weekOf, createdAt: now, by, ...doc }); n++; };
  const photoOf = (name) => { const it = name ? items.find((i) => i.name.toLowerCase() === String(name).toLowerCase()) : null; return { item: it ? it.name : clean(name, 80), imgUrl: it && it.image ? it.image : "" }; };
  let n = 0;
  for (const p of (out.posts || []).slice(0, 3)) add({ kind: "ig", caption: clean(p.caption, 2200), ...photoOf(p.item), postAt: nextDay(p.day, p.time), why: clean(p.why, 200) });
  if (out.special && out.special.title) add({ kind: "special", title: clean(out.special.title, 60), body: clean(out.special.body, 280), startMs: nextDay(out.special.day, "10:30"), why: clean(out.special.why, 200) });
  if (out.google && out.google.text) add({ kind: "gbp", text: clean(out.google.text, 1400), ...photoOf(out.google.item), why: clean(out.google.why, 200) });
  if (out.newsletter && out.newsletter.subject && m.total) add({ kind: "newsletter", subject: clean(out.newsletter.subject, 90), body: clean(out.newsletter.body, 3000), why: clean(out.newsletter.why, 200) });
  if (out.winback && out.winback.message && m.slipping) add({ kind: "winback", message: clean(out.winback.message, 300), count: m.slipping, amount: 3, days: 21, why: clean(out.winback.why, 200) || `${m.slipping} members haven't ordered in 30-90 days.` });
  // Boost: the best recent post, if it did clearly better than the rest.
  const posts = (ins.ig && ins.ig.posts) || [];
  if (posts.length >= 3) {
    const sorted = [...posts].sort((a, b) => b.score - a.score), avg = posts.reduce((a, p) => a + p.score, 0) / posts.length;
    const top = sorted[0];
    if (top.score >= avg * 1.4 && Date.now() - top.t < 21 * 86400000) add({ kind: "boost", link: top.link, img: top.img, cap: top.cap, budget: 15, days: 3, why: `This post got ${Math.round(top.score / Math.max(avg, 1) * 10) / 10}x your usual engagement. A small boost puts it in front of people near you.` });
  }
  if (research) for (const r of research.outreach) add({ kind: "outreach", ...r });
  batch.set(db().collection("marketing").doc("plan"), {
    weekOf, atMs: now,
    plan: (out.plan || []).slice(0, 5).map((x) => clean(x, 240)),
    shots: (out.shots || []).slice(0, 8).map((x) => clean(x, 240)),
    reels: (out.reels || []).slice(0, 3).map((r) => ({ hook: clean(r.hook, 160), shots: clean(r.shots, 400), caption: clean(r.caption, 400) })),
    stories: (out.stories || []).slice(0, 7).map((x) => clean(x, 200)),
    seasonal: (out.seasonal || []).slice(0, 6).map((x) => clean(x, 240)),
    competitors: research ? research.competitors : [],
    inspiration: research ? research.inspiration : [],
  });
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

// Local research with Google Search: what competitors are pushing, plus people worth pitching
// (Tampa food creators, local press, and businesses that order catering). Nothing is sent: the
// owner gets drafted messages to send himself.
async function researchWeek(sq, brands) {
  const ai = require("./ai");
  const seen = new Set((await db().collection("mktQueue").where("kind", "==", "outreach").get()).docs.map((d) => String(d.data().name || "").toLowerCase()));
  const prompt =
    "Research for {{brand.name}}, a Tampa (South Tampa, 4334 S Manhattan Ave inside Pasta Packs) biscuit sandwich spot that also does pop-ups and catering for any size event with 24 hours notice. Use Google Search. " +
    "Reply with JSON only:\n" +
    '{"inspiration":["4 to 6 bullets: what these biscuit brands are doing lately in their Instagram content and marketing (content style, launches, collabs, merch, events, promos) and exactly how BBL could adapt each idea. Name the brand. Brands: ' + brands.join(", ") + '"],' +
    '"competitors":["3 to 5 bullets: what other Tampa breakfast, brunch and biscuit spots are promoting right now and one idea BBL could borrow or counter. Name the spot."],' +
    '"outreach":[{"type":"influencer|press|catering","name":"real person, outlet or business name","handle":"@instagram handle if any","url":"their website or profile URL that you found","why":"one sentence on why they fit","pitch":"a short, friendly first message from Joe at BBL, 3-4 sentences, no prices or discounts"}]}\n' +
    "Give 2 Tampa food Instagram creators, 1 local press outlet or food writer, and 3 Tampa businesses likely to order breakfast catering (offices near South Tampa, schools, event venues, real estate offices). Only include names you actually found. " +
    (seen.size ? "Skip these, already contacted: " + [...seen].slice(0, 60).join(", ") + ". " : "") +
    `Our best sellers: ${(sq.top || []).slice(0, 4).map((i) => i.name).join(", ")}.`;
  const out = parseJson(await ai.generate([{ text: prompt }], { temperature: 0.5, maxTokens: 4000, search: true }));
  const url = (u) => (/^https:\/\/[^\s"<>]+$/.test(String(u || "")) ? String(u).slice(0, 300) : "");
  return {
    competitors: (out.competitors || []).slice(0, 5).map((x) => clean(x, 300)),
    inspiration: (out.inspiration || []).slice(0, 6).map((x) => clean(x, 300)),
    outreach: (out.outreach || []).filter((o) => o && o.name && o.pitch && !seen.has(String(o.name).toLowerCase())).slice(0, 6).map((o) => ({
      type: ["influencer", "press", "catering"].includes(o.type) ? o.type : "catering", name: clean(o.name, 100), handle: clean(o.handle, 60).replace(/[^@\w.]/g, ""), url: url(o.url), why: clean(o.why, 240), pitch: clean(o.pitch, 1200),
    })),
  };
}

// ---------- Google reviews ----------
const REVIEW_URL = "{{brand.reviewUrl}}"; // opens the "write a review" box on Google
async function reviewGo(from) {
  const k = String(from || "other").replace(/[^a-z]/g, "").slice(0, 20) || "other";
  const { FieldValue } = require("firebase-admin/firestore");
  await db().collection("marketing").doc("reviewClicks").set({ [k]: FieldValue.increment(1), total: FieldValue.increment(1) }, { merge: true }).catch(() => {});
  return REVIEW_URL;
}
const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
// Daily: new Google reviews without a reply get a drafted reply for the owner to approve.
async function reviewsSync() {
  const gbp = require("./gbp");
  const conf = (await db().collection("private").doc("google").get()).data();
  if (!conf || !conf.refresh || !conf.location) return { skipped: true };
  const { at } = await gbp.access();
  const d = await gbp.gapi(at, "GET", `https://mybusiness.googleapis.com/v4/${conf.account}/${conf.location}/reviews?pageSize=50`);
  await db().collection("marketing").doc("reviews").set({ avg: d.averageRating || 0, total: d.totalReviewCount || 0, atMs: Date.now() }, { merge: true });
  const ai = require("./ai");
  let n = 0;
  for (const r of (d.reviews || []).filter((r) => !r.reviewReply).slice(0, 10)) {
    const ref = db().collection("mktQueue").doc("rev_" + String(r.reviewId || r.name).replace(/[^A-Za-z0-9_-]/g, "").slice(-60));
    if ((await ref.get()).exists) continue;
    const stars = STARS[r.starRating] || 0, who = (r.reviewer && r.reviewer.displayName) || "there";
    const reply = await ai.generate([{ text: `Write a short reply from Joe at {{brand.name}} (a Tampa biscuit spot) to this ${stars}-star Google review by ${who}. Warm, genuine, 1-3 sentences, use their first name, no hashtags, no emojis overload (one at most). If it's negative, thank them, own it without excuses, and invite them to email {{brand.email}} so we can make it right. Never offer refunds, discounts or freebies. Reply with the text only.\n\nReview: ${clean(r.comment, 2000) || "(no text, just stars)"}` }], { temperature: 0.7, maxTokens: 300 }).catch(() => "");
    if (!reply) continue;
    await ref.set({ kind: "review", status: "pending", createdAt: Date.now(), by: "Marketing AI", reviewName: r.name, reviewer: clean(who, 80), stars, comment: clean(r.comment, 2000), reply: clean(reply.replace(/^["']|["']$/g, ""), 1500), why: stars <= 3 ? "Unhappy customer: a fast, kind reply matters." : "Replying to reviews helps you show up higher on Google." });
    n++;
  }
  if (n) await require("./push").notify("marketing", "⭐ New Google review" + (n > 1 ? "s" : ""), `${n} review repl${n === 1 ? "y is" : "ies are"} ready for your OK.`, "/app.html?go=marketing");
  return { drafted: n };
}

// ---------- monthly report card ----------
async function monthlyReport(send) {
  const ins = await insights(true);
  const since = Date.now() - 31 * 86400000;
  const [q, rev, clicks] = await Promise.all([db().collection("mktQueue").where("createdAt", ">=", since).get(), db().collection("marketing").doc("reviews").get(), db().collection("marketing").doc("reviewClicks").get()]);
  const counts = {};
  for (const d of q.docs) { const x = d.data(); const k = x.kind + ":" + x.status; counts[k] = (counts[k] || 0) + 1; }
  const sq = ins.square, m = ins.members, ig = ins.ig || {};
  const facts = [
    `Sales last 4 weeks: $${Math.round(sq.sales / 100)} from ${sq.orders} orders (4 weeks before: $${Math.round(sq.prevSales / 100)}, ${sq.prevOrders} orders).`,
    `Best sellers: ${sq.top.slice(0, 5).map((i) => `${i.name} ${i.qty}`).join(", ")}.`,
    `Channels: ${Object.entries(sq.channels).map(([k, v]) => `${k} ${v}`).join(", ")}.`,
    `Rewards: ${m.total} members, ${m.newInPeriod} new, ${m.active} active, ${m.slipping} slipping.`,
    `Instagram: ${(ig.posts || []).length} recent posts, best: ${(ig.posts || []).slice().sort((a, b) => b.score - a.score).slice(0, 1).map((p) => `"${p.cap.slice(0, 60)}" ${p.likes} likes`).join("") || "n/a"}.`,
    `Google: ${rev.exists ? `${rev.data().total} reviews, ${rev.data().avg} average` : "not connected"}; review link taps: ${clicks.exists ? clicks.data().total || 0 : 0}.`,
    `Marketing actions this month: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}.`,
  ].join("\n");
  const ai = require("./ai");
  const out = parseJson(await ai.generate([{ text: "You are the ad agency for {{brand.name}}, a Tampa biscuit spot. Write the monthly report card from ONLY these facts. Reply with JSON only: {\"grade\":\"A-F\",\"wins\":[\"2-4 bullets\"],\"misses\":[\"1-3 bullets\"],\"next\":[\"3-5 bullets: focus for next month\"]}\n\n" + facts }], { temperature: 0.5, maxTokens: 1500 }));
  const month = dayOf(new Date().toISOString()).slice(0, 7);
  const rep = { month, atMs: Date.now(), facts: facts.split("\n"), grade: clean(out.grade, 3), wins: (out.wins || []).map((x) => clean(x, 240)), misses: (out.misses || []).map((x) => clean(x, 240)), next: (out.next || []).map((x) => clean(x, 240)) };
  await db().collection("marketing").doc("report").set(rep);
  if (send) {
    const mail = require("./mail"), report = require("./report");
    const st = await report.getSettings().catch(() => null);
    const li = (a) => `<ul>${a.map((x) => `<li>${mail.esc(x)}</li>`).join("")}</ul>`;
    if (st && st.emails && st.emails.length) await mail.send(st.emails.map((email) => ({ email })), `BBL marketing report card · ${rep.grade}`,
      mail.layout("marketing report card", `<p><b>Grade: ${mail.esc(rep.grade)}</b></p><p><b>Wins</b></p>${li(rep.wins)}<p><b>Misses</b></p>${li(rep.misses)}<p><b>Next month</b></p>${li(rep.next)}<p><b>The numbers</b></p>${li(rep.facts)}`), "internal").catch((e) => logger.warn("Report email failed", { err: e.message }));
    await require("./push").notify("marketing", "📊 Marketing report card: " + rep.grade, "Last month's results and next month's plan are in the team app.", "/app.html?go=marketing");
  }
  return rep;
}

// Win-back: a short-lived credit for members who haven't ordered in 30-90 days, plus a note
// in their BBL app (and an email when customer emails are on).
async function winback(x, amount, days, message, who) {
  const loyalty = require("./loyalty");
  const D = 86400000, now = Date.now();
  const s = await db().collection("loyalty").get();
  const list = s.docs.filter((d) => { const l = d.data().lastVisit?.toMillis?.() || 0; return l && now - l > 30 * D && now - l <= 90 * D; });
  let credited = 0, pushed = 0, emailed = 0;
  for (const d of list) {
    try { await loyalty.adminAddCredit(d.id, amount, "We miss you", who.name || "Marketing", days); credited++; } catch (e) { continue; }
    const m = d.data();
    const t = await db().collection("custPush").where("phone", "==", d.id).get();
    if (!t.empty) {
      const res = await require("firebase-admin/messaging").getMessaging().sendEachForMulticast({ tokens: t.docs.map((z) => z.data().token), notification: { title: `We miss you${m.name ? ", " + m.name.split(" ")[0] : ""}! 🧈`, body: `${message} $${amount} credit is in your BBL Rewards for ${days} days.`.slice(0, 200) }, webpush: { fcmOptions: { link: "https://{{brand.site}}/bbl.html" } } }).catch(() => null);
      if (res) pushed += res.successCount;
    }
    if (m.email) {
      const mail = require("./mail");
      await mail.send({ email: m.email, name: m.name }, "We saved you a biscuit 🧈", mail.layout("we miss you", `<p>${mail.esc(message)}</p><p>We added a <b>$${amount} credit</b> to your BBL Rewards. It's good for ${days} days on your next order.</p>${mail.button(mail.SITE + "/order.html", "Order now")}`)).then(() => { emailed++; }).catch(() => {});
    }
  }
  return { credited, pushed, emailed };
}

// ---------- approvals ----------
async function queue() {
  const [s, plan, rep, rev, clicks] = await Promise.all([db().collection("mktQueue").orderBy("createdAt", "desc").limit(60).get(), ...["plan", "report", "reviews", "reviewClicks"].map((k) => db().collection("marketing").doc(k).get())]);
  const all = s.docs.map((d) => ({ id: d.id, ...d.data() }));
  return { inspo: await inspo(), plan: plan.exists ? plan.data() : null, report: rep.exists ? rep.data() : null, reviews: rev.exists ? rev.data() : null, reviewClicks: clicks.exists ? clicks.data().total || 0 : 0, pending: all.filter((x) => x.status === "pending").sort((a, b) => (a.postAt || a.startMs || 0) - (b.postAt || b.startMs || 0)), done: all.filter((x) => x.status !== "pending").slice(0, 15) };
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
    const videoId = b.videoId ? clean(b.videoId, 40) : "";
    const image = videoId ? "" : b.image ? String(b.image) : x.imgUrl ? await jpegFrom(x.imgUrl) : "";
    if (!image && !videoId) throw new MktError("Add a photo or video for this post first.");
    const r = await require("./insta").save(videoId ? { caption, videoId, postAt } : { caption, image, postAt }, who);
    await ref.update({ status: "approved", caption, postAt, igPostId: r.id, decidedBy: who.name || "", decidedAt: Date.now() });
  } else if (x.kind === "special") {
    const startMs = Math.max(Number(b.startMs) || x.startMs || 0, Date.now());
    const r = await require("./appspecials").save({ title: clean(b.title ?? x.title, 60), body: clean(b.body ?? x.body, 280), link: "order", startMs, endMs: startMs + 2 * 86400000, notify: b.notify !== false }, who);
    await ref.update({ status: "approved", title: clean(b.title ?? x.title, 60), body: clean(b.body ?? x.body, 280), startMs, specialId: r.id, decidedBy: who.name || "", decidedAt: Date.now() });
  } else if (x.kind === "gbp") {
    const gbp = require("./gbp");
    const conf = (await db().collection("private").doc("google").get()).data();
    if (!conf || !conf.refresh || !conf.location) throw new MktError("Connect Google first (Website → Google).");
    const text = clean(b.text ?? x.text, 1400);
    const { at } = await gbp.access();
    const p = await gbp.gapi(at, "POST", `https://mybusiness.googleapis.com/v4/${conf.account}/${conf.location}/localPosts`, { languageCode: "en-US", topicType: "STANDARD", summary: text, ...(x.imgUrl ? { media: [{ mediaFormat: "PHOTO", sourceUrl: x.imgUrl }] } : {}), callToAction: { actionType: "ORDER", url: "https://{{brand.site}}/order.html?src=google" } }).catch((e) => { throw new MktError(e.message); });
    await ref.update({ status: "approved", text, gbpPost: p.name || "", decidedBy: who.name || "", decidedAt: Date.now() });
  } else if (x.kind === "newsletter") {
    const subject = clean(b.subject ?? x.subject, 90), body = clean(b.body ?? x.body, 3000);
    let r;
    try { r = await require("./loyalty").adminBroadcast(subject, body); } catch (e) { throw new MktError(/switch|turned on/i.test(e.message) ? "Customer emails are switched off. Turn them on in Rewards → Email settings, then approve again." : e.message); }
    await ref.update({ status: "approved", subject, body, sent: r.sent || 0, decidedBy: who.name || "", decidedAt: Date.now() });
  } else if (x.kind === "winback") {
    const amount = Math.round(Number(b.amount ?? x.amount) * 100) / 100, days = Math.round(Number(b.days ?? x.days)) || 21;
    if (!(amount >= 1 && amount <= 20)) throw new MktError("Pick a credit from $1 to $20.");
    const message = clean(b.message ?? x.message, 300);
    await ref.update({ status: "approved", amount, days, message, decidedBy: who.name || "", decidedAt: Date.now() });
    const r = await winback(x, amount, days, message, who);
    await ref.update(r);
  } else if (x.kind === "review") {
    const reply = clean(b.reply ?? x.reply, 1500);
    if (!reply) throw new MktError("Write a reply first.");
    const { at } = await require("./gbp").access();
    await require("./gbp").gapi(at, "PUT", `https://mybusiness.googleapis.com/v4/${x.reviewName}/reply`, { comment: reply }).catch((e) => { throw new MktError(e.message); });
    await ref.update({ status: "approved", reply, decidedBy: who.name || "", decidedAt: Date.now() });
  } else if (x.kind === "boost" || x.kind === "outreach") {
    // Done by hand (Instagram's Boost button / Joe's own messages): approving marks it done.
    await ref.update({ status: "approved", decidedBy: who.name || "", decidedAt: Date.now() });
  } else throw new MktError("Unknown draft.");
  return queue();
}

module.exports = { setInspo, insights, draftWeek, weekly, queue, decide, reviewGo, reviewsSync, monthlyReport, MktError };
