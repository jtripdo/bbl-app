import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore, collection, query, where, onSnapshot, Timestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import * as cfg from "./kds-config.js?v=20261125h";
import { renderBoard, renderUpcoming, tickTimers, startMs, allDay, renderAllDay } from "./kds-render.js?v=20261125h";

const db = getFirestore(initializeApp(cfg.firebaseConfig));
const $ = (id) => document.getElementById(id);
const board = $("board");

const state = {
  location: loadLocation(),   // { id, name } — "" id means all locations
  tickets: [],
  hidden: new Set(),          // bumped, waiting for the server to confirm
  seen: new Set(),
  recall: [],
  firstLoad: true,
  sound: true,
  unsub: null,
};

// ---------- saved settings ----------
function store(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {} }
function read(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
}
function loadLocation() {
  const fromUrl = new URLSearchParams(location.search).get("loc");
  if (fromUrl) return { id: fromUrl, name: "" };
  return read("kds-location", null);
}
let struck = read("kds-struck", {});

// ---------- live tickets ----------
function listen() {
  if (state.unsub) state.unsub();
  state.seen.clear();
  state.firstLoad = true;
  const filters = [where("status", "==", "open")];
  if (state.location && state.location.id) filters.push(where("locationId", "==", state.location.id));
  state.unsub = onSnapshot(query(collection(db, "kdsOrders"), ...filters), (snap) => {
    setConn(true);
    let fresh = false;
    const list = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
    for (const t of list) {
      if (!state.seen.has(t.id)) {
        state.seen.add(t.id);
        if (!state.firstLoad) { t._new = true; fresh = true; }
      }
    }
    state.firstLoad = false;
    const openIds = new Set(list.map((t) => t.id));
    for (const id of [...state.hidden]) if (!openIds.has(id)) state.hidden.delete(id);
    state.tickets = list.sort((a, b) => startMs(a) - startMs(b));
    draw();
    if (fresh) beep();
  }, (err) => {
    setConn(false);
    toast("Lost connection: " + err.message);
  });
}

// Pre-orders (scheduled pickups) stay off the board until shortly before pickup.
const SHOW_BEFORE_MIN = Number(cfg.showPreordersMin ?? 10);
const isLater = (t) => t.dueAt && Date.parse(t.dueAt) - Date.now() > SHOW_BEFORE_MIN * 60000;

function draw() {
  const open = state.tickets.filter((t) => !state.hidden.has(t.id));
  const shown = open.filter((t) => !isLater(t));
  const laterList = open.filter(isLater).sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  const later = laterList.length;
  $("later").textContent = `+${later} upcoming`;
  $("later").classList.toggle("hide", later === 0);
  if (!$("upcoming").classList.contains("hide")) renderUpcoming($("upList"), laterList, SHOW_BEFORE_MIN);
  renderBoard(board, shown, struck);
  tickTimers(board, cfg.yellowAfterMin, cfg.redAfterMin);
  drawAllDay(shown, laterList);
  $("count").textContent = shown.length;
  $("empty").classList.toggle("show", shown.length === 0);
}

// ---------- All Day ----------
let adOpen = read("kds-allday", false), adPick = "", adLast = { shown: [], later: [] };
function drawAllDay(shown = adLast.shown, later = adLast.later) {
  adLast = { shown, later };
  const rows = allDay(shown, struck);
  $("adN").textContent = rows.reduce((n, r) => n + r.qty, 0);
  $("adBtn").setAttribute("aria-pressed", adOpen ? "true" : "false");
  $("allday").classList.toggle("hide", !adOpen);
  document.body.classList.toggle("ad-on", adOpen);
  if (adPick && !rows.some((r) => r.key === adPick)) adPick = "";
  if (adOpen) {
    renderAllDay($("adList"), rows, adPick);
    const up = allDay(later, {}).reduce((n, r) => n + r.qty, 0);
    $("adLater").textContent = up ? `+${up} more in upcoming pre-orders (not counted).` : "";
  }
  board.querySelectorAll(".item").forEach((li) => li.classList.toggle("hl", !!adPick && li.dataset.key === adPick));
}
$("adBtn").addEventListener("click", () => { adOpen = !adOpen; store("kds-allday", adOpen); if (!adOpen) adPick = ""; drawAllDay(); });
$("adList").addEventListener("click", (e) => {
  const b = e.target.closest(".ad-row"); if (!b) return;
  adPick = adPick === b.dataset.key ? "" : b.dataset.key;
  drawAllDay();
  const first = adPick && board.querySelector(`.item.hl`);
  if (first) first.scrollIntoView({ behavior: "smooth", block: "center" });
});

// ---------- bump / recall ----------
async function act(orderId, action) {
  const res = await fetch(`${cfg.functionsBase}/kdsAction`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId, action, src: "kds" }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `error ${res.status}`);
  return data;
}

async function bump(id) {
  state.hidden.add(id);
  draw();
  try {
    const r = await act(id, "bump");
    state.recall.push(id);
    if (state.recall.length > 10) state.recall.shift();
    $("recallBtn").disabled = false;
    if (struck[id]) { delete struck[id]; store("kds-struck", struck); }
    if (r.squareUpdated === false) toast("Cleared here, but Square didn't mark it complete");
  } catch (e) {
    state.hidden.delete(id);
    draw();
    toast("Couldn't bump: " + e.message);
  }
}

async function recall() {
  const id = state.recall.pop();
  $("recallBtn").disabled = state.recall.length === 0;
  if (!id) return;
  try { await act(id, "recall"); } catch (e) { toast("Couldn't recall: " + e.message); }
}

// ---------- ready for pickup: names showing on the menu board; tap one when it's handed over ----------
const READY_MIN = 10; // same as the menu board
let readyDocs = [], readyUnsub = null;
const readyGone = new Set(); // tapped, waiting for the server to confirm
function drawReady() {
  const now = Date.now(), locId = state.location && state.location.id;
  const list = !state.location ? [] : readyDocs.filter((t) => t.status === "done" && !t.pickedUpAt && !readyGone.has(t.id)
    && (!locId || t.locationId === locId || t.squareLocationId === locId)
    && t.closedAt && now - t.closedAt.toMillis() < READY_MIN * 60000)
    .sort((a, b) => b.closedAt.toMillis() - a.closedAt.toMillis());
  $("ready").classList.toggle("hide", list.length === 0);
  document.body.classList.toggle("ready-on", list.length > 0);
  $("readyList").innerHTML = list.map((t) => {
    const nm = (String(t.customer || "").trim().split(/\s+/)[0] || "order").replace(/[&<>"']/g, "");
    const code = String(t.label || "").slice(-4).toUpperCase().replace(/[&<>"']/g, "");
    return `<button class="ready-n" type="button" data-ready="${t.id}" aria-label="${nm} ${code} picked up">${nm}<small>#${code}</small><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
  }).join("");
}
function watchReady() {
  if (readyUnsub) readyUnsub();
  readyUnsub = onSnapshot(query(collection(db, "kdsOrders"), where("closedAt", ">=", Timestamp.fromMillis(Date.now() - 60 * 60000))),
    (snap) => {
      readyDocs = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
      for (const id of [...readyGone]) { const t = readyDocs.find((x) => x.id === id); if (!t || t.pickedUpAt || t.status !== "done") readyGone.delete(id); }
      drawReady();
    }, () => {});
}
watchReady(); setInterval(watchReady, 30 * 60000); setInterval(drawReady, 20000);
$("readyList").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-ready]"); if (!b) return;
  const id = b.dataset.ready;
  readyGone.add(id); drawReady();
  try { await act(id, "pickedUp"); } catch (err) { readyGone.delete(id); drawReady(); toast("Couldn't clear: " + err.message); }
});

board.addEventListener("click", (e) => {
  const b = e.target.closest("[data-bump]");
  if (b) return bump(b.dataset.bump);
  const item = e.target.closest("[data-item]");
  if (item) {
    const id = item.dataset.id;
    const i = Number(item.dataset.item);
    const list = struck[id] || [];
    struck[id] = list.includes(i) ? list.filter((x) => x !== i) : [...list, i];
    store("kds-struck", struck);
    item.classList.toggle("struck");
    drawAllDay();
  }
});
$("recallBtn").addEventListener("click", recall);

// ---------- sound, screen, clock ----------
let audio = null, loud = null;
// New-ticket alarm: three sharp two-note rings at full volume, pushed through a limiter so it
// is as loud as the iPad can play without crackling.
function beep() {
  if (!state.sound || !audio) return;
  try { if (audio.state !== "running") audio.resume(); } catch (e) {}
  if (!loud) {
    loud = audio.createDynamicsCompressor();
    loud.threshold.value = -6; loud.knee.value = 0; loud.ratio.value = 20;
    loud.attack.value = 0.002; loud.release.value = 0.1;
    loud.connect(audio.destination);
  }
  const t0 = audio.currentTime + 0.02;
  [0, 0.5, 1].forEach((ring) => {
    [[0, 1047], [0.2, 1568]].forEach(([d, hz]) => {
      const at = t0 + ring + d;
      // a square wave cuts through kitchen noise; a second one an octave up adds bite
      [[hz, "square", 0.9], [hz * 2, "triangle", 0.5]].forEach(([f, type, vol]) => {
        const o = audio.createOscillator();
        const g = audio.createGain();
        o.type = type;
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(vol, at + 0.01);
        g.gain.setValueAtTime(vol, at + 0.15);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
        o.connect(g).connect(loud);
        o.start(at);
        o.stop(at + 0.21);
      });
    });
  });
}
$("soundBtn").addEventListener("click", () => {
  state.sound = !state.sound;
  $("soundBtn").textContent = state.sound ? "Sound on" : "Sound off";
  if (state.sound) beep();
});

let wakeLock = null;
async function keepAwake() {
  try { if ("wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen"); } catch (e) {}
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && wakeLock !== null) keepAwake();
});

function setConn(ok) { $("conn").className = "conn " + (ok ? "on" : "off"); }
window.addEventListener("offline", () => setConn(false));

let toastTimer;
function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 4000);
}

let lastLaterKey = "";
setInterval(() => {
  // re-draw when a pre-order reaches its show time
  const key = state.tickets.filter(isLater).map((t) => t.id).join(",");
  if (key !== lastLaterKey) { lastLaterKey = key; draw(); }
}, 30000);

setInterval(() => {
  $("clock").textContent = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  tickTimers(board, cfg.yellowAfterMin, cfg.redAfterMin);
}, 1000);

// ---------- location picker + start ----------
async function loadLocations() {
  const sel = $("locSelect");
  let locs = [];
  try {
    const res = await fetch(`${cfg.functionsBase}/kdsLocations`);
    locs = (await res.json()).locations || [];
  } catch (e) {
    toast("Couldn't load Square locations");
  }
  sel.innerHTML = "";
  for (const l of [...locs, { id: "", name: "All locations" }]) {
    const o = document.createElement("option");
    o.value = l.id;
    o.textContent = l.name;
    sel.appendChild(o);
  }
  if (state.location) {
    sel.value = state.location.id;
    const hit = locs.find((l) => l.id === state.location.id);
    if (hit && !state.location.name) { state.location.name = hit.name; showLocation(); }
  }
}

function showLocation() {
  $("locBtn").textContent = state.location
    ? (state.location.name || "This location")
    : "Choose location";
}

$("locBtn").addEventListener("click", () => $("start").classList.remove("hide"));
$("menuBtn").addEventListener("click", async () => {
  const { openDevMenu } = await import("./devmenu.js");
  openDevMenu({ current: "kds", locationName: state.location && state.location.name, onLocation: () => $("start").classList.remove("hide") });
});

$("startBtn").addEventListener("click", () => {
  const sel = $("locSelect");
  const opt = sel.options[sel.selectedIndex];
  state.location = { id: sel.value, name: opt ? opt.textContent : "" };
  store("kds-location", state.location);
  drawE86();
  showLocation();
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    audio.resume();
  } catch (e) {}
  keepAwake();
  $("start").classList.add("hide");
  listen();
  drawReady();
});

const logo = $("logo");
logo.src = cfg.logoUrl;
logo.onerror = () => { logo.style.display = "none"; };
showLocation();
loadLocations();

// ---------- upcoming pre-orders (view only, no bump) ----------
$("later").addEventListener("click", () => {
  $("upcoming").classList.remove("hide");
  draw();
});
$("upClose").addEventListener("click", () => $("upcoming").classList.add("hide"));

// ---------- 86 strip: items 86'd from the team app for this location ----------
let e86 = [];
onSnapshot(collection(db, "eighty6"), (snap) => { e86 = snap.docs.map((d) => d.data()); drawE86(); }, () => {});
function drawE86() {
  const el = document.getElementById("e86");
  if (!el) return;
  const now = Date.now();
  const locId = state.location && state.location.id;
  const list = e86.filter((e) => (!e.until || e.until > now) && (e.location === "all" || !locId || e.location === locId))
    .map((e) => e.name).sort();
  el.classList.toggle("hide", !list.length);
  el.innerHTML = list.length ? `<b>86</b>${list.map((n) => `<span>${n.replace(/[&<>]/g, "")}</span>`).join("")}` : "";
}
setInterval(drawE86, 60000);
