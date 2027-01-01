// Spam protection for the public website endpoints: caps how often one device (IP address) can use each action.
// Counters live in "rateLimits" (one small doc per IP + action + time window) and are cleaned up daily.
// If the counter can't be checked (database hiccup), the request is let through rather than blocking real customers.
const crypto = require("crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

const MIN = 60, HOUR = 3600, DAY = 86400;
// action → list of [max requests, window in seconds]
const RULES = {
  // catering
  "catering.quote": [[40, 10 * MIN]], "catering.checkout": [[10, 10 * MIN], [30, DAY]],
  "catering.proposal": [[60, 10 * MIN]], "catering.proposalApprove": [[10, 10 * MIN]], "catering.proposalChanges": [[10, HOUR]], "catering.proposalCheck": [[10, HOUR]],
  // online ordering
  "online.checkout": [[15, 10 * MIN], [60, DAY]],
  "ws.order": [[10, 10 * MIN], [30, DAY]],
  "growth.shipView": [[60, 10 * MIN]], "growth.shipQuote": [[80, 10 * MIN]], "growth.shipOrder": [[10, 10 * MIN], [30, DAY]],
  // cashier mode
  "register.login": [[12, 10 * MIN], [80, DAY]],
  "register.comp": [[10, 10 * MIN], [40, DAY]],
  // kiosk owner comps
  "kiosk.comp": [[10, 10 * MIN], [40, DAY]],
  // rewards
  "rewards.sendCode": [[5, 10 * MIN], [15, DAY]], "rewards.appSendCode": [[5, 10 * MIN], [15, DAY]],
  "rewards.verify": [[20, 10 * MIN]], "rewards.appVerify": [[20, 10 * MIN]],
  "rewards.join": [[10, HOUR]], "rewards.appJoin": [[10, HOUR]], "rewards.subscribe": [[10, HOUR]],
  "rewards.peek": [[30, 10 * MIN]], "rewards.giftSend": [[10, HOUR]], "rewards.giftAdd": [[20, HOUR]],
  // gift cards, vouchers, groups, forms
  "growth.giftBalance": [[15, 10 * MIN], [50, DAY]], "growth.giftBuy": [[10, HOUR]],
  "growth.voucherInfo": [[20, 10 * MIN]], "growth.voucherRedeem": [[10, 10 * MIN]],
  "growth.groupCreate": [[10, HOUR]], "growth.groupAdd": [[30, 10 * MIN]], "growth.groupCheckout": [[10, 10 * MIN]],
  "growth.inquiry": [[5, HOUR], [20, DAY]], "growth.addr": [[150, 10 * MIN], [1500, DAY]], "growth.feedback": [[10, HOUR]], "growth.rate": [[30, HOUR]],
  // kitchen screen buttons (busy screens bump a lot, so this is generous)
  "kds.action": [[600, 10 * MIN]],
};
const ALL = [[400, 10 * MIN]]; // every public action from one device, combined

function ipOf(req) {
  const xf = String((req.headers && req.headers["x-forwarded-for"]) || "").split(",")[0].trim();
  return xf || req.ip || "unknown";
}

async function hit(ip, key, max, win) {
  const slot = Math.floor(Date.now() / 1000 / win);
  const id = crypto.createHash("sha256").update(`${ip}|${key}|${win}|${slot}`).digest("hex").slice(0, 40);
  const ref = getFirestore().collection("rateLimits").doc(id);
  return getFirestore().runTransaction(async (t) => {
    const s = await t.get(ref);
    const n = (s.exists ? s.data().n : 0) + 1;
    t.set(ref, { n, expireAt: (slot + 1) * win * 1000 }, { merge: true });
    return n <= max;
  });
}

// Returns true when the request may go ahead. Unknown actions only count toward the combined cap.
async function allow(req, name) {
  const ip = ipOf(req);
  try {
    for (const [max, win] of RULES[name] || []) if (!(await hit(ip, name, max, win))) return false;
    for (const [max, win] of ALL) if (!(await hit(ip, "all", max, win))) return false;
  } catch (e) { return true; }
  return true;
}

// Delete old counters (called from a daily job).
async function cleanup() {
  const db = getFirestore();
  for (let round = 0; round < 20; round++) {
    const s = await db.collection("rateLimits").where("expireAt", "<", Date.now()).limit(400).get();
    if (s.empty) return;
    const b = db.batch(); s.docs.forEach((d) => b.delete(d.ref)); await b.commit();
  }
}

const TOO_MANY = "Too many tries from this device. Please wait a few minutes and try again, or call us.";
module.exports = { allow, cleanup, TOO_MANY, RULES };
