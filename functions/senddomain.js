// Sending address on the short website domain (info@<site>).
// Emails keep going out from the old address (brand.emailSend) until Brevo has verified the short domain;
// then this switches the sender in settings/email.from and alerts the owner. Nothing changes before that.
const { getFirestore } = require("firebase-admin/firestore");

const DOMAIN = "{{brand.site}}";
const FROM = "{{brand.email}}";
const settings = () => getFirestore().collection("settings").doc("sendDomain");
const hdr = () => ({ "api-key": process.env.BREVO_API_KEY, accept: "application/json", "content-type": "application/json" });

// Brevo gives full host names; Squarespace wants them without the domain ("@" for the domain itself).
function squareName(host) {
  const h = String(host || "").trim().replace(/\.$/, "").toLowerCase();
  if (!h || h === "@" || h === DOMAIN) return "@";
  if (h.endsWith("." + DOMAIN)) return h.slice(0, -(DOMAIN.length + 1));
  return h;
}

class DomainError extends Error {}
async function getDomain(create) {
  if (!process.env.BREVO_API_KEY) throw new DomainError("Email isn't set up yet (BREVO_API_KEY missing).");
  const get = () => fetch(`https://api.brevo.com/v3/senders/domains/${DOMAIN}`, { headers: hdr() });
  let r = await get();
  if (!r.ok && create) {
    // Not in Brevo yet: add it. Brevo's answer already lists the records, so use that if the lookup isn't ready.
    const c = await fetch("https://api.brevo.com/v3/senders/domains", { method: "POST", headers: hdr(), body: JSON.stringify({ name: DOMAIN }) });
    const cd = await c.json().catch(() => ({}));
    if (c.ok && (cd.dns_records || cd.dnsRecords)) return cd;
    r = await get();
    if (!r.ok && !c.ok) throw new DomainError(`Brevo said: ${cd.message || cd.code || c.status}`);
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new DomainError(`Brevo said: ${d.message || d.code || r.status}`);
  return d;
}

// Records to add in Squarespace (new records only: SPF and DMARC are skipped when they'd clash with records already there).
async function records() {
  const d = await getDomain(true);
  const recs = [];
  const walk = (o) => { for (const v of Object.values(o || {})) { if (v && typeof v === "object" && (v.value || v.host_name)) recs.push(v); else if (v && typeof v === "object") walk(v); } };
  walk(d.dns_records || d.dnsRecords || {});
  // A domain can only have one DMARC record; Squarespace already adds one, so never ask for a second.
  let hasDmarc = false;
  try { hasDmarc = (await require("dns").promises.resolveTxt(`_dmarc.${DOMAIN}`)).some((t) => /^v=DMARC1/i.test(t.join(""))); } catch (e) { /* none */ }
  await settings().set({ pending: true, since: Date.now() }, { merge: true });
  return {
    domain: DOMAIN, from: FROM, authenticated: !!(d.authenticated || d.verified),
    records: recs.filter((x) => !/^v=spf1/i.test(String(x.value || "")) && !(hasDmarc && /^v=DMARC1/i.test(String(x.value || ""))))
      .map((x) => ({ type: String(x.type || "TXT").toUpperCase(), name: squareName(x.host_name || x.hostName), data: String(x.value || ""), ok: !!x.status })),
  };
}

async function status() {
  const s = await settings().get(), e = await getFirestore().collection("settings").doc("email").get();
  const v = s.exists ? s.data() : {};
  return { domain: DOMAIN, from: FROM, on: !!(e.exists && e.data().from === FROM), pending: !!v.pending, error: v.error || "", checkedAt: v.checkedAt || 0 };
}

// Ask Brevo to verify; once it's verified, send everything from the new address.
async function check() {
  await fetch(`https://api.brevo.com/v3/senders/domains/${DOMAIN}/authenticate`, { method: "PUT", headers: hdr() }).catch(() => {});
  const d = await getDomain(false).catch((e) => ({ error: e.message }));
  if (d.error || !(d.authenticated || d.verified)) {
    await settings().set({ checkedAt: Date.now(), error: d.error || "Brevo hasn't verified it yet" }, { merge: true });
    return { on: false, message: "Brevo hasn't verified the records yet (this can take a few hours after you add them). The app keeps checking every 30 minutes and will send you a phone alert when emails switch over. Nothing else to do." };
  }
  await getFirestore().collection("settings").doc("email").set({ from: FROM }, { merge: true });
  await settings().set({ pending: false, checkedAt: Date.now(), error: "", on: true }, { merge: true });
  require("./mail").resetSwitches();
  return { on: true, message: `Done. App emails now come from ${FROM}.` };
}

// Timer: while waiting, check every 30 minutes for up to 3 days and alert the owner when it switches.
async function retry() {
  const s = await settings().get();
  const v = s.exists ? s.data() : {};
  if (!v.pending || v.on) return;
  if (Date.now() - (v.checkedAt || 0) < 29 * 60e3) return;
  if (Date.now() - (v.since || Date.now()) > 3 * 864e5) { await settings().set({ pending: false, error: "Stopped checking after 3 days. Tap Check again." }, { merge: true }); return; }
  const r = await check().catch(() => ({ on: false }));
  if (r.on) await require("./push").notify("catering", `✉️ Emails now come from ${FROM}`, "Brevo verified the new address. Customer emails from the app use it from now on.", "/app.html?go=website").catch(() => {});
}

module.exports = { records, status, check, retry, DOMAIN, FROM, DomainError };
