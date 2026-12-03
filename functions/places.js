// Address suggestions as people type (Google Places API, "New" version).
// Runs through this project's own Google account (no API key in the pages): the function's service
// account signs the request. Suggestions are limited to the Tampa Bay service area.
const { applicationDefault } = require("firebase-admin/app");

const PROJECT = "{{brand.firebase.projectId}}";
const TAMPA = { latitude: 27.9506, longitude: -82.4572 };
let enabledTried = false;

async function token() {
  const t = await applicationDefault().getAccessToken();
  return t.access_token;
}

// First use: switch on the Places API for this project (the function's account is allowed to).
async function enableApi(tok) {
  if (enabledTried) return;
  enabledTried = true;
  await fetch(`https://serviceusage.googleapis.com/v1/projects/${PROJECT}/services/places.googleapis.com:enable`, {
    method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: "{}",
  }).catch(() => {});
}

const clean = (s) => String(s || "").replace(/, USA$/, "").trim();

async function autocomplete(b) {
  const input = String(b.q || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 120);
  if (input.length < 3) return { items: [] };
  const session = String(b.s || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 40);
  const tok = await token();
  const call = () => fetch("https://places.googleapis.com/v1/places:autocomplete", {
    method: "POST",
    headers: { authorization: `Bearer ${tok}`, "x-goog-user-project": PROJECT, "content-type": "application/json",
      "x-goog-fieldmask": "suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat,suggestions.placePrediction.placeId" },
    body: JSON.stringify({ input, includedRegionCodes: ["us"], languageCode: "en",
      locationRestriction: { rectangle: { low: { latitude: 26.6, longitude: -83.3 }, high: { latitude: 29.2, longitude: -81.2 } } }, origin: TAMPA, ...(session ? { sessionToken: session } : {}) }),
  });
  let r = await call();
  if (r.status === 403) { // API not switched on yet: turn it on, then try again shortly
    await enableApi(tok);
    await new Promise((ok) => setTimeout(ok, 4000));
    r = await call();
  }
  if (!r.ok) return { items: [], off: true };
  const d = await r.json().catch(() => ({}));
  const items = (d.suggestions || []).map((s) => s.placePrediction).filter(Boolean).slice(0, 5).map((p) => ({
    text: clean(p.text && p.text.text),
    main: (p.structuredFormat && p.structuredFormat.mainText && p.structuredFormat.mainText.text) || "",
    sub: clean(p.structuredFormat && p.structuredFormat.secondaryText && p.structuredFormat.secondaryText.text),
  })).filter((x) => x.text);
  return { items };
}

module.exports = { autocomplete };
