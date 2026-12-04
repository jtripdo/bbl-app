// Shows upcoming BBL pop-ups on the catering area pages. Pop-ups in that area
// (matched by town name) come first; otherwise the next few anywhere.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, collection, query, where, getDocs } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore-lite.js";
import { firebaseConfig } from "./kds-config.js";

const box = document.getElementById("areaPops");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const t12 = (t) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`; };
const d = new Date();
const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

(async () => {
  if (!box) return;
  try {
    const towns = JSON.parse(box.dataset.towns || "[]").map((t) => t.toLowerCase().replace(/[’']/g, ""));
    const snap = await getDocs(query(collection(getFirestore(initializeApp(firebaseConfig)), "events"), where("popup", "==", true)));
    const evs = snap.docs.map((x) => x.data())
      .filter((e) => e.active !== false && /^\d{4}-\d{2}-\d{2}$/.test(e.date || "") && e.date >= today)
      .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
    if (!evs.length) return;
    const text = (e) => `${e.title || ""} ${e.location || ""}`.toLowerCase().replace(/[’']/g, "");
    const near = evs.filter((e) => towns.some((t) => text(e).includes(t)));
    const list = (near.length ? near : evs).slice(0, 3);
    if (!near.length) document.getElementById("areaPopsTitle").textContent = "Our next pop-ups.";
    document.getElementById("areaPopsList").innerHTML = list.map((e) => {
      const day = new Date(e.date + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
      return `<a href="popups.html?date=${e.date}"><b>${esc(day)}${e.time ? " · " + t12(e.time) : ""}</b><br>${esc(e.title || "Pop-up")}${e.location ? " · " + esc(e.location) : ""}</a>`;
    }).join("");
    box.classList.remove("hide");
  } catch { /* leave hidden */ }
})();
