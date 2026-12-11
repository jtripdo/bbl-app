// AI Team (owner-only). The thinking is done by a daily Claude run, not by paid AI here:
//  1. Every morning this file emails a data summary (numbers only, no customer contact details) to the owners.
//  2. The Claude run reads it, does the team's work, and emails finished cards to TEAM_ADDR.
//  3. Brevo hands that email to quoteInbound → inbound() below files the cards for approval.
// Owners approve / reject / ask for changes on each card in the app.
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const mail = require("./mail");

const db = () => getFirestore();
const TEAM_ADDR = "ai-team@reply.{{brand.domain}}";
const SENDERS = ["{{brand.teamEmail}}"]; // the owners' Workspace mailbox the daily run sends from
// Owner emails go to Joe only (Noel gets the weekly recap from Joe instead).
const OWNERS_TO = [{ email: "{{brand.teamEmail}}" }].filter((x) => x.email);
const TZ = "{{brand.timezone}}";
const day = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: TZ });
const clip = (s, n) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n);
const money = (c) => Math.round(Number(c) || 0) / 100;
const STATUSES = ["waiting", "changes", "approved", "final", "live", "done", "rejected"];
const KINDS = ["app", "code", "public", "info"];

async function safe(p, fallback) { try { return await p; } catch (e) { return { error: String(e.message || e).slice(0, 200), ...(fallback || {}) }; } }

// ---------- 1. Data summary ----------
async function digestData() {
  const now = Date.now(), today = day(now), wk = day(now - 7 * 864e5), wk2 = day(now - 14 * 864e5), d30 = now - 30 * 864e5;
  const bo = require("./backoffice");
  const sum = (s) => s && s.days ? { sales: money(s.days.reduce((a, d) => a + d.sales, 0)), orders: s.days.reduce((a, d) => a + d.orders, 0), byDay: s.days.map((d) => ({ day: d.day || d.date, sales: money(d.sales), orders: d.orders })) } : s;
  const [thisWeek, lastWeek, lab, mkt] = await Promise.all([
    safe(bo.sales(wk, day(now - 864e5))), safe(bo.sales(wk2, day(now - 8 * 864e5))),
    safe(require("./labor").labor(wk, day(now - 864e5))), safe(require("./marketing").insights(false)),
  ]);
  const col = (n) => db().collection(n);
  const [quotes, inquiries, events, feedback, invoices, recipes, e86, members, gifts, inbox, cards, asks] = await Promise.all([
    safe(col("quotes").where("atMs", ">", d30).get()), safe(col("inquiries").where("atMs", ">", d30).get()),
    safe(col("events").where("date", ">=", today).get()), safe(col("feedback").get()),
    safe(col("boInvoices").where("date", ">=", day(d30)).get()), safe(col("boRecipes").get()),
    safe(col("eighty6").get()), safe(col("loyalty").count().get()), safe(col("giftcards").count().get()),
    safe(col("inbox").where("at", ">", d30).get()), safe(col("aiCards").where("atMs", ">", now - 90 * 864e5).get()),
    safe(col("aiAsks").where("answered", "==", false).get()),
  ]);
  const docs = (s) => (s && s.docs ? s.docs.map((d) => ({ id: d.id, ...d.data() })) : []);
  const q = docs(quotes).filter((x) => !x.archived);
  // Prep flow, for the Executive Chef and Purchasing: on hand, pars, last 7 days of changes, and the forecast's pars.
  const [stItems, stMoves, stSw, stSug] = await Promise.all([
    safe(col("stockItems").get()), safe(col("stockMoves").where("atMs", ">", now - 7 * 864e5).get()),
    safe(require("./stock").switches()), safe(require("./stock").suggest()),
  ]);
  const mv = docs(stMoves);
  const prepStock = {
    switches: stSw && !stSw.error ? { sales: stSw.sales, tossed: stSw.tossed, ingredients: stSw.ingredients } : null,
    items: docs(stItems).filter((i) => i.active !== false).map((i) => {
      const m = mv.filter((x) => x.itemId === i.id), tot = (k) => Math.round(m.filter((x) => x.kind === k).reduce((a, x) => a + (Number(x.qty) || 0), 0) * 100) / 100;
      return { id: i.id, name: i.name, unit: i.unit, par: i.par, prepDays: i.prepDays, parFrom: i.parFrom || "", recipeLinked: !!i.recipeId, onHand: i.onHand ?? null, lastCounted: i.countedAt ? day(i.countedAt) : null,
        last7: { made: tot("made"), sold: tot("sold"), tossed: tot("tossed"), countFixes: m.filter((x) => x.kind === "count" && x.qty).map((x) => ({ day: x.date, change: x.qty, by: x.by })) },
        forecastPar: stSug && !stSug.error ? stSug[i.id] || null : null };
    }),
  };
  const fb = docs(feedback).map((f) => ({ ...f, ms: f.atMs || (f.at && f.at.toMillis ? f.at.toMillis() : 0) })).filter((f) => f.ms > d30);
  return {
    generated: new Date(now).toISOString(), weekOf: wk,
    sales: { thisWeek: sum(thisWeek), lastWeek: sum(lastWeek), topItems: thisWeek && thisWeek.items ? thisWeek.items.slice(0, 15).map((i) => ({ name: i.size ? `${i.name} · ${i.size}` : i.name, qty: i.qty, sales: money(i.sales) })) : [] },
    labor: lab && !lab.error ? { cost: money(lab.cents), hours: lab.hours, pctOfSales: thisWeek && thisWeek.days ? Math.round((lab.cents / Math.max(1, thisWeek.days.reduce((a, d) => a + d.sales, 0))) * 1000) / 10 : null } : lab,
    marketing: mkt && !mkt.error ? { last28days: mkt.square, rewardsMembers: mkt.members, instagram: mkt.ig && mkt.ig.posts ? { followers: mkt.ig.followers, posts: mkt.ig.posts.slice(0, 10).map((p) => ({ date: p.date, likes: p.likes, comments: p.comments, reach: p.reach, saves: p.saves, caption: clip(p.caption, 90) })) } : mkt.ig } : mkt,
    catering: {
      quotes30d: q.map((x) => ({ id: x.id, status: x.status || "sent", viewed: !!x.viewedAt, approved: !!x.approvedAt, total: money(x.total), people: x.people, date: x.date, method: x.method, followups: (x.followups || []).length, replied: !!x.replyAt, company: x.company ? "yes" : "no" })),
      inquiries30d: docs(inquiries).map((x) => ({ date: x.date, guests: x.guests, type: clip(x.eventType || x.type, 40), status: x.status, area: clip(x.location || x.city, 40) })),
    },
    upcomingEvents: docs(events).filter((e) => e.active !== false).map((e) => ({ date: e.date, time: e.time, title: clip(e.title, 60), location: clip(e.location, 60), popup: !!e.popup })).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 30),
    reviews30d: fb.map((f) => ({ rating: f.rating, comment: clip(f.text || f.comment || f.message, 300), date: day(f.ms) })),
    purchasing30d: Object.values(docs(invoices).reduce((a, i) => { const v = clip(i.vendor, 40) || "Unknown"; a[v] = a[v] || { vendor: v, invoices: 0, total: 0 }; a[v].invoices++; a[v].total += Number(i.total) || 0; return a; }, {})).map((v) => ({ ...v, total: Math.round(v.total * 100) / 100 })),
    recipes: docs(recipes).filter((r) => r.active !== false).map((r) => ({ name: r.name, type: r.type, price: r.price || null, portions: r.portions, ingredients: (r.ingredients || []).length, waste: r.waste })),
    prepStock,
    eighty6Now: docs(e86).filter((e) => !e.until || e.until > now).map((e) => clip(e.name || e.item || e.id, 50)),
    counts: { rewardsMembers: members && members.data ? members.data().count : null, giftCardsIssued: gifts && gifts.data ? gifts.data().count : null, inboxEmails30d: docs(inbox).length },
    teamHistory: docs(cards).map((c) => ({ id: c.id, role: c.role, title: c.title, what: c.what, status: c.status, note: c.note || "", decidedBy: c.decidedBy || "", expected: c.expected || null, kind: c.kind, changes: c.changes || [], finalOk: !!c.finalOk, preview: c.preview || "", decidedAt: c.decidedAt ? day(c.decidedAt) : "", doneAt: c.doneAt || c.updatedAt ? day(c.doneAt || c.updatedAt) : "", result: c.result || null, prUrl: c.prUrl || "" })),
    questionsFromOwners: docs(asks).map((a) => ({ id: a.id, by: a.by, q: a.q, at: day(a.atMs) })),
  };
}

async function sendDigest() {
  const data = await digestData();
  const s = data.sales.thisWeek || {}, p = data.sales.lastWeek || {};
  const json = JSON.stringify(data);
  const html = mail.layout("AI Team data", `<p>Today's numbers for the BBL AI Team. The team reads this, does its work, and new cards land in the team app (AI Team) for you to approve.</p>
    <p><b>Sales last 7 days:</b> $${s.sales ?? "?"} on ${s.orders ?? "?"} orders (week before: $${p.sales ?? "?"})<br>
    <b>Catering quotes (30 days):</b> ${data.catering.quotes30d.length} · paid ${data.catering.quotes30d.filter((x) => x.status === "paid").length}<br>
    <b>Owner questions waiting:</b> ${data.questionsFromOwners.length}</p>
    <p style="font-size:11px;color:#999">Data for the AI Team (don't edit below this line)</p>
    <pre style="font-size:9px;color:#999;white-space:pre-wrap;word-break:break-all">BBL-DATA-BEGIN${Buffer.from(json).toString("base64")}BBL-DATA-END</pre>`);
  for (const to of OWNERS_TO) await mail.send(to, `BBL AI Team data · ${day(Date.now())}`, html, "internal").catch(() => {});
  await db().collection("settings").doc("aiTeam").set({ lastDigest: Date.now() }, { merge: true });
  return { ok: true, bytes: json.length };
}

// ---------- 2. Cards arrive by email from the daily run ----------
function sanitizeCard(c, runId) {
  const ev = Array.isArray(c.evidence) ? c.evidence.slice(0, 8).map((e) => ({ text: clip(e.text, 300), link: /^https?:\/\//.test(e.link || "") ? String(e.link).slice(0, 400) : "" })) : [];
  const ch = Array.isArray(c.changes) ? c.changes.slice(0, 10).map((x) => ({ kind: KINDS.includes(x.kind) ? x.kind : "info", summary: clip(x.summary, 300), before: clip(x.before, 300), after: clip(x.after, 600) })) : [];
  return {
    role: clip(c.role, 40), title: clip(c.title, 140), what: clip(c.what, 600), why: clip(c.why, 1200), evidence: ev,
    expected: { metric: clip(c.expected && c.expected.metric, 100), change: clip(c.expected && c.expected.change, 100), by: clip(c.expected && c.expected.by, 40) },
    cost: clip(c.cost, 120), effort: clip(c.effort, 120), risk: clip(c.risk, 300), changes: ch,
    kind: ch.some((x) => x.kind === "public") ? "public" : ch.some((x) => x.kind === "code") ? "code" : ch.some((x) => x.kind === "app") ? "app" : "info",
    checkedBy: clip(c.checkedBy || "Agent Manager", 60), managerNote: clip(c.managerNote, 400), priority: Math.max(1, Math.min(5, Number(c.priority) || 3)), runId,
  };
}

function fromAllowed(it) {
  const from = String((it.From && it.From.Address) || "").toLowerCase();
  if (!SENDERS.includes(from)) return false;
  // Brevo passes the receiving server's check results; when present, insist the mail was really signed by our domain.
  const h = it.Headers || {}, key = Object.keys(h).find((k) => k.toLowerCase() === "authentication-results");
  const ar = key ? String(Array.isArray(h[key]) ? h[key].join(" ") : h[key]).toLowerCase() : "";
  return !ar || /dkim=pass[^;]*{{brand.site}}|dmarc=pass/.test(ar);
}

async function inbound(it, text) {
  if (!fromAllowed(it)) return 0;
  const m = String(it.RawTextBody || text || "").match(/BBL-CARDS-BEGIN([\s\S]*?)BBL-CARDS-END/);
  if (!m) return 0;
  let data;
  try { data = JSON.parse(Buffer.from(m[1].replace(/\s+/g, ""), "base64").toString("utf8")); } catch (e) { try { data = JSON.parse(m[1]); } catch (x) { return 0; } }
  const runId = clip(data.runId || new Date().toISOString().slice(0, 10), 40);
  let n = 0;
  for (const c of (data.cards || []).slice(0, 40)) {
    if (!c || !c.title) continue;
    const card = sanitizeCard(c, runId);
    const ref = c.replaces ? db().collection("aiCards").doc(String(c.replaces).slice(0, 40)) : null;
    if (ref && (await ref.get()).exists) await ref.update({ ...card, status: "waiting", revisedAt: Date.now() });
    else await db().collection("aiCards").add({ ...card, status: "waiting", atMs: Date.now() });
    n++;
  }
  for (const a of (data.answers || []).slice(0, 20)) {
    const ref = db().collection("aiAsks").doc(String(a.id || "").slice(0, 40));
    if (a.id && (await ref.get()).exists) await ref.update({ answer: clip(a.text, 3000), answeredBy: clip(a.role || "Agent Manager", 40), answered: true, answeredAt: Date.now() });
  }
  for (const r of (data.results || []).slice(0, 40)) {
    const ref = db().collection("aiCards").doc(String(r.id || "").slice(0, 40));
    if (r.id && (await ref.get()).exists) await ref.update({ result: { status: ["worked", "early", "didnt"].includes(r.status) ? r.status : "early", note: clip(r.note, 600), at: Date.now() } });
  }
  for (const u of (data.updates || []).slice(0, 40)) {
    const ref = db().collection("aiCards").doc(String(u.id || "").slice(0, 40));
    const cur = u.id ? await ref.get() : null;
    if (!cur || !cur.exists || !["approved", "final", "live"].includes(cur.data().status)) continue; // only approved work can move forward
    const st = ["final", "live", "done"].includes(u.status) ? u.status : cur.data().status;
    await ref.update({ status: st, techNote: clip(u.note, 800), ...(/^https:\/\/github\.com\//.test(u.prUrl || "") ? { prUrl: String(u.prUrl).slice(0, 200) } : {}), ...(u.preview ? { preview: clip(u.preview, 4000) } : {}), updatedAt: Date.now() });
  }
  if (data.summary) await db().collection("settings").doc("aiTeam").set({ lastRun: Date.now(), lastSummary: clip(data.summary, 3000) }, { merge: true });
  if (n) await require("./push").notify("team", `🤖 AI Team: ${n} new card${n > 1 ? "s" : ""}`, "Tap to review and approve.", "/app.html?go=aiteam").catch(() => {});
  return n;
}

// ---------- 3. Owner actions ----------
async function decide(b, who) {
  const ref = db().collection("aiCards").doc(String(b.id || "").slice(0, 40));
  const s = await ref.get();
  if (!s.exists) throw new Error("That card is gone.");
  const c = s.data(), note = clip(b.note, 600), by = (who && who.name) || "";
  if (b.decision === "approve") {
    const next = c.kind === "info" ? "done" : "approved";
    await ref.update({ status: next, decidedBy: by, decidedAt: Date.now(), note });
  } else if (b.decision === "reject") await ref.update({ status: "rejected", decidedBy: by, decidedAt: Date.now(), note });
  else if (b.decision === "changes") { if (!note) throw new Error("Say what to change."); await ref.update({ status: "changes", decidedBy: by, decidedAt: Date.now(), note }); }
  else if (b.decision === "done") await ref.update({ status: "done", doneBy: by, doneAt: Date.now() });
  else if (b.decision === "golive") { if (c.status !== "live" || !c.prUrl) throw new Error("Nothing is ready to go live."); await ref.update({ goLive: true, goLiveBy: by, goLiveAt: Date.now(), techNote: `${c.techNote ? c.techNote + " · " : ""}Going live within 30 minutes…` }); }
  else if (b.decision === "finalok") { if (c.status !== "final") throw new Error("Nothing is waiting for a final OK."); await ref.update({ status: "approved", finalOkBy: by, finalOkAt: Date.now(), finalOk: true }); }
  else throw new Error("Unknown choice.");
  // Approved / final-OK / changes-asked cards go to the AI Team's work queue right away
  // (an email the hourly worker picks up), instead of waiting for the next morning's run.
  if ((b.decision === "approve" && c.kind !== "info") || b.decision === "finalok" || b.decision === "changes") {
    await sendWork(ref.id).catch(() => {});
  }
  return { ok: true };
}
async function sendWork(id) {
  const s = await db().collection("aiCards").doc(id).get();
  if (!s.exists || !OWNERS_TO[0]) return;
  const card = { id, ...s.data() };
  const html = mail.layout("AI Team work", `<p>${mail.esc(card.title || "A card")} was just ${card.status === "changes" ? "sent back with changes" : "approved"}. The AI Team picks this up within the hour.</p>
    <pre style="font-size:9px;color:#999;white-space:pre-wrap;word-break:break-all">BBL-WORK-BEGIN${Buffer.from(JSON.stringify(card)).toString("base64")}BBL-WORK-END</pre>`);
  await mail.send(OWNERS_TO[0], `BBL AI Team work · ${id}`, html, "internal");
}
async function ask(b, who) {
  const q = String(b.q == null ? "" : b.q).replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 2000);
  if (!q) throw new Error("Type a question first.");
  await db().collection("aiAsks").add({ q, by: (who && who.name) || "", atMs: Date.now(), answered: false });
  return { ok: true };
}

// "Help me write this": turns an owner's rough idea into a clear request the AI Team can act on.
async function polish(b) {
  const q = clip(b.q, 2000);
  if (!q) throw new Error("Type your idea first.");
  const out = await require("./ai").generate([{ text: `You rewrite a busy restaurant owner's rough note into a clear request for his AI team (growth, marketing, PR, catering sales, social media, chef, finance and a tech crew that can change the website and team app).
Business: Buttermilk Biscuit Lab (BBL), scratch biscuit sandwiches in Tampa, FL: a weekend counter at Pasta Packs, pop-ups, catering by the dozen, wholesale. Brand: lead with real food photos, simple, never generic, one clear recommendation, no prices in emails.

Rules:
- Keep everything the owner asked for. Add nothing he didn't ask for; don't invent facts, numbers or deadlines.
- Fix spelling and grammar, and untangle run-on sentences.
- Plain words. No jargon.
- Format exactly:
Goal: (one sentence)
What I want:
- (one bullet per ask)
What good looks like:
- (how we'll know it's right, only from what he said or clearly implied)
Who should work on it: (the roles that fit)
- Under 180 words. Output only the rewritten request.

Owner's note:
"""${q}"""` }], { temperature: 0.3, maxTokens: 700 });
  return { text: String(out || "").replace(/\r/g, "").trim().slice(0, 2000) };
}

module.exports = { sendDigest, digestData, inbound, decide, ask, polish, fromAllowed, TEAM_ADDR, STATUSES };
