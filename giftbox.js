// "Have a gift card?" box for online checkout and the kiosk.
const FN = "https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/growth";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (c) => "$" + (c / 100).toFixed(2);

// opts.onChange() runs when a card is applied or removed. Returns { code(), balance(), clear() }.
export function mountGift(el, opts = {}) {
  let card = null, open = false, busy = false, err = "";
  const draw = () => {
    if (card) {
      el.innerHTML = `<div class="gift-on"><div><b>${card.bonus ? "Bonus card" : "Gift card"} ${esc(card.code)}</b><div class="gift-sub">${money(card.balance)} balance</div></div><button type="button" class="gift-x" aria-label="Remove gift card">Remove</button></div>`;
    } else if (open) {
      el.innerHTML = `<div class="gift-form"><label for="giftIn">Gift card code</label><div class="gift-row"><input id="giftIn" placeholder="GIFT-XXXX-XXXX" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false"><button type="button" class="gift-apply" ${busy ? "disabled" : ""}>${busy ? "Checking…" : "Apply"}</button></div>${err ? `<p class="gift-err" role="alert">${esc(err)}</p>` : ""}</div>`;
      const i = el.querySelector("#giftIn");
      i.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); apply(); } });
      if (!busy) i.focus();
    } else {
      el.innerHTML = `<button type="button" class="gift-open">Have a gift card?</button>`;
    }
  };
  async function apply() {
    const v = (el.querySelector("#giftIn") || {}).value || "";
    if (!v.trim()) return;
    busy = true; err = ""; draw();
    try {
      const r = await fetch(FN + "?" + new URLSearchParams({ action: "giftBalance", code: v.trim() }));
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "We couldn't check that code.");
      if (d.usable === false) throw new Error(d.note || "This card can't be used right now.");
      if (!d.balance) throw new Error("This gift card has no balance left.");
      card = { code: d.code, balance: d.balance, bonus: !!d.bonus };
    } catch (e) { err = e.message; }
    busy = false; draw();
    if (card && opts.onChange) opts.onChange();
  }
  el.addEventListener("click", (e) => {
    if (e.target.closest(".gift-open")) { open = true; draw(); }
    else if (e.target.closest(".gift-apply")) apply();
    else if (e.target.closest(".gift-x")) { card = null; open = false; draw(); if (opts.onChange) opts.onChange(); }
  });
  if (!document.getElementById("giftbox-css")) {
    const st = document.createElement("style");
    st.id = "giftbox-css";
    st.textContent = `.gift-open{background:none;border:0;padding:10px 0;font:inherit;font-weight:600;text-decoration:underline;cursor:pointer;color:inherit;min-height:44px}
.gift-form label{display:block;font-weight:600;margin:6px 0}.gift-row{display:flex;gap:8px}.gift-row input{flex:1;min-width:0;font:inherit;font-size:17px;padding:12px 14px;border:1.5px solid #D8C9A6;border-radius:14px;letter-spacing:.06em}
.gift-apply{font:inherit;font-weight:700;padding:0 18px;border-radius:14px;border:0;background:#1F1A14;color:#F4B931;min-height:48px;cursor:pointer}
.gift-err{color:#b3261e;margin:6px 0 0}.gift-on{display:flex;justify-content:space-between;align-items:center;gap:10px;background:#1F1A14;color:#FBF8F2;border-radius:14px;padding:12px 14px;margin:8px 0}
.gift-sub{color:#F4B931;font-size:14px;margin-top:2px}.gift-x{background:none;border:1px solid #5A5045;color:#FBF8F2;border-radius:999px;padding:8px 14px;font:inherit;font-size:14px;cursor:pointer;min-height:40px}`;
    document.head.appendChild(st);
  }
  draw();
  return { code: () => (card ? card.code : ""), balance: () => (card ? card.balance : 0), clear: () => { card = null; open = false; draw(); } };
}
