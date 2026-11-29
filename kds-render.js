// Draws tickets on the board and keeps their timers running.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));

const TYPES = { PICKUP: "Pickup", DELIVERY: "Delivery", SHIPMENT: "Shipping", DINE_IN: "Dine in" };

export function startMs(t) {
  if (t.receivedAt && t.receivedAt.toMillis) return t.receivedAt.toMillis();
  const p = Date.parse(t.createdAt);
  return Number.isFinite(p) ? p : Date.now();
}

function dueText(iso) {
  const d = new Date(iso);
  if (!iso || isNaN(d)) return "";
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const sameDay = d.toDateString() === new Date().toDateString();
  return "Due " + (sameDay ? time : d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) + " " + time);
}

export const itemKey = (it) => (it.name || "") + (it.variation ? " · " + it.variation : "");

// "All Day": how many of each item are on the open tickets, not counting crossed-off lines.
export function allDay(tickets, struckMap) {
  const m = new Map();
  for (const t of tickets) {
    const s = struckMap[t.id] || [];
    (t.items || []).forEach((it, i) => {
      if (s.includes(i)) return;
      const q = Number(it.qty) || 1, key = itemKey(it);
      const row = m.get(key) || { key, name: it.name || "", variation: it.variation || "", qty: 0, tickets: 0, mods: new Map() };
      row.qty += q; row.tickets += 1;
      for (const mod of it.modifiers || []) row.mods.set(mod, (row.mods.get(mod) || 0) + q);
      m.set(key, row);
    });
  }
  return [...m.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
}

export function renderAllDay(el, rows, picked) {
  el.innerHTML = rows.length ? rows.map((r) => `<li><button type="button" class="ad-row${r.key === picked ? " on" : ""}" data-key="${esc(r.key)}">
    <span class="ad-q">${r.qty}</span><span class="ad-n">${esc(r.name)}${r.variation ? ` <span class="var">${esc(r.variation)}</span>` : ""}
    ${[...r.mods].sort((a, b) => b[1] - a[1]).map(([mod, n]) => `<span class="ad-m">${n} × ${esc(mod)}</span>`).join("")}</span>
    <span class="ad-t">${r.tickets} tkt</span></button></li>`).join("")
    : `<li class="ad-none">Nothing to make right now.</li>`;
}

function itemHtml(t, it, i, struck) {
  const mods = (it.modifiers || []).map((m) => `<div class="mod">${esc(m)}</div>`).join("");
  const variation = it.variation ? ` <span class="var">${esc(it.variation)}</span>` : "";
  const note = it.note ? `<div class="inote">${esc(it.note)}</div>` : "";
  return `<li class="item${struck.includes(i) ? " struck" : ""}" data-id="${esc(t.id)}" data-item="${i}" data-key="${esc(itemKey(it))}">
    <span class="qty">${esc(it.qty)}x</span>
    <div><div class="name">${esc(it.name)}${variation}</div>${mods}${note}</div>
  </li>`;
}

function liveAtText(t, showMin) {
  const at = new Date(Date.parse(t.dueAt) - showMin * 60000);
  const sameDay = at.toDateString() === new Date().toDateString();
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return "Goes live " + (sameDay ? time : at.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }) + " " + time);
}

function ticketHtml(t, struck, opts = {}) {
  const meta = [t.source, TYPES[t.fulfillmentType], t.customer, dueText(t.dueAt)]
    .filter(Boolean).map(esc).join(" · ");
  const note = t.note ? `<div class="tnote">${esc(t.note)}</div>` : "";
  const items = (t.items || []).map((it, i) => itemHtml(t, it, i, struck)).join("");
  return `<article class="ticket${t._new ? " fresh" : ""}${opts.upcoming ? " upcoming" : ""}" data-start="${startMs(t)}">
    <div class="thead"><span class="tnum">#${esc(t.label)}</span><span class="timer">${opts.upcoming ? "PRE-ORDER" : "0:00"}</span></div>
    <div class="tmeta">${meta}</div>
    ${note}
    <ul class="items">${items}</ul>
    ${opts.upcoming
      ? `<div class="golive">${esc(liveAtText(t, opts.showMin || 10))}</div>`
      : `<button class="bump" data-bump="${esc(t.id)}">BUMP</button>`}
  </article>`;
}

// Read-only list of upcoming pre-orders (no bump, no timer colors).
export function renderUpcoming(el, tickets, showMin) {
  el.innerHTML = tickets.length
    ? tickets.map((t) => ticketHtml(t, [], { upcoming: true, showMin })).join("")
    : `<p class="up-empty">No upcoming pre-orders.</p>`;
}

export function renderBoard(board, tickets, struckMap) {
  board.innerHTML = tickets.map((t) => ticketHtml(t, struckMap[t.id] || [])).join("");
}

function fmt(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function tickTimers(board, yellowMin, redMin) {
  const now = Date.now();
  board.querySelectorAll(".ticket").forEach((el) => {
    const age = now - Number(el.dataset.start);
    el.querySelector(".timer").textContent = fmt(age);
    el.classList.toggle("late", age >= redMin * 60000);
    el.classList.toggle("warn", age >= yellowMin * 60000 && age < redMin * 60000);
  });
}
