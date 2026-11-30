// Customer app (BBL app on the home screen): the bottom tab bar, shown on the app screen,
// the order page, and any site page opened from inside the app.
export function appAcct() { try { return JSON.parse(localStorage.getItem("bbl-app") || "null"); } catch (e) { return null; } }
export function setAcct(a) { try { if (a) localStorage.setItem("bbl-app", JSON.stringify(a)); else localStorage.removeItem("bbl-app"); } catch (e) {} }
export function isStandalone() { return (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true; }
// Inside the app: installed on the home screen and signed in (or sent here by the app with ?app=1).
export function inApp() {
  const a = appAcct();
  if (!a || !a.token) return false;
  const q = new URLSearchParams(location.search).get("app") === "1";
  if (q) { try { sessionStorage.setItem("bbl-in-app", "1"); } catch (e) {} }
  let s = false; try { s = sessionStorage.getItem("bbl-in-app") === "1"; } catch (e) {}
  return isStandalone() || q || s;
}
const I = {
  home: '<path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  order: '<path d="M4 7h16l-1.5 11a2 2 0 0 1-2 1.7H7.5a2 2 0 0 1-2-1.7z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
  popups: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  catering: '<path d="M3 17h18M5 17a7 7 0 0 1 14 0"/><path d="M12 7V5M10 5h4"/>',
  rewards: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
};
const TABS = [["home", "Home", "bbl.html#home"], ["popups", "Pop-ups", "bbl.html#popups"], ["order", "Order", "order.html?app=1"], ["rewards", "Rewards", "bbl.html#rewards"], ["more", "More", "bbl.html#more"]];
export function mountTabBar(active, onTab) {
  if (document.getElementById("bblTabs")) return;
  const st = document.createElement("style");
  st.textContent = `#bblTabs{position:fixed;left:0;right:0;bottom:0;z-index:60;display:flex;background:#1F1A14;padding:6px 4px calc(6px + env(safe-area-inset-bottom));box-shadow:0 -6px 20px rgba(0,0,0,.12)}
  #bblTabs a{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:3px;color:#B8AD98;text-decoration:none;font:600 11px Inter,system-ui,sans-serif;padding:6px 0;border-radius:12px;white-space:nowrap}
  #bblTabs a.on{color:#F4B931}#bblTabs svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linejoin:round;stroke-linecap:round}
  #bblTabs a[data-t=order]{color:#1F1A14;background:#F4B931;margin:-14px 4px 0;border-radius:18px;padding:10px 0 7px;box-shadow:0 4px 14px rgba(244,185,49,.45)}
  body.bbl-in-app{padding-bottom:calc(84px + env(safe-area-inset-bottom))!important}
  body.bbl-in-app .site-foot,body.bbl-in-app footer.foot,body.bbl-in-app .site-nav,body.bbl-in-app nav.nav{display:none!important}
  body.bbl-in-app .cartbar{bottom:calc(76px + env(safe-area-inset-bottom))!important}`;
  document.head.appendChild(st);
  const nav = document.createElement("nav");
  nav.id = "bblTabs"; nav.setAttribute("aria-label", "BBL app");
  nav.innerHTML = TABS.map(([k, label, href]) => `<a href="${href}" data-t="${k}" class="${k === active ? "on" : ""}" ${k === active ? 'aria-current="page"' : ""}><svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>${label}</a>`).join("");
  if (onTab) nav.addEventListener("click", (e) => { const a = e.target.closest("a"); if (a && a.getAttribute("href").startsWith("bbl.html#") && location.pathname.endsWith("bbl.html")) { e.preventDefault(); onTab(a.dataset.t); } });
  document.body.appendChild(nav);
  document.body.classList.add("bbl-in-app");
}
export function setActive(t) { document.querySelectorAll("#bblTabs a").forEach((a) => { a.classList.toggle("on", a.dataset.t === t); if (a.dataset.t === t) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); }); }
// The app's links on the website stay hidden until the owner taps "Go live" in the team app.
export async function appIsLive() {
  try { const c = JSON.parse(sessionStorage.getItem("bbl-app-live") || "null"); if (c && Date.now() - c.at < 600000) return c.live; } catch (e) {}
  try {
    const { functionsBase } = await import("./kiosk-config.js");
    const r = await fetch(`${functionsBase}/rewards`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "appOffer" }) });
    const live = r.ok ? !!(await r.json()).live : false;
    try { sessionStorage.setItem("bbl-app-live", JSON.stringify({ live, at: Date.now() })); } catch (e) {}
    return live;
  } catch (e) { return false; }
}
const reveal = () => document.querySelectorAll(".app-link[hidden]").forEach((a) => a.removeAttribute("hidden"));
if (document.querySelector(".app-link") || document.readyState === "loading") appIsLive().then((l) => { if (!l) return; if (document.readyState === "loading") addEventListener("DOMContentLoaded", reveal); else reveal(); });

// Site pages (catering, gift cards, pop-ups…) opened from inside the app get the tab bar too.
if (!/\/(bbl|order)\.html$/.test(location.pathname) && inApp()) {
  const go = () => mountTabBar(/popups/.test(location.pathname) ? "popups" : /rewards/.test(location.pathname) ? "rewards" : "more");
  if (document.body) go(); else addEventListener("DOMContentLoaded", go);
}
