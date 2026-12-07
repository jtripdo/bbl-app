// Instagram posting (Instagram API with Instagram Login, Standard Access for our own account).
// Needs IG_APP_ID and IG_APP_SECRET (from the Meta developer app) and the owner connecting once.
// Images are JPEGs made in the team app, stored in "igMedia" and served from igImage so
// Instagram can fetch them. Posts live in "igPosts" (scheduled → posted / failed).
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const logger = require("firebase-functions/logger");

const BASE = "https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net";
const REDIRECT = `${BASE}/igAuth`;
const GRAPH = "https://graph.instagram.com";
const GRAPH_IG = GRAPH;
const SCOPE = "instagram_business_basic,instagram_business_content_publish,instagram_business_manage_insights";
const TZ = "{{brand.timezone}}";
const db = () => getFirestore();
const cfg = () => db().collection("private").doc("instagram");
class IgError extends Error {}
const ready = () => !!(process.env.IG_APP_ID && process.env.IG_APP_SECRET);
// Second way in: Facebook Login through the Facebook Page linked to @{{brand.instagram}}.
// Uses the Meta app's own App ID / secret (FB_APP_ID, FB_APP_SECRET). No Instagram tester invite needed.
const FB = "https://graph.facebook.com/v24.0";
const FB_SCOPE = "instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement,business_management";
const fbReady = () => !!(process.env.FB_APP_ID && process.env.FB_APP_SECRET);

async function status() {
  const [s, a] = await Promise.all([cfg().get(), db().collection("settings").doc("igAuto").get()]);
  const v = s.exists ? s.data() : {};
  const auto = a.exists ? a.data() : {};
  return { ready: ready() || fbReady(), igReady: ready(), fbReady: fbReady(), via: v.via || "", connected: !!v.token, username: v.username || "", expiresAt: v.expiresAt || 0, lastError: v.lastError || "", auto: { on: !!auto.on, when: auto.when || "eve" } };
}

async function start(who, via) {
  if (via === "fb") return startFb(who);
  if (!ready()) throw new IgError("Instagram isn't set up yet: add IG_APP_ID and IG_APP_SECRET to GitHub secrets.");
  const state = crypto.randomBytes(18).toString("base64url");
  await db().collection("private").doc("igstate_" + state).set({ uid: who.uid, name: who.name || "", exp: Date.now() + 15 * 60000 });
  const q = new URLSearchParams({ client_id: process.env.IG_APP_ID, redirect_uri: REDIRECT, response_type: "code", scope: SCOPE, state, enable_fb_login: "false" });
  return { url: "https://www.instagram.com/oauth/authorize?" + q };
}

async function startFb(who) {
  if (!fbReady()) throw new IgError("Facebook sign-in isn't set up yet: add FB_APP_ID and FB_APP_SECRET to GitHub secrets.");
  const state = crypto.randomBytes(18).toString("base64url");
  await db().collection("private").doc("igstate_" + state).set({ uid: who.uid, name: who.name || "", via: "fb", exp: Date.now() + 15 * 60000 });
  const q = new URLSearchParams({ client_id: process.env.FB_APP_ID, redirect_uri: REDIRECT, response_type: "code", scope: FB_SCOPE, state });
  return { url: "https://www.facebook.com/v24.0/dialog/oauth?" + q };
}

// Facebook gives a user token; the Page token made from a long-lived user token doesn't expire.
async function callbackFb(code, by) {
  const id = process.env.FB_APP_ID, secret = process.env.FB_APP_SECRET;
  const short = await getJson(`${FB}/oauth/access_token?` + new URLSearchParams({ client_id: id, client_secret: secret, redirect_uri: REDIRECT, code }));
  const long = await getJson(`${FB}/oauth/access_token?` + new URLSearchParams({ grant_type: "fb_exchange_token", client_id: id, client_secret: secret, fb_exchange_token: short.access_token }));
  const pages = await getJson(`${FB}/me/accounts?` + new URLSearchParams({ fields: "name,access_token,instagram_business_account{id,username}", limit: "100", access_token: long.access_token }));
  const list = (pages.data || []).filter((p) => p.instagram_business_account);
  const pick = list.find((p) => /{{brand.instagram}}/i.test(p.instagram_business_account.username || "")) || list[0];
  if (!pick) throw new IgError((pages.data || []).length ? "None of your Facebook Pages has Instagram linked. Link @{{brand.instagram}} to the Page, then try again." : "No Facebook Page was shared. Tap Connect again and pick the BBL Page and @{{brand.instagram}}.");
  const ig = pick.instagram_business_account;
  await cfg().set({ via: "fb", token: pick.access_token, userId: String(ig.id), username: ig.username || "", page: pick.name || "", expiresAt: 0, by, at: FieldValue.serverTimestamp(), lastError: "" });
}

async function getJson(url, opts) {
  const r = await fetch(url, opts);
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error || d.error_message) {
    const e = d.error || {};
    throw new IgError(e.error_user_msg || e.message || d.error_message || `Instagram error ${r.status}`);
  }
  return d;
}

// Instagram sends the owner back here after they approve.
async function callback(q) {
  const state = String(q.state || "");
  const sref = db().collection("private").doc("igstate_" + state);
  const s = await sref.get();
  if (!state || !s.exists || s.data().exp < Date.now()) throw new IgError("That sign-in link expired. Tap Connect Instagram again.");
  await sref.delete();
  if (q.error) throw new IgError("Instagram sign-in was canceled.");
  const code = String(q.code || "").replace(/#_$/, "");
  if (s.data().via === "fb") return callbackFb(code, s.data().name);
  const short = await getJson("https://api.instagram.com/oauth/access_token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.IG_APP_ID, client_secret: process.env.IG_APP_SECRET, grant_type: "authorization_code", redirect_uri: REDIRECT, code }),
  });
  const long = await getJson(`${GRAPH}/access_token?` + new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: process.env.IG_APP_SECRET, access_token: short.access_token }));
  const me = await getJson(`${GRAPH}/me?` + new URLSearchParams({ fields: "user_id,username", access_token: long.access_token }));
  await cfg().set({ via: "ig", token: long.access_token, userId: String(me.user_id || short.user_id), username: me.username || "", expiresAt: Date.now() + (long.expires_in || 5184000) * 1000, by: s.data().name, at: FieldValue.serverTimestamp(), lastError: "" });
}

async function disconnect() { await cfg().delete(); return { ok: true }; }

// Long-lived tokens last 60 days; refresh daily once they're a day old.
async function refresh() {
  const s = await cfg().get();
  if (!s.exists || !s.data().token) return;
  const v = s.data();
  if (v.via === "fb") return; // Page tokens don't expire
  const at = v.at && v.at.toMillis ? v.at.toMillis() : 0;
  if (Date.now() - Math.max(at, v.refreshedAt || 0) < 7 * 86400000) return;
  try {
    const d = await getJson(`${GRAPH}/refresh_access_token?` + new URLSearchParams({ grant_type: "ig_refresh_token", access_token: v.token }));
    await cfg().update({ token: d.access_token, expiresAt: Date.now() + (d.expires_in || 5184000) * 1000, refreshedAt: Date.now() });
  } catch (e) { await cfg().update({ lastError: "Token refresh: " + e.message }); }
}

// ---------- media ----------
async function saveImage(dataUrl) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) throw new IgError("The image must be a JPEG.");
  if (m[1].length > 950000) throw new IgError("That image is too big. Try a smaller photo.");
  const ref = db().collection("igMedia").doc();
  await ref.set({ b64: m[1], atMs: Date.now() });
  return ref.id;
}
async function image(id) {
  const s = await db().collection("igMedia").doc(String(id || "").slice(0, 40)).get();
  return s.exists ? Buffer.from(s.data().b64, "base64") : null;
}

// ---------- video (Reels) ----------
// The team app sends a video in ~570 KB pieces (a Firestore document holds at most 1 MB).
// igVideo streams the pieces back as one file so Instagram can fetch it. Deleted after posting.
const VIDEO_MAX = 60 * 1024 * 1024;
const PART_MAX = 770000; // base64 characters per piece
const vref = (id) => db().collection("igVideos").doc(String(id || "").slice(0, 40));
async function videoPart(b) {
  const i = Math.floor(Number(b.i)), n = Math.floor(Number(b.n));
  const maxParts = Math.ceil((VIDEO_MAX * 4) / 3 / PART_MAX) + 1;
  if (!(n > 0 && n <= maxParts && i >= 0 && i < n)) throw new IgError("That video is too big. Keep it under 60 MB.");
  const data = String(b.b64 || "");
  if (!data || data.length > PART_MAX || !/^[A-Za-z0-9+/=]+$/.test(data)) throw new IgError("Part of the video didn't upload. Try again.");
  let ref;
  if (i === 0) {
    ref = db().collection("igVideos").doc();
    await ref.set({ type: /quicktime/i.test(b.type || "") ? "video/quicktime" : "video/mp4", n, atMs: Date.now() });
  } else {
    ref = vref(b.id);
    const s = await ref.get();
    if (!s.exists || s.data().n !== n) throw new IgError("The video upload got mixed up. Try again.");
  }
  await ref.collection("parts").doc(String(i).padStart(4, "0")).set({ b64: data });
  return { id: ref.id };
}
async function videoReady(id) {
  const s = await vref(id).get();
  if (!s.exists) return false;
  const parts = await vref(id).collection("parts").count().get();
  return parts.data().count === s.data().n;
}
// Streams the video in pieces (responses over 32 MB must be streamed).
async function sendVideo(id, res) {
  const s = await vref(id).get();
  if (!s.exists) return false;
  const docs = (await vref(id).collection("parts").orderBy("__name__").get()).docs;
  const bufs = docs.map((d) => Buffer.from(d.data().b64, "base64"));
  const len = bufs.reduce((a, x) => a + x.length, 0);
  res.status(200).set("Content-Type", s.data().type).set("Content-Length", String(len)).set("Cache-Control", "public, max-age=86400");
  for (const x of bufs) res.write(x);
  res.end();
  return true;
}
async function dropVideo(id) {
  const parts = await vref(id).collection("parts").get();
  await Promise.all(parts.docs.map((d) => d.ref.delete()));
  await vref(id).delete();
}

// ---------- posts ----------
const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, n);
async function save(b, who) {
  const caption = clean(b.caption, 2200);
  const eventId = clean(b.eventId, 80);
  const ref = b.id ? db().collection("igPosts").doc(clean(b.id, 40)) : db().collection("igPosts").doc();
  const cur = b.id ? await ref.get() : null;
  // Auto-posts are created once per pop-up; never bring back one you canceled or that already posted.
  if (b.auto && cur && cur.exists) {
    // A newer auto-post design: swap in the new image (and caption) on posts that haven't gone out yet.
    const d = cur.data(), design = Math.floor(Number(b.design)) || 1;
    if (d.status === "scheduled" && d.auto && !d.videoId && (d.design || 1) < design && b.image) {
      await ref.update({ imageId: await saveImage(b.image), design, ...(caption ? { caption } : {}) });
      return { id: ref.id, status: "scheduled", updated: true };
    }
    return { id: ref.id, status: d.status, skipped: true };
  }
  if (cur && cur.exists && cur.data().status === "posted") throw new IgError("That post is already on Instagram.");
  const keep = cur && cur.exists && !b.image && !b.videoId ? cur.data() : {};
  const videoId = b.videoId ? clean(b.videoId, 40) : keep.videoId || null;
  if (b.videoId && !(await videoReady(videoId))) throw new IgError("The video didn't finish uploading. Try again.");
  const imageId = videoId ? null : b.image ? await saveImage(b.image) : keep.imageId || null;
  if (!imageId && !videoId) throw new IgError("Add a photo or video.");
  const postAt = b.now ? Date.now() : Number(b.postAt) || 0;
  if (!b.now && !(postAt > Date.now() - 60000)) throw new IgError("Pick a time in the future.");
  await ref.set({ eventId, caption, imageId, videoId, containerId: "", postAt, status: "scheduled", auto: !!b.auto, design: Math.floor(Number(b.design)) || 1, by: who.name || "", atMs: Date.now(), error: "" }, { merge: true });
  if (b.now) return publish(ref.id);
  return { id: ref.id, status: "scheduled", postAt };
}
async function cancel(id) {
  const ref = db().collection("igPosts").doc(clean(id, 40));
  const s = await ref.get();
  if (s.exists && s.data().status !== "posted") await ref.update({ status: "canceled" });
  return { ok: true };
}

async function publish(id) {
  const ref = db().collection("igPosts").doc(id);
  const p = (await ref.get()).data();
  const c = (await cfg().get()).data();
  if (!c || !c.token) { await ref.update({ status: "failed", error: "Instagram isn't connected." }); throw new IgError("Connect Instagram first (Website → Instagram)."); }
  await ref.update({ status: "posting" });
  const GRAPH = c.via === "fb" ? FB : GRAPH_IG;
  try {
    const isVideo = !!p.videoId;
    let boxId = p.containerId || "";
    if (!boxId) {
      const media = isVideo
        ? { media_type: "REELS", video_url: `${BASE}/igVideo?id=${encodeURIComponent(p.videoId)}&f=.mp4`, share_to_feed: "true" }
        : { image_url: `${BASE}/igImage?id=${encodeURIComponent(p.imageId)}&f=.jpg` };
      const box = await getJson(`${GRAPH}/${c.userId}/media`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...media, caption: p.caption, access_token: c.token }) });
      boxId = box.id;
      if (isVideo) await ref.update({ containerId: boxId });
    }
    // Photos are ready in seconds. Videos can take minutes: if it isn't ready yet, the
    // 10-minute job finishes it (status "processing").
    let ready = false;
    for (let i = 0; i < (isVideo ? 8 : 10); i++) {
      const st = await getJson(`${GRAPH}/${boxId}?` + new URLSearchParams({ fields: "status_code,status", access_token: c.token })).catch(() => ({}));
      if (st.status_code === "FINISHED") { ready = true; break; }
      if (st.status_code === "ERROR" || st.status_code === "EXPIRED") throw new IgError(isVideo ? "Instagram couldn't process the video. Reels must be MP4 or MOV, 3 seconds to 15 minutes long." + (st.status ? ` (${st.status})` : "") : "Instagram couldn't process the image.");
      await new Promise((r) => setTimeout(r, isVideo ? 5000 : 3000));
    }
    if (isVideo && !ready) {
      await ref.update({ status: "processing" });
      return { id, status: "processing" };
    }
    const box = { id: boxId };
    const pub = await getJson(`${GRAPH}/${c.userId}/media_publish`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ creation_id: box.id, access_token: c.token }) });
    const info = await getJson(`${GRAPH}/${pub.id}?` + new URLSearchParams({ fields: "permalink", access_token: c.token })).catch(() => ({}));
    await ref.update({ status: "posted", mediaId: pub.id, permalink: info.permalink || "", postedAt: Date.now(), error: "" });
    if (isVideo) await dropVideo(p.videoId).catch(() => {});
    await cfg().update({ lastError: "" }).catch(() => {});
    await feed(true).catch(() => {});
    return { id, status: "posted", permalink: info.permalink || "" };
  } catch (e) {
    await ref.update({ status: "failed", error: e.message, containerId: "" });
    await cfg().update({ lastError: e.message }).catch(() => {});
    logger.warn("Instagram post failed", { id, err: e.message });
    throw e instanceof IgError ? e : new IgError(e.message);
  }
}

// Every 10 minutes: publish posts that are due.
async function runDue() {
  const s = await db().collection("igPosts").where("status", "==", "scheduled").get();
  let n = 0;
  for (const d of s.docs) {
    if ((d.data().postAt || 0) > Date.now()) continue;
    await publish(d.id).then(() => n++).catch(() => {});
  }
  // Videos Instagram was still processing.
  const proc = await db().collection("igPosts").where("status", "==", "processing").get();
  for (const d of proc.docs) {
    if (Date.now() - (d.data().postAt || 0) > 3 * 3600000) { await d.ref.update({ status: "failed", error: "Instagram took too long to process the video. Try posting it again." }); continue; }
    await publish(d.id).then(() => n++).catch(() => {});
  }
  // Videos that were uploaded but never posted: clear after 3 days.
  const old = await db().collection("igVideos").where("atMs", "<", Date.now() - 3 * 86400000).limit(10).get();
  for (const d of old.docs) {
    const used = await db().collection("igPosts").where("videoId", "==", d.id).where("status", "in", ["scheduled", "processing"]).limit(1).get();
    if (used.empty) await dropVideo(d.id).catch(() => {});
  }
  return { posted: n };
}

// Latest posts for the website ("site/igFeed"). Instagram's image links expire after a while,
// so this refreshes every 10 minutes and right after we post.
async function feed(force) {
  const c = (await cfg().get()).data();
  if (!c || !c.token) return { items: 0 };
  const ref = db().collection("site").doc("igFeed");
  const cur = await ref.get();
  if (!force && cur.exists && Date.now() - (cur.data().atMs || 0) < 9 * 60000) return { items: (cur.data().items || []).length, cached: true };
  const G = c.via === "fb" ? FB : GRAPH_IG;
  const d = await getJson(`${G}/${c.userId}/media?` + new URLSearchParams({ fields: "id,caption,media_type,media_url,thumbnail_url,permalink,timestamp", limit: "12", access_token: c.token }));
  const items = (d.data || []).map((m) => ({
    id: String(m.id), link: m.permalink || "", img: m.media_type === "VIDEO" ? m.thumbnail_url || "" : m.media_url || "",
    video: m.media_type === "VIDEO", vid: m.media_type === "VIDEO" ? m.media_url || "" : "", cap: clean(m.caption, 300), t: m.timestamp ? Date.parse(m.timestamp) || 0 : 0,
  })).filter((m) => m.img && m.link).slice(0, 9);
  await ref.set({ items, username: c.username || "{{brand.instagram}}", atMs: Date.now() });
  return { items: items.length };
}

async function setAuto(on, when) {
  const w = ["eve", "morning", "2days", "week"].includes(when) ? when : "eve";
  await db().collection("settings").doc("igAuto").set({ on: !!on, when: w });
  return { on: !!on, when: w };
}

module.exports = { videoPart, sendVideo, feed, status, start, callback, disconnect, refresh, save, cancel, publish, runDue, setAuto, image, IgError, REDIRECT, TZ };
