// The shipping shop. api(action, body) talks to the server; the test version passes in a pretend one.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const usd = (c) => "$" + (c / 100).toFixed(2).replace(/\.00$/, "");
const FIELDS = [["name", "Send to (full name)", "", "name"], ["street", "Street address", "", "address-line1"], ["apt", "Apt or suite (optional)", "", "address-line2"], ["city", "City", "h", "address-level2"], ["state", "State", "", "address-level1"], ["zip", "ZIP code", "", "postal-code"], ["email", "Your email", "h", "email"], ["phone", "Your phone", "h", "tel"]];

export async function mountShop(root, api, opt = {}) {
  const phone = opt.phone || "", S = { lines: {}, f: {}, shipDate: "", gift: "", q: null };
  try { Object.assign(S, JSON.parse(sessionStorage.getItem("bblShip") || "{}"), { q: null }); } catch (e) { /* private mode */ }
  const save = () => { try { sessionStorage.setItem("bblShip", JSON.stringify({ lines: S.lines, f: S.f, shipDate: S.shipDate, gift: S.gift })); } catch (e) { /* private mode */ } };
  if (opt.paid) {
    try { sessionStorage.removeItem("bblShip"); } catch (e) { /* private mode */ }
    root.innerHTML = `<div class="wrap narrow sh"><h2>thank you. your box is on the schedule.</h2><p>We'll email you now to confirm, and again with tracking the day it leaves Tampa.</p><p>Wrong address? Reply to that email before Sunday at 8 PM Eastern.</p><p><button class="btn butter" id="shAgain">Send another box</button></p></div>`;
    root.querySelector("#shAgain").onclick = opt.again || (() => { location.href = "ship.html"; });
    return;
  }
  let D;
  try { D = await api("shipView"); } catch (e) { root.innerHTML = `<div class="wrap narrow sh"><p>${esc(e.message)}</p></div>`; return; }
  for (const k of Object.keys(S.lines)) if (!D.items.some((i) => i.key === k && i.on)) delete S.lines[k];
  if (!D.dates.some((d) => d.date === S.shipDate)) S.shipDate = (D.dates[0] || {}).date || "";
  const $ = (id) => root.querySelector("#" + id);
  const selling = D.open && D.dates.length > 0;

  root.innerHTML = `
  <section class="sh-hero"><div class="wrap"><h1>biscuits, by mail.</h1><p>Scratch-made in Tampa. Baked, frozen and shipped to your door.</p></div>
    <img src="${esc(opt.img || "ship-hero.jpg")}" alt="A golden buttermilk biscuit with jam dripping off the bottom"></section>
  <div class="wrap narrow sh">
    ${selling ? "" : `<h2>${D.open ? "sold out for now." : "almost ready."}</h2><p>${D.open ? "Every box for the next few weeks is spoken for. Check back Monday." : `We're not shipping yet. Until then, order ahead for pickup in Tampa.`}</p><p><a class="btn butter" href="order.html">Order for pickup</a></p>`}
    <h2>pick your box</h2><div id="shItems"></div>
    ${selling ? `
    <h2>where's it going?</h2>
    <div class="sh-grid">${FIELDS.map(([k, l, c, ac]) => `<label class="${k === "city" ? "h" : k === "state" || k === "zip" ? "q" : c}" ${k === "state" ? 'style="grid-column:span 1"' : k === "zip" ? 'style="grid-column:span 2"' : ""}>${l}<input id="sh_${k}" autocomplete="${k === "email" || k === "phone" ? ac : "shipping " + ac}" ${k === "zip" ? 'inputmode="numeric" maxlength="5"' : k === "state" ? 'maxlength="2" autocapitalize="characters"' : k === "email" ? 'type="email" inputmode="email"' : k === "phone" ? 'type="tel"' : ""} value="${esc(S.f[k])}"></label>`).join("")}</div>
    <h2>when should it ship?</h2>
    <div class="sh-days" id="shDays"></div>
    <p>We ship on Mondays so nothing sits in a truck over a weekend. Most boxes land by Wednesday.</p>
    <label>Gift note (optional)<textarea id="shGift" rows="2" maxlength="200">${esc(S.gift)}</textarea></label>
    <div class="sh-sum" id="shSum" hidden></div>` : ""}
    <h2>good to know</h2>
    <details><summary>What shows up?</summary><p>Fully baked biscuits, frozen, in an insulated box with cold packs. They may be soft and cool by the time they reach you. That's normal.</p></details>
    <details><summary>How do I warm them?</summary><p>Straight from the freezer: 325°F for 15 to 18 minutes, until hot in the middle. Brush the tops with butter. The card in the box has the steps too.</p></details>
    <details><summary>How long do they keep?</summary><p>Freeze them the day they arrive and eat them within 2 months. In the fridge, eat them within 2 days.</p></details>
    <details><summary>Where do you ship?</summary><p>The lower 48 states. Florida and Georgia: ${usd(D.rates.near)} a box. Everywhere else: ${usd(D.rates.far)}. One shipping box holds up to 2 dozen.</p></details>
    <details><summary>Something went wrong?</summary><p>Send us a photo within 24 hours of delivery and we'll replace it or refund you. Call or text ${esc(phone)}.</p></details>
  </div>
  ${selling ? `<div class="sh-pay"><span id="shTot">Pick your box</span><button id="shBtn" disabled>Pay</button></div>` : ""}`;

  function items() {
    $("shItems").innerHTML = D.items.map((i) => {
      const n = S.lines[i.key] || 0, lead = i.key === "box" && i.on;
      const what = i.what.replace("our jam of the month", `our ${D.jam} jam`);
      return `<div class="sh-item ${lead ? "lead" : ""} ${i.on ? "" : "off"}"><div><b>${esc(i.name)}</b><span>${esc(what)}</span><span class="pr">${i.on ? usd(i.price) : "Coming soon"}</span></div>
      ${i.on && selling ? (n ? `<div class="sh-step"><button data-d="-1" data-k="${i.key}" aria-label="Remove one ${esc(i.name)}">−</button><i>${n}</i><button data-d="1" data-k="${i.key}" aria-label="Add one ${esc(i.name)}">+</button></div>` : `<button class="btn ink sm" data-d="1" data-k="${i.key}">Add</button>`) : ""}</div>`;
    }).join("");
  }
  function days() { $("shDays").innerHTML = D.dates.map((d) => `<button data-day="${d.date}" class="${d.date === S.shipDate ? "on" : ""}" aria-pressed="${d.date === S.shipDate}">${esc(d.label)}${d.left <= 5 ? `<small>${d.left} dozen left</small>` : ""}</button>`).join(""); }
  let msg = "", timer;
  function draw() {
    const q = S.q, n = Object.values(S.lines).reduce((a, b) => a + b, 0);
    $("shSum").hidden = !q;
    if (q) $("shSum").innerHTML = q.lines.map((l) => `<div><span>${l.qty} × ${esc(l.name)}</span><span>${usd(l.each * l.qty)}</span></div>`).join("") + `<div><span>Shipping${q.parcels > 1 ? ` (${q.parcels} boxes)` : ""}</span><span>${q.shipping == null ? "Add your ZIP" : usd(q.shipping)}</span></div>` + (q.total == null ? "" : `<div class="tot"><span>Total</span><span>${usd(q.total)}</span></div>`);
    $("shErr").textContent = msg;
    $("shTot").textContent = !n ? "Pick your box" : q ? usd(q.total == null ? q.subtotal : q.total) + (q.total == null ? " + shipping" : "") : "";
    $("shBtn").disabled = !q || q.total == null;
  }
  let seq = 0;
  function quote() {
    clearTimeout(timer); S.q = null; msg = ""; save(); draw();
    if (!Object.keys(S.lines).length) return;
    const my = ++seq;
    timer = setTimeout(async () => {
      const zip = (S.f.zip || "").trim();
      try { const q = await api("shipQuote", { lines: S.lines, zip: zip.length === 5 ? zip : "" }); if (my !== seq) return; S.q = q; msg = ""; } catch (e) { if (my !== seq) return; msg = e.message; }
      draw();
    }, 200);
  }
  items();
  if (!selling) return;
  $("shSum").insertAdjacentHTML("afterend", `<p class="sh-err" id="shErr" role="alert"></p>`);
  days(); quote();
  $("shItems").onclick = (e) => { const b = e.target.closest("[data-k]"); if (!b) return; const k = b.dataset.k, v = (S.lines[k] || 0) + +b.dataset.d; if (v > 0) S.lines[k] = v; else delete S.lines[k]; items(); quote(); };
  $("shDays").onclick = (e) => { const b = e.target.closest("[data-day]"); if (b) { S.shipDate = b.dataset.day; save(); days(); } };
  $("shGift").oninput = (e) => { S.gift = e.target.value; save(); };
  for (const [k] of FIELDS) { const el = $("sh_" + k), on = () => { if (S.f[k] === el.value) return; S.f[k] = el.value; save(); if (k === "zip") quote(); }; el.oninput = on; el.onchange = on; }
  let key = null, keyFor = "";
  $("shBtn").onclick = async () => {
    const b = $("shBtn");
    for (const [k, l] of FIELDS) if (k !== "apt" && !(S.f[k] || "").trim()) { msg = `Add: ${l.toLowerCase()}.`; draw(); $("sh_" + k).focus(); return; }
    b.disabled = true; b.textContent = "Opening checkout…";
    try {
      const { email, phone: ph, ...to } = S.f, body = { lines: S.lines, to, email, phone: ph, shipDate: S.shipDate, gift: S.gift };
      const same = JSON.stringify(body);
      if (same !== keyFor) { key = crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(36).slice(2, 12); keyFor = same; }
      const r = await api("shipOrder", { key, ...body });
      if (opt.go) opt.go(r); else location.href = r.url;
    } catch (e) { msg = e.message; }
    b.textContent = "Pay"; draw();
    if (msg) $("shErr").scrollIntoView({ block: "center" });
  };
}
