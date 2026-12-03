// Where is a ZIP code or a pop-up spot? (Google Places, through the project's own Google account.)
// Answers are saved in "geoCache" so each place is looked up only once.
const crypto = require("crypto");
const { applicationDefault } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

const PROJECT = "{{brand.firebase.projectId}}";
const AREA = { rectangle: { low: { latitude: 26.6, longitude: -83.3 }, high: { latitude: 29.2, longitude: -81.2 } } };

async function point(text) {
  const q = String(text || "").trim().slice(0, 160);
  if (!q) return null;
  const key = crypto.createHash("sha1").update(q.toLowerCase()).digest("hex").slice(0, 32);
  const ref = getFirestore().collection("geoCache").doc(key);
  const c = await ref.get();
  if (c.exists) return c.data().lat == null ? null : { lat: c.data().lat, lng: c.data().lng };
  const tok = (await applicationDefault().getAccessToken()).access_token;
  const r = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: { authorization: `Bearer ${tok}`, "x-goog-user-project": PROJECT, "content-type": "application/json", "x-goog-fieldmask": "places.location" },
    body: JSON.stringify({ textQuery: /^\d{5}$/.test(q) ? `${q}, FL, USA` : q, regionCode: "us", locationBias: AREA, pageSize: 1 }),
  }).catch(() => null);
  if (!r || !r.ok) return null; // try again next time
  const d = await r.json().catch(() => ({}));
  const loc = d.places && d.places[0] && d.places[0].location;
  const p = loc ? { lat: loc.latitude, lng: loc.longitude } : null;
  await ref.set({ q, lat: p ? p.lat : null, lng: p ? p.lng : null, at: Date.now() }).catch(() => {});
  return p;
}

function miles(a, b) {
  const R = 3958.8, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Is someone who chose "within N miles of ZIP" close enough to this pop-up?
// No ZIP or "any distance" = yes. If a spot can't be found, everyone hears about it (better than missing it).
async function near(pref, ev) {
  if (!pref || !/^\d{5}$/.test(pref.zip || "") || !(Number(pref.miles) > 0)) return true;
  if (!ev) return true;
  const z = await point(pref.zip);
  return !z || miles(z, ev) <= Number(pref.miles);
}
const eventPoint = (e) => point(e.location || e.title || "");

module.exports = { point, miles, near, eventPoint };
