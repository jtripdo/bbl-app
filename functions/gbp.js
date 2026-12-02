// Google Business Profile: post pop-ups to the BBL Google page as Event posts.
// Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (an OAuth client in Google Cloud),
// Google's approval for Business Profile API access, and the owner tapping "Connect Google" once.
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");

const TZ = "{{brand.timezone}}";
const FN = "https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/growth";
const REDIRECT = `${FN}?action=gbpCallback`;
const SITE = "https://{{brand.domain}}";
const SCOPE = "https://www.googleapis.com/auth/business.manage";
const db = () => getFirestore();
const cfg = () => db().collection("private").doc("google");
const todayKey = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });
class GbpError extends Error {}

const ready = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

async function statusFor() {
  const s = await cfg().get();
  const v = s.exists ? s.data() : {};
  return { ready: ready(), connected: !!v.refresh && !!v.location, locationTitle: v.locationTitle || "", by: v.by || "", lastError: v.lastError || "", lastPostAt: v.lastPostAt ? v.lastPostAt.toMillis() : null };
}

// Step 1: owner taps Connect → we hand back Google's sign-in page.
async function start(who) {
  if (!ready()) throw new GbpError("Google isn't set up yet: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to GitHub secrets.");
  const state = crypto.randomBytes(18).toString("base64url");
  await db().collection("private").doc("gstate_" + state).set({ uid: who.uid, name: who.name || "", exp: Date.now() + 15 * 60000 });
  const q = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: REDIRECT, response_type: "code", scope: SCOPE, access_type: "offline", prompt: "consent", state });
  return { url: "https://accounts.google.com/o/oauth2/v2/auth?" + q };
}

async function token(body) {
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new GbpError(d.error_description || d.error || `Google sign-in failed (${r.status})`);
  return d;
}
async function access() {
  const s = await cfg().get();
  if (!s.exists || !s.data().refresh) throw new GbpError("Google isn't connected.");
  const d = await token({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, refresh_token: s.data().refresh, grant_type: "refresh_token" });
  return { at: d.access_token, conf: s.data() };
}
async function gapi(at, method, url, body) {
  const r = await fetch(url, { method, headers: { authorization: "Bearer " + at, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (d.error && d.error.message) || `Google error ${r.status}`;
    throw new GbpError(r.status === 429 || /quota/i.test(msg) ? "Google hasn't approved Business Profile API access yet (quota is 0). Waiting on Google." : msg);
  }
  return d;
}

// Step 2: Google sends the owner back here. Save the long-lived key and find the BBL listing.
async function callback(q) {
  const state = String(q.state || "");
  const sref = db().collection("private").doc("gstate_" + state);
  const s = await sref.get();
  if (!state || !s.exists || s.data().exp < Date.now()) throw new GbpError("That sign-in link expired. Tap Connect Google again.");
  await sref.delete();
  if (q.error) throw new GbpError("Google sign-in was canceled.");
  const t = await token({ code: String(q.code || ""), client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: REDIRECT, grant_type: "authorization_code" });
  if (!t.refresh_token) throw new GbpError("Google didn't give a long-lived key. Remove the app's access in your Google account settings and connect again.");
  await cfg().set({ refresh: t.refresh_token, by: s.data().name, at: FieldValue.serverTimestamp(), lastError: "" }, { merge: true });
  try {
    const accts = await gapi(t.access_token, "GET", "https://mybusinessaccountmanagement.googleapis.com/v1/accounts");
    let found = null;
    for (const a of accts.accounts || []) {
      const l = await gapi(t.access_token, "GET", `https://mybusinessbusinessinformation.googleapis.com/v1/${a.name}/locations?readMask=name,title&pageSize=100`);
      const list = l.locations || [];
      found = list.find((x) => /biscuit/i.test(x.title || "")) || list[0];
      if (found) { found.account = a.name; break; }
    }
    if (!found) throw new GbpError("No Google Business Profile found on that Google account.");
    await cfg().set({ account: found.account, location: found.name, locationTitle: found.title || "", lastError: "" }, { merge: true });
  } catch (e) {
    await cfg().set({ lastError: e.message }, { merge: true });
  }
}

async function disconnect() {
  await cfg().delete();
  return { ok: true };
}

const parts = (date, hm) => {
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = String(hm || "").split(":").map(Number);
  return { date: { year: y, month: m, day: d }, time: !hm || isNaN(h) ? null : { hours: h, minutes: mi || 0 } };
};
function postBody(id, e) {
  const st = parts(e.date, e.time || "09:00");
  const en = parts(e.date, e.endTime || (e.time ? null : "17:00") || "");
  const endTime = en.time || (st.time ? { hours: Math.min(23, st.time.hours + 4), minutes: st.time.minutes } : { hours: 17, minutes: 0 });
  const pre = e.preorder !== false;
  return {
    languageCode: "en-US",
    topicType: "EVENT",
    summary: `{{brand.name}} is popping up${e.location ? " at " + e.location : ""}! ${pre ? "Pre-order online and skip the line." : "Come hungry."} BBL Rewards members earn double points at pop-ups.`.slice(0, 1400),
    event: { title: String(e.title || "BBL Pop-up").slice(0, 58), schedule: { startDate: st.date, startTime: st.time || { hours: 9, minutes: 0 }, endDate: st.date, endTime } },
    callToAction: pre ? { actionType: "ORDER", url: `${SITE}/order.html?loc=popups&date=${e.date}` } : { actionType: "LEARN_MORE", url: `${SITE}/popups.html?date=${e.date}` },
  };
}

// Scheduled: post new website pop-ups, remove posts for pop-ups that were hidden or removed.
async function sync() {
  const st = await cfg().get();
  if (!ready() || !st.exists || !st.data().refresh || !st.data().location) return { skipped: true };
  const today = todayKey();
  const snap = await db().collection("events").where("date", ">=", today).get();
  const todo = snap.docs.filter((d) => {
    const e = d.data(), live = e.popup && e.active !== false;
    return (live && !e.gbpPost && (e.gbpTries || 0) < 3) || (!live && e.gbpPost);
  });
  if (!todo.length) return { posted: 0 };
  let at;
  try { ({ at } = await access()); } catch (e) { await cfg().set({ lastError: e.message }, { merge: true }); return { error: e.message }; }
  const { account, location } = st.data();
  const base = `https://mybusiness.googleapis.com/v4/${account}/${location}/localPosts`;
  let posted = 0;
  for (const d of todo) {
    const e = d.data();
    try {
      if (e.gbpPost) {
        await gapi(at, "DELETE", `https://mybusiness.googleapis.com/v4/${e.gbpPost}`).catch(() => {});
        await d.ref.update({ gbpPost: FieldValue.delete() });
      } else {
        const p = await gapi(at, "POST", base, postBody(d.id, e));
        await d.ref.update({ gbpPost: p.name, gbpUrl: p.searchUrl || "" });
        posted++;
      }
      await cfg().set({ lastError: "", lastPostAt: FieldValue.serverTimestamp() }, { merge: true });
    } catch (err) {
      logger.warn("Google post failed", { id: d.id, err: err.message });
      await cfg().set({ lastError: err.message }, { merge: true });
      if (/approved|quota/i.test(err.message)) break; // not this pop-up's fault: try again later
      await d.ref.update({ gbpTries: FieldValue.increment(1) });
    }
  }
  return { posted };
}

module.exports = { statusFor, start, callback, disconnect, sync, postBody, access, gapi, GbpError, REDIRECT };
