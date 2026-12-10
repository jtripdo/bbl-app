// End-of-day email to the owner(s): sales, labor, purchases, waste, 86s, rewards, tomorrow.
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const mail = require("./mail");
const { sales, BOError } = require("./backoffice");
const { labor } = require("./labor");

const TZ = "{{brand.timezone}}";
const db = () => getFirestore();
const todayKey = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const addDays = (k, n) => { const [y, m, d] = k.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const $ = (c) => "$" + Math.round((c || 0) / 100).toLocaleString("en-US");
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 + "%" : "—");
const dayName = (k) => new Date(k + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
const t12 = (hm) => { const [h, m] = String(hm || "").split(":").map(Number); return isNaN(h) ? "" : `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };

async function getSettings() {
  const s = await db().collection("settings").doc("report").get();
  const v = s.exists ? s.data() : {};
  // The business address goes to the app's Inbox, so reports go to the owner's own mailbox instead.
  const fix = (e) => (["{{brand.email}}", "info@{{brand.domain}}", "{{brand.emailSend}}"].includes(String(e).toLowerCase()) ? "{{brand.teamEmail}}" : e);
  return { emails: [...new Set((v.emails || ["{{brand.teamEmail}}"]).map(fix))], enabled: v.enabled !== false && !!s.exists, ready: !!process.env.BREVO_API_KEY };
}
async function setSettings(emails, enabled, by) {
  const list = (Array.isArray(emails) ? emails : String(emails || "").split(/[,\s]+/)).map((e) => String(e).trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)).slice(0, 5);
  if (!list.length) throw new BOError("Add at least one email address.");
  await db().collection("settings").doc("report").set({ emails: list, enabled: !!enabled, by, at: FieldValue.serverTimestamp() });
  return getSettings();
}

// Paid orders still open on the kitchen screen (never bumped). They stay OPEN in Square, which keeps them
// out of sales and the forecast. Flag only: a manager bumps them or closes them in Square.
async function notBumped(nowMs = Date.now()) {
  const s = await db().collection("kdsOrders").where("status", "==", "open").get();
  return s.docs.filter((d) => d.id !== "_webhookDebug").map((d) => d.data())
    .filter((t) => !(t.dueAt && Date.parse(t.dueAt) > nowMs)) // future catering and scheduled orders aren't late
    .filter((t) => { const c = Date.parse(t.createdAt || ""); return !c || nowMs - c > 30 * 60000; }) // give fresh orders a moment
    .filter((t) => { const c = Date.parse(t.dueAt || t.createdAt || ""); return c && nowMs - c < 48 * 3600000; }) // only the last 2 days
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .map((t) => ({ label: t.label || "", customer: t.customer || "", source: t.source || "", where: t.locationName || "", createdAt: t.createdAt || "" }));
}

// What got missed today: checklist lines and prep lines left unchecked, fridges/freezers with no temp
// logged today (or out of range at the last check), and anyone still clocked in.
async function missed(day) {
  const lists = [["opening", "Opening"], ["closing", "Closing"], ["cleaning", "Cleaning"], ["prep_" + day, "Prep sheet"]];
  const [items, checks, units, logs, open] = await Promise.all([
    db().collection("listItems").where("scope", "in", lists.map((l) => l[0])).get(),
    db().collection("checks").where("key", "in", lists.map((l) => l[0] + "|" + day)).get(),
    db().collection("tempUnits").get(),
    db().collection("tempLogs").where("day", "==", day).get(),
    db().collection("punches").where("out", "==", null).get(),
  ]);
  const done = new Set(checks.docs.map((d) => d.data().key + "#" + d.data().itemId));
  const its = items.docs.map((d) => ({ id: d.id, ...d.data() })).filter((i) => i.active !== false);
  const left = lists.map(([scope, name]) => {
    const all = its.filter((i) => i.scope === scope), l = all.filter((i) => !done.has(scope + "|" + day + "#" + i.id));
    return { name, total: all.length, left: l.length, items: l.slice(0, 4).map((i) => String(i.text || "").slice(0, 60)) };
  }).filter((x) => x.total && x.left);
  const last = {};
  logs.docs.map((d) => d.data()).forEach((l) => { if (!last[l.unitId] || l.at > last[l.unitId].at) last[l.unitId] = l; });
  const us = units.docs.map((d) => ({ id: d.id, ...d.data() })).filter((u) => u.active !== false);
  const noTemp = us.filter((u) => !last[u.id]).map((u) => u.name);
  const badTemp = us.filter((u) => last[u.id] && last[u.id].ok === false).map((u) => `${u.name} (${last[u.id].temp}°)`);
  const clockedIn = open.docs.map((d) => d.data()).filter((p) => !p.deleted).map((p) => String(p.name || "Someone").split(" ")[0]);
  return { left, noTemp, badTemp, clockedIn };
}

async function build(day) {
  const lastWeek = addDays(day, -7);
  const tomorrow = addDays(day, 1);
  const startMs = Date.parse(day + "T00:00:00-05:00") - 3600000 * 2; // generous window, filtered by local day below
  const [s, sPrev, lab, inv, tossed, e86, members, events, open] = await Promise.all([
    sales(day, day),
    sales(lastWeek, lastWeek).catch(() => null),
    labor(day, day).catch((e) => ({ error: e.message })),
    db().collection("boInvoices").where("date", "==", day).get(),
    db().collection("prepLabels").where("status", "==", "tossed").get(),
    db().collection("eighty6").get(),
    db().collection("loyalty").where("joinedAt", ">=", new Date(startMs)).get().catch(() => ({ docs: [] })),
    db().collection("events").where("date", "==", tomorrow).get(),
    notBumped().catch(() => []),
  ]);
  const miss = await missed(day).catch(() => null);
  const net = s.days.reduce((a, d) => a + d.sales, 0);
  const orders = s.days.reduce((a, d) => a + d.orders, 0);
  const prev = sPrev ? sPrev.days.reduce((a, d) => a + d.sales, 0) : null;
  const purchases = inv.docs.reduce((a, d) => a + Math.round((Number(d.data().total) || 0) * 100), 0);
  const laborCents = lab.error ? 0 : lab.cents;
  const localDay = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: TZ });
  const waste = tossed.docs.map((d) => d.data()).filter((l) => l.endedAt && localDay(l.endedAt) === day);
  const outNow = e86.docs.map((d) => d.data()).filter((e) => !e.until || e.until > Date.now());
  const newMembers = members.docs.filter((d) => { const j = d.data().joinedAt; return j && localDay(j.toMillis ? j.toMillis() : j) === day; }).length;
  const tmr = events.docs.map((d) => d.data()).filter((e) => e.active !== false).sort((a, b) => (a.time || "").localeCompare(b.time || ""));
  return { day, net, orders, prev, top: s.items.slice(0, 5).map((it) => ({ ...it, name: it.size ? it.name + " · " + it.size : it.name })), lab, laborCents, purchases, waste, outNow, newMembers, tmr, tomorrow, open, miss };
}

function missedHtml(m) {
  if (!m) return "";
  const lines = [
    ...m.left.map((l) => `<b>${mail.esc(l.name)}:</b> ${l.left} of ${l.total} not done${l.items.length ? ` (${l.items.map(mail.esc).join(", ")}${l.left > l.items.length ? ", …" : ""})` : ""}`),
    m.noTemp.length ? `<b>No temp logged today:</b> ${m.noTemp.map(mail.esc).join(", ")}` : "",
    m.badTemp.length ? `<b>Out of range at last check:</b> ${m.badTemp.map(mail.esc).join(", ")}` : "",
    m.clockedIn.length ? `<b>Still clocked in:</b> ${m.clockedIn.map(mail.esc).join(", ")}` : "",
  ].filter(Boolean);
  return `<h3 style="margin:18px 0 6px;font-size:15px">Missed today</h3><p style="margin:0">${lines.length ? lines.join("<br>") : "Nothing missed. Checklists done, temps logged, everyone clocked out ✓"}</p>`;
}

function html(r) {
  const row = (k, v, sub) => `<tr><td style="padding:6px 0;color:#7A7064">${k}</td><td style="padding:6px 0;text-align:right;font-weight:700">${v}${sub ? `<div style="font-weight:400;font-size:12px;color:#7A7064">${sub}</div>` : ""}</td></tr>`;
  const vs = r.prev != null ? `${r.net >= r.prev ? "▲" : "▼"} ${pct(Math.abs(r.net - r.prev), r.prev || 1)} vs last ${new Date(r.day + "T12:00:00").toLocaleDateString("en-US", { weekday: "long" })} (${$(r.prev)})` : "";
  const prime = r.net ? pct(r.laborCents + r.purchases, r.net) : "—";
  return `<table width="100%" style="border-collapse:collapse;font-size:15px">
    ${row("Net sales", $(r.net), vs)}
    ${row("Orders", r.orders, r.orders ? `avg ${$(r.net / r.orders)}` : "")}
    ${row("Labor", r.lab.error ? "—" : $(r.laborCents), r.lab.error ? "Couldn't read the time clock" : `${r.lab.hours} hrs · ${pct(r.laborCents, r.net)} of sales${r.lab.open ? ` · ${r.lab.open} still clocked in` : ""}${r.lab.missingRates ? ` · ${r.lab.missingRates} shift(s) without a pay rate` : ""}`)}
    ${row("Purchases (invoices)", $(r.purchases))}
    ${row("Labor + purchases", prime, "of sales today (rough prime cost)")}
  </table>
  ${missedHtml(r.miss)}
  ${r.top.length ? `<h3 style="margin:18px 0 6px;font-size:15px">Top sellers</h3><p style="margin:0">${r.top.map((i) => `${i.qty}× ${mail.esc(i.name)}`).join("<br>")}</p>` : ""}
  <h3 style="margin:18px 0 6px;font-size:15px">Waste</h3><p style="margin:0">${r.waste.length ? r.waste.map((w) => mail.esc(w.name) + (w.amount ? ` (${mail.esc(w.amount)})` : "")).join(", ") : "Nothing tossed 🎉"}</p>
  ${r.outNow.length ? `<h3 style="margin:18px 0 6px;font-size:15px">Still 86'd</h3><p style="margin:0">${r.outNow.map((e) => mail.esc(e.name)).join(", ")}</p>` : ""}
  ${(r.open || []).length ? `<h3 style="margin:18px 0 6px;font-size:15px">Not bumped on the kitchen screen (${r.open.length})</h3><p style="margin:0">${r.open.slice(0, 15).map((t) => `${mail.esc(t.label)}${t.customer ? " · " + mail.esc(t.customer) : ""} · ${mail.esc(t.source)}${t.where ? " · " + mail.esc(t.where) : ""}`).join("<br>")}${r.open.length > 15 ? "<br>…" : ""}</p><p style="margin:4px 0 0;font-size:13px;color:#7A7064">Paid in the last 2 days but still open on the kitchen screen. If they went out, bump them so they're marked done (orders still open in Square don't count in sales).</p>` : ""}
  <h3 style="margin:18px 0 6px;font-size:15px">BBL Rewards</h3><p style="margin:0">${r.newMembers} new member${r.newMembers === 1 ? "" : "s"} today</p>
  <h3 style="margin:18px 0 6px;font-size:15px">Tomorrow · ${dayName(r.tomorrow)}</h3>
  <p style="margin:0">${r.tmr.length ? r.tmr.map((e) => `${e.time ? t12(e.time) + " · " : ""}<b>${mail.esc(e.title)}</b>${e.location ? " · " + mail.esc(e.location) : ""}`).join("<br>") : "No events or catering on the calendar."}</p>
  ${mail.button("https://{{brand.site}}/app.html", "Open the team app")}`;
}

async function send(day = todayKey(), test = false) {
  const st = await getSettings();
  if (!test && !st.enabled) return { skipped: true };
  const r = await build(day);
  await mail.send(st.emails.map((email) => ({ email })), `${test ? "[Test] " : ""}BBL daily · ${dayName(day)} · ${$(r.net)} sales`,
    mail.layout(`today at bbl`, html(r)), "internal");
  return { sent: st.emails.length, net: r.net };
}

module.exports = { getSettings, setSettings, send, build, html, todayKey };
