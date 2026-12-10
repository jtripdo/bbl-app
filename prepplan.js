// Prep plan (managers): this week's projected prep from past sales, the daily routine with amounts,
// what's on hand, ingredients vs the order guide, and how last week's plan compared with sales.
import {S,$,esc,dlabel,setView,topbar,growthApi,today} from './core.js';

const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const mondayOf = k => { const d = new Date(k + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toISOString().slice(0,10); };
const plusDays = (k, n) => { const d = new Date(k + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0,10); };
const short_ = k => new Date(k + 'T12:00:00').toLocaleDateString([], {weekday:'short', month:'short', day:'numeric'});

export function showPrepPlan(){
  let week = mondayOf(today()), p = null, cfg = null;
  setView(topbar('Prep Plan') + `<style>
    .pp-w{display:flex;gap:8px;margin:4px 0 12px}.pp-w button{flex:1}
    .pp-c{display:grid;grid-template-columns:1fr auto;gap:2px 10px;align-items:center}
    .pp-big{font-size:26px;font-weight:800;line-height:1}
    .pp-day{margin-bottom:8px}.pp-day h4{margin:0 0 6px;font-size:15px}
    .pp-day li{margin:3px 0}.pp-src{font-size:13px;opacity:.8}
    .pp-t{width:100%;border-collapse:collapse;font-size:14px}.pp-t td,.pp-t th{padding:6px 4px;border-top:1px solid var(--line,#3A3128);text-align:left}.pp-t th{font-size:12px;opacity:.7;font-weight:600}
    .pp-t td.n{text-align:right;white-space:nowrap}
  </style>
  <div class="pp-w"><button class="btn ghost sm" id="ppThis">This week</button><button class="btn ghost sm" id="ppNext">Next week</button></div>
  <div id="ppBody"><p class="mut">Working it out from past sales… this can take a few seconds.</p></div>`);
  const body = () => $('#ppBody');

  async function load(refresh){
    const el = body(); if (!el) return;
    if (refresh || !p) el.innerHTML = '<p class="mut">Working it out from past sales… this can take a few seconds.</p>';
    $('#ppThis').classList.toggle('on', week === mondayOf(today())); $('#ppNext').classList.toggle('on', week !== mondayOf(today()));
    try {
      [p, cfg] = await Promise.all([growthApi('prepPlan', {week, refresh: !!refresh}), cfg ? Promise.resolve(cfg) : growthApi('prepSettings')]);
      draw();
    } catch(e) { el.innerHTML = `<p class="bad">${esc(e.message || 'Could not load the plan.')}</p>`; }
  }

  function draw(){
    const el = body(); if (!el || !p) return;
    const comp = Object.fromEntries(p.comps.map(c => [c.id, c]));
    const any = p.comps.some(c => c.make > 0);
    // 1) What to make
    const make = `<div class="card small" style="margin-bottom:10px">This is the <b>forecast</b>: what past sales, pop-ups and weather say the week needs. The prep sheet itself comes from each item's <b>par minus on hand</b>. Use this to set pars: Prep → Count On Hand → Set up shows the forecast's suggested pars. <button class="link" data-go="prepcount">Open Count On Hand</button></div><div class="sec">Forecast for ${short_(p.weekStart)} – ${short_(plusDays(p.weekStart, 6))}</div>
      ${p.comps.map(c => `<div class="card pp-c"><div><b>${esc(c.name)}</b><div class="small mut">${c.sold||c.catering ? [c.sold?`${c.sold} expected to sell + ${p.cushion}% cushion`:'', c.catering?`${c.catering} for catering`:'', c.extra?`${c.extra} extra`:'', c.onHand?`− ${c.onHand} on hand`:''].filter(Boolean).join(' + ').replace('+ −','−') : c.extra ? `${c.extra} extra` : 'Nothing expected this week'}</div>${c.learn&&c.learn!==1?`<div class="small mut">Past weeks ran ${c.learn>1?'short':'over'}, so the forecast is ${c.learn>1?'up':'down'} ${Math.abs(Math.round((c.learn-1)*100))}%</div>`:''}</div>
        <div style="text-align:right"><div class="pp-big">${c.make}</div><div class="small mut">${esc(c.unit)}${c.batches?` · ${c.batches} ${esc(c.batchName)}${c.batches>1?(/(ch|sh|s|x)$/.test(c.batchName)?'es':'s'):''}`:''}</div></div></div>`).join('')}
      <p class="small mut">${p.counted?`On hand from ${p.counted.by==='plan'?'the numbers typed below':esc(p.counted.by)+'\'s count'}, ${new Date(p.counted.atMs).toLocaleString([], {weekday:'short',hour:'numeric',minute:'2-digit'})}.`:'No prep count yet this week, so on hand is zero.'} <button class="link" data-go="prepcount">Count prep on hand</button></p>`;
    // 2) The week's routine with amounts
    const sched = cfg.week || {};
    const line = t => { const c = t.c && comp[t.c]; const n = c ? c.make : 0;
      if (t.c || t.any) return ''; // prep amounts are on the prep sheet (par minus on hand)
      if (t.any && !any) return '';
      return `<li>${esc(t.text)}${n ? ` <b>${n} ${esc(c.unit)}</b>${c.batches?` <span class="mut">(${c.batches} ${esc(c.batchName)}${c.batches>1?(/(ch|sh|s|x)$/.test(c.batchName)?'es':'s'):''})</span>`:''}` : ''}${t.go?` <button class="link" data-go="${t.go}">open</button>`:''}</li>`; };
    const payroll = d => { const a = new Date((cfg.payrollAnchor||'2026-12-08') + 'T12:00:00'), x = new Date(d + 'T12:00:00'); return Math.round((x - a) / 86400000) % 14 === 0; };
    const days = p.days.map(d => {
      const w = new Date(d + 'T12:00:00').getDay();
      const ev = p.sources.filter(s => s.date === d);
      const tasks = (sched[w] || []).map(line).filter(Boolean);
      if (w === 2 && payroll(d) && S.role === 'owner') tasks.unshift(`<li><b>Payroll day</b> <button class="link" data-go="bopay">open payroll</button></li>`);
      const evs = ev.map(s => `<div class="pp-src">📍 ${esc(s.title)} · ${esc(s.basis)}${s.weather?` · 🌧️ ${esc(s.weather)}`:''}${s.boost?` · 🔥 busy +${s.boost}%`:''}</div>`).join('');
      return `<div class="card pp-day"><h4>${DOW[w]} ${short_(d).replace(/^\w+,? /,'')}${d===today()?' · Today':''}</h4>${evs}${tasks.length?`<ul style="margin:6px 0 0;padding-left:18px">${tasks.join('')}</ul>`:`<div class="small mut">${ev.length?'Event day':'Nothing scheduled'}</div>`}</div>`;
    }).join('');
    // 3) Where the numbers come from
    const src = p.sources.filter(s => s.items.length || s.kind !== 'catering').map(s => `<details class="card"><summary><b>${esc(s.title)}</b> <span class="mut small">${short_(s.date)}</span><div class="small mut">${esc(s.basis)}${s.weather?' · '+esc(s.weather):''}</div></summary>
      ${s.kind!=='catering'?`<div class="small" style="display:flex;align-items:center;gap:6px;margin:6px 0">Busy day (big local event)? Add <input type="number" inputmode="numeric" data-bk="${esc(s.key)}" value="${s.boost||''}" placeholder="0" style="width:64px">% <button class="btn ghost sm" data-bs="${esc(s.key)}">Save</button></div>`:''}
      <table class="pp-t"><tr><th>Item</th><th class="n">${s.kind==='catering'?'Ordered':'Avg sold'}</th></tr>${s.items.map(i => `<tr><td>${esc(i.name)}</td><td class="n">${i.qty}</td></tr>`).join('')}</table></details>`).join('');
    const cat = p.sources.filter(s => s.kind === 'catering');
    // 4) Extra (catering, special orders)
    const extra = `<div class="sec">Extra to add</div><p class="small mut">On hand comes from Count On Hand. Add anything extra the forecast can't see, like special orders. Paid catering is already counted.</p>
      ${cat.filter(s => !s.items.length).length ? `<p class="small mut">Catering with no items found: ${cat.filter(s => !s.items.length).map(s => esc(s.title) + ' (' + short_(s.date) + ')').join(', ')}. Add what they need under Extra.</p>` : ''}
      <div class="card"><table class="pp-t"><tr><th></th><th class="n">On hand</th><th class="n">Extra</th></tr>${p.comps.map(c => `<tr><td>${esc(c.name)}<div class="small mut">${esc(c.unit)}</div></td><td class="n">${c.onHand||0}<input type="hidden" data-h="${c.id}" value="${c.onHand||''}"></td><td class="n"><input type="number" inputmode="numeric" min="0" data-x="${c.id}" value="${c.extra||''}" placeholder="0" style="width:76px"></td></tr>`).join('')}</table>
      <button class="btn sm full" id="ppX" style="margin-top:8px">Save and update the plan</button></div>`;
    // 5) Ingredients from Recipes & Costing vs the last inventory count
    const short = (p.ingredients||[]).filter(g => g.short > 0);
    const ing = `<div class="sec">Ingredients for this week</div><div class="card">
      ${(p.ingredients||[]).length ? `<p class="small mut" style="margin-top:0">From your recipes in Recipes &amp; Costing, for everything the plan expects to sell (with the cushion). Compared with ${p.countDate ? 'your inventory count on ' + short_(p.countDate) : 'zero on hand (no inventory count yet)'}.</p>
      <table class="pp-t"><tr><th>Ingredient</th><th class="n">Need</th><th class="n">Have</th><th class="n">Order</th></tr>
      ${p.ingredients.map(g => `<tr><td>${esc(g.product)}${g.vendor?`<div class="small mut">${esc(g.vendor)}</div>`:''}${g.bad?'<div class="small bad">Unit doesn\'t match the product. Check the recipe.</div>':''}</td><td class="n">${g.qty} ${esc(g.unit)}</td><td class="n">${g.have==null?'0':g.have}</td><td class="n ${g.short?'bad':''}"><b>${g.short?g.short:'✓'}</b></td></tr>`).join('')}</table>
      ${short.length&&S.role!=='staff'?`<button class="btn sm full" data-go="boorder" style="margin-top:8px">Open order guide (${short.length} to order)</button>`:''}`
      : !p.soldAny ? '<p class="small mut" style="margin:0">Nothing to work out yet: no past sales for this week\'s counter days or pop-ups. Add this week\'s pop-ups in Events (same name as before) and the ingredients show up here.</p>'
      : !p.recipeCount ? '<p class="small mut" style="margin:0">No menu item recipes yet. Add them in Back Office → Recipes &amp; Costing.</p>'
      : '<p class="small mut" style="margin:0">Your recipes didn\'t match the items that sold. Check each recipe\'s Square item.</p>'}
      ${(p.uncosted||[]).length ? `<p class="small mut">No recipe yet (left out of ingredients): ${p.uncosted.map(esc).join(', ')}. <button class="link" data-go="borec">Add recipes</button></p>` : ''}</div>`;
    // 6) Week over week
    const lw = p.lastWeek && p.lastWeek.rows.length ? `<div class="sec">Last week: plan vs. what sold</div><div class="card"><table class="pp-t"><tr><th></th><th class="n">Planned</th><th class="n">Sold</th></tr>
      ${p.lastWeek.rows.map(r => `<tr><td>${esc(r.name)}</td><td class="n">${r.planned}</td><td class="n">${r.sold} <span class="small ${r.sold>r.planned?'bad':'mut'}">${r.sold>r.planned?'ran short':r.planned?Math.round((r.planned-r.sold)/r.planned*100)+'% left':''}</span></td></tr>`).join('')}</table></div>` : '';
    // 7) Settings
    const set = `<details class="card" style="margin-top:14px"><summary><b>How it's figured</b> <span class="small mut">(menu items, batch sizes)</span></summary>
      <p class="small mut">Each menu item counts as 1 biscuit, plus 1 egg, sausage, or bacon when its name says so (s.e.c. = sausage, egg). Dozens count 12. The BBL Dozen = 4 s.e.c., 4 b.e.c., 2 s.b.e.c., 2 e.c. Fix any item below.</p>
      ${cfg.components.map(c => `<div style="border-top:1px solid var(--line,#3A3128);padding:8px 0"><b>${esc(c.name)}</b>
        <div class="small mut">${(() => { const pc = p.comps.find(x => x.id === c.id) || {}; return pc.recipe ? `Batch size from your recipe "${esc(pc.recipe)}": ${pc.batch} ${esc(pc.recipeUnit || c.unit)}` : 'No batch recipe found in Recipes &amp; Costing, so it\'s counted one by one.'; })()}</div></div>`).join('')}
      <div style="border-top:1px solid var(--line,#3A3128);padding:8px 0"><b>Menu items</b><div class="small mut">Change what a menu item uses (for example, The BBL Dozen).</div>
        <input id="ppIn" placeholder="Menu item name, exactly as in Square" style="width:100%;margin:6px 0">
        <div style="display:flex;flex-wrap:wrap;gap:6px">${cfg.components.map(c => `<label class="small">${esc(c.name)} <input type="number" data-iu="${c.id}" min="0" style="width:56px"></label>`).join('')}</div>
        <button class="btn ghost sm" id="ppIs" style="margin-top:6px">Save menu item</button>
        ${Object.keys(cfg.items||{}).length?`<div class="small mut" style="margin-top:6px">Set by hand: ${Object.entries(cfg.items).map(([k,v]) => esc(k) + ' (' + Object.entries(v).map(([a,b]) => b + ' ' + a).join(', ') + ')').join('; ')}</div>`:''}</div>
      </details>`;
    el.innerHTML = make + `<div class="sec">This week, day by day</div>` + days
      + `<button class="btn full" id="ppFill" style="margin:6px 0 4px">Put these on the prep lists</button><p class="small mut" style="margin:0 0 10px">Updates today's and tomorrow's prep sheets from par minus on hand (and the routine's other tasks). This happens by itself every morning at 4:30. Anything already checked off stays.</p>`
      + (src ? `<div class="sec">Where the numbers come from</div>${src}<p class="small mut">Use the same event name every time (for example "Armature Works Market") so the app matches it to past sales.</p>` : '<p class="mut small">No pop-ups or counter days with past sales this week yet.</p>')
      + extra + ing + lw + set + `<button class="btn ghost sm full" id="ppR" style="margin-top:12px">Recalculate now</button>`;
  }

  document.getElementById('view').addEventListener('click', async e => {
    const t = e.target;
    if (t.id === 'ppThis') { week = mondayOf(today()); p = null; load(); }
    else if (t.id === 'ppNext') { week = plusDays(mondayOf(today()), 7); p = null; load(); }
    else if (t.id === 'ppR') load(true);
    else if (t.dataset.bs) { const key = t.dataset.bs; t.disabled = true; try { p = await growthApi('prepBoost', {week, key, pct: Number(document.querySelector(`[data-bk="${key}"]`).value) || 0}); draw(); } catch(x) { alert(x.message); t.disabled = false; } }
    else if (t.id === 'ppX') { t.disabled = true; const extra = {}, onHand = {}; document.querySelectorAll('[data-x]').forEach(i => extra[i.dataset.x] = Number(i.value) || 0); document.querySelectorAll('[data-h]').forEach(i => onHand[i.dataset.h] = Number(i.value) || 0);
      try { p = await growthApi('prepExtra', {week, extra, onHand}); draw(); } catch(x) { alert(x.message); t.disabled = false; } }
    else if (t.id === 'ppFill') { t.disabled = true; t.textContent = 'Updating…';
      try { await growthApi('prepFill', {}); await growthApi('stockFill', {}); t.textContent = '✓ Prep lists updated'; } catch(x) { alert(x.message); t.disabled = false; t.textContent = 'Put these on the prep lists'; } }
    else if (t.dataset.cs) { const id = t.dataset.cs; t.disabled = true;
      try { await growthApi('prepCompSet', {id, batch: Number($(`[data-cb="${id}"]`).value) || 0, keepIngredients: true}); cfg = null; await load(true); } catch(x) { alert(x.message); t.disabled = false; } }
    else if (t.id === 'ppIs') { const name = $('#ppIn').value.trim(); if (!name) return alert('Type the menu item name.');
      const use = {}; document.querySelectorAll('[data-iu]').forEach(i => { if (Number(i.value)) use[i.dataset.iu] = Number(i.value); });
      t.disabled = true; try { await growthApi('prepItemSet', {name, use}); cfg = null; await load(true); } catch(x) { alert(x.message); t.disabled = false; } }
  });
  load();
}
