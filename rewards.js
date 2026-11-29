// BBL Rewards page: join, check points (email code), pop-up alerts.
import { functionsBase } from "./kiosk-config.js";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
async function api(body) {
  const r = await fetch(`${functionsBase}/rewards`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "Something went wrong. Please try again.");
  return d;
}
const busy = (b, on, label) => { b.disabled = on; if (label) b.textContent = label; };

// birthday pickers
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
$("jMon").innerHTML += MONTHS.map((m, i) => `<option value="${String(i + 1).padStart(2, "0")}">${m}</option>`).join("");
$("jDay").innerHTML += Array.from({ length: 31 }, (_, i) => `<option value="${String(i + 1).padStart(2, "0")}">${i + 1}</option>`).join("");
const ref = new URLSearchParams(location.search).get("ref");
if (ref) $("jRef").value = ref.toUpperCase();
if (new URLSearchParams(location.search).get("gift")) { const h = document.createElement("p"); h.className = "rw-ok"; h.textContent = "🎁 Sign in below (or join first) to save your gift card to BBL Rewards."; $("signIn").prepend(h); }

// join
$("jBtn").addEventListener("click", async () => {
  const b = $("jBtn");
  $("jErr").textContent = "";
  const birthday = $("jMon").value && $("jDay").value ? `${$("jMon").value}-${$("jDay").value}` : "";
  busy(b, true, "Joining…");
  try {
    const r = await api({ action: "join", name: $("jName").value.trim(), phone: $("jPhone").value, email: $("jEmail").value.trim(), birthday, ref: $("jRef").value.trim(), alerts: $("jAlerts").checked });
    $("joinCard").innerHTML = r.created
      ? `<h2>you're in!</h2><p class="rw-ok">We added 25 points. Check your email for your welcome note.</p><p class="muted">Use your phone number when you order to start earning.</p><a class="btn butter" href="order.html">Order now</a>`
      : `<h2>welcome back</h2><p>That phone number is already a member, so you're all set. You have <b>${r.points}</b> points.</p>`;
  } catch (e) { $("jErr").textContent = e.message; busy(b, false, "Join and get 25 points"); }
});

// sign in with code
let codeSent = false;
let TOKEN = "";
const giftParam = new URLSearchParams(location.search).get("gift") || "";
const $$ = (c) => "$" + ((c || 0) / 100).toFixed(2);
$("sBtn").addEventListener("click", async () => {
  const b = $("sBtn");
  $("sErr").textContent = "";
  if (!codeSent) {
    busy(b, true, "Sending…");
    try {
      const r = await api({ action: "sendCode", phone: $("sPhone").value });
      codeSent = true;
      $("codeRow").classList.remove("hide");
      $("sErr").innerHTML = `<span class="muted">We sent a code to your email (${esc(r.email)}). Check spam if you don't see it.</span>`;
      busy(b, false, "See my points");
      $("sCode").focus();
    } catch (e) {
      // Codes not turned on yet: show the basic balance instead.
      try {
        const p = await api({ action: "peek", phone: $("sPhone").value });
        if (p.member) {
          $("sErr").innerHTML = `<span class="rw-ok">${esc(p.name ? p.name + ", you" : "You")} have <b>${p.points} points</b>${p.credit > 0 ? ` and <b>$${(p.credit / 100).toFixed(2)}</b> in BBL credit` : ""}.</span> <span class="muted">${p.canRedeem ? "That's a free biscuit sandwich! " : ""}Ask our team to use rewards at the counter.</span>`;
          busy(b, false, "Send my code");
          return;
        }
        $("sErr").textContent = "We couldn't find BBL Rewards for that phone number. Join above!";
      } catch (x) { $("sErr").textContent = e.message; }
      busy(b, false, "Send my code");
    }
    return;
  }
  busy(b, true, "Checking…");
  try {
    const { token } = await api({ action: "verify", phone: $("sPhone").value, code: $("sCode").value });
    TOKEN = token;
    showAccount(await api({ action: "account", token }));
  } catch (e) { $("sErr").textContent = e.message; busy(b, false, "See my points"); }
});
function showAccount(a) {
  $("signIn").classList.add("hide");
  const pct = Math.min(100, Math.round((a.points % a.rewardPoints) / a.rewardPoints * 100));
  const ready = Math.floor(a.points / a.rewardPoints);
  const link = `${location.origin}${location.pathname}?ref=${a.refCode}`;
  $("acct").innerHTML = `
    <p class="muted small">Hi ${esc(a.name || "there")} · ${esc(a.phone)}</p>
    <div class="rw-pts">${a.points}</div><div class="muted">points</div>
    ${a.credit > 0 ? `<p style="margin:10px 0 0"><b style="font-size:22px">$${(a.credit / 100).toFixed(2)}</b> BBL credit <span class="muted small">· ${a.creditExpires ? "next expires " + new Date(a.creditExpires).toLocaleDateString() : ""}</span></p>` : ""}
    ${(a.gifts && a.gifts.upcoming && a.gifts.upcoming.length) ? `<div class="rw-gift" style="background:#1F1A14;color:#FBF8F2;border-color:#1F1A14"><b style="color:#F4B931">🎁 Bonus coming</b><div class="small" style="margin-top:4px">${a.gifts.upcoming.map((g) => `${$$(g.balance)} bonus card, ready ${new Date(g.validFrom + "T12:00:00").toLocaleDateString([], { month: "long", day: "numeric" })}${g.validTo ? ` (use by ${new Date(g.validTo + "T12:00:00").toLocaleDateString([], { month: "long", day: "numeric" })})` : ""}`).join("<br>")}</div></div>` : ""}
    <div class="rw-gift">
      <div class="rw-gift-top"><span>🎁 Gift card balance</span><b>${$$(a.gifts && a.gifts.balance)}</b></div>
      ${(a.gifts && a.gifts.cards.length) ? `<div class="small muted">${a.gifts.cards.map((g) => `<span style="font-family:ui-monospace,monospace">${esc(g.code)}</span>: ${$$(g.balance)}${g.bonus ? ` · bonus${g.validTo ? `, use by ${new Date(g.validTo + "T12:00:00").toLocaleDateString([], { month: "short", day: "numeric" })}` : ""}` : g.from ? ` (from ${esc(g.from)})` : ""}`).join("<br>")}</div>
        <p class="small" style="margin:6px 0 0">At checkout online or at the kiosk, verify your rewards and pick <b>Pay with my gift card balance</b>. If it's not enough, pay the rest by card. At the counter or a pop-up, show the code above.</p>` : `<p class="small muted" style="margin:4px 0 0">Got a BBL gift card? Save it here and pay with your phone number. <a href="giftcards.html">Buy one</a></p>`}
      <div class="row2"><input id="gAdd" placeholder="GIFT-XXXX-XXXX" maxlength="16" style="text-transform:uppercase" value="${esc(giftParam)}"><button class="btn paper" id="gAddBtn">Save card</button></div>
      ${(a.gifts && a.gifts.balance > 0) ? `<details id="gSendBox"><summary>Send gift card money to someone</summary>
        <div class="stack" style="gap:8px;margin-top:8px">
          <input id="gsName" placeholder="Their name" maxlength="60"><input id="gsEmail" type="email" placeholder="Their email" maxlength="120">
          <input id="gsAmt" inputmode="decimal" placeholder="Amount, like 10"><input id="gsMsg" placeholder="Message (optional)" maxlength="240">
          <button class="btn butter" id="gSendBtn">Send it</button></div></details>` : ""}
      <p id="gMsg" class="small" role="status"></p>
    </div>
    <div class="rw-bar"><i style="width:${ready ? 100 : pct}%"></i></div>
    <p>${ready ? `<b class="rw-ok">You have ${ready} ${a.rewardName}${ready > 1 ? "s" : ""} ready!</b> Use it at the kiosk or when you order online.` : `${a.rewardPoints - a.points} more points to a ${esc(a.rewardName)}.`}</p>
    <p class="small muted">${a.visits} visits · ${a.lifetime} points earned all-time</p>
    <div class="rw-ref"><span class="small">Your friend code</span><span class="rw-code">${esc(a.refCode)}</span>
      <button class="btn paper" id="share">Share</button></div>
    <table class="rw-hist">${(a.history || []).map((h) => `<tr><td>${esc(h.reason)}<div class="muted small">${h.at ? new Date(h.at).toLocaleDateString() : ""}</div></td><td>${h.credit ? `${h.credit > 0 ? "+" : "−"}$${(Math.abs(h.credit) / 100).toFixed(2)}` : `${h.delta > 0 ? "+" : ""}${h.delta}`}</td></tr>`).join("")}</table>`;
  $("acct").classList.remove("hide");
  const refresh = async (msg) => { showAccount(await api({ action: "account", token: TOKEN })); $("gMsg").innerHTML = `<span class="rw-ok">${msg}</span>`; };
  $("gAddBtn").addEventListener("click", async () => {
    const b = $("gAddBtn"); busy(b, true, "Saving…");
    try { const r = await api({ action: "giftAdd", token: TOKEN, code: $("gAdd").value }); history.replaceState(null, "", location.pathname); await refresh(`Saved! ${$$(r.balance)} added to your rewards.`); }
    catch (e) { $("gMsg").innerHTML = `<span class="error">${esc(e.message)}</span>`; busy(b, false, "Save card"); }
  });
  if ($("gSendBtn")) $("gSendBtn").addEventListener("click", async () => {
    const b = $("gSendBtn"); busy(b, true, "Sending…");
    try {
      await api({ action: "giftSend", token: TOKEN, toName: $("gsName").value, toEmail: $("gsEmail").value, amount: $("gsAmt").value.replace(/[^\d.]/g, ""), message: $("gsMsg").value });
      await refresh(`Sent! We emailed ${esc($("gsName").value || "them")} their gift card.`);
    } catch (e) { $("gMsg").innerHTML = `<span class="error">${esc(e.message)}</span>`; busy(b, false, "Send it"); }
  });
  $("share").addEventListener("click", async () => {
    const text = `Join BBL Rewards with my code ${a.refCode} and we both get 50 points: ${link}`;
    try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); $("share").textContent = "Copied!"; } } catch (e) {}
  });
}

// pop-up alerts only
$("aBtn").addEventListener("click", async () => {
  const b = $("aBtn");
  busy(b, true, "Signing up…");
  try {
    await api({ action: "subscribe", email: $("aEmail").value.trim() });
    $("aMsg").innerHTML = `<span class="rw-ok">You're on the list. See you at the next pop-up!</span>`;
    busy(b, true, "You're signed up");
  } catch (e) { $("aMsg").innerHTML = `<span class="error">${esc(e.message)}</span>`; busy(b, false, "Get pop-up alerts"); }
});
