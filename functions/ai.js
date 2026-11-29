// Small Gemini (Vertex AI) helper for writing text, billed to the Firebase project.
const MODELS = (process.env.TEXT_MODEL || "gemini-3.5-flash,gemini-2.5-flash").split(",");
class AiError extends Error {}

async function generate(parts, { temperature = 0.8, maxTokens = 800 } = {}) {
  const { applicationDefault } = require("firebase-admin/app");
  const token = (await applicationDefault().getAccessToken()).access_token;
  const project = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || JSON.parse(process.env.FIREBASE_CONFIG || "{}").projectId;
  let lastErr = "";
  for (const model of MODELS) {
    const url = `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/${model.trim()}:generateContent`;
    const r = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { temperature, maxOutputTokens: maxTokens } }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.status === 404) { lastErr = `model ${model} not found`; continue; }
    if (r.status === 403) throw new AiError("AI isn't turned on yet. Enable the Vertex AI API for the Firebase project.");
    if (!r.ok) throw new AiError(`AI error ${r.status}. Try again in a minute.`);
    const text = (((d.candidates || [])[0] || {}).content || {}).parts?.map((p) => p.text || "").join("").trim() || "";
    if (text) return text;
    lastErr = "empty answer";
  }
  throw new AiError("The AI couldn't write that right now (" + lastErr + "). Try again.");
}

const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, n);
const TONES = {
  fun: "warm, playful and friendly, like a neighborhood spot talking to regulars",
  short: "short and punchy: 2 or 3 lines before the hashtags",
  hype: "high-energy and exciting, building hype so people show up early",
};

// Instagram caption for a pop-up (or any post). b: { event:{name,date,day,time,location,preorder}, tone, photo, note, current }
async function caption(b) {
  const e = b.event || {};
  const tone = TONES[b.tone] || TONES.fun;
  const facts = [
    e.name && `Event: ${clean(e.name, 120)}`,
    e.day && `When: ${clean(e.day, 80)}${e.time ? ", " + clean(e.time, 60) : ""}`,
    e.location && `Where: ${clean(e.location, 160)}`,
    e.preorder !== false && "Pre-ordering is open at the link in our bio ({{brand.domain}})",
    "BBL Rewards members earn double points at pop-ups",
    b.note && `Owner's note to work in: ${clean(b.note, 300)}`,
  ].filter(Boolean).join("\n");
  const parts = [];
  const m = /^data:(image\/jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.photo || ""));
  if (m && m[2].length < 400000) parts.push({ inlineData: { mimeType: m[1], data: m[2] } });
  parts.push({ text:
    "Write one Instagram caption for {{brand.name}} (@{{brand.instagram}}), a Tampa biscuit sandwich spot that does pop-ups and catering. " +
    `Tone: ${tone}. Use a few emojis, no more than one per line. ` +
    "Only use the facts below. Never invent menu items, prices, dates, times or places. " +
    (m ? "A photo is attached: you may describe what's visibly in it, but don't name items you can't see clearly. " : "") +
    "Keep the date, time and place easy to spot on their own lines. " +
    "End with a blank line and these hashtags: #{{brand.tagline}} #buttermilkbiscuitlab #tampa #tampafood #tampaeats #biscuits #popup #tampabay. " +
    "Reply with the caption only, no quotes or notes.\n\n" + facts });
  const text = await generate(parts, { temperature: 0.9 });
  return { caption: text.replace(/^["']|["']$/g, "").slice(0, 2200) };
}

module.exports = { generate, caption, AiError };
