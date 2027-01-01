// Packing screen: what to pull, each order's checklist, the label, and the tracking number. Used by the team app and the test version.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const day = (k) => new Date(k + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
const dollars = (c) => (c / 100).toFixed(2);
const addr = (t) => [t.name, t.street, t.apt, `${t.city}, ${t.state} ${t.zip}`].filter(Boolean).join("\n");
const svc = (o) => (o.zone === "near" ? "UPS Ground" : "UPS 2nd Day Air");

export async function mountDesk(root, api) {
  let D = null, bad = "";
  const load = async () => { try { D = await api("shipAdmin", { op: "list" }); } catch (e) { root.innerHTML = `<p class="bad">${esc(e.message)}</p>`; return; } draw(); };
  const act = async (body) => { bad = ""; try { const r = await api("shipAdmin", body); if (r && r.note) bad = r.note; } catch (e) { bad = e.message; draw(); return; } await load(); };
  function card(o) {
    const cups = ["Name on a sticky note on the box", o.dozens ? `${o.dozens * 12} biscuits, bagged by the dozen` : "", ...o.lines.filter((l) => l.key !== "dozen").map((l) => l.key === "hot" ? `${l.qty} hot sauce, wrapped` : `${l.qty} ${o.jam} jam, wrapped`), o.dozens ? "Frozen cold packs on top and bottom" : "", "Warming card" + (o.gift ? " and gift note" : ""), "Photo taken, lid taped"].filter(Boolean);
    return `<div class="o" data-id="${esc(o.id)}"><b>${esc(o.to.name)}</b>${o.test ? `<span class="m">Test order</span>` : ""}
      <div class="ad">${esc(addr(o.to))}</div><div>${o.lines.map((l) => `${l.qty} × ${esc(l.name)}`).join("<br>")}</div>
      <p class="m">${o.parcels} ${o.parcels > 1 ? "boxes" : "box"} · ${svc(o)}</p>
      ${o.gift ? `<p class="gift">Gift note: ${esc(o.gift)}</p>` : ""}
      ${o.status === "paid" ? cups.map((c, i) => `<label class="ck"><input type="checkbox" id="c_${esc(o.id)}_${i}">${esc(c)}</label>`).join("") + `<div class="b"><button class="go" data-a="packed" disabled>Packed</button><button data-a="copy">Copy address</button></div>`
      : o.status === "packed" ? Array.from({ length: o.parcels }, (_, i) => `<label>Tracking number${o.parcels > 1 ? ` for box ${i + 1}` : ""}<input type="text" class="tr" id="t_${esc(o.id)}_${i}" autocapitalize="characters" autocomplete="off"></label>`).join("") + `<div class="b"><button class="go" data-a="shipped">Shipped: email tracking</button><button data-a="copy">Copy address</button><button data-a="unpack">Not packed yet</button></div>`
      : `<p class="m">Shipped. ${esc((o.tracking || []).join(", "))}</p>`}</div>`;
  }
  function draw() {
    const todo = D.orders.filter((o) => o.status !== "shipped"), done = D.orders.filter((o) => o.status === "shipped"), st = D.settings;
    const dates = [...new Set(todo.map((o) => o.shipDate))];
    root.innerHTML = `${bad ? `<p class="bad" role="alert">${esc(bad)}</p>` : ""}
      ${dates.map((k) => { const l = todo.filter((o) => o.shipDate === k), pl = (n, w) => w + (n === 1 ? "" : w === "box" ? "es" : "s"), sum = (f) => l.reduce((a, o) => a + (o[f] || 0), 0);
        return `<h3>Ships ${day(k)}</h3><div class="need"><div><b>${sum("dozens")}</b>dozen</div><div><b>${sum("jars")}</b>${pl(sum("jars"), "jar")}</div><div><b>${sum("parcels")}</b>${pl(sum("parcels"), "box")}</div></div><div style="height:12px"></div>${l.map(card).join("")}`; }).join("") || `<h3>Nothing to pack</h3><p class="m">Paid orders land here by ship day.</p>`}
      ${done.length ? `<h3>Shipped</h3>${done.map(card).join("")}` : ""}
      ${D.owner ? `<h3>Shop settings</h3><div class="o" id="dkSet">
        <label class="ck" style="border:0"><input type="checkbox" id="dk_open" ${st.open ? "checked" : ""}><span><b style="font-weight:400;font-size:21px">Shop is open</b><br><span class="m">Off: customers can look but can't buy.</span></span></label>
        <div class="row m"><span>Item</span><span>Price</span><span>Selling</span></div>
        ${[["box", "The Biscuit Box"], ["dozen", "Just the biscuits"], ["jam", "Extra jam"], ["hot", "BBL hot sauce"]].map(([k, n]) => `<div class="row"><label for="dk_p_${k}">${n}</label><input type="number" step="0.5" min="0" id="dk_p_${k}" value="${dollars(st.items[k].price)}"><input type="checkbox" id="dk_on_${k}" aria-label="Sell ${n}" ${st.items[k].on ? "checked" : ""}></div>`).join("")}
        <div class="row"><label for="dk_near">Shipping, Florida and Georgia</label><input type="number" step="0.5" min="0" id="dk_near" value="${dollars(st.rates.near)}"><span class="m">a box</span></div>
        <div class="row"><label for="dk_far">Shipping, everywhere else</label><input type="number" step="0.5" min="0" id="dk_far" value="${dollars(st.rates.far)}"><span class="m">a box</span></div>
        <div class="row"><label for="dk_cap">Most we'll ship in a week</label><input type="number" min="0" id="dk_cap" value="${st.weeklyCap}"><span class="m">dozen</span></div>
        <label style="display:block;margin-top:10px">Jam of the month<input type="text" id="dk_jam" value="${esc(st.jam)}"></label>
        <label style="display:block;margin-top:10px">Mondays we're not shipping<input type="text" id="dk_skip" placeholder="2027-02-15, 2027-05-31" value="${esc(st.skip.join(", "))}"></label>
        <div class="b"><button class="go" id="dkSave">Save</button></div>${D.preview ? `<p class="m">Private test link: <a href="${esc(D.preview)}">${esc(D.preview)}</a></p>` : ""}</div>` : ""}`;
  }
  root.onchange = (e) => { const c = e.target.closest(".o"), b = c && c.querySelector('[data-a="packed"]'); if (b) b.disabled = [...c.querySelectorAll(".ck input")].some((i) => !i.checked); };
  root.onclick = async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.id === "dkSave") {
      const v = (id) => root.querySelector("#" + id), c = (id) => Math.round(Number(v(id).value) * 100), items = {};
      for (const k of ["box", "dozen", "jam", "hot"]) items[k] = { price: c("dk_p_" + k), on: v("dk_on_" + k).checked };
      b.disabled = true;
      return act({ op: "settings", settings: { open: v("dk_open").checked, weeklyCap: Number(v("dk_cap").value), jam: v("dk_jam").value, skip: v("dk_skip").value.split(/[\s,]+/).filter(Boolean), items, rates: { near: c("dk_near"), far: c("dk_far") } } });
    }
    const box = b.closest("[data-id]"), o = box && D.orders.find((x) => x.id === box.dataset.id); if (!o) return;
    if (b.dataset.a === "copy") { try { await navigator.clipboard.writeText(addr(o.to)); b.textContent = "Copied"; } catch (_) { b.textContent = "Press and hold the address to copy"; } return; }
    b.disabled = true;
    act({ op: b.dataset.a, id: o.id, ...(b.dataset.a === "shipped" ? { tracking: [...box.querySelectorAll(".tr")].map((i) => i.value) } : {}) });
  };
  await load();
}
