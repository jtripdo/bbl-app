// Count On Hand (everyone): step 1 of prep.  1. Count on hand → 2. Prep sheet → 3. Order guide.
// - Prepped items (biscuits, eggs, sausage, gravy…): on hand is entered once, then keeps itself current
//   (prep checked off adds; sales and tossed take away when an owner switches those on). Fix a number any time.
// - The prep sheet = each item's par for the day (+ paid catering due) minus on hand. Nothing when covered.
// - Shelf stock (managers): products from invoices, for the order guide.
// - Managers set each item up: unit, par by day of week, prep days, batch recipe (what ingredients it uses).
// The server keeps every change with who and when (functions/stock.js).
import {db,S,$,esc,sub,dd,setView,topbar,growthApi,today,collection,addDoc,onSnapshot,serverTimestamp} from './core.js';

const num = v => { const n = parseFloat(String(v).replace(/[^0-9.]/g, '')); return isFinite(n) ? n : 0; };
const isMgr = () => S.role === 'owner' || S.role === 'manager';
const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const ORDER = [1,2,3,4,5,6,0];
const ago = ms => ms ? new Date(ms).toLocaleString([], {weekday:'short', hour:'numeric', minute:'2-digit'}) : '';

export function showPrepCount(canSee = () => false, startTab = 'prepped'){
  const shelfOk = canSee('backoffice');
  setView(topbar('Inventory') + `<style>
    .iv-tabs{display:flex;gap:6px;margin:0 0 12px}.iv-tabs button{flex:1;padding:10px;border-radius:12px;border:1px solid var(--line,#3A3128);background:var(--card,#1F1A14);color:inherit;font:inherit;font-weight:700}
    .iv-tabs button.on{background:var(--acc,#E2A24B);color:#12110f;border-color:transparent}
    .iv-c input{width:64px}.iv-flag{color:#ef8a6f;font-weight:700}
    .ct-t{width:100%;border-collapse:collapse}.ct-t td,.ct-t th{padding:6px 4px;border-top:1px solid var(--line,#3A3128);text-align:left;vertical-align:middle}
    .ct-t th{font-size:12px;opacity:.7;font-weight:600}.ct-t .r{text-align:right;white-space:nowrap}
    .ct-t input{width:78px}.ct-steps{display:flex;gap:6px;margin:2px 0 12px;font-size:13px}
    .ct-steps span{flex:1;text-align:center;padding:6px 4px;border-radius:10px;background:var(--card,#1F1A14)}.ct-steps .on{background:var(--acc,#E2A24B);color:#12110f;font-weight:700}
    .ct-days{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin:4px 0}.ct-days label{font-size:11px;text-align:center;opacity:.8}
    .ct-days input[type=number]{width:100%;min-width:0;padding:6px 0;font-size:13px;text-align:center;box-sizing:border-box}.ct-days input[type=checkbox]{width:20px;height:20px}
    .ct-item{border-top:1px solid var(--line,#3A3128);padding:8px 0}
  </style>
  <div class="ct-steps"><span class="on">1. Count</span><span>2. Prep sheet</span>${canSee('boorder') ? '<span>3. Order</span>' : ''}</div>
  <div class="iv-tabs"><button data-tab="prepped">Prepped</button><button data-tab="ingredients">Ingredients</button></div>
  <div id="ctBody"><p class="mut">Loading…</p></div>`);
  let tab = startTab === 'ingredients' ? 'ingredients' : 'prepped', ing = null, ingVals = {}, varc = null;

  let r = null, prods = [], shelf = {}, vals = {}, toss = {}, why = '', sug = null, open = null;
  const box = () => $('#ctBody');

  function draw(){
    const el = box(); if (!el) return;
    document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    if (tab === 'ingredients') return drawIng();
    if (!r) return;
    const unset = r.items.filter(i => i.onHand == null);
    const dayWord = d => d === today() ? 'Today' : 'Tomorrow';
    // What the prep sheet says right now (it updates when you save).
    const show = r.prepDay === today() ? r.today : r.tomorrow;
    const preview = `<div class="card small" style="margin-bottom:10px"><b>${dayWord(show.date)}'s prep sheet</b>
      ${show.needs.length ? `<ul style="margin:6px 0 0;padding-left:18px">${show.needs.map(n => `<li>${esc(n.name)}: make <b>${n.need} ${esc(n.unit)}</b>${n.batches ? ` (${n.batches} batch${n.batches > 1 ? 'es' : ''})` : ''}${n.catering ? ` <span class="mut">· ${n.catering} for catering</span>` : ''}</li>`).join('')}</ul>` : `<div class="mut">${show.unset.length ? 'Count on hand first, then it can work out what to make.' : 'Nothing needed. Everything is at par.'}</div>`}
      <div class="mut" style="margin-top:6px">Par for the day minus what's on hand. Only what's needed shows.</div></div>`;
    const rows = r.items.map(i => `<tr><td><b>${esc(i.name)}</b>${isMgr() ? ` <button class="link small" data-edit="${i.id}" title="Change or remove">✎</button>` : ''}<div class="small mut">${i.onHand == null ? '<span class="warn">Not counted yet</span>' : `${i.needsCount ? '<span class="iv-flag">Needs a count</span> · ' : ''}Have <b>${i.onHand}</b> ${esc(i.unit)}${i.par && i.par[new Date().getDay()] ? ` · par ${i.par[new Date().getDay()]}` : ''}${i.countedAt ? ' · counted ' + esc(ago(i.countedAt)) : i.onHandAt ? ' · ' + esc(ago(i.onHandAt)) : ''}`}</div></td>
      <td class="r"><input type="number" inputmode="decimal" min="0" step="any" data-c="${i.id}" value="${esc(vals[i.id] ?? '')}" placeholder="${i.onHand == null ? '?' : i.onHand}"></td>
      <td class="r"><input type="number" inputmode="decimal" min="0" step="any" data-t="${i.id}" value="${esc(toss[i.id] ?? '')}" placeholder="0"></td></tr>`).join('');
    const items = `<div class="sec">Prepped items</div><div class="card">
      ${unset.length ? `<p class="small" style="margin-top:0"><span class="warn">Enter on hand once for each item.</span> After that, checking off prep adds to it. Fix a number any time it's off.</p>` : `${r.switches.sales ? `<p class="small mut" style="margin-top:0">On hand keeps itself current: checking off prep adds to it, and every sale takes off what it used. No daily count needed. Only type a number if something's off.</p>` : `<p class="small" style="margin-top:0"><span class="warn">Count before each prep.</span> Checking off prep adds to on hand, but what sells isn't taken off yet${S.role === 'owner' ? ' (switch it on below)' : ''}, so type what you really have.</p>`}`}
      <table class="ct-t"><tr><th></th><th class="r">Actual</th><th class="r">Tossing</th></tr>${rows || '<tr><td colspan="3" class="mut">No prepped items yet.</td></tr>'}</table>
      <label class="small mut" style="display:block;margin-top:8px">Why is it getting tossed? (only if tossing)</label>
      <select id="pcWhy" style="width:100%"><option value="">Pick one</option><option>Past use-by date</option><option>Made too much</option><option>Burnt or messed up</option><option>Dropped or contaminated</option><option>Other</option></select>
      <p class="small mut" style="margin-bottom:0">Tossed food goes on the waste sheet${r.switches.tossed ? ' and comes off on hand' : ''}. If you also type Actual, Actual wins.</p></div>`;
    const cats = {}; prods.forEach(p => (cats[p.category || 'Uncategorized'] = cats[p.category || 'Uncategorized'] || []).push(p));
    const shelfHtml = shelfOk ? `<div class="sec">Shelf stock</div><details class="card" id="ctShelf"${Object.keys(shelf).length ? ' open' : ''}><summary><b>Ingredients and supplies</b> <span class="small mut">(${prods.length}) · for the order guide</span></summary>
      ${prods.length ? Object.keys(cats).sort().map(c => `<div class="small mut" style="margin-top:10px"><b>${esc(c.toUpperCase())}</b></div><table class="ct-t">${cats[c].map(p => `<tr><td>${esc(p.name)}${p.par ? `<div class="small mut">par ${p.par} ${esc(p.unit || '')}</div>` : ''}</td><td class="r"><input data-s="${p.id}" inputmode="decimal" placeholder="${esc(p.unit || 'qty')}" value="${esc(shelf[p.id] ?? '')}"></td></tr>`).join('')}</table>`).join('')
        : '<p class="mut small">No products yet. They\'re added when you enter invoices in Back Office.</p>'}
      <p class="small mut">Blank counts as zero for anything on the order guide${r.switches.ingredients ? '. Between counts, invoices add and prep takes away' : ''}. <button class="link" data-go="bocount">Past shelf counts and value</button></p></details>` : '';
    el.innerHTML = (isMgr() ? varianceHtml() : '') + preview + items
      + `<button class="btn full" id="pcGo" style="margin-top:12px">Save</button><p id="pcMsg" class="small" style="margin:6px 0 0"></p>
      <p class="small"><button class="link" data-go="parhist">Past counts</button></p>`
      + (isMgr() ? setupHtml() : '') + (S.role === 'owner' ? switchesHtml() : '');
    const w = $('#pcWhy'); if (w) w.value = why;
  }

  // ---------- Ingredients tab: running stock everyone can count (in the way we buy it) ----------
  const fmt = n => Math.round(n * 100) / 100;
  const inPk = (i, q) => i.pack ? `${fmt(q / i.pack.qty)} ${esc(i.pack.name)}${q / i.pack.qty === 1 ? '' : 's'} <span class="mut">(${fmt(q)} ${esc(i.unit)})</span>` : `${fmt(q)} ${esc(i.unit)}`;
  function drawIng(){
    const el = box();
    if (!ing) { el.innerHTML = '<p class="mut">Loading…</p>'; growthApi('stockIngState').then(x => { ing = x; draw(); }).catch(e => { el.innerHTML = `<p class="bad">${esc(e.message)}</p>`; }); return; }
    const cats = {}; ing.items.forEach(i => (cats[i.category || 'Other'] = cats[i.category || 'Other'] || []).push(i));
    const row = i => `<tr><td><b>${esc(i.name)}</b><div class="small mut">${i.needsCount ? '<span class="iv-flag">Needs a count</span> · ' : ''}Have ${inPk(i, i.onHand)}${i.par ? ` · par ${inPk(i, i.par)}` : ''}${i.prepNeed ? ` · prep needs ${inPk(i, i.prepNeed)}` : ''}${i.lastCount ? ` · counted ${esc(i.lastCount.date.slice(5).replace('-', '/'))}` : ''} <button class="link small" data-ih="${i.id}">history</button></div><div class="small" id="ih_${i.id}"></div></td>
      <td class="r iv-c">${i.pack ? `<input type="number" inputmode="decimal" min="0" step="any" data-ip="${i.id}" placeholder="${esc(i.pack.name)}s" value="${esc((ingVals[i.id] || {}).packs ?? '')}"><div class="small mut">+ <input type="number" inputmode="decimal" min="0" step="any" data-il="${i.id}" placeholder="${esc(i.unit)}" value="${esc((ingVals[i.id] || {}).loose ?? '')}" style="width:52px"></div>` : `<input type="number" inputmode="decimal" min="0" step="any" data-il="${i.id}" placeholder="${esc(i.unit || 'qty')}" value="${esc((ingVals[i.id] || {}).loose ?? '')}">`}</td></tr>`;
    el.innerHTML = `<p class="small mut" style="margin-top:0">${ing.running ? `Running count: last count${ing.countDate ? ' ' + esc(ing.countDate.slice(5).replace('-', '/')) : ''}, plus invoices, minus prep, sales and tossed since.` : 'Count everything once to start. After that it keeps itself current.'} Count in the way you buy it (cases, bags) plus any loose. Leave blank what you didn't count.</p>
      ${Object.keys(cats).sort().map(c => `<div class="sec">${esc(c)}</div><div class="card"><table class="ct-t"><tr><th></th><th class="r">Count</th></tr>${cats[c].map(row).join('')}</table></div>`).join('') || '<p class="mut">No ingredients yet. They\'re added when invoices are entered.</p>'}
      <button class="btn full" id="ivGo" style="margin-top:12px">Save count</button><p id="ivMsg" class="small" style="margin:6px 0 0"></p>
      <details class="card" style="margin-top:12px"><summary><b>Toss an ingredient</b> <span class="small mut">(goes on the waste sheet)</span></summary>
        <select id="itP" style="width:100%;margin:8px 0">${ing.items.map(i => `<option value="${i.id}">${esc(i.name)}</option>`).join('')}</select>
        <div style="display:flex;gap:8px"><input id="itQ" type="number" inputmode="decimal" min="0" step="any" placeholder="Amount" style="flex:1"><select id="itU" style="flex:1"></select></div>
        <select id="itW" style="width:100%;margin:8px 0"><option value="">Why?</option><option>Past use-by date</option><option>Spoiled</option><option>Dropped or damaged</option><option>Other</option></select>
        <button class="btn ghost sm full" id="itGo">Toss it</button><p id="itMsg" class="small"></p></details>`;
    const sync = () => { const i = ing.items.find(x => x.id === $('#itP').value); $('#itU').innerHTML = (i && i.pack ? `<option value="packs">${esc(i.pack.name)}s</option>` : '') + `<option value="loose">${esc((i && i.unit) || 'units')}</option>`; };
    sync(); $('#itP').onchange = sync;
  }
  function varianceHtml(){
    if (!varc) { varc = 'loading'; growthApi('stockVariance').then(v => { varc = v; draw(); }).catch(() => { varc = {rows: []}; }); return ''; }
    if (varc === 'loading' || !varc.rows) return '';
    const rows = varc.rows.filter(x => x.units);
    return `<details class="card" style="margin-bottom:10px"><summary><b>This week: expected vs counted</b> <span class="small ${varc.missing < 0 ? 'bad' : 'mut'}">${rows.length ? (varc.missing < 0 ? '$' + Math.abs(varc.missing).toFixed(2) + ' missing' : 'no losses') : 'no counts yet'}</span></summary>
      ${rows.length ? `<table class="ct-t"><tr><th></th><th class="r">Off by</th><th class="r">$</th></tr>${rows.map(x => `<tr><td>${esc(x.name)}<div class="small mut">${x.kind}</div></td><td class="r">${x.units > 0 ? '+' : ''}${x.units} ${esc(x.unit)}</td><td class="r ${x.dollars < 0 ? 'bad' : ''}">${x.dollars < 0 ? '−' : '+'}$${Math.abs(x.dollars).toFixed(2)}</td></tr>`).join('')}</table><p class="small mut">Minus = less on the shelf than the app expected (waste not logged, over-portioning, mistakes).</p>` : '<p class="small mut">Counts from the last 7 days show here.</p>'}
      ${(varc.unmatched || []).length ? `<p class="small"><span class="warn">These Square items have no recipe, so they're counted the simple way:</span> ${varc.unmatched.map(esc).join(', ')}. <button class="link" data-go="borec">Link recipes</button></p>` : ''}</details>`;
  }

  // ---------- Managers: set up each prepped item ----------
  function itemForm(i){
    const id = i ? i.id : 'new', par = i ? i.par || {} : {}, days = i ? i.prepDays || [] : [];
    const s = i && sug && sug[i.id];
    return `<div class="ct-item" data-f="${id}">
      <div class="two"><input data-k="name" placeholder="Name (e.g. Sausage gravy)" maxlength="60" value="${esc(i ? i.name : '')}"><input data-k="unit" placeholder="Unit (biscuits, qt, pans)" maxlength="20" value="${esc(i ? i.unit : '')}"></div>
      <div class="small mut" style="margin-top:6px">Par: how much you want on hand at the start of each day${days.length ? ' (on a prep day, enough to last until the next one)' : ''}</div>
      <div class="ct-days">${ORDER.map(d => `<label>${DOW[d]}<input type="number" inputmode="decimal" min="0" data-par="${d}" value="${esc(par[d] ?? '')}" placeholder="0"></label>`).join('')}</div>
      ${s ? `<div class="small mut">Forecast suggests: ${ORDER.map(d => DOW[d] + ' ' + (s[d] || 0)).join(' · ')} <button class="link" data-usesug="${id}">Use these</button></div>` : ''}
      <div class="small mut" style="margin-top:6px">Prep days: tops up to par on these days. Other days, it only shows if you're below that day's par. Leave all off to treat every day the same.</div>
      <div class="ct-days">${ORDER.map(d => `<label>${DOW[d]}<br><input type="checkbox" data-pd="${d}"${days.includes(d) ? ' checked' : ''}></label>`).join('')}</div>
      <label class="small mut" style="display:block;margin-top:6px">Batch recipe (what one batch makes and uses, from Recipes &amp; Costing)</label>
      <select data-k="recipeId" style="width:100%"><option value="">None yet</option>${r.batches.map(b => `<option value="${esc(b.id)}"${i && i.recipeId === b.id ? ' selected' : ''}>${esc(b.name)}${b.yield ? ` · makes ${b.yield} ${esc(b.unit)}` : ''}</option>`).join('')}</select>
      ${i && i.comp ? `<div class="small mut" style="margin-top:4px">Sales count against this item (menu items with ${esc(i.name.toLowerCase())} in them).</div>` : ''}
      <div style="display:flex;gap:8px;margin-top:8px"><button class="btn sm" data-save="${id}">${i ? 'Save' : 'Add item'}</button>${i ? `<button class="btn ghost sm" data-rm="${id}">Remove</button><button class="link small" data-hist="${id}">History</button>` : ''}</div>
      <div class="small" id="hist_${id}"></div></div>`;
  }
  function setupHtml(){
    return `<details class="add" id="ctSet"${open ? ' open' : ''}><summary>Set up prepped items (par, prep days, recipe)</summary><div>
      <p class="small mut">The prep sheet makes each item up to its par. On a prep day, par should cover until the next prep day. Link the batch recipe so the order guide knows what ingredients prep needs.</p>
      ${r.items.map(i => `<details class="card" data-open="${i.id}"${open === i.id ? ' open' : ''}><summary><b>${esc(i.name)}</b> <span class="small mut">${i.prepDays.length ? 'prep ' + i.prepDays.map(d => DOW[d]).join(', ') : 'any day'}${i.recipeId ? '' : ' · no recipe'}${i.parFrom === 'forecast' ? ' · par from forecast, check it' : ''}</span></summary>${itemForm(i)}</details>`).join('')}
      <details class="card" data-open="new"${open === 'new' ? ' open' : ''}><summary><b>+ Add an item</b></summary>${itemForm(null)}</details>
    </div></details>`;
  }
  function switchesHtml(){
    const sw = r.switches;
    const row = (k, t, d) => `<label class="ib" style="gap:10px;align-items:flex-start;margin:8px 0"><input type="checkbox" data-sw="${k}"${sw[k] ? ' checked' : ''} style="width:22px;height:22px;flex:none"><span><b>${t}</b><div class="small mut">${d}</div></span></label>`;
    return `<details class="add"><summary>Automatic on hand (owners)</summary><div>
      <p class="small mut">These are on, so nobody has to count every day: prep checked off adds, sales and tossed food take away. Switch one off only if it's giving wrong numbers.</p>
      ${row('sales', 'Sales take away', 'Every Square sale (counter, kiosk, online, pop-ups, catering) takes what it used off on hand as it happens, by menu item (a s.e.c. uses 1 biscuit, 1 egg, 1 sausage). The prep sheet follows.')}
      ${row('tossed', 'Tossed takes away', 'Tossed food comes off on hand (it always goes on the waste sheet).')}
      ${row('ingredients', 'Ingredients run too', 'Ingredient stock = last shelf count, plus invoices since, minus what prep used (from batch recipes).')}
      <p id="swMsg" class="small"></p></div></details>`;
  }

  async function load(){
    try { r = await growthApi('stockGet'); draw(); }
    catch(e){ const el = box(); if (el) el.innerHTML = `<p class="bad">${esc(e.message)}</p>`; }
  }
  if (shelfOk) sub(onSnapshot(collection(db, 'boProducts'), s => {
    prods = s.docs.map(dd).filter(p => p.active !== false).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    const a = document.activeElement; if (!a || !a.dataset || !Object.keys(a.dataset).length) draw();
  }));

  const el = box();
  document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; draw(); });
  el.addEventListener('input', e => { const t = e.target; if (t.dataset.ip) (ingVals[t.dataset.ip] = ingVals[t.dataset.ip] || {}).packs = t.value; if (t.dataset.il) (ingVals[t.dataset.il] = ingVals[t.dataset.il] || {}).loose = t.value; if (t.dataset.c) vals[t.dataset.c] = t.value; if (t.dataset.t) toss[t.dataset.t] = t.value; if (t.dataset.s) shelf[t.dataset.s] = t.value; });
  el.addEventListener('change', async e => {
    const t = e.target;
    if (t.id === 'pcWhy') why = t.value;
    if (t.dataset.sw) { const m = $('#swMsg'); try { r.switches = await growthApi('stockSwitches', {[t.dataset.sw]: t.checked}); if (m) m.innerHTML = '<span class="good">Saved.</span>'; } catch(x){ t.checked = !t.checked; if (m) m.innerHTML = `<span class="bad">${esc(x.message)}</span>`; } }
  });
  el.addEventListener('toggle', async e => {
    const d = e.target; if (!d.dataset || !d.dataset.open) return;
    if (d.open) { open = d.dataset.open; if (!sug && isMgr()) { try { sug = (await growthApi('stockSuggest')).pars || {}; draw(); } catch(x){ sug = {}; } } }
  }, true);
  el.addEventListener('click', async e => {
    const t = e.target;
    if (t.id === 'pcGo') return save(t);
    if (t.id === 'ivGo') {
      const counts = {}; Object.entries(ingVals).forEach(([k, v]) => { if (String(v.packs ?? '').trim() !== '' || String(v.loose ?? '').trim() !== '') counts[k] = {packs: num(v.packs || 0), loose: num(v.loose || 0)}; });
      const m = $('#ivMsg'); if (!Object.keys(counts).length) { m.innerHTML = '<span class="bad">Type at least one count.</span>'; return; }
      t.disabled = true; t.textContent = 'Saving…';
      try { const x = await growthApi('stockIngCount', {counts}); ingVals = {}; ing = null; varc = null; draw(); const mm = $('#ivMsg'); if (mm) mm.innerHTML = `<span class="good">✓ Saved ${x.counted} count${x.counted > 1 ? 's' : ''}. The order guide is updated.</span>`; }
      catch(x){ m.innerHTML = `<span class="bad">${esc(x.message)}</span>`; t.disabled = false; t.textContent = 'Save count'; }
      return;
    }
    if (t.id === 'itGo') {
      const q = num($('#itQ').value), u = $('#itU').value, m = $('#itMsg');
      if (!q) { m.innerHTML = '<span class="bad">Type how much.</span>'; return; }
      if (!$('#itW').value) { m.innerHTML = '<span class="bad">Pick why.</span>'; return; }
      t.disabled = true;
      try { await growthApi('stockIngToss', {productId: $('#itP').value, packs: u === 'packs' ? q : 0, loose: u === 'loose' ? q : 0, reason: $('#itW').value}); ing = null; draw(); }
      catch(x){ m.innerHTML = `<span class="bad">${esc(x.message)}</span>`; t.disabled = false; }
      return;
    }
    if (t.dataset.ih) {
      const h = document.getElementById('ih_' + t.dataset.ih); if (!h) return; h.textContent = 'Loading…';
      try { const m = (await growthApi('stockIngHistory', {productId: t.dataset.ih})).moves; h.innerHTML = m.length ? m.map(x => `<div class="hl">${esc(x.date.slice(5).replace('-', '/'))} · ${esc(x.label)}${x.kind !== 'count' && x.kind !== 'bought' ? ` (${x.qty > 0 ? '+' : ''}${fmt(x.qty)})` : ''} <span class="mut">${esc(x.by || '')}</span></div>`).join('') : '<span class="mut">No changes yet.</span>'; }
      catch(x){ h.innerHTML = `<span class="bad">${esc(x.message)}</span>`; }
      return;
    }
    const f = t.closest('[data-f]');
    if (t.dataset.usesug && f) { const s = sug[t.dataset.usesug] || {}; f.querySelectorAll('[data-par]').forEach(i => i.value = s[i.dataset.par] || 0); f.dataset.fromForecast = '1'; return; }
    if (t.dataset.save && f) {
      const par = {}; f.querySelectorAll('[data-par]').forEach(i => par[i.dataset.par] = num(i.value));
      const prepDays = [...f.querySelectorAll('[data-pd]:checked')].map(i => Number(i.dataset.pd));
      const v = k => f.querySelector(`[data-k="${k}"]`).value;
      if (!v('name').trim()) { alert('Give the item a name.'); return; }
      t.disabled = true;
      try { await growthApi('stockItemSave', {id: t.dataset.save === 'new' ? '' : t.dataset.save, name: v('name'), unit: v('unit'), recipeId: v('recipeId'), par, prepDays, parFrom: f.dataset.fromForecast ? 'forecast' : 'set'}); open = t.dataset.save === 'new' ? null : t.dataset.save; await load(); }
      catch(x){ alert(x.message); t.disabled = false; }
      return;
    }
    if (t.dataset.edit) {
      const it = r.items.find(x => x.id === t.dataset.edit); if (!it) return;
      const c = prompt(`${it.name}\n\nType 1 if it's NOT prepped (just an ingredient: it moves off this list; count it on the Ingredients tab)\nType 2 to remove it completely\nType 3 to change its par, unit or recipe`, '1');
      if (c === null) return;
      if (c.trim() === '1' || c.trim() === '2') {
        try { await growthApi('stockItemRemove', {id: it.id, why: c.trim() === '1' ? 'ingredient' : 'removed'}); await load(); } catch(x){ alert(x.message); }
      } else if (c.trim() === '3') { open = it.id; draw(); const d = document.getElementById('ctSet'); if (d) { d.open = true; const x = d.querySelector(`[data-open="${it.id}"]`); if (x) { x.open = true; x.scrollIntoView({block:'start'}); } } }
      return;
    }
    if (t.dataset.rm) { if (!confirm('Remove this item? It comes off the count and the prep sheet.')) return; try { await growthApi('stockItemRemove', {id: t.dataset.rm}); open = null; await load(); } catch(x){ alert(x.message); } return; }
    if (t.dataset.hist) {
      const h = document.getElementById('hist_' + t.dataset.hist); if (!h) return; h.textContent = 'Loading…';
      const W = {count:'Counted', made:'Made', sold:'Sold', returned:'Refund', tossed:'Tossed'};
      try { const m = (await growthApi('stockHistory', {id: t.dataset.hist})).moves; h.innerHTML = m.length ? m.map(x => `<div class="hl">${esc(ago(x.atMs))} · ${W[x.kind] || esc(x.kind)} ${x.qty > 0 ? '+' : ''}${x.qty} → <b>${x.after}</b> <span class="mut">${esc(x.by || '')}</span></div>`).join('') : '<span class="mut">No changes yet.</span>'; }
      catch(x){ h.innerHTML = `<span class="bad">${esc(x.message)}</span>`; }
    }
  });

  async function save(b){
    const counts = {}, tossed = {};
    Object.entries(vals).forEach(([k, v]) => { if (String(v).trim() !== '') counts[k] = num(v); });
    Object.entries(toss).forEach(([k, v]) => { if (num(v) > 0) tossed[k] = num(v); });
    const shelfLines = prods.filter(p => String(shelf[p.id] ?? '').trim() !== '').map(p => ({productId: p.id, name: p.name, qty: num(shelf[p.id]), price: p.lastPrice || 0}));
    const msg = h => { const m = $('#pcMsg'); if (m) m.innerHTML = h; };
    const any = Object.keys(counts).length || Object.keys(tossed).length;
    if (!any && !shelfLines.length) { msg('<span class="bad">Type at least one number.</span>'); return; }
    if (Object.keys(tossed).length && !why) { msg('<span class="bad">Pick why it\'s getting tossed.</span>'); return; }
    b.disabled = true; b.textContent = 'Saving…';
    const done = [];
    try {
      if (any) {
        const x = await growthApi('stockCount', {counts, tossed, reason: why});
        if (x.counted) done.push(`On hand updated for ${x.counted} item${x.counted > 1 ? 's' : ''}`);
        if (x.tossed) done.push('Tossed food is on the waste sheet');
        done.push('Prep sheet updated');
      }
      if (shelfLines.length) {
        const value = Math.round(shelfLines.reduce((a, l) => a + l.qty * l.price, 0) * 100) / 100;
        await addDoc(collection(db, 'boCounts'), {date: today(), lines: shelfLines, value, by: S.me, at: serverTimestamp()});
        done.push('Shelf stock saved for the order guide');
      }
      vals = {}; toss = {}; shelf = {}; why = '';
      await load();
      const tmr = r.prepDay !== today();
      msg(`<span class="good">✓ Saved. ${esc(done.join('. '))}.</span><div style="display:flex;gap:8px;margin-top:8px"><button class="btn sm" data-go="prep"${tmr ? ' data-arg="tomorrow"' : ''} style="flex:1">2. Prep sheet</button>${canSee('boorder') ? '<button class="btn ghost sm" data-go="boorder" style="flex:1">3. Order guide</button>' : ''}</div>`);
    } catch(e){ msg(`<span class="bad">${esc(e.message)}</span>`); }
    const bb = $('#pcGo'); if (bb) { bb.disabled = false; bb.textContent = 'Save'; }
  }

  load();
}
// END
