// Weekly special + Instagram posts for the public site (from Firestore "site").
import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, doc, getDoc, getDocs, collection, query, where } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { firebaseConfig } from "./kds-config.js";
import { closedDates, closedEvent } from "./closed.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let dbi;
const db = () => dbi || (dbi = getFirestore(getApps()[0] || initializeApp(firebaseConfig)));

export async function getSpecial() {
  try {
    const s = await getDoc(doc(db(), "site", "special"));
    if (!s.exists()) return null;
    const v = s.data();
    if (!v.on || !v.title) return null;
    const endMs = v.ends ? new Date(v.ends + "T23:59:59").getTime() : 0;
    if (endMs && endMs < Date.now()) return null;
    return { ...v, endMs };
  } catch (e) { return null; }
}
function left(ms) {
  const d = Math.max(0, ms - Date.now());
  const days = Math.floor(d / 86400000), h = Math.floor((d % 86400000) / 3600000), m = Math.floor((d % 3600000) / 60000);
  return days ? `${days}d ${h}h left` : h ? `${h}h ${m}m left` : `${m}m left`;
}
// Big card for the website.
export async function renderSpecial(el, opts = {}) {
  const v = await getSpecial();
  if (!v || !el) return;
  const href = v.cta === "popups" ? "popups.html" : v.cta === "order" ? "order.html" : "";
  el.innerHTML = `<div class="sp-card">
    ${v.img ? `<img class="sp-img" src="${v.img}" alt="${esc(v.title)}">` : ""}
    <div class="sp-body">
      <div class="sp-tag">This week only${v.countdown !== false && v.endMs ? ` · <span data-left>${left(v.endMs)}</span>` : ""}</div>
      <h2 class="sp-title">${esc(v.title)}</h2>
      ${v.desc ? `<p class="sp-desc">${esc(v.desc)}</p>` : ""}
      <div class="sp-foot">${v.price ? `<b class="sp-price">${esc(v.price)}</b>` : ""}${href && !opts.noButton ? `<a class="btn butter" href="${href}">${v.cta === "popups" ? "Find it at a pop-up" : "Order now"}</a>` : ""}</div>
    </div></div>`;
  el.classList.remove("hide");
  if (!document.getElementById("sp-style")) {
    const st = document.createElement("style");
    st.id = "sp-style";
    st.textContent = `.sp-card{display:grid;grid-template-columns:1fr;background:#1F1A14;color:#FBF8F2;border-radius:26px;overflow:hidden}
      @media(min-width:760px){.sp-card{grid-template-columns:1fr 1.1fr}}
      .sp-img{width:100%;height:100%;min-height:220px;max-height:360px;object-fit:cover;display:block}
      .sp-body{padding:24px}.sp-tag{display:inline-block;background:#F4B931;color:#1F1A14;font:600 12px "DM Mono",monospace;letter-spacing:.12em;text-transform:uppercase;padding:6px 10px;border-radius:999px}
      .sp-title{font-family:"Antonio",sans-serif;text-transform:lowercase;font-size:clamp(40px,7vw,64px);line-height:1;margin:12px 0 8px}
      .sp-desc{opacity:.85;font-size:17px;line-height:1.45;margin:0 0 14px}.sp-foot{display:flex;gap:14px;align-items:center;flex-wrap:wrap}
      .sp-price{font-family:"Antonio",sans-serif;font-size:34px;color:#F4B931}`;
    document.head.appendChild(st);
  }
  const t = setInterval(() => { const s = el.querySelector("[data-left]"); if (!s) return clearInterval(t); s.textContent = left(v.endMs); }, 30000);
}

export async function renderInstagram(el) {
  if (!el) return;
  // Automatic feed (kept fresh by the server once Instagram is connected).
  let items = [];
  try { const f = await getDoc(doc(db(), "site", "igFeed")); items = (f.exists() && f.data().items) || []; } catch (e) {}
  if (items.length >= 3) return renderFeed(el, items.slice(0, items.length >= 6 ? 6 : 3));
  let posts = [];
  try { const s = await getDoc(doc(db(), "site", "instagram")); posts = (s.exists() && s.data().posts) || []; } catch (e) {}
  if (!posts.length) return;
  el.innerHTML = `<div class="pk-head"><div><div class="eyebrow">@{{brand.instagram}}</div><h2 class="h2">Fresh from the lab.</h2></div>
    <span class="social big"><a href="https://instagram.com/{{brand.instagram}}" target="_blank" rel="noopener" aria-label="{{brand.name}} on Instagram"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.4" cy="6.6" r="1" fill="currentColor" stroke="none"/></svg></a><a href="{{brand.facebook}}" target="_blank" rel="noopener" aria-label="{{brand.name}} on Facebook"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M13.5 21v-7.5h2.6l.4-3h-3V8.6c0-.9.3-1.5 1.6-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.2H7.9v3h2.6V21h3z"/></svg></a></span></div>
    <div class="ig-row">${posts.map((u) => `<blockquote class="instagram-media" data-instgrm-permalink="${esc(u)}" data-instgrm-version="14" style="margin:0;min-width:280px;max-width:340px;width:100%"><a href="${esc(u)}">View on Instagram</a></blockquote>`).join("")}</div>`;
  if (!document.getElementById("ig-style")) {
    const st = document.createElement("style");
    st.id = "ig-style";
    st.textContent = `.ig-row{display:flex;gap:14px;overflow-x:auto;padding-bottom:8px;scroll-snap-type:x mandatory}.ig-row>*{scroll-snap-align:start;flex:none}`;
    document.head.appendChild(st);
  }
  el.classList.remove("hide");
  const s = document.createElement("script");
  s.async = true; s.src = "https://www.instagram.com/embed.js";
  document.body.appendChild(s);
}

function renderFeed(el, items) {
  el.innerHTML = `<div class="pk-head"><div><div class="eyebrow">@{{brand.instagram}} · #{{brand.tagline}}</div><h2 class="h2">Fresh from the lab.</h2></div>
    <span class="social big"><a href="https://instagram.com/{{brand.instagram}}" target="_blank" rel="noopener" aria-label="{{brand.name}} on Instagram"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.4" cy="6.6" r="1" fill="currentColor" stroke="none"/></svg></a><a href="{{brand.facebook}}" target="_blank" rel="noopener" aria-label="{{brand.name}} on Facebook"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M13.5 21v-7.5h2.6l.4-3h-3V8.6c0-.9.3-1.5 1.6-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.2H7.9v3h2.6V21h3z"/></svg></a></span></div>
    <div class="ig-grid">${items.map((m) => `<a class="ig-tile" href="${esc(m.link)}" target="_blank" rel="noopener" aria-label="${esc((m.cap || "Instagram post").slice(0, 90))}">
      <img src="${esc(m.img)}" alt="${esc((m.cap || "{{brand.name}} on Instagram").slice(0, 120))}" loading="lazy" onerror="this.closest('a').remove()">${m.video ? '<span class="ig-play">▶</span>' : ""}</a>`).join("")}</div>`;
  if (!document.getElementById("ig-grid-style")) {
    const st = document.createElement("style");
    st.id = "ig-grid-style";
    st.textContent = `.ig-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.ig-tile{position:relative;display:block;aspect-ratio:1;overflow:hidden;border-radius:14px;background:#0001}.ig-tile img{width:100%;height:100%;object-fit:cover;transition:transform .3s}.ig-tile:hover img{transform:scale(1.04)}.ig-play{position:absolute;top:8px;right:10px;color:#fff;font-size:14px;text-shadow:0 1px 4px #0008}@media(min-width:800px){.ig-grid{gap:14px}}`;
    document.head.appendChild(st);
  }
  el.classList.remove("hide");
}

// Latest Instagram posts (kept fresh by the server). Used by the menu board too.
export async function getFeed() {
  try { const f = await getDoc(doc(db(), "site", "igFeed")); return (f.exists() && f.data().items) || []; } catch (e) { return []; }
}

// Next pop-up shown on the website calendar (today or later).
// true until the event's end time today (end time, or 3 hours after start when none is set)
const notOver = (e, today) => {
  if ((e.date || "") !== today) return (e.date || "") > today;
  const n = new Date(), now = `${String(n.getHours()).padStart(2, "0")}:${String(n.getMinutes()).padStart(2, "0")}`;
  let end = e.endTime || "";
  if (!end && e.time) { const [h, m] = e.time.split(":").map(Number); end = h + 3 >= 24 ? "23:59" : `${String(h + 3).padStart(2, "0")}:${String(m || 0).padStart(2, "0")}`; }
  if (!end) return true;
  if (e.time && end < e.time) return true;   // runs past midnight
  return now < end;
};

export async function getNextPopup() {
  try {
    const d = new Date(), key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const snap = await getDocs(query(collection(db(), "events"), where("popup", "==", true)));
    const CL = (await closedDates()).dates;
    return snap.docs.map((x) => x.data()).filter((e) => e.active !== false && notOver(e, key) && !closedEvent(e, CL)).sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")))[0] || null;
  } catch (e) { return null; }
}

// Every upcoming pop-up, soonest first (customer app's Pop-ups tab).
export async function getPopups() {
  try {
    const d = new Date(), key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const snap = await getDocs(query(collection(db(), "events"), where("popup", "==", true)));
    const CL = (await closedDates()).dates;
    return snap.docs.map((x) => x.data()).filter((e) => e.active !== false && notOver(e, key) && !closedEvent(e, CL)).sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
  } catch (e) { return null; }
}

// Menu board settings (team app → Website → Menu board).
export async function getBoard() {
  try {
    const [c, h] = await Promise.all([getDoc(doc(db(), "site", "board")), getDoc(doc(db(), "site", "boardHero"))]);
    return { cfg: c.exists() ? c.data() : {}, heroImg: (h.exists() && h.data().img) || "" };
  } catch (e) { return { cfg: {}, heroImg: "" }; }
}
