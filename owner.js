// Owner home (Joe and Noel): what the app opens to for owners. No time clock. Shows email,
// anything that needs an owner, who's working, and how today's shift is going.
// Every row opens the page it's about. "Team view" shows the My Shift screen staff see.
import {db,S,$,esc,sub,today,dstr,dd,dlabel,t12,setView,growthApi,collection,onSnapshot,query,where,orderBy,limit} from './core.js';
import {weather,WX} from './shift.js';
import {payrollDue} from './payday.js';

export function showOwner(canSee){
  const t = today();
  const tm = new Date(); tm.setDate(tm.getDate()+1); const tomorrow = dstr(tm);
  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const first = String(S.me||'').split(' ')[0];
  const D = {mail:[], drafts:[], ai:[], needs:[], out86:[], labels:[], temps:[], notes:[], events:[], items:[], checks:[], board:null};
  const scopes = ['opening','closing','prep_'+t];

  setView(`<style>
    .ow-top{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin:6px 0 10px}
    .ow-top h2{margin:0;font-size:26px}
    .ow-row{display:flex;gap:12px;align-items:center;width:100%;text-align:left;color:inherit;font:inherit;cursor:pointer;padding:13px 14px;margin-bottom:8px}
    .ow-row .i{flex:none;font-size:22px;width:30px;text-align:center}
    .ow-row .b{flex:1;min-width:0}.ow-row .b b{display:block;font-size:16px}
    .ow-row .s{font-size:13px;opacity:.8;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ow-row .n{flex:none;min-width:28px;height:28px;border-radius:999px;background:var(--acc,#F4B931);color:#1F1A14;font-weight:800;display:flex;align-items:center;justify-content:center;padding:0 8px}
    .ow-row .n.bad{background:#ef8a6f}
    .ow-mail{display:block;width:100%;text-align:left;color:inherit;font:inherit;cursor:pointer;padding:10px 0;border:0;border-top:1px solid var(--line,#3A3128);background:none}
    .ow-mail:first-child{border-top:0}
    .ow-bar{height:8px;border-radius:99px;background:var(--line,#3A3128);overflow:hidden;margin-top:6px}.ow-bar i{display:block;height:100%;background:var(--acc,#F4B931)}
    .ow-ok{opacity:.75;font-size:14px;padding:4px 2px 10px}
  </style>
  <div class="ow-top"><div><h2>${hello}${first?`, ${esc(first)}`:''} 👋</h2>
    <div class="mut small">${new Date().toLocaleDateString([], {weekday:'long',month:'long',day:'numeric'})}</div>
    <div class="small" id="owWx" style="margin-top:4px"></div></div>
    <div style="display:flex;flex-direction:column;gap:6px;flex:none"><button class="btn ghost sm" data-go="dash">All tools</button><button class="btn ghost sm" data-go="shift">Team view</button></div></div>
  <button class="btn full" data-igquick style="margin:0 0 4px">📸 Post to Instagram</button>
  <div class="sec">Email</div><div id="owMail" class="card"><p class="mut small">Loading…</p></div>
  <div class="sec">Needs you</div><div id="owIss"><p class="mut small">Loading…</p></div>
  <div class="sec">Today</div><div id="owToday"></div>`);

  weather().then(w => { const el = $('#owWx'); if (el) el.textContent = `${WX[w.code]||''} ${w.now}°, high ${w.hi}°${w.rain>=30?` · ${w.rain}% rain`:''} · Tomorrow ${w.tHi}°${w.tRain>=30?`, ${w.tRain}% rain`:''}`; }).catch(() => {});

  const row = (go, icon, title, sub, n, bad) => `<button class="card ow-row" data-go="${go}"><span class="i">${icon}</span><span class="b"><b>${title}</b>${sub?`<div class="s">${sub}</div>`:''}</span>${n?`<span class="n${bad?' bad':''}">${n}</span>`:''}</button>`;
  const ago = ms => { const m = Math.round((Date.now()-ms)/60000); return m < 60 ? `${Math.max(1,m)}m` : m < 1440 ? `${Math.round(m/60)}h` : dlabel(dstr(new Date(ms))); };

  const drawMail = () => {
    const el = $('#owMail'); if (!el) return;
    const fresh = D.mail.filter(e => e.status === 'new').sort((a,b) => b.at - a.at);
    el.innerHTML = (fresh.length ? fresh.slice(0,4).map(e => `<button class="ow-mail" data-go="inbox"><div style="display:flex;justify-content:space-between;gap:8px"><b style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.name||e.from||'')}</b><span class="mut small" style="flex:none">${e.at?ago(e.at):''}</span></div><div class="small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.subject||'(no subject)')}</div></button>`).join('')
        : '<p class="mut small" style="margin:2px 0">No new email. You\'re caught up.</p>')
      + `<button class="btn ghost sm full" data-go="inbox" style="margin-top:8px">Open Inbox${fresh.length>4?` (${fresh.length} new)`:''}${D.drafts.length?` · ${D.drafts.length} draft${D.drafts.length>1?'s':''} to review`:''}</button>`;
  };

  const drawIssues = () => {
    const el = $('#owIss'); if (!el) return;
    const now = Date.now(), r = [];
    const waiting = D.ai.filter(c => ['waiting','final'].includes(c.status));
    // Payday follows the time clock's pay periods (payday.js).
    const pd = payrollDue(t, D.period && D.period.from);
    if (pd === 'today') r.push(row('bopay','💵','Payroll is due today','Every other Tuesday',0,true));
    else if (pd === 'tomorrow') r.push(row('bopay','💵','Payroll is tomorrow','Every other Tuesday'));
    if (D.drafts.length) r.push(row('inbox','✉️','Email drafts to approve', D.drafts.slice(0,2).map(d=>esc(d.subject||d.to||'')).join(' · '), D.drafts.length));
    if (waiting.length && canSee('aiteam')) r.push(row('aiteam','🤖','AI Team is waiting on you', waiting.slice(0,2).map(c=>esc(c.title||'')).join(' · '), waiting.length));
    const badT = D.temps.filter(l => l.ok === false);
    if (badT.length) r.push(row('temps','🌡️','Temperature out of range', badT.slice(0,2).map(l=>`${esc(l.unitName||'')} ${l.temp}°`).join(' · '), badT.length, true));
    const exp = D.labels.filter(l => l.useBy < now);
    if (exp.length) r.push(row('labels','🏷️','Food past its use-by', exp.slice(0,3).map(l=>esc(l.name)).join(' · '), exp.length, true));
    const o86 = D.out86.filter(x => !x.until || x.until > now);
    if (o86.length) r.push(row('eightysix','🚫','86\'d right now', o86.slice(0,3).map(x=>esc(x.name||x.item||'')).join(' · '), o86.length));
    if (D.needs.length) r.push(row('needs','🛒','Needs and wants', D.needs.slice(0,2).map(n=>esc(n.text||n.item||'')).join(' · '), D.needs.length));
    const notes = D.notes.filter(n => !(n.seenBy||[]).includes(S.me) && n.by !== S.me);
    if (notes.length) r.push(row('handoff','📝','Shift notes', notes.slice(0,1).map(n=>esc(String(n.text||'').slice(0,80))).join(''), notes.length));
    el.innerHTML = r.length ? r.join('') : '<p class="ow-ok">✓ Nothing needs you right now.</p>';
  };

  const drawToday = () => {
    const el = $('#owToday'); if (!el) return;
    const done = new Set(D.checks.map(c => c.key + '#' + c.itemId));
    const stat = s => { const its = D.items.filter(i => i.scope === s), key = s + '|' + t; return {n: its.length, d: its.filter(i => done.has(key + '#' + i.id)).length}; };
    const bar = (go, icon, label, s) => s.n ? `<button class="card ow-row" data-go="${go}"><span class="i">${icon}</span><span class="b"><b>${label} <span class="mut small" style="display:inline">${s.d} of ${s.n}</span></b><div class="ow-bar"><i style="width:${Math.round(s.d/s.n*100)}%"></i></div></span></button>` : '';
    const on = D.board && D.board.onNow || [];
    const team = canSee('clock') ? row('clock','👥', on.length ? `${on.length} working now` : 'Nobody clocked in', on.map(p => esc(String(p.name||'').split(' ')[0]) + (p.onBreak?' (break)':'')).join(', ')) : '';
    const wk = new Date(); wk.setDate(wk.getDate()+7); const wkEnd = dstr(wk);
    const ev = D.events.filter(e => e.date >= t && e.date <= wkEnd).sort((a,b) => (a.date+(a.time||'')).localeCompare(b.date+(b.time||'')));
    const when = e => e.date === t ? 'Today' : e.date === tomorrow ? 'Tomorrow' : dlabel(e.date);
    const evs = `<button class="card ow-row" data-go="events" style="align-items:flex-start"><span class="i">📅</span><span class="b"><b>Coming up</b>${ev.length ? ev.slice(0,5).map(e => `<div class="s" style="white-space:normal"><b style="display:inline;font-size:13px">${when(e)}${e.time?' '+t12(e.time):''}</b> · ${esc(e.title)}${e.catering?' (catering)':''}</div>`).join('') + (ev.length>5?`<div class="s">+${ev.length-5} more</div>`:'') : '<div class="s">Nothing in the next 7 days</div>'}</span><span class="sh-go" style="opacity:.6;font-size:20px;align-self:center">›</span></button>`;
    const plan = row('prepplan','📊','Prep plan','This week\'s prep, from past sales');
    el.innerHTML = team + evs + plan + bar('opening','☀️','Opening', stat('opening')) + bar('prep','🔪','Prep', stat('prep_'+t)) + bar('closing','🌙','Closing', stat('closing'));
  };
  const all = () => { drawMail(); drawIssues(); drawToday(); };
  const watch = (q, k, f = x => x) => sub(onSnapshot(q, s => { D[k] = f(s.docs.map(dd)); all(); }, () => {}));

  if (canSee('inbox')) { watch(collection(db,'inbox'), 'mail'); watch(query(collection(db,'drafts'), where('status','==','draft')), 'drafts'); }
  else { const m = $('#owMail'); if (m) m.innerHTML = '<p class="mut small">Inbox is turned off for your account.</p>'; }
  watch(collection(db,'aiCards'), 'ai');
  watch(query(collection(db,'needs'), where('done','==',false)), 'needs');
  watch(collection(db,'eighty6'), 'out86');
  watch(query(collection(db,'prepLabels'), where('status','==','on')), 'labels');
  watch(query(collection(db,'tempLogs'), where('at','>=', Date.now() - 24*3600000)), 'temps', l => {
    const last = {}; l.forEach(x => { if (!last[x.unitId] || last[x.unitId].at < x.at) last[x.unitId] = x; }); return Object.values(last); });
  watch(query(collection(db,'handoffs'), orderBy('at','desc'), limit(10)), 'notes', l => l.filter(n => (typeof n.at === 'number' ? n.at : 0) > Date.now() - 36*3600000));
  watch(collection(db,'events'), 'events', l => l.filter(e => e.active !== false));
  watch(query(collection(db,'listItems'), where('scope','in',scopes)), 'items', l => l.filter(i => i.active !== false));
  watch(query(collection(db,'checks'), where('key','in',scopes.map(s => s + '|' + t))), 'checks');
  growthApi('clockStatus').then(c => { D.period = c && c.period; drawIssues(); }).catch(() => {});
  if (canSee('clock')) growthApi('clockBoard').then(b => { D.board = b; drawToday(); }).catch(() => {});
}
