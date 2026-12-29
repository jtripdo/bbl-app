// BBL kitchen display: Square -> Firebase -> kds.html
const { onRequest } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { setGlobalOptions } = require("firebase-functions/v2");
const logger = require("firebase-functions/logger");
const rl = require("./ratelimit");
const tooMany = (res) => res.status(429).json({ error: rl.TOO_MANY });
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

const sq = require("./square");
const { syncOrder } = require("./tickets");
const kiosk = require("./kiosk");
const terminal = require("./terminal");
const register = require("./register");
const online = require("./online");
const backoffice = require("./backoffice");
const catering = require("./catering");
const loyalty = require("./loyalty");
const mail = require("./mail");
const team = require("./team");
const growth = require("./growth");
const prepplan = require("./prepplan");
const stock = require("./stock");
const marketing = require("./marketing");
const clock = require("./clock");
const recipecards = require("./recipecards");
const payroll = require("./payroll");
const docreader = require("./docreader");
const push = require("./push");
const gbp = require("./gbp");
const groups = require("./groups");
const insta = require("./insta");
const ai = require("./ai");
const appSpecials = require("./appspecials");
const vouchers = require("./vouchers");
const giftcards = require("./giftcards");

initializeApp();
const db = getFirestore();
setGlobalOptions({ region: "us-central1", maxInstances: 5 });

// Pulls the order ID out of any Square payment/order event.
function findOrderId(event) {
  const data = (event && event.data) || {};
  const obj = data.object || {};
  for (const v of Object.values(obj)) {
    if (v && typeof v === "object" && v.order_id) return v.order_id;
  }
  if (String(event.type || "").startsWith("order.") && data.id) return data.id;
  return null;
}

// 1) Square calls this the moment an order or payment happens.
// minInstances: 1 keeps one copy awake so tickets don't wait for a cold start.
exports.squareWebhook = onRequest({ minInstances: 1 }, async (req, res) => {
  const webhookAt = new Date().toISOString();
  if (req.method !== "POST") return res.status(405).send("POST only");
  const check = sq.verifySignature(req.rawBody, req.get("x-square-hmacsha256-signature"));
  const orderId = findOrderId(req.body);
  // Last webhook result, for troubleshooting (no secrets stored).
  db.collection("kdsOrders").doc("_webhookDebug").set({
    at: webhookAt,
    eventType: (req.body && req.body.type) || "",
    accepted: check.ok,
    ...check.info,
  }).catch(() => {});
  if (!check.ok) {
    logger.warn("Webhook rejected", check.info);
    return res.status(403).send("bad signature");
  }
  if (!orderId) return res.status(200).send("ignored");
  try {
    const order = await sq.getOrder(orderId);
    await syncOrder(db, order, {
      squareEventAt: req.body.created_at || "",
      webhookAt,
    });
    await catering.syncEvent(db, order).catch((e) => logger.error("Catering event sync failed", { orderId, err: e.message }));
    await giftcards.onOrder(order).catch((e) => logger.error("Gift card issue failed", { orderId, err: e.message }));
    await loyalty.onOrder(order).catch((e) => logger.error("Rewards points failed", { orderId, err: e.message }));
    await require("./thanks").onOrder(order).catch((e) => logger.warn("Team code use not recorded", { orderId, err: e.message }));
    await loyalty.orderConfirmed(order).catch((e) => logger.warn("Order confirmation email skipped", { orderId, err: e.message }));
    await online.countSlot(order).catch((e) => logger.warn("Pickup slot count failed", { orderId, err: e.message }));
    await require("./groups").onOrder(order).catch((e) => logger.warn("Group order paid mark failed", { orderId, err: e.message }));
    await stock.fromOrder(order).catch((e) => logger.warn("Prep stock sale not taken off", { orderId, err: e.message }));
    await require("./wholesale").onOrder(order).catch((e) => logger.error("Wholesale order sync failed", { orderId, err: e.message }));
    await require("./shipping").onOrder(order).catch((e) => logger.error("Shipping order sync failed", { orderId, err: e.message }));
    res.status(200).send("ok");
  } catch (err) {
    logger.error("Webhook sync failed", { orderId, err: err.message });
    res.status(500).send("error"); // Square will retry
  }
});

// 2) Kitchen screen buttons: bump and recall.
// Customer replies to catering quote emails (Brevo inbound parsing posts here).
exports.quoteInbound = onRequest(async (req, res) => {
  if (req.method !== "POST") return res.status(405).send("POST only");
  try { const r = await require("./quotereplies").inbound(req); res.status(r.status).json({ ok: r.status === 200 }); }
  catch (e) { console.error("quoteInbound", e); res.status(200).json({ ok: false }); }
});

exports.kdsAction = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!(await rl.allow(req, "kds.action"))) return tooMany(res);
  // Only the kitchen screen marks orders done. The tracking link shows the order id, so calls must say
  // they come from the kitchen screen (kds.js sends src:"kds"). Kitchen screens still on the old page
  // (before it auto-updates) get a short grace period. Real protection would need a device key on each screen.
  const src = (req.body || {}).src;
  if (src !== "kds") {
    if (Date.now() > Date.parse("2026-12-24T00:00:00Z")) return res.status(403).json({ error: "Only the kitchen screen can do that." });
    logger.warn("kdsAction without src (old kitchen screen?)");
  }
  const { orderId, action } = req.body || {};
  if (typeof orderId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(orderId)) {
    return res.status(400).json({ error: "bad orderId" });
  }
  const ref = db.collection("kdsOrders").doc(orderId);
  const snap = await ref.get();
  if (!snap.exists) return res.status(404).json({ error: "ticket not found" });

  if (action === "bump") {
    await ref.update({ status: "done", closedBy: "kds", closedAt: FieldValue.serverTimestamp(), pickedUpAt: FieldValue.delete() });
    let squareUpdated = true;
    try {
      await sq.completeFulfillments(orderId);
    } catch (err) {
      squareUpdated = false;
      logger.warn("Could not complete order in Square", { orderId, err: err.message });
    }
    // Rewards members get an "order ready" email with a review link.
    await sq.getOrder(orderId).then((o) => loyalty.orderReady(o)).catch((e) => logger.warn("Ready email skipped", { orderId, err: e.message }));
    return res.json({ ok: true, squareUpdated });
  }
  // Handed to the customer: takes the name off the menu board's "ready for pickup" strip right away.
  if (action === "pickedUp") {
    await ref.update({ pickedUpAt: FieldValue.serverTimestamp() });
    return res.json({ ok: true });
  }
  if (action === "recall") {
    await ref.update({ status: "open", recalledAt: FieldValue.serverTimestamp() });
    return res.json({ ok: true });
  }
  return res.status(400).json({ error: "unknown action" });
});

// 3) List of your Square locations, for the screen's location picker.
exports.kdsLocations = onRequest({ cors: true }, async (req, res) => {
  try {
    res.json({ locations: await sq.getLocations() });
  } catch (err) {
    logger.error("Could not load locations", { err: err.message });
    res.status(500).json({ error: "could not load locations" });
  }
});

// 4) Backup: every minute, catch any order a webhook missed.
exports.kdsBackupSync = onSchedule({ schedule: "every 1 minutes", timeoutSeconds: 50 }, async () => {
  if (!process.env.SQUARE_ACCESS_TOKEN) {
    logger.warn("SQUARE_ACCESS_TOKEN not set; skipping backup sync");
    return;
  }
  await terminal.sweep().catch((e) => logger.warn("Terminal sweep failed", { err: e.message }));
  const orders = await sq.searchRecentOrders(15);
  for (const order of orders) {
    try {
      await syncOrder(db, order);
    } catch (err) {
      logger.error("Backup sync failed", { orderId: order.id, err: err.message });
    }
    await require("./shipping").onOrder(order).catch((e) => logger.error("Backup shipping sync failed", { orderId: order.id, err: e.message })); // safe to repeat
    // A missed webhook would also miss the catering event (prep, Events, Catering Customers). Made once, then kept.
    if (catering.isCatering(order)) {
      const ev = await db.collection("events").doc(`cat_${order.id}`).get().catch(() => null);
      if (ev && !ev.exists) await catering.syncEvent(db, order).catch((e) => logger.error("Backup catering event sync failed", { orderId: order.id, err: e.message }));
    }
    // A missed webhook would also miss taking the sale off prep on hand (safe to repeat).
    if (order.state === "COMPLETED") await stock.fromOrder(order).catch((e) => logger.warn("Backup prep stock sale failed", { orderId: order.id, err: e.message }));
  }
  await stock.fillIfPending().catch((e) => logger.warn("Prep sheet refresh failed", { err: e.message }));
});

// 5) Kiosk: menu for one location.
async function checkLocation(id) {
  const locs = await sq.getLocations();
  return typeof id === "string" && locs.some((l) => l.id === id);
}

// Owner calendar subscription feed (.ics) for Apple / Google Calendar. Private link per owner.
exports.calFeed = onRequest({ cors: false }, async (req, res) => {
  try {
    const ics = await require("./calfeed").feed(req.query.t);
    if (!ics) return res.status(404).send("Not found");
    res.set("Content-Type", "text/calendar; charset=utf-8");
    res.set("Content-Disposition", 'inline; filename="bbl.ics"');
    res.set("Cache-Control", "private, max-age=300");
    return res.send(ics);
  } catch (e) { logger.error("calFeed failed", { err: e.message }); return res.status(500).send("Error"); }
});

exports.kioskMenu = onRequest({ cors: true }, async (req, res) => {
  try {
    const loc = String(req.query.loc || "");
    if (!(await checkLocation(loc))) return res.status(400).json({ error: "Unknown location" });
    res.set("Cache-Control", "no-store");
    const menu = await kiosk.getMenu(loc);
    const popular = await kiosk.popular(loc, menu).catch(() => []);
    res.json(loc === online.POP_UPS ? { ...menu, popular, popupLimited: await online.popupLimited() } : { ...menu, popular });
  } catch (err) {
    logger.error("Kiosk menu failed", { err: err.message });
    res.status(500).json({ error: "Menu is unavailable right now." });
  }
});

// Menu board extras: stock left and today's best sellers.
exports.boardInfo = onRequest({ cors: true }, async (req, res) => {
  try {
    const loc = String(req.query.loc || "");
    if (!(await checkLocation(loc))) return res.status(400).json({ error: "Unknown location" });
    res.set("Cache-Control", "no-store");
    res.json(await require("./board").info(loc));
  } catch (err) {
    logger.error("Board info failed", { err: err.message });
    res.json({ left: {}, popular: [] });
  }
});

// 6) Kiosk: price check (with tax) and payment.
exports.kioskCheckout = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const b = req.body || {};
  try {
    if (!(await checkLocation(b.locationId))) throw new kiosk.UserError("This kiosk isn't set up yet.");
    if (b.action === "quote") return res.json(await kiosk.quote(b.locationId, b.cart, b.rewards, b.thanksCode));
    // Cashier mode: sign in/out with a cashier PIN; order calls carry the session.
    if (b.action === "regLogin") {
      if (!(await rl.allow(req, "register.login"))) return tooMany(res);
      try { return res.json(await register.login({ pin: b.pin, locationId: b.locationId, locationName: b.locationName, device: b.device })); }
      catch (e) { if (e instanceof register.RegError) return res.status(400).json({ error: e.message }); throw e; }
    }
    if (b.action === "regLogout") return res.json(await register.logout(b.cashier));
    let cashier = null;
    if (b.cashier) {
      try { cashier = await register.session(b.cashier, b.locationId); }
      catch (e) { if (e instanceof register.RegError) return res.status(401).json({ error: e.message, signIn: true }); throw e; }
    }
    if (b.action === "regPing") return res.json({ ok: true, name: cashier && cashier.name });
    if (b.action === "comp") {
      if (!cashier) return res.status(401).json({ error: "Please sign in again.", signIn: true });
      if (!(await rl.allow(req, "register.comp"))) return tooMany(res);
      try { return res.json(await register.comp({ locationId: b.locationId, name: b.name, cart: b.cart, code: b.code, reason: b.reason, key: b.key, cashier })); }
      catch (e) { if (e instanceof register.RegError) return res.status(400).json({ error: e.message }); throw e; }
    }
    if (b.action === "pay") {
      const result = await kiosk.checkout({
        locationId: b.locationId,
        name: b.name,
        cart: b.cart,
        sourceId: b.sourceId,
        tip: b.tip,
        key: b.key,
        rewards: b.rewards,
        giftCode: b.giftCode,
        cashier,
      });
      if (cashier) await register.counted(cashier.id);
      return res.json({ ok: true, ...result });
    }
    if (b.action === "link") {
      return res.json(await kiosk.paymentLink({
        locationId: b.locationId, name: b.name, cart: b.cart, key: b.key, rewards: b.rewards, cashier,
      }));
    }
    if (b.action === "status") return res.json(await kiosk.linkStatus(b.orderId));
    if (b.action === "terminalOn") return res.json(await terminal.available(b.locationId));
    if (b.action === "terminalStart") return res.json(await terminal.start({ locationId: b.locationId, name: b.name, cart: b.cart, key: b.key, rewards: b.rewards, giftCode: b.giftCode, cashier }));
    if (b.action === "terminalStatus") return res.json(await terminal.checkStatus(b.checkoutId));
    if (b.action === "terminalCancel") return res.json(await terminal.cancel(b.checkoutId));
    if (b.action === "cancel") {
      await kiosk.cancelLink(b.linkId);
      return res.json({ ok: true });
    }
    return res.status(400).json({ error: "Unknown action" });
  } catch (err) {
    if ((err instanceof kiosk.UserError || err instanceof loyalty.RewardsError || err instanceof giftcards.GiftError)) return res.status(400).json({ error: err.message });
    logger.error("Kiosk checkout failed", { action: b.action, err: err.message });
    return res.status(500).json({ error: "Something went wrong. Please ask a team member for help." });
  }
});

// 7) Online ordering: which locations can take orders right now.
exports.onlineStores = onRequest({ cors: true }, async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");
    res.json({ stores: await online.stores() });
  } catch (err) {
    logger.error("Online stores failed", { err: err.message });
    res.status(500).json({ error: "Online ordering is unavailable right now." });
  }
});

// 8) Online ordering: create the Square checkout page, or check an order.
exports.onlineCheckout = onRequest({ cors: true }, async (req, res) => {
  const b = req.method === "GET" ? { action: "status", orderId: req.query.order, key: req.query.k } : (req.body || {});
  try {
    if (b.action === "status") return res.json(await online.status(b.orderId, b.key));
    if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
    if (!(await rl.allow(req, "online.checkout"))) return tooMany(res);
    return res.json(await online.checkout(b));
  } catch (err) {
    if ((err instanceof kiosk.UserError || err instanceof loyalty.RewardsError || err instanceof giftcards.GiftError)) return res.status(400).json({ error: err.message });
    logger.error("Online checkout failed", { err: err.message });
    return res.status(500).json({ error: "Something went wrong. Please try again or call us." });
  }
});

// 9) Team accounts: invites, sign-up, password reset links, remove access.
exports.teamAccount = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  try {
    res.json(await team.handle(req));
  } catch (err) {
    if (err instanceof team.TeamError) return res.status(400).json({ error: err.message });
    logger.error("Team account action failed", { action: (req.body || {}).action, err: err.message });
    res.status(500).json({ error: "Something went wrong. Please try again." });
  }
});

// 10) Back Office: Square sales and menu for food cost (owners/managers).
exports.backOffice = onRequest({ cors: true, timeoutSeconds: 120, memory: "512MiB" }, async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  try {
    res.set("Cache-Control", "no-store");
    res.json(await backoffice.handle(req));
  } catch (err) {
    if (err instanceof backoffice.BOError || err instanceof mail.MailNotReady || err instanceof docreader.ReadError) return res.status(400).json({ error: err.message });
    logger.error("Back office failed", { action: (req.body || {}).action, err: err.message });
    res.status(500).json({ error: "Couldn't load Square data. Please try again." });
  }
});

// 11) Website catering orders: menu, quote, checkout, status.
exports.cateringOrder = onRequest({ cors: true }, async (req, res) => {
  const b = req.method === "GET" ? { action: req.query.action || "menu", orderId: req.query.order, quoteId: req.query.quote, date: req.query.date } : (req.body || {});
  try {
    if (b.action === "menu") return res.json(await catering.menu());
    if (b.action === "slots") return res.json({ slots: catering.slotsFor(String(b.date || "")) });
    if (b.action === "status") return res.json(await catering.status(b.orderId, b.quoteId));
    if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
    if (!(await rl.allow(req, "catering." + String(b.action || "")))) return tooMany(res);
    if (b.action === "quote") return res.json(await catering.quote(b));
    if (b.action === "checkout") return res.json(await catering.checkout(b));
    if (b.action === "proposal") return res.json(await catering.proposal(b));
    if (b.action === "proposalApprove") return res.json(await catering.proposalApprove(b));
    if (b.action === "proposalChanges") return res.json(await catering.proposalChanges(b));
    if (b.action === "proposalCheck") return res.json(await catering.proposalCheck(b));
    return res.status(400).json({ error: "Unknown action." });
  } catch (err) {
    if ((err instanceof kiosk.UserError || err instanceof loyalty.RewardsError)) return res.status(400).json({ error: err.message });
    logger.error("Catering order failed", { action: b.action, err: err.message });
    return res.status(500).json({ error: "Something went wrong. Please try again or call us." });
  }
});

// 12) BBL Rewards + pop-up alerts (public website endpoints).
exports.rewards = onRequest({ cors: true }, async (req, res) => {
  const b = req.method === "GET" ? req.query : (req.body || {});
  try {
    if (b.action === "unsub") {
      const ok = await loyalty.unsubscribe(b.id, b.t);
      res.set("Content-Type", "text/html");
      return res.send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:-apple-system,Helvetica,Arial;padding:40px;text-align:center;background:#FBF8F2;color:#1F1A14"><h2>${ok ? "You're unsubscribed." : "That link didn't work."}</h2><p>${ok ? "You won't get pop-up emails from us anymore." : "Email {{brand.email}} and we'll take you off the list."}</p><p><a href="https://{{brand.site}}">{{brand.site}}</a></p></body>`);
    }
    if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
    if (!(await rl.allow(req, "rewards." + String(b.action || "")))) return tooMany(res);
    switch (b.action) {
      case "peek": return res.json(await loyalty.peek(b.phone));
      case "join": return res.json(await loyalty.join({ ...b, source: "website" }));
      case "sendCode": return res.json(await loyalty.sendCode(b.phone));
      case "verify": return res.json(await loyalty.verifyCode(b.phone, b.code));
      case "account": return res.json(await loyalty.account(b.token));
      case "giftAdd": { const p = await loyalty.tokenPhone(b.token); if (!p) throw new loyalty.RewardsError("Please sign in again."); return res.json(await giftcards.addToWallet(p, b.code)); }
      case "giftSend": { const p = await loyalty.tokenPhone(b.token); if (!p) throw new loyalty.RewardsError("Please sign in again."); const a = await loyalty.account(b.token); return res.json(await giftcards.sendFromWallet(p, b, a.name)); }
      case "subscribe": return res.json(await loyalty.subscribe(b.email, b.name, b.source === "app" ? "app" : "popups", b.zip, b.miles));
      case "appNear": { const p = await loyalty.appPhone(b.token); if (!p) throw new loyalty.RewardsError("Please sign in again."); return res.json(await loyalty.setNear(p, b.zip, b.miles, b.off === true)); }
      // ---- customer app ----
      case "appJoin": return res.json(await loyalty.join({ ...b, source: "app" }));
      case "appGate": return res.json({ ok: await appSpecials.canUseApp(b.phone) });
      // App sign-in code: sent even with the website "Rewards codes" switch off, but only to people allowed in the app
      // (testers before launch, anyone after Go live), and only when they ask for it.
      case "appSendCode": if (!(await appSpecials.canUseApp(b.phone))) throw new loyalty.RewardsError("The BBL app is almost here! It isn't open yet."); return res.json(await loyalty.sendCode(b.phone, { app: true }));
      case "appVerify": if (!(await appSpecials.canUseApp(b.phone))) throw new loyalty.RewardsError("The BBL app is almost here! It isn't open yet."); return res.json(await loyalty.verifyCode(b.phone, b.code, { app: true }));
      case "appSignOut": return res.json(await loyalty.signOutToken(b.token));
      case "myOrders": { const p = await loyalty.appPhone(b.token); if (!p) throw new loyalty.RewardsError("Please sign in again."); return res.json(await online.myOrders(p)); }
      case "appOffer": return res.json(await appSpecials.publicOffer());
      case "appSpecials": { if (!(await loyalty.appPhone(b.token))) throw new loyalty.RewardsError("Please sign in again."); return res.json(await appSpecials.live()); }
      case "appPushOn": { const p = await loyalty.appPhone(b.token); if (!p) throw new loyalty.RewardsError("Please sign in again."); return res.json(await appSpecials.pushOn(p, b.pushToken)); }
      case "appPushOff": return res.json(await appSpecials.pushOff(b.pushToken));
      case "reorder": { const p = await loyalty.appPhone(b.token); if (!p) throw new loyalty.RewardsError("Please sign in again."); return res.json(await online.reorderCart(p, b.orderId)); }
      default: return res.status(400).json({ error: "Unknown action." });
    }
  } catch (err) {
    if (err instanceof loyalty.RewardsError || err instanceof mail.MailNotReady || err instanceof mail.MailOff || err instanceof kiosk.UserError || err instanceof appSpecials.SpecialError) return res.status(400).json({ error: err.message });
    logger.error("Rewards failed", { action: b.action, err: err.message });
    return res.status(500).json({ error: "Something went wrong. Please try again." });
  }
});

// 13) Team app: rewards lookups and adjustments.
exports.loyaltyAdmin = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const b = req.body || {};
  try {
    const who = await team.caller(req);
    if (!who) throw new loyalty.RewardsError("Please sign in again.");
    const access = await team.getAccess();
    const isMgr = who.role === "owner" || who.role === "manager";
    if (who.role !== "owner" && !(access.loyalty || []).includes(who.role)) throw new loyalty.RewardsError("You don't have access to Rewards.");
    const mgrOnly = () => { if (!isMgr) throw new loyalty.RewardsError("Only managers can do that."); };
    switch (b.action) {
      case "stats": return res.json(await loyalty.adminStats());
      case "search": return res.json({ members: await loyalty.adminSearch(b.q) });
      case "member": return res.json(await loyalty.adminMember(b.phone));
      case "sale": return res.json(await loyalty.adminSale(b.phone, b.amount, who.name, !!b.popup));
      case "redeem": return res.json(await loyalty.adminRedeem(b.phone, who.name));
      case "useCredit": return res.json(await loyalty.adminUseCredit(b.phone, b.amount, who.name));
      case "addCredit": mgrOnly(); return res.json(await loyalty.adminAddCredit(b.phone, b.amount, b.reason, who.name));
      case "join": await loyalty.join({ ...b, source: "team" }); return res.json(await loyalty.adminMember(b.phone));
      case "adjust": mgrOnly(); return res.json(await loyalty.adminAdjust(b.phone, b.delta, b.reason, who.name));
      case "broadcast": mgrOnly(); return res.json(await loyalty.adminBroadcast(b.subject, b.message));
      case "emailGet": return res.json(await loyalty.adminEmailGet());
      case "emailSet": if (who.role !== "owner") throw new loyalty.RewardsError("Only owners can turn emails on or off."); return res.json(await loyalty.adminEmailSet(b.codes, b.auto, who.name));
      default: return res.status(400).json({ error: "Unknown action." });
    }
  } catch (err) {
    if (err instanceof loyalty.RewardsError || err instanceof mail.MailNotReady || err instanceof mail.MailOff) return res.status(400).json({ error: err.message });
    logger.error("Rewards admin failed", { action: b.action, err: err.message });
    return res.status(500).json({ error: "Something went wrong. Please try again." });
  }
});

// 14) New pop-ups: the team app flags them (needsAnnounce); this emails the alerts list.
// (A scheduled check instead of a database trigger, so no extra Google permissions are needed.)
exports.popupAnnounce = onSchedule({ schedule: "every 10 minutes", timeoutSeconds: 120 }, async () => {
  await require("./quotereplies").retry().catch((e) => logger.warn("quote replies retry", { err: e.message }));
  await require("./senddomain").retry().catch((e) => logger.warn("send domain retry", { err: e.message }));
  await require("./quotefollow").run().catch((e) => logger.warn("quote follow-ups", { err: e.message }));
  // AI Team: 6 AM data summary every morning for the daily team run.
  try {
    const now = new Date(), local = new Date(now.toLocaleString("en-US", { timeZone: "{{brand.timezone}}" }));
    if (local.getHours() >= 6) {
      const st = (await db.collection("settings").doc("aiTeam").get()).data() || {};
      if (!st.paused && Date.now() - (st.lastDigest || 0) > 20 * 36e5) await require("./aiteam").sendDigest();
    }
  } catch (e) { logger.warn("ai team digest", { err: e.message }); }
  const snap = await db.collection("events").where("needsAnnounce", "==", true).get();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "{{brand.timezone}}" });
  for (const d of snap.docs) {
    const e = d.data();
    await d.ref.update({ needsAnnounce: false });
    if (!e.popup || e.active === false || e.announced || !e.date || e.date < today) continue;
    try {
      await loyalty.announcePopup(d.id, e);
      await d.ref.update({ announced: true });
    } catch (err) {
      // Email not set up yet: try again later instead of dropping the announcement.
      if (err instanceof mail.MailNotReady) await d.ref.update({ needsAnnounce: true });
      else if (!(err instanceof mail.MailOff)) logger.error("Pop-up announce failed", { err: err.message });
    }
  }
  // Scheduled Instagram posts that are due.
  await insta.runDue().catch((e) => logger.error("Instagram posts failed", { err: e.message }));
  await insta.feed().catch((e) => logger.warn("Instagram feed refresh failed", { err: e.message }));
  // Post website pop-ups to the Google Business Profile (once connected and approved).
  await gbp.sync().catch((e) => logger.error("Google post sync failed", { err: e.message }));
  // App-only specials whose start time arrived: send their phone notification.
  await appSpecials.sendDue().catch((e) => logger.error("App special notifications failed", { err: e.message }));
});

// 15a) 7 AM on pop-up days: "we're out today" email.
exports.popupDayOf = onSchedule({ schedule: "0 7 * * *", timeZone: "{{brand.timezone}}", timeoutSeconds: 300 }, async () => {
  await loyalty.popupsToday().catch((e) => logger.error("Day-of pop-up email failed", { err: e.message }));
});

// 15b) Every morning at 9: birthday points, catering credits, thank-yous, quote follow-ups.
exports.rewardsDaily = onSchedule({ schedule: "0 9 * * *", timeZone: "{{brand.timezone}}", timeoutSeconds: 300 }, async () => {
  await rl.cleanup().catch((e) => logger.warn("rate limit cleanup", { err: e.message }));
  // Sent-email log keeps 120 days.
  await (async () => { const db = getFirestore(); for (let n = 0; n < 10; n++) { const q = await db.collection("outbox").where("expireAt", "<", new Date()).limit(300).get(); if (q.empty) break; const b = db.batch(); q.docs.forEach((d) => b.delete(d.ref)); await b.commit(); } })().catch((e) => logger.warn("outbox cleanup", { err: e.message }));
  await loyalty.birthdays().catch((e) => logger.error("Birthday points failed", { err: e.message }));
  await loyalty.releaseCredits().catch((e) => logger.error("Catering credit release failed", { err: e.message }));
  await insta.refresh().catch(() => {});
  await giftcards.sendDue().catch((e) => logger.error("Scheduled gift cards failed", { err: e.message }));
  await growth.cateringThanks().catch((e) => logger.error("Catering thank-you failed", { err: e.message }));
  await growth.inquiryFollowups().catch((e) => logger.error("Inquiry follow-ups failed", { err: e.message }));
  await require("./caterlist").monthly().catch((e) => logger.warn("Monthly catering email reminder failed", { err: e.message }));
});

// 16) End-of-day email to the owner (10 PM).
exports.dailyReport = onSchedule({ schedule: "0 22 * * *", timeZone: "{{brand.timezone}}", timeoutSeconds: 120 }, async () => {
  await require("./report").send().catch((e) => logger.error("Daily report failed", { err: e.message }));
});

// Prep: every morning, the routine's other tasks and what's needed (par minus on hand) go on today's and tomorrow's prep lists.
exports.prepDaily = onSchedule({ schedule: "30 4 * * *", timeZone: "{{brand.timezone}}", timeoutSeconds: 300, memory: "512MiB" }, async () => {
  await prepplan.fillAhead().catch((e) => logger.error("Prep plan fill failed", { err: e.message }));
  // Prep flow: yesterday's sales come off on hand (if switched on), then what's needed goes on the prep sheets.
  await stock.daily().catch((e) => logger.error("Prep stock fill failed", { err: e.message }));
});

// 17) Monday summary email to the owner (8 AM).
// Every morning: draft replies to new Google reviews. 1st of the month: the marketing report card.
exports.marketingDaily = onSchedule({ schedule: "15 9 * * *", timeZone: "{{brand.timezone}}", timeoutSeconds: 300 }, async () => {
  await marketing.reviewsSync().catch((e) => logger.warn("Review sync failed", { err: e.message }));
  if (new Date().toLocaleDateString("en-CA", { timeZone: "{{brand.timezone}}" }).endsWith("-01")) await marketing.monthlyReport(true).catch((e) => logger.error("Marketing report failed", { err: e.message }));
});

// Monday morning: refresh marketing insights, draft the week, and alert the owner that approvals are ready.
exports.marketingWeekly = onSchedule({ schedule: "30 8 * * 1", timeZone: "{{brand.timezone}}", timeoutSeconds: 300 }, async () => {
  await marketing.weekly().catch((e) => logger.error("Marketing weekly failed", { err: e.message }));
});

exports.weeklyReport = onSchedule({ schedule: "0 8 * * 1", timeZone: "{{brand.timezone}}", timeoutSeconds: 180 }, async () => {
  await growth.weeklySend().catch((e) => logger.error("Weekly report failed", { err: e.message }));
});

// 18) Growth: catering inquiries (public), team phone alerts, Google Business Profile connect.
const PUBLIC_GROWTH = new Set(["addr", "rate", "voucherInfo", "giftBalance", "giftStatus", "giftPromo", "groupView", "groupPaid", "voucherRedeem", "giftBuy", "groupCreate", "groupAdd", "groupRemove", "groupCheckout", "inquiry", "wholesale", "feedback", "caterUnsub", "shipView", "shipQuote", "shipOrder"]);
exports.growth = onRequest({ cors: true, timeoutSeconds: 300, memory: "512MiB" }, async (req, res) => {
  const b = req.method === "GET" ? req.query : (req.body || {});
  try {
    if (PUBLIC_GROWTH.has(b.action) && !(await rl.allow(req, "growth." + b.action))) return tooMany(res);
    // Spam trap: the inquiry and feedback forms have a hidden "website" box people never see; bots fill it in.
    if ((b.action === "inquiry" || b.action === "wholesale" || b.action === "feedback") && String(b.website || "").trim()) return res.json({ ok: true });
    if (b.action === "addr") return res.json(await require("./places").autocomplete(b).catch(() => ({ items: [] })));
    if (b.action === "gbpCallback") {
      try { await gbp.callback(req.query); return res.redirect(302, "https://{{brand.site}}/app.html?gbp=connected"); }
      catch (e) { logger.warn("Google connect failed", { err: e.message }); return res.redirect(302, "https://{{brand.site}}/app.html?gbp=" + encodeURIComponent(e.message.slice(0, 160))); }
    }
    if (b.action === "caterUnsub") {
      const ok = await require("./caterlist").unsub(req.query).catch(() => false);
      res.set("Content-Type", "text/html");
      return res.send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:-apple-system,Helvetica,Arial;padding:40px;text-align:center;background:#FBF8F2;color:#1F1A14"><h2>${ok ? "You're unsubscribed." : "That link didn't work."}</h2><p>${ok ? "You won't get catering emails from us anymore." : "Email {{brand.email}} and we'll take you off the list."}</p><p><a href="https://{{brand.site}}">{{brand.site}}</a></p></body>`);
    }
    if (b.action === "rate") { const r = await growth.rate(req.query).catch(() => ({ redirect: "https://{{brand.site}}" })); return res.redirect(302, r.redirect); }
    if (b.action === "reviewGo") return res.redirect(302, await marketing.reviewGo(b.from));
    if (b.action === "voucherInfo") return res.json(await vouchers.info(b));
    if (b.action === "giftBalance") return res.json(await giftcards.balance(b.code));
    if (b.action === "giftStatus") return res.json(await giftcards.purchaseStatus(b.id));
    if (b.action === "giftPromo") return res.json(await giftcards.promoPublic());
    if (b.action === "groupView") return res.json(await groups.view(b));
    if (b.action === "groupPaid") return res.json(await groups.paid(b));
    if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
    if (b.action === "voucherRedeem") return res.json(await vouchers.redeem(b));
    if (b.action === "giftBuy") return res.json(await giftcards.buy(b));
    if (b.action === "groupCreate") return res.json(await groups.create(b));
    if (b.action === "groupAdd") return res.json(await groups.add(b));
    if (b.action === "groupRemove") return res.json(await groups.remove(b));
    if (b.action === "groupCheckout") return res.json(await groups.checkout(b));
    if (b.action === "inquiry") return res.json(await growth.inquiry(b));
    if (b.action === "wholesale") return res.json(await growth.wholesale(b));
    // Wholesale private order link (wholesale-order.html?k=…): the link itself is the key.
    if (["wsView", "wsSlots", "wsQuote", "wsOrder"].includes(b.action)) {
      const ws = require("./wholesale");
      if (b.action === "wsOrder" && !(await rl.allow(req, "ws.order"))) return tooMany(res);
      if (b.action === "wsView") return res.json(await ws.view(b));
      if (b.action === "wsSlots") return res.json(await ws.slots(b));
      if (b.action === "wsQuote") return res.json(await ws.quote(b));
      return res.json(await ws.order(b));
    }
    if (b.action === "shipView") return res.json(await require("./shipping").view(b));
    if (b.action === "shipQuote") return res.json(await require("./shipping").quote(b));
    if (b.action === "shipOrder") return res.json(await require("./shipping").order(b));
    if (b.action === "feedback") return res.json(await growth.feedbackNote(b));
    const who = await team.caller(req);
    if (!who) return res.status(401).json({ error: "Please sign in again." });
    const mgr = who.role === "owner" || who.role === "manager";
    if (b.action === "wsAdmin") { if (!mgr) return res.status(403).json({ error: "Managers only." }); return res.json(await require("./wholesale").admin(b)); }
    if (b.action === "shipAdmin") { if (!mgr) return res.status(403).json({ error: "Managers only." }); return res.json(await require("./shipping").admin(b, who)); }
    if (b.action === "syncRecipeCards") { if (!mgr) return res.status(403).json({ error: "Managers only." }); return res.json(await recipecards.syncAll()); }
    // Time clock: everyone clocks themselves; managers fix shifts; owners set pay.
    if (b.action === "clockStatus") return res.json(await clock.status(who));
    if (b.action === "clockIn") return res.json(await clock.clockIn(who, b.geo, b.place));
    if (b.action === "clockOut") return res.json(await clock.clockOut(who, b.geo));
    if (b.action === "clockBreak") return res.json(await clock.breakToggle(who));
    if (b.action === "clockPin") return res.json(await clock.setPin(who.uid, b.pin));
    // Shared iPad time clock: any signed-in team device; each punch needs that person's PIN.
    if (b.action === "stationList") return res.json(await clock.stationList());
    if (b.action === "stationPunch") return res.json(await clock.stationPunch(b));
    if (["clockFor", "clockPinFor"].includes(b.action)) {
      if (!mgr) return res.status(403).json({ error: "Managers only." });
      if (b.action === "clockPinFor") { const t = await clock.person(b.uid); if (who.role !== "owner" && t.role !== "staff") return res.status(403).json({ error: "Only owners can reset a manager's or owner's PIN." }); return res.json(await clock.setPin(t.uid, b.pin)); }
      return res.json(await clock.punchFor(who, b));
    }
    if (["clockBoard", "clockFix"].includes(b.action)) {
      if (!mgr) return res.status(403).json({ error: "Managers only." });
      return res.json(b.action === "clockBoard" ? await clock.board(who, b.from, b.to) : await clock.fix(who, b));
    }
    // Payroll: managers see the report; only owners send it or record the finished payroll.
    if (b.action === "payReport") { if (!mgr) return res.status(403).json({ error: "Managers only." }); return res.json(await payroll.report(b.from, b.to)); }
    if (["paySend", "payRead", "paySave", "payRuns", "payRemove"].includes(b.action)) {
      if (who.role !== "owner") return res.status(403).json({ error: "Only owners can handle payroll." });
      if (b.action === "paySend") return res.json(await payroll.send(who, b.from, b.to, b.note));
      if (b.action === "payRead") return res.json(await payroll.readRun(b.files));
      if (b.action === "paySave") return res.json(await payroll.saveRun(who, b));
      if (b.action === "payRuns") return res.json(await payroll.runs());
      return res.json(await payroll.removeRun(b.id));
    }
    if (["clockRates", "clockSettings"].includes(b.action)) {
      if (who.role !== "owner") return res.status(403).json({ error: "Only owners can change pay settings." });
      return res.json(b.action === "clockRates" ? await clock.setRates(b.list) : await clock.setSettings(b));
    }
    if (b.action === "pushStatus") return res.json(await push.status(who, b.token));
    if (b.action === "pushOn") return res.json(await push.register(who, b.token, b.kinds));
    if (b.action === "pushOff") return res.json(await push.unregister(who, b.token));
    if (b.action === "pushTest") return res.json(await push.testOne(String(b.token || "")));
    if (b.action === "alert") return res.json(await push.alertFor(who, b.kind, b.id));
    if (stock.STOCK_ACTIONS.has(b.action)) { try { return res.json(await stock.handle(b, who)); } catch (e) { if (e instanceof stock.StockError || e instanceof prepplan.PrepError) return res.status(400).json({ error: e.message }); throw e; } }
    if (prepplan.PREP_ACTIONS.has(b.action)) { try { return res.json(await prepplan.handle(b, who)); } catch (e) { if (e instanceof prepplan.PrepError) return res.status(400).json({ error: e.message }); throw e; } }
    if (b.action === "popupForecast") return res.json(await growth.popupForecast());
    // Gift cards at the counter: any team member.
    if (b.action === "giftLookup") return res.json(await giftcards.lookup(b.code));
    if (b.action === "giftUse") return res.json(await giftcards.useAtCounter(b, who));
    if (b.action === "giftSell") return res.json(await giftcards.sellAtCounter(b, who));
    if (b.action === "giftResend") return res.json(await giftcards.resend(b));
    if (!mgr) return res.status(403).json({ error: "Managers only." });
    if (b.action === "mktInsights") return res.json(await marketing.insights(!!b.force));
    if (b.action === "mktQueue") return res.json(await marketing.queue());
    if (["mktDraft", "mktDecide", "mktReport", "mktReviews", "mktInspo"].includes(b.action)) {
      if (who.role !== "owner") return res.status(403).json({ error: "Only the owner can approve marketing." });
      if (b.action === "mktInspo") return res.json(await marketing.setInspo(b.list));
      if (b.action === "mktReport") { await marketing.monthlyReport(false); return res.json(await marketing.queue()); }
      if (b.action === "mktReviews") { await marketing.reviewsSync(); return res.json(await marketing.queue()); }
      return res.json(b.action === "mktDraft" ? await marketing.draftWeek(who) : await marketing.decide(b, who));
    }
    if (b.action === "voucherCreate") return res.json(await vouchers.create(b, who));
    if (b.action === "giftSummary") return res.json(await giftcards.summary());
    if (b.action === "giftPromoSet") { if (who.role !== "owner") return res.status(403).json({ error: "Only the owner can change the gift card bonus." }); return res.json(await giftcards.promoSet(b)); }
    if (b.action === "giftAdjust") { if (who.role !== "owner") return res.status(403).json({ error: "Only the owner can change a balance." }); return res.json(await giftcards.adjust(b, who)); }
    if (b.action === "voucherUse") return res.json(await vouchers.useInPerson(b, who));
    if (b.action === "igStatus") return res.json(await insta.status());
    if (b.action === "aiCaption") return res.json(await ai.caption(b));
    if (b.action === "aiSpecial") return res.json(await ai.special(b));
    if (b.action === "appSpecials") return res.json(await appSpecials.list());
    if (b.action === "appLaunchSet") { if (who.role !== "owner") return res.status(403).json({ error: "Only the owner can launch the app." }); return res.json(await appSpecials.setLaunch(b, who)); }
    if (b.action === "appOfferSet") { if (who.role !== "owner") return res.status(403).json({ error: "Only the owner can change the app deal." }); return res.json(await appSpecials.setOffer(b)); }
    if (b.action === "appSpecialSave") return res.json(await appSpecials.save(b, who));
    if (b.action === "appSpecialDelete") return res.json(await appSpecials.remove(b.id));
    if (b.action === "appSpecialEnd") return res.json(await appSpecials.endNow(b.id));
    if (b.action === "igVideoPart") return res.json(await insta.videoPart(b));
    if (b.action === "popupMenuGet") { const m = await kiosk.getMenu(online.POP_UPS); return res.json({ limited: await online.popupLimited(), legacyOn: await online.legacySpecials(), items: m.items.map((i) => ({ id: i.id, name: i.name })) }); }
    if (b.action === "igSave") return res.json(await insta.save(b, who));
    if (b.action === "igCancel") return res.json(await insta.cancel(b.id));
    if (b.action === "gbpStatus") return res.json(await gbp.statusFor());
    if (b.action === "orderingGet") return res.json(await online.getOrdering());
    // Cashier PINs (everyone sets their own), who's signed in where (managers), owner comp codes (owners).
    if (/^(regPinStatus|regPinSet|regOverview|regClearPin|compStatus|compSet)$/.test(b.action)) {
      try {
        if (b.action === "regPinStatus") return res.json(await register.pinStatus(who));
        if (b.action === "regPinSet") return res.json(await register.setPin(who, b.pin));
        if (b.action === "regOverview" || b.action === "regClearPin") {
          if (!mgr) return res.status(403).json({ error: "Managers only." });
          return res.json(b.action === "regOverview" ? await register.overview() : await register.clearPin(b.uid));
        }
        if (who.role !== "owner") return res.status(403).json({ error: "Only owners have comp codes." });
        return res.json(b.action === "compSet" ? await register.setCompCode(who, b.code) : await register.compStatus(who));
      } catch (e) { if (e instanceof register.RegError) return res.status(400).json({ error: e.message }); throw e; }
    }
    if (/^terminal(Get|Pair|Check|Unpair)$/.test(b.action)) {
      if (!mgr) return res.status(403).json({ error: "Only managers can set up the card reader." });
      if (b.action === "terminalGet") return res.json(await terminal.status());
      if (b.action === "terminalPair") return res.json(await terminal.pair(b.locationId, who));
      if (b.action === "terminalCheck") return res.json(await terminal.check(b.locationId));
      return res.json(await terminal.unpair(b.locationId));
    }
    if (b.action === "orderingSet") { if (!["owner", "manager"].includes(who.role)) return res.status(403).json({ error: "Only managers can turn online ordering on or off." }); return res.json(await online.setOrdering(b, who)); }
    if (b.action === "slotsGet") return res.json({ perSlot: await online.slotLimit() });
    if (b.action === "slotsSet") {
      const n = Math.max(0, Math.min(200, Math.floor(Number(b.perSlot)) || 0));
      await db.collection("settings").doc("slots").set({ perSlot: n, by: who.name || "", at: FieldValue.serverTimestamp() });
      return res.json({ perSlot: n });
    }
    if (b.action === "vendorOrder") return res.json(await growth.vendorOrder(b, who));
    if (b.action === "quoteDelete") return res.json(await catering.deleteQuote(b.id, who));
    if (/^caterList/.test(String(b.action || ""))) {
      const CL = require("./caterlist");
      try {
        if (b.action === "caterListStatus") return res.json(await CL.status());
        if (!["owner", "manager"].includes(who.role)) return res.status(403).json({ error: "Only owners and managers can send this email." });
        if (b.action === "caterListSave") return res.json(await CL.saveDraft(b));
        if (b.action === "caterListTest") return res.json(await CL.test(b));
        if (b.action === "caterListSend") return res.json(await CL.send(b, who));
      } catch (e) {
        if (e instanceof CL.ListError) return res.status(400).json({ error: e.message });
        if (e instanceof mail.MailOff) return res.status(400).json({ error: "Customer emails are switched off, so this didn't send. Turn on automatic emails in Rewards, then send again." });
        logger.error("Catering list failed", { action: b.action, err: e.message });
        return res.status(400).json({ error: "Didn't send: " + String(e.message || e).slice(0, 200) });
      }
    }
    if (b.action === "quotePaidCheck") return res.json(await require("./thanks").paidByCheck(b, who));
    if (b.action === "quoteComplete") return res.json(await require("./thanks").complete(b, who));
    if (b.action === "quoteMenu") return res.json(await catering.teamMenu());
    if (b.action === "deliveryFee") return res.json(await catering.deliveryFor(b.address, Math.round(Number(b.subtotal) || 0)));
    if (b.action === "quoteDraft") return res.json(await catering.draftFromEmail(b));
    if (b.action === "quoteRepliesStatus") return res.json(await require("./quotereplies").status());
    if (b.action === "quoteRepliesSetup") { if (who.role !== "owner") return res.status(403).json({ error: "Only an owner can turn this on." }); return res.json(await require("./quotereplies").setup(who)); }
    if (b.action === "quoteRepliesRecords") { if (who.role !== "owner") return res.status(403).json({ error: "Only an owner can do this." }); return res.json(await require("./quotereplies").brevoRecords()); }
    if (b.action === "sendDomainStatus") { if (who.role !== "owner") return res.status(403).json({ error: "Only an owner can do this." }); return res.json(await require("./senddomain").status()); }
    if (b.action === "sendDomainRecords") { if (who.role !== "owner") return res.status(403).json({ error: "Only an owner can do this." }); return res.json(await require("./senddomain").records()); }
    if (b.action === "sendDomainCheck") { if (who.role !== "owner") return res.status(403).json({ error: "Only an owner can do this." }); return res.json(await require("./senddomain").check()); }
    if (b.action === "quoteFollowInfo") {
      const qs = await db.collection("quotes").doc(String(b.id || "").slice(0, 40)).get();
      if (!qs.exists) return res.status(404).json({ error: "That quote is gone." });
      const F = require("./quotefollow"), d = F.due(qs.data());
      return res.json({ due: d, draft: d && !d.waiting ? F.draft(qs.data(), d.key) : "", auto: !!qs.data().fuAuto });
    }
    if (b.action === "quoteFollowSend") return res.json(await require("./quotefollow").send(b, who));
    if (b.action === "quoteFollowSkip") return res.json(await require("./quotefollow").skip(b));
    if (b.action === "quoteFollowAuto") { if (who.role !== "owner") return res.status(403).json({ error: "Only an owner can turn on automatic follow-ups." }); return res.json(await require("./quotefollow").setAuto(b)); }
    if (b.action === "aiFlyer") {
      if (!["owner", "manager"].includes(who.role)) return res.status(403).json({ error: "Managers only." });
      try { return res.json(await require("./aiflyer").make(b)); } catch (e) { if (e instanceof require("./aiflyer").FlyerError) return res.status(400).json({ error: e.message }); throw e; }
    }
    if (b.action === "popSoldOut") {
      if (!["owner", "manager"].includes(who.role)) return res.status(403).json({ error: "Managers only." });
      const ref = db.collection("events").doc(String(b.id || "").slice(0, 60)), ev = await ref.get();
      if (!ev.exists) return res.status(404).json({ error: "That event is gone." });
      const e = ev.data(), on = b.on !== false;
      // Sold out: online ordering for this pop-up stops right away (and no "we're out today" alert goes out after).
      await ref.update(on ? { soldOut: true, soldOutAt: Date.now(), soldOutBy: who.name || "", dayOfSent: true } : { soldOut: false, soldOutAt: 0 });
      if (on) { // a scheduled Instagram post for this pop-up that hasn't gone out yet would say "come see us": cancel it
        const posts = await db.collection("igPosts").where("eventId", "==", ref.id).get();
        for (const p of posts.docs) if (p.data().status === "scheduled") await p.ref.update({ status: "canceled", canceledWhy: "sold out" });
      }
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "{{brand.timezone}}" });
      const next = (await db.collection("events").where("popup", "==", true).get()).docs.map((d) => d.data())
        .filter((x) => x.active !== false && x.date && x.date > (e.date || today) && x.date >= today).sort((a, c) => (a.date + (a.time || "")).localeCompare(c.date + (c.time || "")))[0] || null;
      return res.json({ ok: true, soldOut: on, next: next ? { title: next.title || "", date: next.date, time: next.time || "", location: next.location || "" } : null });
    }
    if (b.action === "popAlert") {
      if (!["owner", "manager"].includes(who.role)) return res.status(403).json({ error: "Managers only." });
      const ref = db.collection("events").doc(String(b.id || "").slice(0, 60)), ev = await ref.get();
      if (!ev.exists) return res.status(404).json({ error: "That event is gone." });
      const e = ev.data(), today = new Date().toLocaleDateString("en-CA", { timeZone: "{{brand.timezone}}" });
      if (!e.popup || e.active === false) return res.status(400).json({ error: "Only pop-ups send alerts." });
      if (!e.date || e.date < today) return res.status(400).json({ error: "That pop-up already happened." });
      if (e.lastAlertAt && Date.now() - e.lastAlertAt < 6 * 3600000) return res.status(400).json({ error: "An alert for this pop-up went out in the last 6 hours. Try later so customers don't get too many." });
      try {
        const r = await loyalty.alertNow(e);
        await ref.update({ announced: true, lastAlertAt: Date.now(), ...(e.date === today ? { dayOfSent: true } : {}) });
        return res.json({ ok: true, emails: r.emails, message: `Alert sent: ${r.emails} email${r.emails === 1 ? "" : "s"} plus app alerts to people near this pop-up.` });
      } catch (err) { return res.status(400).json({ error: err.message }); }
    }
    if (b.action === "nearTest") {
      const ev = await db.collection("events").doc(String(b.id || "").slice(0, 60)).get();
      if (!ev.exists) return res.status(404).json({ error: "That event is gone." });
      try { return res.json(await loyalty.testNear(ev.data(), b.zip, b.miles, b.phone)); } catch (e) { return res.status(400).json({ error: e.message }); }
    }
    if (/^ai[A-Z]/.test(String(b.action || "")) && who.role !== "owner") return res.status(403).json({ error: "Only an owner can do this." });
    if (b.action === "aiDecide") { try { return res.json(await require("./aiteam").decide(b, who)); } catch (e) { return res.status(400).json({ error: e.message }); } }
    if (b.action === "calLink") { if (who.role !== "owner") return res.status(403).json({ error: "Only owners have calendar links." }); return res.json(await require("./calfeed").link(who, !!b.reset)); }
    if (b.action === "aiAsk") { try { return res.json(await require("./aiteam").ask(b, who)); } catch (e) { return res.status(400).json({ error: e.message }); } }
    if (b.action === "aiPolish") { try { return res.json(await require("./aiteam").polish(b)); } catch (e) { return res.status(400).json({ error: e.message }); } }
    if (b.action === "aiDigestNow") return res.json(await require("./aiteam").sendDigest());
    if (b.action === "inboxStatus") return res.json(await require("./inbox").status());
    if (b.action === "draftSend" || b.action === "draftDelete") {
      if (!mgr) return res.status(403).json({ error: "Only managers can send pitches." });
      try { return res.json(b.action === "draftSend" ? await require("./drafts").send(b, who) : await require("./drafts").remove(b)); }
      catch (e) { return res.status(400).json({ error: e.message }); }
    }
    if (b.action === "inboxReply") { try { return res.json(await require("./inbox").reply(b, who)); } catch (e) { return res.status(400).json({ error: e.message }); } }
    if (b.action === "inboxSet") return res.json(await require("./inbox").setStatus(b, who));
    if (b.action === "inboxDelete") return res.json(await require("./inbox").remove(b));
    if (b.action === "inboxFile") return res.json(await require("./inbox").attachment(b));
    if (b.action === "quoteRepliesOff") { if (who.role !== "owner") return res.status(403).json({ error: "Only an owner can turn this off." }); return res.json(await require("./quotereplies").turnOff()); }
    if (b.action === "quoteCreate") {
      // Managers see the real reason (e.g. Square's message) so it can be fixed.
      try { return res.json(await catering.teamQuote(b, who)); }
      catch (e) { if (e instanceof kiosk.UserError) throw e; logger.error("Quote failed", { err: e.message }); return res.status(400).json({ error: "Quote didn't go through: " + String(e.message || e).slice(0, 300) }); }
    }
    if (b.action === "weeklyTest") {
      try { return res.json(await growth.weeklySend(true)); }
      catch (e) { logger.error("Weekly test failed", { err: e.message }); return res.status(400).json({ error: "Test didn't send: " + String(e.message || e).slice(0, 220) }); }
    }
    if (who.role !== "owner") return res.status(403).json({ error: "Only owners can connect Google." });
    if (b.action === "igStart") return res.json(await insta.start(who, b.via));
    if (b.action === "igDisconnect") return res.json(await insta.disconnect());
    if (b.action === "igFeed") return res.json(await insta.feed(true));
    if (b.action === "igAutoSet") return res.json(await insta.setAuto(b.on, b.when));
    if (b.action === "gbpStart") return res.json(await gbp.start(who));
    if (b.action === "gbpDisconnect") return res.json(await gbp.disconnect());
    if (b.action === "gbpSyncNow") return res.json(await gbp.sync());
    return res.status(400).json({ error: "Unknown action." });
  } catch (err) {
    if (err instanceof require("./wholesale").WsError || err instanceof require("./shipping").ShipError || err instanceof vouchers.VoucherError || err instanceof giftcards.GiftError || err instanceof insta.IgError || err instanceof ai.AiError || err instanceof marketing.MktError || err instanceof clock.ClockError || err instanceof payroll.PayrollError || err instanceof docreader.ReadError || err instanceof appSpecials.SpecialError || err instanceof groups.GroupError || err instanceof kiosk.UserError || err instanceof push.PushError || err instanceof growth.GrowthError || err instanceof gbp.GbpError || err instanceof mail.MailNotReady || err instanceof mail.MailOff || err instanceof require("./senddomain").DomainError) return res.status(400).json({ error: err.message });
    // Owner setup screens: show the real reason so it can be fixed.
    if (/^(sendDomain|quoteReplies|inbox|quoteFollow)/.test(String(b.action || ""))) { logger.error("Setup action failed", { action: b.action, err: err.message }); return res.status(400).json({ error: `Couldn't finish: ${String(err.message || err).slice(0, 200)}` }); }
    logger.error("Growth action failed", { action: b.action, err: err.message });
    return res.status(500).json({ error: "Something went wrong. Please try again." });
  }
});

// 19) Instagram: sign-in return page, and the post images Instagram downloads.
exports.igAuth = onRequest(async (req, res) => {
  try { await insta.callback(req.query); await insta.feed(true).catch(() => {}); return res.redirect(302, "https://{{brand.site}}/app.html?ig=connected"); }
  catch (e) { logger.warn("Instagram connect failed", { err: e.message }); return res.redirect(302, "https://{{brand.site}}/app.html?ig=" + encodeURIComponent(String(e.message).slice(0, 160))); }
});
exports.igVideo = onRequest({ memory: "1GiB", timeoutSeconds: 120 }, async (req, res) => {
  try { if (!(await insta.sendVideo(req.query.id, res))) res.status(404).send("not found"); }
  catch (e) { logger.warn("igVideo failed", { err: e.message }); if (!res.headersSent) res.status(500).send("error"); }
});
exports.igImage = onRequest(async (req, res) => {
  const buf = await insta.image(req.query.id).catch(() => null);
  if (!buf) return res.status(404).send("not found");
  res.set("Content-Type", "image/jpeg").set("Cache-Control", "public, max-age=86400").send(buf);
});

// Recipe cards are refreshed by the app (syncRecipeCards) after a recipe or product is saved.

