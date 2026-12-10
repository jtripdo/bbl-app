// Bottom quick bar (team app): My Shift (Home for owners) · Labels · Recipes · Prep · Order guide · Search.
// Always one tap away on every screen. Buttons a person can't open are left off.
// Search looks across app pages, recipes and how-to cards, checklist and prep items,
// label items, events and (managers) order-guide products.
import {db,S,esc,dlabel,t12,collection,getDocs} from './core.js';
const HOME = () => S.role === 'owner' ? 'owner' : 'shift';

const PAGES = [
  ['owner','Owner home'],['shift','My shift / Today'],['clock','Time clock'],['opening','Opening checklist'],['closing','Closing checklist'],['cleaning','Cleaning list'],
  ['prepcount','Count on hand (prep items, par, shelf stock, toss)'],['prep','Prep sheet (what is needed)'],['prepplan','Prep plan (forecast)'],['parhist','Past counts (par sheets)'],['labels','Labels'],['training','Recipes and training'],['temps','Temp log'],['eightysix','86 board'],
  ['handoff','Shift handoff notes'],['chat','Team chat'],['needs','Needs and wants'],['events','Events and pop-ups'],['ownercal','Our calendars'],
  ['boorder','Order guide'],['inbox','Inbox'],['marketing','Marketing'],['loyalty','Rewards'],['gifts','Gift cards'],['backoffice','Back office'],
  ['people','Team'],['aiteam','AI Team'],['website','Website'],['mode','Device mode'],['alerts','Phone alerts'],['mealprep','Meal prep'],
];

export function mountQuickBar(canSee, go){
  if (document.getElementById('qbar')) { draw(); return; }
  const st = document.createElement('style');
  st.textContent = `#qbar{position:fixed;left:0;right:0;bottom:0;z-index:50;display:flex;justify-content:space-around;gap:2px;
      padding:6px 6px calc(6px + env(safe-area-inset-bottom));background:rgba(18,17,15,.96);border-top:1px solid #3A3128;backdrop-filter:blur(8px)}
    #qbar button{flex:1;min-width:0;background:none;border:0;color:#FBF8F2;font:600 11px/1.2 inherit;display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 2px;border-radius:10px;cursor:pointer}
    #qbar button span{font-size:20px;line-height:1}
    #qbar button:active{background:#2A231C}
    body.has-qbar{padding-bottom:calc(84px + env(safe-area-inset-bottom))!important}
    #qsearch{position:fixed;inset:0;z-index:60;background:rgba(12,11,10,.97);padding:calc(14px + env(safe-area-inset-top)) 14px 14px;overflow:auto}
    #qsearch .qs-box{max-width:620px;margin:auto}
    #qsearch input{width:100%;font-size:18px;padding:14px 16px;border-radius:14px}
    #qsearch .qs-r{display:block;width:100%;text-align:left;background:var(--card,#1c1915);border:1px solid var(--line,#3A3128);color:inherit;border-radius:12px;padding:12px 14px;margin-top:8px;font:inherit;cursor:pointer}
    #qsearch .qs-k{font-size:12px;opacity:.65;text-transform:uppercase;letter-spacing:.08em}`;
  document.head.appendChild(st);
  const bar = document.createElement('nav');
  bar.id = 'qbar'; bar.setAttribute('aria-label', 'Quick links');
  document.body.appendChild(bar);
  document.body.classList.add('has-qbar');
  function draw(){
    const b = [[HOME(),'🏠',S.role==='owner'?'Home':'My Shift'],['labels','🏷️','Labels'],['training','📖','Recipes'],['prep','🔪','Prep'],['events','📅','Events'],['boorder','📦','Order']].filter(x => x[0]===HOME() || canSee(x[0]));
    document.getElementById('qbar').innerHTML = b.map(x => `<button data-go="${x[0]}"><span>${x[1]}</span>${x[2]}</button>`).join('') + `<button id="qbSearch"><span>🔍</span>Search</button>`;
  }
  draw();
  bar.addEventListener('click', e => { if (e.target.closest('#qbSearch')) openSearch(canSee, go); });
  // While typing, get the bar out of the way (it covers search lists and sits on top of the keyboard).
  const typing = el => el && el.matches && el.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]),textarea,select');
  document.addEventListener('focusin', e => { if (typing(e.target)) bar.style.display = 'none'; });
  document.addEventListener('focusout', () => setTimeout(() => { if (!typing(document.activeElement)) bar.style.display = ''; }, 150));
}
export function hideQuickBar(hide){
  const b = document.getElementById('qbar'); if (!b) return;
  b.hidden = !!hide; document.body.classList.toggle('has-qbar', !hide);
}

let INDEX = null, indexAt = 0;
async function buildIndex(canSee){
  if (INDEX && Date.now() - indexAt < 5*60000) return INDEX;
  const out = PAGES.filter(p => p[0]==='owner' ? S.role==='owner' : canSee(p[0]) || p[0]==='shift').map(p => ({kind:'Page', title:p[1], go:p[0], text:p[1]}));
  const grab = async (name, fn) => { try { (await getDocs(collection(db, name))).docs.forEach(d => { const r = fn({id:d.id, ...d.data()}); if (r) out.push(r); }); } catch(e) {} };
  const jobs = [];
  if (canSee('training')) jobs.push(grab('training', c => c.active === false ? null : {kind: c.type === 'recipe' ? 'Recipe' : 'How-to', title: c.title, go:'training', card:c.id, text:[c.title,c.category,c.ingredients,c.steps].join(' ')}));
  const LISTS = {opening:'Opening checklist', closing:'Closing checklist', cleaning:'Cleaning list'};
  jobs.push(grab('listItems', i => i.active === false ? null : LISTS[i.scope] ? {kind: LISTS[i.scope], title: i.text, go: i.scope, text: i.text}
    : /^prep_/.test(i.scope||'') ? {kind:'Prep sheet', title:i.text, go:'prep', text:i.text} : null));
  if (canSee('labels')) jobs.push(grab('prepItems', i => i.active === false ? null : {kind:'Label item', title:i.name, go:'labels', text:[i.name,i.notes].join(' ')}));
  if (canSee('events')) jobs.push(grab('events', e => e.active === false || !e.date ? null : {kind: e.catering ? 'Catering' : e.popup ? 'Pop-up' : 'Event', title: e.title, sub: dlabel(e.date) + (e.time ? ' ' + t12(e.time) : '') + (e.location ? ' · ' + e.location : ''), go:'events', text:[e.title,e.location,e.date].join(' ')}));
  if (canSee('boorder')) jobs.push(grab('boProducts', p => p.active === false ? null : {kind:'Order guide', title:p.name, sub:p.vendor || '', go:'boorder', text:[p.name,p.vendor,p.category].join(' ')}));
  await Promise.all(jobs);
  INDEX = out; indexAt = Date.now();
  return out;
}

function openSearch(canSee, go){
  const w = document.createElement('div');
  w.id = 'qsearch';
  w.innerHTML = `<div class="qs-box"><div style="display:flex;gap:8px;align-items:center"><input id="qsIn" placeholder="Search recipes, checklists, prep, events…" autocomplete="off" autocorrect="off"><button class="btn ghost sm" id="qsX">Close</button></div><div id="qsOut"><p class="mut small" style="margin-top:12px">Loading…</p></div></div>`;
  document.body.appendChild(w);
  const close = () => w.remove();
  const inp = w.querySelector('#qsIn'); inp.focus();
  let idx = [];
  const draw = () => {
    const q = inp.value.trim().toLowerCase();
    const out = w.querySelector('#qsOut');
    if (!q) { out.innerHTML = `<p class="mut small" style="margin-top:12px">Type what you're looking for: "biscuit dough", "closing", "FishHawk", "butter".</p>`; return; }
    const words = q.split(/\s+/);
    const hits = idx.map(r => { const hay = String(r.text||'').toLowerCase(), tl = String(r.title||'').toLowerCase();
        if (!words.every(x => hay.includes(x))) return null;
        return {r, score: (tl.startsWith(q) ? 3 : 0) + (tl.includes(q) ? 2 : 0) + (r.kind === 'Page' ? 1 : 0)}; })
      .filter(Boolean).sort((a,b) => b.score - a.score).slice(0, 40);
    out.innerHTML = hits.length ? hits.map(({r}, i) => `<button class="qs-r" data-i="${idx.indexOf(r)}"><div class="qs-k">${esc(r.kind)}</div><b>${esc(r.title)}</b>${r.sub?`<div class="small mut">${esc(r.sub)}</div>`:''}</button>`).join('')
      : `<p class="mut" style="margin-top:12px">Nothing found for "${esc(q)}".</p>`;
  };
  buildIndex(canSee).then(x => { idx = x; draw(); });
  inp.addEventListener('input', draw);
  w.addEventListener('click', async e => {
    if (e.target.id === 'qsX' || e.target === w) return close();
    const b = e.target.closest('[data-i]'); if (!b) return;
    const r = idx[+b.dataset.i]; close();
    go(r.go);
    if (r.card) { try { const m = await import('./training.js'); if (m.openCard) setTimeout(() => m.openCard(r.card), 300); } catch(x) {} }
  });
}
