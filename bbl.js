// The BBL customer app (installed to the home screen from bbl.html).
// Not installed → how to install. Installed → sign in with BBL Rewards (phone + emailed code, once),
// then tabs: Home, Pop-ups, Order (order.html?app=1), Rewards, More. App deal (first order %, double points, app-only
// specials) is set by the owner in the team app; the server applies it.
import { functionsBase } from "./kiosk-config.js";
import { appAcct, setAcct, isStandalone, mountTabBar, setActive } from "./appbar.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (c) => "$" + ((c || 0) / 100).toFixed(2);
const digits = (v) => String(v || "").replace(/\D/g, "").slice(-10);
const pretty = (p) => (p.length === 10 ? `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}` : p);
const app = $("app");
const preview = new URLSearchParams(location.search).get("preview") === "1"; // lets us check the app in a normal browser
async function api(body) {
  const r = await fetch(`${functionsBase}/rewards`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (/sign in again/i.test(d.error || "")) { setAcct(null); location.replace("bbl.html"); }
    throw new Error(d.error || "Something went wrong. Please try again.");
  }
  return d;
}
const LOGO = `<img src="logo-ink.png" alt="{{brand.name}}">`;
// The app deal in words (owner can change it in the team app).
let OFFER = { firstPct: 50, first: "50% off your first order (up to $10 off)", after: ["app-only deals"], headline: "50% off your first order", doubleActive: false };
async function loadOffer() {
  try { const r = await fetch(`${functionsBase}/rewards`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "appOffer" }) }); if (r.ok) { const o = await r.json(); OFFER = { ...OFFER, ...o, after: Array.isArray(o.after) ? o.after : OFFER.after }; } } catch (e) {}
}
const afterText = () => OFFER.after.join(", ").replace(/, ([^,]*)$/, " and $1");

// ---------- not installed: how to get the app ----------
let installEvt = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; });
function showInstall() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const android = /Android/.test(ua);
  const iosOther = ios && /CriOS|FxiOS|EdgiOS|Instagram|FBAN|FBAV|GSA/.test(ua);
  const desktop = !ios && !android;
  const kind = ios ? "ios" : "android";
  const share = `<svg class="share-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>`;
  const steps = ios
    ? (iosOther ? `<div class="card" id="steps"><b>Open this page in Safari first.</b><p class="small mut" style="margin:6px 0 0">On iPhone, apps can only be added from Safari. Tap the button to copy the link, then paste it in Safari.</p></div>`
      : `<div class="card" id="steps"><b>3 quick taps in Safari</b><ol class="steps" style="padding-left:20px;margin:10px 0 0">
      <li>Tap the <b>Share</b> button ${share} at the bottom of the screen.</li>
      <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
      <li>Tap <b>Add</b>, then open <b>BBL</b> from your home screen.</li></ol></div>`)
    : desktop ? `<div class="card" id="steps" style="text-align:center"><b>Scan with your phone</b><img src="qr-app.png" alt="QR code for the BBL app" style="width:220px;display:block;margin:12px auto 0"></div>`
    : `<div class="card" id="steps"><b>On Android</b><ol class="steps" style="padding-left:20px;margin:10px 0 0"><li>Tap the <b>⋮</b> menu in Chrome.</li><li>Tap <b>Install app</b> (or <b>Add to Home screen</b>).</li><li>Open <b>BBL</b> from your home screen.</li></ol></div>`;
  app.innerHTML = `<div class="top">${LOGO}<span class="chip">#{{brand.tagline}}</span></div>
    <h1 class="h h1">get the <span class="hl">bbl app.</span></h1>
    <p style="font-size:18px;margin:10px 0 14px">${OFFER.first ? `<b>${esc(OFFER.first)}</b>, then ${esc(afterText())}.` : `<b>${esc(afterText())}</b>.`} Free, no app store. Here's how:</p>
    <div class="howvid"><video id="howVid" src="how-${kind}.mp4" poster="how-${kind}.jpg" autoplay muted loop playsinline preload="auto" aria-label="How to add the BBL app to your home screen"></video></div>
    <button class="btn dark full heaven" id="heaven">Take me to butter heaven 🧈</button>
    ${steps}
    <div class="card"><b>What you get</b><div class="small" style="margin-top:6px;line-height:1.7">${OFFER.first ? `🧈 ${esc(OFFER.first)}<br>` : ""}🏷️ App-only deals every week${OFFER.doubleActive ? "<br>⭐ Double points on app orders right now" : ""}${OFFER.ongoingPct ? `<br>💸 ${OFFER.ongoingPct}% off every app order` : ""}<br>⏱️ Order ahead, watch it go from grill to ready<br>🔁 Order your usual again in two taps<br>🎁 Your gift cards, ready at checkout</div></div>
    <p class="small mut">Just want to order now? <a href="order.html">Order on the website</a></p>
    <div id="shareHint" class="share-hint hide" role="dialog" aria-label="Add to Home Screen"><div class="sh-card"><b class="h h2">tap share ↓</b><p>Tap ${share} <b>Share</b> at the bottom of Safari, then <b>Add to Home Screen</b>, then <b>Add</b>.</p><button class="btn butter" id="shClose">Got it</button></div><div class="sh-arrow">⬇</div></div>`;
  const v = $("howVid"); if (v) { v.muted = true; v.play().catch(() => {}); }
  $("heaven").onclick = async () => {
    const b = $("heaven");
    if (installEvt) { installEvt.prompt(); const r = await installEvt.userChoice.catch(() => ({})); installEvt = null; if (r && r.outcome === "accepted") b.textContent = "Installed! Open BBL from your home screen 🧈"; return; }
    if (ios && iosOther) { try { await navigator.clipboard.writeText("https://{{brand.site}}/bbl"); b.textContent = "Link copied! Paste it in Safari"; } catch (e) { b.textContent = "Open {{brand.site}}/bbl in Safari"; } return; }
    if (ios) { $("shareHint").classList.remove("hide"); return; }
    $("steps").scrollIntoView({ behavior: "smooth", block: "center" }); $("steps").classList.add("flash"); setTimeout(() => $("steps").classList.remove("flash"), 1600);
  };
  $("shClose").onclick = () => $("shareHint").classList.add("hide");
  $("shareHint").onclick = (e) => { if (e.target.id === "shareHint") $("shareHint").classList.add("hide"); };
}

// ---------- sign in / join ----------
const SI = { phone: "", info: null, codeSent: false, err: "", busy: false };
function showSignIn() {
  const i = SI.info;
  let body;
  if (SI.soon) {
    body = `<p style="margin:0"><b>The BBL app is almost here!</b></p><p class="small mut" style="margin:6px 0 12px">We're putting the finishing touches on it. Follow <a href="https://instagram.com/{{brand.instagram}}">@{{brand.instagram}}</a> to hear the moment it's live. Until then, you can <a href="order.html">order on the website</a>.</p>
      <button class="btn full" id="siBack">Try a different number</button>`;
  } else if (!SI.phone || !i) {
    body = `<label class="f" for="siPhone">Your phone number</label>
      <input id="siPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="(813) 555-0123" value="${esc(SI.phone ? pretty(SI.phone) : "")}">
      <button class="btn dark full" id="siNext" style="margin-top:12px">Continue</button>
      <p class="tiny mut" style="margin-top:10px">This is your BBL Rewards account. New here? You'll join free and get bonus points.</p>`;
  } else if (!i.member) {
    body = `<p style="margin:0 0 6px"><b>Welcome! Let's set up your BBL Rewards.</b><br><span class="small mut">Free. You get ${i.joinBonus || 25} bonus points right now.</span></p>
      <label class="f" for="jName">Your name</label><input id="jName" autocomplete="name" maxlength="40">
      <label class="f" for="jEmail">Email</label><input id="jEmail" type="email" autocomplete="email" maxlength="80">
      <label class="f" for="jBday">Birthday (optional, for a treat)</label><input id="jBday" placeholder="MM/DD" maxlength="5" inputmode="numeric">
      <label class="f" for="jRef">Friend's code (optional)</label><input id="jRef" maxlength="12" style="text-transform:uppercase">
      <button class="btn dark full" id="siJoin" style="margin-top:14px">Join and continue</button>
      <button class="btn full" id="siBack" style="margin-top:8px">Use a different number</button>`;
  } else if (!SI.codeSent) {
    body = `<p style="margin:0"><b>Hi ${esc(i.name || "there")}!</b> We'll email a 6-digit code to <b>${esc(i.email || "your email")}</b> to sign you in. You only do this once.</p>
      <button class="btn dark full" id="siSend" style="margin-top:14px">Email my code</button>
      <button class="btn full" id="siBack" style="margin-top:8px">Use a different number</button>`;
  } else {
    body = `<p style="margin:0">We emailed a code to <b>${esc(i.email || "your email")}</b>. Check spam too.</p>
      <label class="f" for="siCode">6-digit code</label><input id="siCode" inputmode="numeric" maxlength="6" autocomplete="one-time-code">
      <button class="btn dark full" id="siVerify" style="margin-top:12px">Sign in</button>
      <button class="btn full" id="siSend" style="margin-top:8px">Send a new code</button>`;
  }
  app.innerHTML = `<div class="top">${LOGO}</div>
    <h1 class="h h1">welcome to <span class="hl">the lab.</span></h1>
    <p class="mut" style="margin:10px 0 16px">Sign in once${OFFER.first ? ` and get <b>${esc(OFFER.first)}</b>` : ""}, plus ${esc(afterText())}.</p>
    <div class="card">${body}${SI.err ? `<div class="err">${esc(SI.err)}</div>` : ""}</div>`;
  const f = app.querySelector("input"); if (f && !SI.err) f.focus();
}
app.addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b || !b.id || !b.id.startsWith("si")) return;
  SI.err = "";
  const busy = (on) => { b.disabled = on; };
  try {
    busy(true);
    if (b.id === "siNext") {
      const p = digits($("siPhone").value);
      if (p.length !== 10) throw new Error("Please enter a 10-digit phone number.");
      // Before launch only tester phones can sign in (team app → App Specials → App launch).
      if (!(await api({ action: "appGate", phone: p })).ok) { SI.soon = true; busy(false); return showSignIn(); }
      SI.phone = p; SI.info = await api({ action: "peek", phone: p });
    } else if (b.id === "siBack") { Object.assign(SI, { phone: "", info: null, codeSent: false, soon: false }); }
    else if (b.id === "siJoin") {
      const name = $("jName").value.trim(), email = $("jEmail").value.trim();
      if (!name) throw new Error("Please add your name.");
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) throw new Error("Please add a valid email. Your sign-in code goes there.");
      await api({ action: "appJoin", phone: SI.phone, name, email, birthday: $("jBday").value.trim(), ref: $("jRef").value.trim(), alerts: true });
      SI.info = await api({ action: "peek", phone: SI.phone });
      await api({ action: "appSendCode", phone: SI.phone }); SI.codeSent = true;
    } else if (b.id === "siSend") { await api({ action: "appSendCode", phone: SI.phone }); SI.codeSent = true; }
    else if (b.id === "siVerify") {
      const { token } = await api({ action: "appVerify", phone: SI.phone, code: $("siCode").value });
      setAcct({ token, phone: SI.phone, name: (SI.info && SI.info.name) || "" });
      return start();
    }
  } catch (x) { SI.err = x.message; }
  busy(false);
  showSignIn();
});
app.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") { const b = app.querySelector("button.dark"); if (b) b.click(); } });

// ---------- signed in ----------
let ACC = null, ORD = null;
const tabs = { home: drawHome, popups: drawPopups, catering: drawCatering, orders: () => drawMe("orders"), rewards: () => { app.innerHTML = `<h1 class="h h2" style="margin:6px 0 14px">bbl rewards.</h1><div id="meBody"></div>`; drawRewards(); }, more: () => drawMe("orders"), account: () => drawMe("account") };
function tab(t) {
  if (!tabs[t]) t = "home";
  if (location.hash !== "#" + t) history.replaceState(null, "", "#" + t);
  setActive(["orders", "account", "catering"].includes(t) ? "more" : t); scrollTo(0, 0); tabs[t]();
}
// "Me" tab: My orders · Rewards · Account
function drawMe(sub) {
  const segs = [["orders", "My orders"], ["account", "Account"]];
  app.innerHTML = `<a class="card butter" href="#catering" data-tab="catering" style="display:flex;align-items:center;gap:12px;text-decoration:none;color:var(--ink)"><span style="font-size:28px">🍽️</span><span style="flex:1"><b class="h h3">catering</b><br><span class="small" style="font-weight:600">No minimum · 15% back as BBL credit on $150+</span></span><span style="font-size:22px">›</span></a>
    <div class="seg" role="tablist">${segs.map(([k, l]) => `<button role="tab" aria-selected="${k === sub}" class="${k === sub ? "on" : ""}" data-me="${k}">${l}</button>`).join("")}</div><div id="meBody"></div>`;
  ({ orders: drawOrders, account: drawMore })[sub]();
}
app.addEventListener("click", (e) => { const b = e.target.closest("[data-me]"); if (b) { const k = b.dataset.me; history.replaceState(null, "", "#" + k); drawMe(k); } });
const mapLink = (place) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place + " Tampa FL")}`;
const t12 = (hm) => hm ? new Date(2000, 0, 1, ...hm.split(":").map(Number)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
function popDay(date) {
  const [y, mo, d] = date.split("-").map(Number); const t = new Date();
  const isToday = t.getFullYear() === y && t.getMonth() + 1 === mo && t.getDate() === d;
  const tm = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1);
  const isTom = tm.getFullYear() === y && tm.getMonth() + 1 === mo && tm.getDate() === d;
  return { label: isToday ? "Today" : isTom ? "Tomorrow" : new Date(y, mo - 1, d).toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" }), today: isToday, dow: new Date(y, mo - 1, d).toLocaleDateString([], { weekday: "short" }).toUpperCase(), d, mon: new Date(y, mo - 1, d).toLocaleDateString([], { month: "short" }).toUpperCase() };
}
async function drawPopups() {
  app.innerHTML = `<div class="top">${LOGO}<span class="chip">2× points at pop-ups</span></div>
    <h1 class="h h1">where's the <span class="hl">lab?</span></h1>
    <p class="mut" style="margin:6px 0 16px">Every upcoming pop-up. Pre-order in the app and skip the line.</p>
    <div id="pList"><p class="mut">Loading…</p></div>
    <div class="card ink"><b style="color:var(--butter)">You're on pop-up alerts</b><p class="small" style="margin:6px 0 10px">We'll tell you when we add a date. Add your ZIP to only hear about pop-ups near you.</p>
      <div style="display:flex;gap:8px;margin-bottom:10px"><input id="pZip" inputmode="numeric" maxlength="5" placeholder="ZIP (optional)" style="flex:1;min-width:0;padding:10px;border-radius:12px;border:0;font:inherit"><select id="pMiles" style="flex:1;min-width:0;padding:10px;border-radius:12px;border:0;font:inherit"><option value="0">All pop-ups</option><option value="5">Within 5 mi</option><option value="10" selected>Within 10 mi</option><option value="20">Within 20 mi</option></select></div>
      <button class="btn butter" id="pAlert">Save</button><div id="pAlertMsg" class="small" style="margin-top:8px"></div><button id="pOff" style="background:none;border:0;color:inherit;opacity:.6;font:inherit;font-size:13px;text-decoration:underline;margin-top:6px;padding:0">Turn off pop-up alerts</button></div>
    <div class="card"><b>Want us at your spot?</b><p class="small mut" style="margin:6px 0 10px">Breweries, markets, offices and events.</p><a class="btn full" href="catering.html#inquire">Book a pop-up</a></div>`;
  const m = await import("./special.js");
  const list = await m.getPopups();
  if (!$("pList")) return;
  if (list === null) { $("pList").innerHTML = `<div class="card err">Couldn't load pop-ups. Check your connection.</div>`; return; }
  $("pList").innerHTML = list.length ? list.slice(0, 20).map((e) => {
    const d = popDay(e.date);
    return `<div class="card pop${d.today ? " today" : ""}"><div class="pdate"><span>${d.dow}</span><b>${d.d}</b><span>${d.mon}</span></div>
      <div style="flex:1;min-width:0">${d.today ? `<span class="chip" style="margin:0 0 4px;background:var(--butter)">Today</span>` : ""}
        <div class="h h3">${esc(e.location || e.title || "Pop-up")}</div>
        <div class="small mut">${esc(d.label)}${e.time ? ` · ${esc(t12(e.time))}${e.endTime ? `–${esc(t12(e.endTime))}` : ""}` : ""}</div>
        <div class="ico-row" style="margin-top:10px">${e.preorder !== false ? `<a class="btn dark" href="order.html?app=1&loc=popups&date=${esc(e.date)}">Pre-order</a>` : ""}${e.location ? `<a class="btn" href="${mapLink(e.location)}" target="_blank" rel="noopener">Directions</a>` : ""}</div></div></div>`;
  }).join("") : `<div class="card"><b>No pop-ups on the calendar yet.</b><p class="small mut" style="margin:6px 0 0">Turn on alerts below and we'll tell you the moment we add one.</p></div>`;
}
app.addEventListener("click", async (e) => {
  if (e.target.id !== "pOff") return;
  e.target.disabled = true;
  try {
    await api({ action: "appNear", token: appAcct().token, off: true });
    $("pAlertMsg").innerHTML = `<span style="color:var(--butter)">Pop-up alerts are off. Tap Save anytime to turn them back on.</span>`;
  } catch { $("pAlertMsg").textContent = "That didn't work. Try again."; }
  e.target.disabled = false;
});
app.addEventListener("click", async (e) => {
  if (e.target.id !== "pAlert") return;
  e.target.disabled = true;
  try {
    const m = await account();
    const zip = ($("pZip").value || "").trim(), miles = zip ? $("pMiles").value : 0;
    const r = await fetch(`${functionsBase}/rewards`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "subscribe", source: "app", email: m.email, name: m.name, zip, miles }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "Try again.");
    await api({ action: "appNear", token: appAcct().token, zip, miles }).catch(() => {});
    $("pAlertMsg").innerHTML = `<span style="color:var(--butter)">${zip && Number(miles) ? `You're set: pop-ups within ${miles} miles of ${esc(zip)}. We'll email ${esc(m.email)}${"Notification" in window && Notification.permission === "granted" ? " and send a phone alert" : ""}.` : `You're on the list. We'll email ${esc(m.email)}.`}</span>`;
  }
  catch (x) { e.target.disabled = false; $("pAlertMsg").textContent = "That didn't work. Try again."; }
});
async function drawCatering() {
  const { dozens, addOns, feeds } = await import("./catering-config.js");
  app.innerHTML = `<div class="top">${LOGO}<span class="chip">no minimum</span></div>
    <h1 class="h h1">feed 10 <span class="hl">or 1,000.</span></h1>
    <p class="mut" style="margin:6px 0 14px">Offices, parties, weddings, game days. 24 hours notice, pickup or delivery around Tampa.</p>
    <div class="card butter"><div class="h h2">15% back</div><div class="small" style="font-weight:600;margin-top:2px">Catering orders of $150+ get 15% back as BBL credit, right in your account.</div></div>
    <div class="ico-row" style="margin:0 0 14px"><a class="btn dark" style="flex:1" href="cater.html">Order catering</a><a class="btn" style="flex:1" href="catering.html#inquire">Get a quote</a></div>
    <div class="tiny" style="letter-spacing:.12em;font-weight:700;color:var(--muted);margin:4px 0 8px">BY THE DOZEN · ${esc(feeds)}</div>
    ${dozens.map((p) => `<a class="card${p.featured ? " butter" : ""}" href="cater.html" style="display:block;color:inherit;text-decoration:none">${p.featured ? `<div class="tiny" style="letter-spacing:.12em;font-weight:700">OUR PICK</div>` : ""}
      <div style="display:flex;align-items:baseline;gap:10px"><div class="h ${p.featured ? "h2" : "h3"}" style="flex:1">${esc(p.name)}</div><b>$${p.price}</b></div>
      <p class="small" style="margin:4px 0 0">${esc(p.items ? p.items.join(" · ") : p.blurb)}${p.counter > p.price ? ` <b>· save $${p.counter - p.price}</b>` : ""}</p></a>`).join("")}
    ${addOns.map((a) => `<div class="card" style="display:flex;justify-content:space-between"><span>${esc(a.name)}</span><b>${esc(a.price)}</b></div>`).join("")}
    <p class="small mut" style="margin:6px 2px 14px"><strong>Dream it, we\'ll biscuitize it.</strong> No ingredient is too special: breakfast, lunch or dinner. Bigger event or on-site cooking too. <a href="catering.html#inquire">Tell us your idea</a></p>
    <div class="card list"><a href="group.html">👥 Office group order: everyone picks, you pay once <span class="go">›</span></a>
      <a href="tel:{{brand.phoneDigits}}">📞 Talk to us · {{brand.phone}} <span class="go">›</span></a></div>`;
}
async function account(force) {
  if (ACC && !force) return ACC;
  ACC = await api({ action: "account", token: appAcct().token });
  const a = appAcct(); if (a && ACC.name && a.name !== ACC.name) setAcct({ ...a, name: ACC.name });
  return ACC;
}
async function orders(force) {
  if (ORD && !force) return ORD;
  ORD = (await api({ action: "myOrders", token: appAcct().token })).orders || [];
  return ORD;
}
const first = (n) => String(n || "").split(" ")[0];
const statusText = { received: "Received", cooking: "In the kitchen", ready: "Ready", canceled: "Canceled" };
const when = (ms) => new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" }) + " · " + new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function orderRow(o, big) {
  const items = o.items.map((i) => `${i.qty > 1 ? i.qty + "× " : ""}${esc(i.name)}`).join(", ");
  return `<div class="card"><div class="ord"><div style="flex:1;min-width:0">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>Order #${esc(o.number)}</b>${o.app ? `<span class="chip" style="margin:0;padding:2px 8px;font-size:11px">📱 App</span>` : ""}</div>
      <div class="small mut">${when(o.atMs)} · ${esc(o.location)}</div>
      <div class="small" style="margin-top:6px">${items}</div>
      <div class="small" style="margin-top:4px"><b>${money(o.total)}</b>${o.saved ? ` · <span class="ok">saved ${money(o.saved)}</span>` : ""}</div></div>
    <span class="st ${o.status}">${statusText[o.status] || ""}</span></div>
    ${big ? `<div id="trk-${esc(o.id)}"></div>` : ""}
    ${o.canReorder ? `<a class="btn full" style="margin-top:10px" href="order.html?app=1&reorder=${encodeURIComponent(o.id)}">Order again</a>` : ""}</div>`;
}
async function drawHome() {
  const a = appAcct();
  app.innerHTML = `<div class="top">${LOGO}<span class="chip">#{{brand.tagline}}</span></div>
    <h1 class="h h2">hey ${esc(first(a.name) || "there")}.</h1>
    <p class="mut" style="margin:4px 0 14px">What are we eating?</p>
    <div id="hSpecials"></div>
    <a class="order-cta" href="order.html?app=1"><span class="off" id="ctaOff">${ACC && ACC.appFirstUsed ? (OFFER.ongoingPct ? `${OFFER.ongoingPct}% OFF` : OFFER.doubleActive ? "2× POINTS" : "APP DEALS") : OFFER.firstPct ? `${OFFER.firstPct}% OFF 1ST ORDER` : "APP DEALS"}</span>
      <div class="h h1">order now.</div><div style="font-weight:600;margin-top:6px">Pasta Packs or a pop-up · pickup ASAP or later</div></a>
    <div class="tiles"><a class="tile ink" href="#popups" data-tab="popups" id="hPop"><span class="tiny">NEXT POP-UP</span><b class="h h3">see dates</b><span class="small">Pre-order · directions</span></a>
      <a class="tile" href="#catering" data-tab="catering"><span class="tiny">CATERING</span><b class="h h3">feed a crowd</b><span class="small">No minimum · 15% back on $150+</span></a></div>
    <div id="hActive"></div><div id="hBell"></div><div id="hPts"><div class="card mut small">Loading your rewards…</div></div>`;
  loadSpecials();
  bellCard($("hBell"), true);
  account().then((m) => {
    if ($("ctaOff") && m.appFirstUsed) $("ctaOff").textContent = OFFER.ongoingPct ? `${OFFER.ongoingPct}% OFF` : OFFER.doubleActive ? "2× POINTS" : "APP DEALS";
    const pct = Math.min(100, Math.round((m.points / m.rewardPoints) * 100));
    const left = Math.max(0, m.rewardPoints - m.points);
    $("hPts").innerHTML = `<a class="card" href="#rewards" data-tab="rewards" style="display:block;text-decoration:none">
      <div style="display:flex;justify-content:space-between;align-items:baseline"><b>⭐ BBL Rewards</b><span class="h h2">${m.points}</span></div>
      <div class="bar"><i style="width:${pct}%"></i></div>
      <div class="small mut">${left ? `${left} points to a ${esc(m.rewardName)}` : `You've got a ${esc(m.rewardName)}! Use it at checkout.`}</div>
      ${m.credit || (m.gifts && m.gifts.balance) ? `<div>${m.gifts && m.gifts.balance ? `<span class="chip">🎁 ${money(m.gifts.balance)} gift card</span>` : ""}${m.credit ? `<span class="chip">💵 ${money(m.credit)} credit</span>` : ""}</div>` : ""}</a>`;
  }).catch((e) => { $("hPts").innerHTML = `<div class="card err">${esc(e.message)}</div>`; });
  orders().then((list) => {
    const live = list.find((o) => (o.status === "received" || o.status === "cooking") && Date.now() - o.atMs < 18 * 3600000);
    if (!live || !$("hActive")) return;
    $("hActive").innerHTML = `<div class="h h3" style="margin:4px 0 8px">your order</div>${orderRow(live, true)}`;
    import("./track.js").then((m) => m.mountTracker($(`trk-${live.id}`), live.id)).catch(() => {});
  }).catch(() => {});
  import("./special.js").then(async (m) => {
    const p = await m.getNextPopup(); if (!$("hPop")) return;
    if (!p) { $("hPop").innerHTML = `<span class="tiny">POP-UPS</span><b class="h h3">get alerts</b><span class="small">Be first to know</span>`; return; }
    const d = popDay(p.date);
    $("hPop").innerHTML = `<span class="tiny">NEXT POP-UP</span><b class="h h3">${esc(d.label)}</b><span class="small">${esc(p.location || p.title || "")}${p.time ? ` · ${esc(t12(p.time))}` : ""}</span>`;
  }).catch(() => {});
}
// ---------- app-only specials (made in the team app) ----------
async function loadSpecials() {
  try {
    const { specials } = await api({ action: "appSpecials", token: appAcct().token });
    if (!$("hSpecials") || !specials.length) return;
    const want = new URLSearchParams(location.search).get("special");
    $("hSpecials").innerHTML = specials.map((x) => `<div class="card special${x.id === want ? " flash" : ""}" id="sp-${esc(x.id)}">
      ${x.img ? `<img src="${x.img}" alt="">` : ""}
      <div class="sp-in"><span class="sp-badge">📱 APP ONLY</span><div class="h h2" style="margin-top:6px">${esc(x.title)}</div>
      ${x.body ? `<p style="margin:6px 0 0">${esc(x.body)}</p>` : ""}
      ${x.deal ? `<div class="deal-line">🏷️ ${esc(x.deal)} · applied at checkout in the app</div>` : ""}
      ${x.endMs ? `<div class="tiny mut" style="margin-top:6px">Ends ${new Date(x.endMs).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}</div>` : ""}
      ${x.button && x.href ? `<a class="btn dark" style="margin-top:12px" href="${esc(x.href)}">${esc(x.button)}</a>` : ""}</div></div>`).join("");
    if (want && $(`sp-${want}`)) $(`sp-${want}`).scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (e) { /* no specials */ }
}

// ---------- phone notifications for app specials ----------
const FBV = "10.12.2";
const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
let fcm = null;
async function messaging() {
  if (fcm) return fcm;
  const [{ initializeApp, getApps }, m, { firebaseConfig }] = await Promise.all([import(`https://www.gstatic.com/firebasejs/${FBV}/firebase-app.js`), import(`https://www.gstatic.com/firebasejs/${FBV}/firebase-messaging.js`), import("./kds-config.js")]);
  if (!(await m.isSupported())) throw new Error("This phone can't get notifications from the app.");
  const app = getApps()[0] || initializeApp(firebaseConfig);
  const reg = await navigator.serviceWorker.register("firebase-messaging-sw.js");
  fcm = { m, msg: m.getMessaging(app), reg };
  return fcm;
}
async function pushOn() {
  const p = await Notification.requestPermission();
  if (p !== "granted") throw new Error("Notifications are off. To allow them: iPhone Settings → Notifications → BBL.");
  const f = await messaging();
  const t = await f.m.getToken(f.msg, { serviceWorkerRegistration: f.reg });
  await api({ action: "appPushOn", token: appAcct().token, pushToken: t });
  try { localStorage.setItem("bbl-push", t); } catch (e) {}
}
async function pushOff() {
  let t = ""; try { t = localStorage.getItem("bbl-push") || ""; localStorage.removeItem("bbl-push"); } catch (e) {}
  await api({ action: "appPushOff", pushToken: t }).catch(() => {});
}
const pushIsOn = () => { try { return !!localStorage.getItem("bbl-push") && Notification.permission === "granted"; } catch (e) { return false; } };
function bellCard(el, homeOnly) {
  if (!el || !canPush()) return;
  let hidden = false; try { hidden = localStorage.getItem("bbl-bell-hide") === "1"; } catch (e) {}
  if (homeOnly && (pushIsOn() || hidden)) { el.innerHTML = ""; return; }
  const on = pushIsOn();
  el.innerHTML = `<div class="card${homeOnly ? " ink" : ""}"><div style="display:flex;gap:12px;align-items:center"><span style="font-size:26px">🔔</span>
    <div style="flex:1"><b${homeOnly ? ' style="color:var(--butter)"' : ""}>${on ? "Notifications are on" : "Get app-only specials first"}</b><div class="small">${on ? "We'll tell you about app-only specials." : "Turn on notifications and we'll ping you when there's a deal."}</div></div></div>
    <div class="ico-row" style="margin-top:10px"><button class="btn ${on ? "" : "butter"}" data-bell="${on ? "off" : "on"}">${on ? "Turn off" : "Turn on"}</button>${homeOnly ? `<button class="btn" data-bell="hide" style="background:transparent;color:inherit;border-color:currentColor">Not now</button>` : ""}</div>
    <div class="small" data-bellmsg style="margin-top:8px"></div></div>`;
  el.onclick = async (e) => {
    const b = e.target.closest("[data-bell]"); if (!b) return;
    if (b.dataset.bell === "hide") { try { localStorage.setItem("bbl-bell-hide", "1"); } catch (x) {} el.innerHTML = ""; return; }
    b.disabled = true;
    try { if (b.dataset.bell === "on") await pushOn(); else await pushOff(); bellCard(el, homeOnly); if (homeOnly && pushIsOn()) el.innerHTML = `<div class="card ok">🔔 You're in. We'll ping you with app-only specials.</div>`; }
    catch (x) { b.disabled = false; el.querySelector("[data-bellmsg]").textContent = x.message; }
  };
}

async function drawOrders() {
  $("meBody").innerHTML = `<div id="oList"><p class="mut">Loading…</p></div>`;
  try {
    const list = await orders(true);
    const saved = list.reduce((n, o) => n + (o.saved || 0), 0);
    $("oList").innerHTML = list.length
      ? (saved ? `<div class="card butter"><b>You've saved ${money(saved)} with the app.</b></div>` : "") + list.map((o, i) => orderRow(o, i === 0 && o.status !== "ready")).join("")
      : `<div class="card"><b>No orders yet.</b><p class="small mut" style="margin:6px 0 12px">Your app and website orders show up here, with live status.</p><a class="btn dark full" href="order.html?app=1">Start an order${OFFER.firstPct ? ` · ${OFFER.firstPct}% off your first` : ""}</a></div>`;
    const top = list[0];
    if (top && top.status !== "ready") import("./track.js").then((m) => m.mountTracker($(`trk-${top.id}`), top.id)).catch(() => {});
  } catch (e) { $("oList").innerHTML = `<div class="card err">${esc(e.message)}</div>`; }
}
async function drawRewards(msg) {
  $("meBody").innerHTML = `<div id="rBody"><p class="mut">Loading…</p></div>`;
  try {
    const m = await account(true);
    const pct = Math.min(100, Math.round((m.points / m.rewardPoints) * 100));
    const g = m.gifts || { balance: 0, cards: [], upcoming: [] };
    $("rBody").innerHTML = `${msg ? `<div class="card ok">${msg}</div>` : ""}
      <div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline"><b>Your points</b><span class="h h1">${m.points}</span></div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="small mut">${m.points >= m.rewardPoints ? `You've got a ${esc(m.rewardName)}! It's at checkout.` : `${m.rewardPoints - m.points} more to a ${esc(m.rewardName)}.`} Earn 1 point per $1, double at pop-ups.</div>
        ${m.credit ? `<div class="chip" style="margin-top:10px">💵 ${money(m.credit)} BBL credit</div>` : ""}</div>
      <div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline"><b>🎁 Gift cards</b><span class="h h2">${money(g.balance)}</span></div>
        ${g.cards.map((c) => `<div class="gift"><span class="code">${esc(c.code)}</span> · ${money(c.balance)}${c.bonus ? ` · bonus${c.validTo ? `, use by ${esc(c.validTo)}` : ""}` : c.from ? ` · from ${esc(c.from)}` : ""}</div>`).join("")}
        ${(g.upcoming || []).map((c) => `<div class="gift">Bonus ${money(c.balance)}, ready ${esc(c.validFrom)}</div>`).join("")}
        <p class="small mut" style="margin:10px 0 6px">Pay with your balance at checkout. Got a card? Save it here.</p>
        <div style="display:flex;gap:8px"><input id="gCode" placeholder="GIFT-XXXX-XXXX" maxlength="16" style="text-transform:uppercase"><button class="btn" id="gSave">Save</button></div>
        <div id="gErr" class="err"></div>
        <a class="btn full" href="giftcards.html" style="margin-top:10px">Buy a gift card</a></div>
      <div class="card ink"><b style="color:var(--butter)">Give 50, get 50</b><p class="small" style="margin:6px 0 10px">When a friend joins with your code and orders, you both get 50 points.</p>
        <div style="display:flex;gap:10px;align-items:center"><span class="h h2" style="color:var(--butter);letter-spacing:.06em;text-transform:none">${esc(m.refCode || "")}</span>
        <button class="btn butter" id="rShare" style="margin-left:auto">Share</button></div></div>
      <div class="card"><b>Recent activity</b><div class="hist" style="margin-top:6px">${(m.history || []).slice(0, 12).map((h) => `<div><span>${esc(h.reason)}<br><span class="tiny mut">${h.at ? new Date(h.at).toLocaleDateString([], { month: "short", day: "numeric" }) : ""}</span></span><b>${h.delta > 0 ? "+" : ""}${h.delta}</b></div>`).join("") || `<p class="small mut">Nothing yet.</p>`}</div></div>`;
    $("gSave").onclick = async () => {
      try { const r = await api({ action: "giftAdd", token: appAcct().token, code: $("gCode").value }); ACC = null; drawRewards(`Saved! ${money(r.balance)} added.`); }
      catch (e) { $("gErr").textContent = e.message; }
    };
    $("rShare").onclick = async () => {
      const text = `Join BBL Rewards with my code ${m.refCode} and we both get 50 points! Get the BBL app (${OFFER.headline}): https://{{brand.site}}/bbl.html`;
      try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); $("rShare").textContent = "Copied!"; } } catch (e) {}
    };
  } catch (e) { $("rBody").innerHTML = `<div class="card err">${esc(e.message)}</div>`; }
}
function drawMore() {
  const a = appAcct();
  $("meBody").innerHTML = `<div class="card list">
      <a href="giftcards.html">🎁 Gift cards <span class="go">›</span></a>
      <a href="about.html">🧈 About BBL <span class="go">›</span></a></div>
    <div class="card list">
      <a href="tel:{{brand.phoneDigits}}">📞 Call us · {{brand.phone}} <span class="go">›</span></a>
      <a href="{{brand.mapsUrl}}" target="_blank" rel="noopener">📍 Pasta Packs · {{brand.street}} <span class="go">›</span></a>
      <a href="https://instagram.com/{{brand.instagram}}" target="_blank" rel="noopener">📸 Instagram @{{brand.instagram}} <span class="go">›</span></a>
      <a href="{{brand.facebook}}" target="_blank" rel="noopener">👍 Facebook <span class="go">›</span></a>
      <a href="mailto:{{brand.email}}">✉️ {{brand.email}} <span class="go">›</span></a></div>
    <div id="aBell"></div>
    <div class="card"><div class="small mut">Signed in as <b>${esc(a.name || "")}</b> · ${esc(pretty(a.phone || ""))}</div>
      <button class="btn full" id="signOut" style="margin-top:10px">Sign out</button></div>
    <p class="tiny mut" style="text-align:center">{{brand.name}} · #{{brand.tagline}}</p>`;
  bellCard($("aBell"), false);
  $("signOut").onclick = async () => {
    if (!confirm("Sign out of the BBL app?")) return;
    await api({ action: "appSignOut", token: appAcct().token }).catch(() => {});
    await pushOff(); setAcct(null); ACC = ORD = null; location.replace("bbl.html");
  };
}
app.addEventListener("click", (e) => { const a = e.target.closest("[data-tab]"); if (a) { e.preventDefault(); tab(a.dataset.tab); } });

async function start() {
  await Promise.race([loadOffer(), new Promise((r) => setTimeout(r, 2500))]);
  const a = appAcct();
  if (!isStandalone() && !preview) return showInstall();
  try { sessionStorage.setItem("bbl-in-app", "1"); } catch (e) {}
  if (!a || !a.token) return showSignIn();
  mountTabBar("home", tab);
  tab((location.hash || "#home").slice(1));
}
addEventListener("hashchange", () => { if (appAcct() && document.getElementById("bblTabs")) tab(location.hash.slice(1)); });
addEventListener("pageshow", (e) => { if (e.persisted && appAcct()) { ACC = ORD = null; tab((location.hash || "#home").slice(1)); } });
start();
