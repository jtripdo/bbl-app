// Counter closed days (set in the team app → Online ordering → Closed days; stored in site/closed).
// Hides Pasta Packs dates from the pop-up lists and shows a short notice on the website.
import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { firebaseConfig } from "./kds-config.js";

let p;
export function closedDates() {
  if (!p) {
    p = getDoc(doc(getFirestore(getApps()[0] || initializeApp(firebaseConfig)), "site", "closed"))
      .then((d) => (d.exists() && Array.isArray(d.data().dates) ? { dates: d.data().dates, note: d.data().note || "" } : { dates: [], note: "" }))
      .catch(() => ({ dates: [], note: "" }));
  }
  return p;
}

export const atCounter = (e) => /pasta\s*packs|4334\s+s\.?\s+manhattan/i.test(`${e.location || ""} ${e.title || ""}`);
export const closedEvent = (e, dates) => dates.includes(e.date) && atCounter(e);

const keyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const label = (k) => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }); };

// "Sat, Dec 5 & Sun, Dec 6" for closed days from today through the next 9 days.
export async function closedSoon() {
  const { dates, note } = await closedDates();
  const t = new Date(); const from = keyOf(t); t.setDate(t.getDate() + 9); const to = keyOf(t);
  const soon = dates.filter((k) => k >= from && k <= to).sort();
  if (!soon.length) return null;
  const list = soon.length === 1 ? label(soon[0]) : soon.slice(0, -1).map(label).join(", ") + " & " + label(soon[soon.length - 1]);
  return { list, note };
}

// A slim notice at the top of the page.
export async function mountClosedNotice() {
  const c = await closedSoon();
  if (!c || document.getElementById("closedNotice")) return;
  const el = document.createElement("div");
  el.id = "closedNotice";
  el.style.cssText = "background:#1F1A14;color:#FBF8F2;text-align:center;padding:12px 18px;font-size:17px;line-height:1.35";
  el.innerHTML = `The counter at Pasta Packs is closed <b style="color:#F4B931">${c.list}</b>. ${c.note ? c.note.replace(/[<>&]/g, "") + " " : ""}<a href="popups.html" style="color:#F4B931;text-decoration:underline">Find us at a pop-up →</a>`;
  document.body.insertBefore(el, document.body.firstChild);
}
