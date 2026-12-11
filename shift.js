// My Shift: what the app opens to. One page that walks the shift in order, so nobody has to
// hunt through tiles:
//   Opening: Clock in → Hello (weather + shift notes) → Today's events & catering → Opening
//            checklist → Today's prep → This week
//   Closing: Count on hand → Cleaning → Temps and labels → Closing checklist → Leave a note → Clock out
// On top: heads-up warnings (temps, labels, cooling), today's event load-out, and for managers a card
// with what's short, the order guide, invoices and payroll.
// Every step shows its status and opens the page it's about. Nothing is removed: "All tools"
// opens the full home screen.
import {db,S,$,esc,sub,today,dstr,dd,dlabel,t12,setView,growthApi,collection,onSnapshot,query,where,orderBy,limit} from './core.js';
import {icon} from './icons.js';
import {mountBrief} from './brief.js';
import {watchAlerts,alertsHtml} from './alerts.js';
import {payrollDue} from './payday.js';

const TAMPA = {lat: 27.95, lng: -82.46};
export const WX = {0:'Clear',1:'Mostly clear',2:'Partly cloudy',3:'Cloudy',45:'Fog',48:'Fog',51:'Drizzle',53:'Drizzle',55:'Drizzle',61:'Rain',63:'Rain',65:'Heavy rain',80:'Showers',81:'Showers',82:'Heavy showers',95:'Storms',96:'Storms',99:'Storms'};
let wxCache = null;
export async function weather(){
  if (wxCache && Date.now() - wxCache.at < 30*60000) return wxCache;
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${TAMPA.lat}&longitude=${TAMPA.lng}&current=temperature_2m,weather_code&daily=temperature_2m_max,precipitation_probability_max,weather_code&temperature_unit=fahrenheit&timezone=America%2FNew_York&forecast_days=2`).then(r=>r.json());
  wxCache = {at: Date.now(), now: Math.round(r.current.temperature_2m), code: r.current.weather_code,
    hi: Math.round(r.daily.temperature_2m_max[0]), rain: r.daily.precipitation_probability_max[0],
    tHi: Math.round(r.daily.temperature_2m_max[1]), tRain: r.daily.precipitation_probability_max[1], tCode: r.daily.weather_code[1]};
  return wxCache;
}

export function showShift(canSee){
  const t = today();
  const tm = new Date(); tm.setDate(tm.getDate()+1); const tomorrow = dstr(tm);
  const wk = new Date(); wk.setDate(wk.getDate()+7); const weekEnd = dstr(wk);
  const scopes = ['opening','closing','cleaning','prep_'+t,'prep_'+tomorrow];
  let items = [], checks = [], events = [], clock = null, notes = [], phase = null, alerts = [];
  const mgr = S.role === 'owner' || S.role === 'manager';
  try { const p = JSON.parse(localStorage.getItem('bblShiftPhase')||'null'); if (p && p.d === t) phase = p.v; } catch(e) {}
  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const first = String(S.me||'').split(' ')[0];

  setView(`<style>
    .sh-top{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin:6px 0 2px}
    .sh-top h2{margin:0;font-size:26px}
    .sh-seg{display:flex;background:var(--card,#1c1915);border:1px solid var(--line,#3A3128);border-radius:999px;padding:4px;margin:12px 0}
    .sh-seg button{flex:1;border:0;background:none;color:inherit;font:inherit;font-weight:700;padding:10px;border-radius:999px;cursor:pointer}
    .sh-seg button.on{background:var(--acc,#F4B931);color:#1F1A14}
    .sh-step{display:flex;gap:12px;align-items:flex-start;width:100%;text-align:left;color:inherit;font:inherit;cursor:pointer;padding:14px}
    .sh-n{flex:none;width:30px;height:30px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:14px;border:2px solid var(--line,#3A3128)}
    .sh-n.ok{background:#4f9a5e;border-color:#4f9a5e;color:#fff}
    .sh-n.now{border-color:var(--acc,#F4B931);color:var(--acc,#F4B931)}
    .sh-b{flex:1;min-width:0}.sh-b b{display:block;font-size:17px}
    .sh-s{font-size:14px;opacity:.8;margin-top:2px}
    .sh-list{margin:6px 0 0;padding:0;list-style:none;font-size:14px}.sh-list li{padding:2px 0;opacity:.9}
    .sh-go{flex:none;align-self:center;opacity:.6;font-size:20px}
  </style>
  <div class="sh-top"><div><h2>${hello}${first?`, ${esc(first)}`:''} 👋</h2>
    <div class="mut small">${new Date().toLocaleDateString([], {weekday:'long',month:'long',day:'numeric'})}</div>
    <div class="small" id="shWx" style="margin-top:4px"></div></div>
    <button class="btn ghost sm" data-go="dash" style="flex:none">All tools</button></div>
  <div id="shAlerts" style="margin-top:10px"></div><div id="shLoad"></div><div id="shMgr"></div>
  <div class="sh-seg"><button data-ph="opening">☀️ Opening</button><button data-ph="closing">🌙 Closing</button></div>
  <div id="shSteps"><p class="mut">Loading…</p></div>
  <div class="sec">Today's events &amp; catering</div><div id="shBrief"></div>`);
  mountBrief(document.getElementById('shBrief'), canSee);

  const doneIds = () => new Set(checks.map(c => c.key + '#' + c.itemId));
  const listStat = (scope) => {
    const its = items.filter(i => i.scope === scope), d = doneIds(), key = scope + '|' + (scope.startsWith('prep_') ? scope.slice(5) : t);
    const left = its.filter(i => !d.has(key + '#' + i.id));
    return {n: its.length, left};
  };
  const step = (n, state, go, title, sub, extra='') => `<button class="card sh-step" ${go?`data-go="${go}"`:''}>
      <span class="sh-n ${state}">${state==='ok'?'✓':n}</span>
      <span class="sh-b"><b>${title}</b><div class="sh-s">${sub}</div>${extra}</span>${go?'<span class="sh-go">›</span>':''}</button>`;
  const listStep = (n, scope, go, title, empty) => {
    const s = listStat(scope);
    if (!s.n) return step(n, '', go, title, empty);
    const ok = !s.left.length;
    return step(n, ok?'ok':'', go, title, ok ? `All ${s.n} done` : `${s.n - s.left.length} of ${s.n} done`,
      ok ? '' : `<ul class="sh-list">${s.left.slice(0,3).map(i=>`<li>• ${esc(i.text)}</li>`).join('')}${s.left.length>3?`<li class="mut">+${s.left.length-3} more</li>`:''}</ul>`);
  };
  const evLine = e => `<li>• ${e.date===t?'Today':dlabel(e.date)}${e.time?' '+t12(e.time):''}: ${esc(e.title)}</li>`;

  const draw = () => {
    if (!$('#shSteps')) return;
    const openStat = listStat('opening');
    const ph = phase || (openStat.n && !openStat.left.length ? 'closing' : 'opening');
    document.querySelectorAll('.sh-seg button').forEach(b => b.classList.toggle('on', b.dataset.ph === ph));
    const o = clock && clock.open;
    const outToday = !o && ((clock && clock.recent) || []).some(r => r.out && dstr(new Date(r.out)) === t);
    const clockIn = clock == null ? step(1, '', 'clock', 'Clock in', 'Checking…')
      : o ? step(1, 'ok', 'clock', 'Clocked in', `Since ${new Date(o.in).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}${o.onBreak?' · on break':''}`)
      : step(1, 'now', 'clock', 'Clock in', 'Tap to start your shift');
    const unread = notes.filter(n => n.by !== S.me && !(n.seenBy||[]).includes(S.me));
    const noteStep = (n) => step(n, unread.length ? 'now' : 'ok', 'handoff', 'Shift notes',
      unread.length ? `${unread.length} new note${unread.length>1?'s':''} to read` : 'All caught up',
      unread.length ? `<ul class="sh-list">${unread.slice(0,2).map(x=>`<li>• ${esc(String(x.text||'').slice(0,90))}</li>`).join('')}</ul>` : '');
    const week = events.filter(e => e.date > t && e.date <= weekEnd);
    const tmr = events.filter(e => e.date === tomorrow);
    let html;
    if (ph === 'opening') {
      html = clockIn + noteStep(2)
        + listStep(3, 'opening', 'opening', 'Opening checklist', 'No opening items yet')
        + tempStep(4)
        + listStep(5, 'prep_'+t, 'prep', "Today's prep", 'Nothing on the prep sheet yet')
        + step(6, '', 'events', 'This week', week.length ? `${week.length} event${week.length>1?'s':''} in the next 7 days` : 'No events in the next 7 days',
            week.length ? `<ul class="sh-list">${week.slice(0,4).map(evLine).join('')}</ul>` : '');
    } else {
      html = step(1, '', 'prep', "Look at tomorrow's prep", tmr.length ? `${tmr.length} event${tmr.length>1?'s':''} tomorrow · on hand keeps itself current, no count needed` : 'On hand keeps itself current. Only fix a number if it looks off.',
            tmr.length ? `<ul class="sh-list">${tmr.map(evLine).join('')}</ul>` : '')
        + listStep(2, 'cleaning', 'cleaning', 'Cleaning', 'No cleaning items yet')
        + tempStep(3)
        + listStep(4, 'closing', 'closing', 'Closing checklist', 'No closing items yet')
        + step(5, '', 'handoff', 'Leave a note for the next shift', 'Anything the next person should know')
        + (clock == null ? step(6, '', 'clock', 'Clock out', 'Checking…')
           : o ? step(6, 'now', 'clock', 'Clock out', 'Tap when you’re done')
           : outToday ? step(6, 'ok', 'clock', 'Clocked out', 'See you next shift') : step(6, '', 'clock', 'Clock out', 'Tap when you’re done'));
    }
    $('#shSteps').innerHTML = html;
    drawTop();
  };

  // Temps and labels: one step, green when nothing is due, expiring or out of range.
  const tempStep = (n) => {
    const tl = alerts.filter(a => a.go === 'temps' || a.go === 'labels');
    const bad = tl.some(a => a.level === 'bad');
    return step(n, tl.length ? 'now' : 'ok', tl.some(a => a.go === 'temps') || !tl.length ? 'temps' : 'labels', 'Temps and labels',
      tl.length ? `${tl.length} thing${tl.length>1?'s':''} to check${bad?' now':''}` : 'Temps logged, nothing expiring. Labels are in the bottom bar.',
      tl.length ? `<ul class="sh-list">${tl.slice(0,3).map(a=>`<li>• ${esc(a.text)}</li>`).join('')}</ul>` : '');
  };
  // Above the steps: warnings, today's load-out, and the manager card.
  const drawTop = () => {
    const al = $('#shAlerts'); if (al) al.innerHTML = alertsHtml(alerts.filter(a => a.go !== 'handoff'), esc);
    const ld = $('#shLoad');
    if (ld) { const ev = events.filter(e => e.date === t);
      ld.innerHTML = ev.slice(0,3).map(e => `<button class="btn full" data-go="${e.popup?'popload':'load'}" data-arg="${esc(e.id)}" data-title="${esc(e.title)}" style="margin:0 0 8px">📦 Load out: ${esc(e.title)}${e.time?' · '+t12(e.time):''}</button>`).join(''); }
    const mg = $('#shMgr'); if (!mg) return;
    if (!mgr) { mg.innerHTML = ''; return; }
    const prepLeft = listStat('prep_'+t).left.length;
    const pd = payrollDue(t, clock && clock.period && clock.period.from);
    const bo = canSee('backoffice');
    const rows = [
      prepLeft ? `<button class="link" data-go="prep">🔪 ${prepLeft} prep line${prepLeft>1?'s':''} left today</button>` : `<span class="mut">🔪 Prep sheet done for today</span>`,
      bo ? `<button class="link" data-go="boorder">📦 Order guide: what to buy</button>` : '',
      bo ? `<button class="link" data-go="boinv">🧾 Enter an invoice</button>` : '',
      pd ? (S.role === 'owner' ? `<button class="link" data-go="bopay">💵 Payroll is due ${pd}</button>` : `<span>💵 Payroll is due ${pd} (an owner runs it)</span>`) : '',
    ].filter(Boolean);
    mg.innerHTML = `<div class="card small" style="margin-bottom:10px"><b>Manager</b><div style="display:flex;flex-direction:column;align-items:flex-start;gap:6px;margin-top:6px">${rows.join('')}</div></div>`;
  };

  document.querySelector('.sh-seg').onclick = e => {
    const b = e.target.closest('[data-ph]'); if (!b) return;
    phase = b.dataset.ph;
    try { localStorage.setItem('bblShiftPhase', JSON.stringify({d: t, v: phase})); } catch(x) {}
    draw();
  };
  weather().then(w => {
    const el = $('#shWx'); if (!el) return;
    el.textContent = `${WX[w.code] || ''} ${w.now}°, high ${w.hi}°${w.rain >= 30 ? ` · ${w.rain}% rain` : ''} · Tomorrow ${w.tHi}°${w.tRain >= 30 ? `, ${w.tRain}% rain` : ''}`;
  }).catch(() => {});
  watchAlerts(list => { alerts = list; draw(); });
  growthApi('clockStatus').then(st => { clock = st; draw(); }).catch(() => { clock = {}; draw(); });
  sub(onSnapshot(query(collection(db,'listItems'), where('scope','in',scopes)), s => { items = s.docs.map(dd).filter(i => i.active !== false).sort((a,b)=>(a.at?.seconds||0)-(b.at?.seconds||0)); draw(); }));
  sub(onSnapshot(query(collection(db,'checks'), where('key','in',['opening|'+t,'closing|'+t,'cleaning|'+t,'prep_'+t+'|'+t,'prep_'+tomorrow+'|'+tomorrow])), s => { checks = s.docs.map(dd); draw(); }));
  sub(onSnapshot(collection(db,'events'), s => { events = s.docs.map(dd).filter(e => e.active !== false && e.date && e.date >= t).sort((a,b)=>(a.date+(a.time||'')).localeCompare(b.date+(b.time||''))); draw(); }));
  sub(onSnapshot(query(collection(db,'handoffs'), orderBy('at','desc'), limit(10)), s => {
    const since = Date.now() - 36*3600000; // same window as everywhere else
    notes = s.docs.map(dd).filter(n => (typeof n.at === "number" ? n.at : n.at && n.at.toMillis ? n.at.toMillis() : 0) > since); draw();
  }, () => {}));
  draw();
}
