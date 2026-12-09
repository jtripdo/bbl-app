// AI flyers for Instagram: a branded 4:5 graphic made by Gemini's image model on Vertex AI
// (same Google Cloud billing as invoice reading). It always builds around a REAL BBL food photo:
// the one picked in the app, or one of the site's own sandwich photos.
class FlyerError extends Error {}
const MODELS = (process.env.FLYER_MODEL || "gemini-3-pro-image-preview,gemini-2.5-flash-image").split(",");
const SITE = "https://{{brand.site}}";
const FOOD = ["wholesale-bec.jpg", "wholesale-sec.jpg", "wholesale-sbec.jpg", "wholesale-ec.jpg", "wholesale-hero.jpg"];

async function fetchB64(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("fetch " + url + " " + r.status);
  return { mimeType: r.headers.get("content-type") || "image/jpeg", data: Buffer.from(await r.arrayBuffer()).toString("base64") };
}

async function make(b) {
  const text = String(b.text || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 600);
  if (!text) throw new FlyerError("Say what the flyer should announce.");
  const parts = [];
  const m = String(b.photo || "").match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (m) { if (m[2].length > 7_000_000) throw new FlyerError("That photo is too big."); parts.push({ inlineData: { mimeType: m[1], data: m[2] } }); }
  else parts.push({ inlineData: await fetchB64(`${SITE}/${FOOD[Math.floor(Math.random() * FOOD.length)]}`) });
  try { parts.push({ inlineData: await fetchB64(`${SITE}/logo.png`) }); } catch (e) { /* logo is optional */ }
  parts.push({ text:
    "Design a polished Instagram graphic (portrait 4:5) for Buttermilk Biscuit Lab, a scratch biscuit shop in Tampa.\n" +
    "THE FIRST IMAGE IS A REAL PHOTO OF OUR FOOD. Use it as the hero, large and front and center. Keep the food exactly as photographed: " +
    "do not redraw, restyle, add or invent any food. You may crop it, place it on a background, and add text and simple shapes around it.\n" +
    (parts.length > 2 ? "The second image is our logo; place it small and clean.\n" : "") +
    "Brand look: warm khaki #EDE3CC, near-black ink #1F1A14, butter yellow #F4B931, cream #FBF8F2. Bold, condensed, all-caps headline type; simple and confident, " +
    "like a good local restaurant's poster. Lots of breathing room. Not cluttered, not generic stock-ad looking, no clip art, no emojis, no QR codes.\n" +
    "Put this message on it, spelled EXACTLY as written (keep it short and readable; split into a headline and one or two smaller lines if needed):\n\"" + text + "\"\n" +
    "Add \"#weloveBBL\" small at the bottom. Don't add any other words, prices, dates or claims that aren't in the message." });
  const { applicationDefault } = require("firebase-admin/app");
  const token = (await applicationDefault().getAccessToken()).access_token;
  const project = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || JSON.parse(process.env.FIREBASE_CONFIG || "{}").projectId;
  let lastErr = "";
  for (const model of MODELS) {
    const url = `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/${model.trim()}:generateContent`;
    const r = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: "4:5" } } }) });
    const d = await r.json().catch(() => ({}));
    if (r.status === 404 || r.status === 400) { lastErr = `${model}: ${r.status} ${JSON.stringify(d).slice(0, 200)}`; continue; }
    if (r.status === 403) throw new FlyerError("AI images aren't turned on. Enable the Vertex AI API for the Firebase project.");
    if (r.status === 429) throw new FlyerError("The AI is busy. Try again in a minute.");
    if (!r.ok) { lastErr = `${model}: ${r.status}`; continue; }
    const img = (((d.candidates || [])[0] || {}).content || {}).parts?.find((p) => p.inlineData && p.inlineData.data);
    if (img) return { image: `data:${img.inlineData.mimeType || "image/png"};base64,${img.inlineData.data}`, model };
    lastErr = `${model}: no image`;
  }
  require("firebase-functions/logger").warn("AI flyer failed", { err: lastErr });
  throw new FlyerError("Couldn't make the flyer this time. Try again, or reword the message.");
}
module.exports = { make, FlyerError };
