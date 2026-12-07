// Staff menu for the kitchen display, kiosk and TV menu board: switch to the team app,
// another device mode, change location or reload. One look and one set of choices everywhere.
const MODES = [
  ["team", "Team app", "app.html?mode=team"],
  ["kds", "Kitchen display", "kds.html"],
  ["kiosk", "Customer kiosk", "kiosk.html"],
  ["cashier", "Cashier register", "kiosk.html?mode=cashier"],
  ["board", "Menu board (TV)", "board.html"],
];

function css() {
  if (document.getElementById("devmenu-css")) return;
  const st = document.createElement("style");
  st.id = "devmenu-css";
  st.textContent = `
.dm-back{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;font-family:Inter,-apple-system,system-ui,sans-serif}
.dm{background:#1F1A14;color:#FBF8F2;border-radius:22px;width:min(420px,100%);padding:20px;display:flex;flex-direction:column;gap:8px;box-shadow:0 20px 60px rgba(0,0,0,.5)}
.dm h2{margin:0 0 4px;font-size:20px;display:flex;justify-content:space-between;align-items:center}
.dm .dm-x{background:none;border:0;color:#B9AE9C;font-size:28px;line-height:1;width:44px;height:44px;cursor:pointer}
.dm .dm-sub{color:#B9AE9C;font-size:12px;letter-spacing:.16em;text-transform:uppercase;margin:8px 2px 2px}
.dm button.dm-b{display:flex;justify-content:space-between;align-items:center;width:100%;min-height:52px;padding:0 16px;border-radius:14px;border:1px solid #3A3128;background:#2A231C;color:inherit;font:600 17px Inter,-apple-system,system-ui,sans-serif;cursor:pointer;text-align:left}
.dm button.dm-b.on{border-color:#F4B931;color:#F4B931}
.dm button.dm-b.main{background:#F4B931;color:#1F1A14;border-color:#F4B931}
.dm button.dm-b span{font-weight:400;font-size:13px;opacity:.75}`;
  document.head.appendChild(st);
}

// opts: { current: 'kds'|'kiosk'|'board', onLocation: fn (optional), locationName: string }
export function openDevMenu(opts = {}) {
  css();
  if (document.querySelector(".dm-back")) return;
  const wrap = document.createElement("div");
  wrap.className = "dm-back";
  wrap.innerHTML = `<div class="dm" role="dialog" aria-modal="true" aria-label="Staff menu">
    <h2>Staff menu <button class="dm-x" aria-label="Close">×</button></h2>
    <button class="dm-b main" data-go="team">Back to the team app</button>
    ${opts.onLocation ? `<button class="dm-b" data-act="loc">Change location <span>${opts.locationName || ""}</span></button>` : ""}
    <button class="dm-b" data-act="reload">Reload this screen</button>
    <div class="dm-sub">Use this device as</div>
    ${MODES.filter((m) => m[0] !== "team").map((m) => `<button class="dm-b ${m[0] === opts.current ? "on" : ""}" data-go="${m[0]}">${m[1]} ${m[0] === opts.current ? "<span>this screen</span>" : ""}</button>`).join("")}
  </div>`;
  const opened = Date.now();
  const close = () => { wrap.remove(); document.removeEventListener("keydown", onKey, true); };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  document.addEventListener("keydown", onKey, true);
  wrap.addEventListener("click", (e) => {
    // Lifting the finger after a press-and-hold sends a tap: ignore taps in the first moment.
    if (Date.now() - opened < 700) return;
    if (e.target === wrap || e.target.closest(".dm-x")) return close();
    const go = e.target.closest("[data-go]");
    if (go) {
      const m = MODES.find((x) => x[0] === go.dataset.go);
      try { localStorage.setItem("bblMode", m[0]); } catch (x) {}
      location.href = m[2];
      return;
    }
    const act = e.target.closest("[data-act]");
    if (!act) return;
    if (act.dataset.act === "reload") location.reload();
    if (act.dataset.act === "loc") { close(); opts.onLocation(); }
  });
  document.body.appendChild(wrap);
  const first = wrap.querySelector(".dm-b");
  if (first) first.focus();
}
