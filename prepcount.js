// Prep on hand (everyone): count the prepped food we have (biscuits, eggs, sausage, bacon, bread pudding)
// and what's getting tossed. Counts feed the Prep plan (so prep amounts and the order guide drop);
// tossed amounts go on the waste sheet (nightly report → Waste).
import {S,$,esc,setView,topbar,growthApi} from './core.js';

export function showPrepCount(){
  setView(topbar('Prep On Hand','prep') + `<p class="mut small" style="margin-top:0">Count what's already prepped and still good. If something has to be thrown out, put that under Tossing: it goes on the waste sheet. The prep plan, prep lists and order guide update when you save.</p>
    <div id="pcBody"><p class="mut">Loading…</p></div>`);
  growthApi('prepCountGet').then(r => {
    const el = $('#pcBody'); if (!el) return;
    const last = r.last;
    el.innerHTML = `${last ? `<p class="small mut">Last count: ${esc(last.by || '')}, ${new Date(last.atMs).toLocaleString([], {weekday:'short', hour:'numeric', minute:'2-digit'})}</p>` : ''}
      <div class="card"><table class="bo-t" style="width:100%"><tr><th></th><th class="r">Good on hand</th><th class="r">Tossing</th></tr>
      ${r.items.map(i => `<tr><td><b>${esc(i.name)}</b><div class="small mut">${esc(i.unit)}</div></td>
        <td class="r"><input type="number" inputmode="decimal" min="0" data-c="${i.id}" placeholder="0" style="width:84px"></td>
        <td class="r"><input type="number" inputmode="decimal" min="0" data-t="${i.id}" placeholder="0" style="width:84px"></td></tr>`).join('')}</table>
      <label class="small mut" style="display:block;margin-top:8px">Why is it getting tossed? (only if tossing)</label>
      <select id="pcWhy" style="width:100%"><option value="">Pick one</option><option>Past use-by date</option><option>Made too much</option><option>Burnt or messed up</option><option>Dropped or contaminated</option><option>Other</option></select>
      <button class="btn full" id="pcGo" style="margin-top:10px">Save count</button><p id="pcMsg" class="small" style="margin:6px 0 0"></p></div>
      <p class="small mut">Leave a box empty if you didn't count it. Type 0 if there's none.</p>`;
    $('#pcGo').onclick = async () => {
      const counts = {}, tossed = {};
      document.querySelectorAll('[data-c]').forEach(i => { if (i.value !== '') counts[i.dataset.c] = Number(i.value); });
      document.querySelectorAll('[data-t]').forEach(i => { if (Number(i.value) > 0) tossed[i.dataset.t] = Number(i.value); });
      if (!Object.keys(counts).length && !Object.keys(tossed).length) { $('#pcMsg').innerHTML = '<span class="bad">Type at least one count.</span>'; return; }
      if (Object.keys(tossed).length && !$('#pcWhy').value) { $('#pcMsg').innerHTML = '<span class="bad">Pick why it\'s getting tossed.</span>'; return; }
      const b = $('#pcGo'); b.disabled = true; b.textContent = 'Saving…';
      try {
        const r2 = await growthApi('prepCountSave', {counts, tossed, reason: $('#pcWhy').value});
        $('#pcMsg').innerHTML = `<span class="good">✓ Saved${r2.tossed ? '. Tossed food is on the waste sheet' : ''}. Prep amounts are updated.</span>`;
        b.textContent = 'Saved'; document.querySelectorAll('[data-c],[data-t]').forEach(i => i.value = '');
        setTimeout(() => { b.disabled = false; b.textContent = 'Save count'; }, 1500);
      } catch(e) { $('#pcMsg').innerHTML = `<span class="bad">${esc(e.message)}</span>`; b.disabled = false; b.textContent = 'Save count'; }
    };
  }).catch(e => { const el = $('#pcBody'); if (el) el.innerHTML = `<p class="bad">${esc(e.message)}</p>`; });
}
