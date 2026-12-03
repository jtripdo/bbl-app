// Reads photos or PDFs of business paperwork (payroll registers, bills) with Gemini on Vertex AI,
// returning JSON in the shape asked for. Same setup as invoice scanning, billed to the Firebase project.
class ReadError extends Error {}
const MODELS = (process.env.INVOICE_MODEL || "gemini-3.5-flash,gemini-2.5-flash").split(",");

// files: [{ data: "data:image/jpeg;base64,..." | "data:application/pdf;base64,..." }]
async function read(files, prompt, schema, opts = {}) {
  const parts = [];
  for (const f of (Array.isArray(files) ? files : []).slice(0, 6)) {
    const m = String(f && f.data || "").match(/^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) throw new ReadError("Use a photo (JPG/PNG) or a PDF.");
    if (m[2].length > 14_000_000) throw new ReadError("That file is too big. Try a smaller PDF or fewer pages.");
    parts.push({ inlineData: { mimeType: m[1], data: m[2] } });
  }
  if (!parts.length && !opts.textOnly) throw new ReadError("Add a photo or PDF first.");
  parts.push({ text: prompt });
  const { applicationDefault } = require("firebase-admin/app");
  const token = (await applicationDefault().getAccessToken()).access_token;
  const project = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || JSON.parse(process.env.FIREBASE_CONFIG || "{}").projectId;
  let lastErr = "";
  for (const model of MODELS) {
    const url = `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/${model.trim()}:generateContent`;
    const r = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature: 0 } }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.status === 404) { lastErr = `model ${model} not found`; continue; }
    if (r.status === 403) throw new ReadError("Document reading isn't turned on. Enable the Vertex AI API for the Firebase project.");
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${JSON.stringify(d).slice(0, 300)}`);
    const text = (((d.candidates || [])[0] || {}).content || {}).parts?.map((p) => p.text || "").join("") || "";
    try { return JSON.parse(text); } catch (e) { throw new ReadError("Couldn't read that. Try a clearer photo or the PDF."); }
  }
  throw new Error("No document model available: " + lastErr);
}

module.exports = { read, ReadError };
