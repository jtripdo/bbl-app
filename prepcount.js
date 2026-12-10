// Count On Hand (everyone): one count for everything in the kitchen. Part of the Prep section:
//   1. Count on hand  →  2. Prep sheet (only what's needed)  →  3. Order guide (what to buy)
// - Prepped food (biscuits, eggs, sausage, bacon, bread pudding): lowers the prep plan, so the prep
//   sheet amounts and the ingredients the order guide asks for drop. Tossed amounts go on the waste sheet.
// - Prep items with a par (this used to be the Par Sheet): anything under par goes on the prep sheet
//   (today's, or tomorrow's when counted after 2 PM). Saved under Past counts and emailed like before.
// - Shelf stock (managers): products from invoices, saved as an inventory count for the order guide.
// Back Office holds the numbers behind all of it (products, pars, recipes, counts).
import {db,S,$,esc,sub,dd,setView,topbar,growthApi,today,collection,doc,addDoc,updateDoc,onSnapshot,serverTimestamp} from './core.js';
import {sendParReport} from './report.js';

const num = v => { const n = parseFloat(String(v).replace(/[^0-9.]/g, '')); return isFinite(n) ? n : 0; };
const r2 = n => Math.round(n * 100) / 100;
const isMgr = () => S.role === 'owner' || S.role === 'manager';

export function showPrepCount(canSee = () => false){
  const shelfOk = canSee('backoffice');
  setView(topbar('Count On Hand') + `<style>
    .ct-t{width:100%;border-collapse:collapse}.ct-t td,.ct-t th{padding:6px 4px;border-top:1px solid var(--line,#3A3128);text-align:left;vertical-align:middle}
    .ct-t th{font-size:12px;opacity:.7;font-weight:600}.ct-t .r{text-align:right;white-space:nowrap}
    .ct-t input{width:80px}.ct-need{font-size:13px}.ct-steps{display:flex;gap:6px;margin:2px 0 12px;font-size:13px}
    .ct-steps span{flex:1;text-align:center;padding:6px 4px;border-radius:10px;background:var(--card,#1F1A14)}.ct-steps .on{background:var(--acc,#E2A24B);color:#12110f;font-weight:700}
  </style>
  <div class="ct-steps"><span class="on">1. Count</span><span>2. Prep sheet</span>${canSee('boorder') ? '<span>3. Order</span>' : ''}</div>
  <p class="mut small" style="margin-top:0">Count what we have. Saving updates the prep sheet so it only shows what's needed${canSee('boorder') ? ', and the order guide' : ''}. Leave a box empty if you didn't count it. Type 0 if there's none.</p>
  <div id="ctBody"><p class="mut">Loading…</p></div>`);

  let r = null, prods = [], shelf = {}, parVals = {}, food = {}, toss = {}, why = '';
  const el = () => $('#ctBody');

  const needOf = p => { const v = parVals[p.id]; if (v === undefined || v === '') return null; return Math.max(0, r2(p.par - num(v))); };
  const needTxt = p => { const n = needOf(p); return n === null ? '' : n > 0 ? `<span class="bad">need ${n}</span>` : '<span class="good">✓</span>'; };

  function draw(){
    const box = el(); if (!box || !r) return;
    const last = r.last;
    const secs = {}; r.pars.forEach(p => (secs[p.section] = secs[p.section] || []).push(p));
    const dayWord = r.prepDay === today() ? "today's" : "tomorrow's";
    // 1) Prepped food
    const foodHtml = `<div class="sec">Prepped food</div><div class="card">
      ${last ? `<p class="small mut" style="margin-top:0">Last count: ${esc(last.by || '')}, ${new Date(last.atMs).toLocaleString([], {weekday:'short', hour:'numeric', minute:'2-digit'})}</p>` : ''}
      <table class="ct-t"><tr><th></th><th class="r">Good on hand</th><th class="r">Tossing</th></tr>
      ${r.items.map(i => `<tr><td><b>${esc(i.name)}</b><div class="small mut">${esc(i.unit)}</div></td>
        <td class="r"><input type="number" inputmode="decimal" min="0" data-c="${i.id}" value="${esc(food[i.id] ?? '')}" placeholder="0"></td>
        <td class="r"><input type="number" inputmode="decimal" min="0" data-t="${i.id}" value="${esc(toss[i.id] ?? '')}" placeholder="0"></td></tr>`).join('')}</table>
      <label class="small mut" style="display:block;margin-top:8px">Why is it getting tossed? (only if tossing)</label>
      <select id="pcWhy" style="width:100%"><option value="">Pick one</option><option>Past use-by date</option><option>Made too much</option><option>Burnt or messed up</option><option>Dropped or contaminated</option><option>Other</option></select>
      <p class="small mut" style="margin-bottom:0">Feeds the prep plan amounts. Tossed food goes on the waste sheet.</p></div>`;
    // 2) Prep items with a par (the old par sheet)
    const items = `<div class="sec">Prep items</div>${r.pars.length ? Object.keys(secs).map(s => `<div class="card"><b class="small mut">${esc(s.toUpperCase())}</b>
      <table class="ct-t"><tr><th></th><th class="r">Par</th><th class="r">On hand</th><th class="r"></th></tr>
      ${secs[s].map(p => `<tr><td><b>${esc(p.item)}</b><div class="small mut">${esc(p.unit)}${p.last != null ? ` · last ${p.last}` : ''}</div></td><td class="r">${p.par}</td>
        <td class="r"><input type="number" inputmode="decimal" min="0" step="any" data-p="${p.id}" value="${esc(parVals[p.id] ?? '')}" placeholder="0"></td><td class="r ct-need" id="nd_${p.id}">${needTxt(p)}</td></tr>`).join('')}</table></div>`).join('')
      + `<p class="small mut">Anything under par goes on ${dayWord} prep sheet when you save.</p>`
      : `<p class="small mut">No prep items yet.${isMgr() ? ' Add them under "Set up prep items" below.' : ''}</p>`}`;
    // 3) Shelf stock (managers): products from invoices → inventory count → order guide
    const cats = {}; prods.forEach(p => (cats[p.category || 'Uncategorized'] = cats[p.category || 'Uncategorized'] || []).push(p));
    const shelfHtml = shelfOk ? `<div class="sec">Shelf stock</div><details class="card" id="ctShelf"${Object.keys(shelf).length ? ' open' : ''}><summary><b>Products from invoices</b> <span class="small mut">(${prods.length}) · feeds the order guide</span></summary>
      ${prods.length ? Object.keys(cats).sort().map(c => `<div class="small mut" style="margin-top:10px"><b>${esc(c.toUpperCase())}</b></div><table class="ct-t">${cats[c].map(p => `<tr><td>${esc(p.name)}${p.par ? `<div class="small mut">par ${p.par}</div>` : ''}</td><td class="r"><input data-s="${p.id}" inputmode="decimal" placeholder="${esc(p.unit || 'qty')}" value="${esc(shelf[p.id] ?? '')}"></td></tr>`).join('')}</table>`).join('')
        : '<p class="mut small">No products yet. They\'re added when you enter invoices in Back Office.</p>'}
      <p class="small mut">Blank counts as zero for anything on the order guide. <button class="link" data-go="bocount">Past shelf counts and value</button></p></details>` : '';
    // 4) Managers: set up prep items and pars
    const setup = isMgr() ? `<details class="add" id="ctSet"><summary>+ Set up prep items (par levels)</summary><div>
      <input id="pSec" list="ctSecs" placeholder="Section (e.g. Walk-In)" maxlength="40"><datalist id="ctSecs">${Object.keys(secs).map(s => `<option value="${esc(s)}">`).join('')}</datalist>
      <input id="pName" placeholder="Item name (e.g. Sausage gravy)" maxlength="100">
      <div class="two"><input id="pUnit" placeholder="Unit (qt, lb, pan)" maxlength="20"><input id="pPar" type="number" inputmode="decimal" placeholder="Par level"></div>
      <button class="btn" id="pAdd">Add item</button>
      ${r.pars.length ? `<p class="small mut" style="margin-top:12px">Prep items are things we make. If it's something we buy, tap "We buy this" so its par moves to the order guide.</p>
      ${r.pars.map(p => `<div style="border-top:1px solid var(--line,#3A3128);padding:6px 0"><b>${esc(p.item)}</b> <span class="small mut">${esc(p.section)} · par ${p.par} ${esc(p.unit)}</span><div class="small">
        <button class="link" data-ep="${p.id}">Edit par</button> · <button class="link" data-rp="${p.id}">Remove</button>${shelfOk ? ` · <button class="link" data-bp="${p.id}">We buy this</button>` : ''}</div></div>`).join('')}` : ''}
    </div></details>` : '';
    box.innerHTML = foodHtml + items + shelfHtml + `<button class="btn full" id="pcGo" style="margin-top:12px">Save count</button><p id="pcMsg" class="small" style="margin:6px 0 0"></p>
      <p class="small"><button class="link" data-go="parhist">Past counts</button></p>` + setup;
    const w = $('#pcWhy'); if (w) w.value = why;
  }

  async function load(){
    try { r = await growthApi('prepCountGet'); draw(); }
    catch(e){ const box = el(); if (box) box.innerHTML = `<p class="bad">${esc(e.message)}</p>`; }
  }
  if (shelfOk) sub(onSnapshot(collection(db, 'boProducts'), s => {
    prods = s.docs.map(dd).filter(p => p.active !== false).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    if (!document.activeElement || !document.activeElement.dataset || !(document.activeElement.dataset.s || document.activeElement.dataset.p || document.activeElement.dataset.c || document.activeElement.dataset.t)) draw();
  }));

  const view = el();
  view.onchange = e => { if (e.target.id === 'pcWhy') why = e.target.value; };
  view.oninput = e => {
    const t = e.target;
    if (t.dataset.p) { parVals[t.dataset.p] = t.value; const p = r.pars.find(x => x.id === t.dataset.p); const c = document.getElementById('nd_' + t.dataset.p); if (p && c) c.innerHTML = needTxt(p); }
    if (t.dataset.s) shelf[t.dataset.s] = t.value;
    if (t.dataset.c) food[t.dataset.c] = t.value;
    if (t.dataset.t) toss[t.dataset.t] = t.value;
    if (t.id === 'pcWhy') why = t.value;
  };
  view.onclick = async e => {
    const t = e.target;
    if (t.id === 'pcGo') return save(t);
    if (t.id === 'pAdd') {
      const section = $('#pSec').value.trim() || 'General', item = $('#pName').value.trim(), unit = $('#pUnit').value.trim(), par = parseFloat($('#pPar').value);
      if (!item || !unit || isNaN(par)) { alert('Fill in the item name, unit, and par level.'); return; }
      t.disabled = true;
      try { await addDoc(collection(db, 'parItems'), {section, item, unit, par, by: S.me, at: serverTimestamp(), active: true}); await load(); }
      catch(x){ alert('Could not add it: ' + x.message); t.disabled = false; }
      return;
    }
    const ep = t.closest('[data-ep]'), rp = t.closest('[data-rp]'), bp = t.closest('[data-bp]');
    if (ep) { const p = r.pars.find(x => x.id === ep.dataset.ep); const v = prompt(`New par for ${p.item} (${p.unit})`, p.par); if (v === null) return; const n = parseFloat(v); if (isNaN(n)) return;
      await updateDoc(doc(db, 'parItems', p.id), {par: n}); await load(); }
    if (rp) { if (!confirm('Remove this prep item from the count?')) return; await updateDoc(doc(db, 'parItems', rp.dataset.rp), {active: false}); await load(); }
    if (bp) {
      const p = r.pars.find(x => x.id === bp.dataset.bp);
      if (!prods.length) { alert('No products yet. Enter an invoice in Back Office first.'); return; }
      const guess = prods.find(x => (x.name || '').toLowerCase().includes(p.item.toLowerCase()) || p.item.toLowerCase().includes((x.name || '').toLowerCase()));
      const name = prompt(`Which product is "${p.item}"? Type its name as it shows on invoices.\n\nThe par (${p.par} ${p.unit}) moves to that product in the order guide. Check the unit matches (product units are set from invoices).`, guess ? guess.name : '');
      if (name === null) return;
      const prod = prods.find(x => (x.name || '').toLowerCase() === name.trim().toLowerCase());
      if (!prod) { alert('No product with that exact name. Check Back Office → Products & Prices.'); return; }
      try { await updateDoc(doc(db, 'boProducts', prod.id), {par: p.par}); await updateDoc(doc(db, 'parItems', p.id), {active: false, movedTo: prod.id}); await load(); alert(`Done. ${prod.name} now has a par of ${p.par} ${prod.unit || ''} in the order guide.`); }
      catch(x){ alert('Could not move it: ' + x.message); }
    }
  };

  async function save(b){
    const counts = {}, tossed = {}, par = {};
    document.querySelectorAll('[data-c]').forEach(i => { if (i.value !== '') counts[i.dataset.c] = Number(i.value); });
    document.querySelectorAll('[data-t]').forEach(i => { if (Number(i.value) > 0) tossed[i.dataset.t] = Number(i.value); });
    Object.entries(parVals).forEach(([k, v]) => { if (String(v).trim() !== '') par[k] = num(v); });
    const shelfLines = prods.filter(p => String(shelf[p.id] ?? '').trim() !== '').map(p => ({productId: p.id, name: p.name, qty: num(shelf[p.id]), price: p.lastPrice || 0}));
    const msg = h => { const m = $('#pcMsg'); if (m) m.innerHTML = h; };
    const any = Object.keys(counts).length || Object.keys(tossed).length || Object.keys(par).length;
    if (!any && !shelfLines.length) { msg('<span class="bad">Type at least one count.</span>'); return; }
    if (Object.keys(tossed).length && !$('#pcWhy').value) { msg('<span class="bad">Pick why it\'s getting tossed.</span>'); return; }
    b.disabled = true; b.textContent = 'Saving…';
    const done = [];
    try {
      if (any) {
        const r2_ = await growthApi('prepCountSave', {counts, tossed, par, reason: $('#pcWhy').value});
        const day = r2_.today ? "today's" : "tomorrow's";
        if (Object.keys(counts).length) done.push('Prep amounts updated');
        if (Object.keys(par).length) done.push(r2_.needs ? `${r2_.needs} item${r2_.needs > 1 ? 's' : ''} added to ${day} prep sheet` : 'Every prep item is at par');
        if (r2_.tossed) done.push('Tossed food is on the waste sheet');
        if ((r2_.parEntries || []).length) sendParReport(S.me, r2_.parEntries, 'On Hand Count').catch(() => {});
        r.prepDay = r2_.prepDay;
      }
      if (shelfLines.length) {
        const value = Math.round(shelfLines.reduce((a, l) => a + l.qty * l.price, 0) * 100) / 100;
        await addDoc(collection(db, 'boCounts'), {date: today(), lines: shelfLines, value, by: S.me, at: serverTimestamp()});
        done.push('Shelf stock saved for the order guide');
      }
      const tmr = r.prepDay !== today();
      msg(`<span class="good">✓ Saved. ${esc(done.join('. '))}.</span><div style="display:flex;gap:8px;margin-top:8px"><button class="btn sm" data-go="prep"${tmr ? ' data-arg="tomorrow"' : ''} style="flex:1">2. Prep sheet</button>${canSee('boorder') ? '<button class="btn ghost sm" data-go="boorder" style="flex:1">3. Order guide</button>' : ''}</div>`);
      document.querySelectorAll('[data-c],[data-t],[data-p],[data-s]').forEach(i => i.value = '');
      parVals = {}; shelf = {}; food = {}; toss = {}; why = '';
      document.querySelectorAll('.ct-need').forEach(c => c.innerHTML = '');
      b.textContent = 'Saved'; setTimeout(() => { b.disabled = false; b.textContent = 'Save count'; }, 1500);
    } catch(e){ msg(`<span class="bad">${esc(e.message)}</span>`); b.disabled = false; b.textContent = 'Save count'; }
  }

  load();
}
// END
