// Team app → Time Clock. Everyone clocks in/out and takes breaks here (the server stamps the time).
// Managers see who's on, fix missed punches (with a reason, kept forever), and owners set pay.
import {$,esc,setView,topbar,growthApi,S} from './core.js';

const t=ms=>ms?new Date(ms).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}):'—';
const d=ms=>new Date(ms).toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'});
const hm=h=>{const m=Math.round(h*60);return `${Math.floor(m/60)}h ${String(m%60).padStart(2,'0')}m`;};
const lbl=s=>new Date(s+'T12:00:00').toLocaleDateString([], {month:'short',day:'numeric'});
const mgr=()=>S.role==='owner'||S.role==='manager';
const owner=()=>S.role==='owner';
const localInput=ms=>{const x=new Date(ms-new Date(ms).getTimezoneOffset()*60000);return x.toISOString().slice(0,16);};
const fromInput=v=>v?new Date(v).getTime():0;
let tick=null;

// Location is asked for once per punch. If the phone says no, the punch still goes through (marked "no location").
function geo(){return new Promise(ok=>{if(!navigator.geolocation)return ok(null);navigator.geolocation.getCurrentPosition(p=>ok({lat:p.coords.latitude,lng:p.coords.longitude,acc:p.coords.accuracy}),()=>ok(null),{enableHighAccuracy:true,timeout:8000,maximumAge:30000});});}

export async function showTimeClock(){
  setView(topbar('Time Clock','dash')+`<div id="tcMe"><p class="mut">Loading…</p></div>${mgr()?`<div id="tcBoard"></div>`:''}`);
  await drawMe();
  if(mgr())drawBoard();
}

async function drawMe(st){
  try{st=st||await growthApi('clockStatus');}catch(e){$('#tcMe').innerHTML=`<p class="bad">${esc(e.message)}</p>`;return;}
  clearInterval(tick);
  const o=st.open,skew=Date.now()-st.now;
  const run=()=>{const el=$('#tcRun');if(!el||!o)return;const now=Date.now()-skew;let ms=now-o.in;(o.breaks||[]).forEach(b=>ms-=((b.end||now)-b.start));el.textContent=hm(Math.max(0,ms)/3600000);};
  $('#tcMe').innerHTML=`<div class="card center" style="padding:22px 16px">
      ${o?`<div class="mut small">${o.onBreak?'On break':'Clocked in'} since ${t(o.in)}${o.place==='popup'?' · Pop-up':''}</div><div id="tcRun" style="font-size:44px;font-weight:800;margin:6px 0">—</div>`
        :`<div class="mut small">You're clocked out</div><div style="font-size:44px;font-weight:800;margin:6px 0">${new Date().toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}</div>
          <div class="two" style="margin:6px 0 2px"><label class="btn ghost sm" style="justify-content:center"><input type="radio" name="tcPl" value="counter" checked style="width:auto"> Counter</label><label class="btn ghost sm" style="justify-content:center"><input type="radio" name="tcPl" value="popup" style="width:auto"> Pop-up</label></div>`}
      ${o?`<div class="two" style="margin-top:8px"><button class="btn ghost" id="tcBreak">${o.onBreak?'End break':'Start break'}</button><button class="btn" id="tcOut">Clock out</button></div>`
        :`<button class="btn full" id="tcIn" style="margin-top:8px;font-size:20px;padding:16px">Clock in</button>`}
      <div class="small mut" id="tcMsg" style="margin-top:8px"></div></div>
    <div class="card" style="margin-top:8px"><div style="display:flex;justify-content:space-between"><b>This pay period</b><b>${hm(st.periodHours)}</b></div><div class="small mut">${lbl(st.period.from)} – ${lbl(st.period.to)}</div>
      ${st.recent.length?`<table class="bo-t" style="margin-top:6px">${st.recent.map(r=>`<tr><td>${d(r.in)}<div class="small mut">${t(r.in)} – ${r.out?t(r.out):'now'}${r.fixed?' · fixed by manager':''}</div></td><td class="r" style="white-space:nowrap">${hm(r.hours)}</td></tr>`).join('')}</table>`:'<p class="small mut">No shifts yet this period.</p>'}</div>`;
  if(o){run();tick=setInterval(run,30000);}
  const act=async(action,btn)=>{btn.disabled=true;$('#tcMsg').textContent='Getting your location…';
    const g=action==='clockBreak'?null:await geo();
    $('#tcMsg').textContent='Saving…';
    const place=(document.querySelector('[name=tcPl]:checked')||{}).value;
    try{const r=await growthApi(action,{geo:g,place});drawMe(r);if(mgr())drawBoard();}catch(e){$('#tcMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;btn.disabled=false;}};
  if($('#tcIn'))$('#tcIn').onclick=e=>act('clockIn',e.target);
  if($('#tcOut'))$('#tcOut').onclick=e=>{if(confirm('Clock out now?'))act('clockOut',e.target);};
  if($('#tcBreak'))$('#tcBreak').onclick=e=>act('clockBreak',e.target);
}

// ---------- managers ----------
let B=null,curFrom=null;
async function drawBoard(from,to){
  try{B=await growthApi('clockBoard',from?{from,to}:{});}catch(e){$('#tcBoard').innerHTML=`<p class="bad">${esc(e.message)}</p>`;return;}
  curFrom=B.period.from;
  const people={};B.punches.forEach(p=>{(people[p.uid]=people[p.uid]||{name:p.name,list:[],hours:0}).list.push(p);people[p.uid].hours+=p.hours;});
  // Pop-up shifts move around, so they're never flagged for being away from Pasta Packs.
  const flag=p=>{const a=p.inAt;if(!a||!a.shared)return '<span class="warn small">· no location</span>';if(p.place==='popup')return '<span class="small mut">· location saved</span>';if(a.atSpot===false)return `<span class="warn small">· ${a.dist>=1609?(a.dist/1609).toFixed(1)+' mi':Math.round(a.dist*3.28)+' ft'} from ${esc(a.spot)}</span>`;return a.spot?`<span class="small mut">· at ${esc(a.spot)}</span>`:'';};
  const shift=p=>`<tr data-sh="${p.id}"><td>${d(p.in)} <span class="small mut">${p.place==='popup'?'Pop-up':''}</span><div class="small mut">${t(p.in)} – ${p.out?t(p.out):'<b>still on</b>'}${(p.breaks||[]).length?` · break ${Math.round(p.breaks.reduce((a,b)=>a+((b.end||B.now)-b.start),0)/60000)}m`:''} ${flag(p)}${p.edits.length?' · <span class="small">✎ fixed</span>':''}</div></td><td class="r" style="white-space:nowrap">${hm(p.hours)}</td></tr>`;
  $('#tcBoard').innerHTML=`<div class="sec">On the clock now</div>
    <div class="card">${B.onNow.length?B.onNow.map(p=>`<div class="ih"><span>${esc(p.name)}${p.onBreak?' <span class="small mut">(break)</span>':''}</span><span class="small mut">since ${t(p.in)}</span></div>`).join(''):'<p class="small mut">Nobody is clocked in.</p>'}</div>
    <div class="sec" style="display:flex;justify-content:space-between;align-items:center"><span>Timesheet ${lbl(B.period.from)} – ${lbl(B.period.to)}</span><span><button class="link" id="tcPrev">‹ Prev</button> <button class="link" id="tcNext">Next ›</button></span></div>
    ${Object.keys(people).length?Object.values(people).sort((a,b)=>a.name.localeCompare(b.name)).map(x=>`<details class="card" style="margin-bottom:8px"><summary style="display:flex;justify-content:space-between"><b>${esc(x.name)}</b><b>${hm(x.hours)}</b></summary><table class="bo-t">${x.list.map(shift).join('')}</table></details>`).join(''):'<p class="small mut">No shifts in this pay period.</p>'}
    <button class="btn ghost sm" id="tcAdd">+ Add a missed shift</button>
    <div id="tcEdit"></div>
    ${owner()?ownerHtml():''}`;
  $('#tcPrev').onclick=()=>{const f=new Date(Date.parse(curFrom+'T12:00:00Z')-14*86400000).toISOString().slice(0,10);drawBoard(f,new Date(Date.parse(f+'T12:00:00Z')+13*86400000).toISOString().slice(0,10));};
  $('#tcNext').onclick=()=>{const f=new Date(Date.parse(curFrom+'T12:00:00Z')+14*86400000).toISOString().slice(0,10);drawBoard(f,new Date(Date.parse(f+'T12:00:00Z')+13*86400000).toISOString().slice(0,10));};
  $('#tcBoard').querySelectorAll('[data-sh]').forEach(r=>r.onclick=()=>editForm(B.punches.find(p=>p.id===r.dataset.sh)));
  $('#tcAdd').onclick=()=>editForm(null);
  if(owner())wireOwner();
}

function editForm(p){
  const br=p?Math.round((p.breaks||[]).reduce((a,b)=>a+((b.end||B.now)-b.start),0)/60000):0;
  const start=p?p.in:new Date(new Date().setHours(7,0,0,0)).getTime(),end=p&&p.out?p.out:start+8*3600000;
  $('#tcEdit').innerHTML=`<div class="card" style="margin-top:10px"><b>${p?'Fix '+esc(p.name)+'\'s shift':'Add a missed shift'}</b>
    ${p?'':`<select id="teWho"><option value="">Who?</option>${B.team.map(m=>`<option value="${m.uid}">${esc(m.name)}</option>`).join('')}</select>`}
    <label class="small mut">Clock in</label><input type="datetime-local" id="teIn" value="${localInput(start)}">
    <label class="small mut">Clock out</label><input type="datetime-local" id="teOut" value="${p&&!p.out?'':localInput(end)}">
    <label class="small mut">Unpaid break (minutes)</label><input id="teBr" inputmode="numeric" value="${br}" style="max-width:120px">
    <input id="teWhy" placeholder="Reason (required), e.g. forgot to clock out" maxlength="160">
    ${p&&p.edits.length?`<div class="small mut" style="margin:6px 0">History: ${p.edits.map(e=>`${esc(e.by)} ${new Date(e.at).toLocaleDateString()} – ${esc(e.why)}`).join('; ')}</div>`:''}
    <button class="btn sm" id="teSave">Save</button> ${p?'<button class="link" id="teDel">Remove shift</button>':''} <button class="link" id="teX">Cancel</button> <span id="teMsg" class="small"></span></div>`;
  $('#tcEdit').scrollIntoView({behavior:'smooth'});
  $('#teX').onclick=()=>{$('#tcEdit').innerHTML='';};
  const send=async extra=>{try{await growthApi('clockFix',{id:p?p.id:'',uid:p?'':$('#teWho').value,in:fromInput($('#teIn').value),out:fromInput($('#teOut').value),breakMin:Number($('#teBr').value)||0,why:$('#teWhy').value.trim(),...extra});$('#tcEdit').innerHTML='';drawBoard(B.period.from,B.period.to);drawMe();}catch(e){$('#teMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}};
  $('#teSave').onclick=()=>send({});
  if($('#teDel'))$('#teDel').onclick=()=>{if(confirm('Remove this shift? It stays in the history but won\'t count.'))send({remove:true});};
}

// ---------- owners: pay rates, pay period, work spots, bookkeeper ----------
function ownerHtml(){
  const st=B.settings;
  return `<details class="card" style="margin-top:14px"><summary><b>Pay rates &amp; settings</b> <span class="small mut">· owners only</span></summary>
    <div class="sec">Pay</div><p class="small mut">Hourly rate for staff (and whether they share card tips). Owners: salary per week before taxes. It goes on the P&amp;L as owner salaries until the real payroll is recorded. Owners' clocked hours never add hourly pay.</p>
    ${B.team.map(m=>m.role==='owner'?`<div class="ih" style="gap:8px"><span>${esc(m.name)} <span class="small mut">owner · salary</span></span><span style="display:flex;gap:6px;align-items:center">$<input data-sal="${m.uid}" inputmode="decimal" value="${m.salary||''}" placeholder="0" style="width:80px">/week</span></div>`
      :`<div class="ih" style="gap:8px"><span>${esc(m.name)} <span class="small mut">${m.role}</span></span><span style="display:flex;gap:6px;align-items:center">$<input data-rate="${m.uid}" inputmode="decimal" value="${m.rate||''}" style="width:70px">/hr <label class="small" style="display:flex;gap:4px"><input type="checkbox" data-tips="${m.uid}" style="width:auto" ${m.tips?'checked':''}>tips</label></span></div>`).join('')}
    <button class="btn sm" id="tcRates" style="margin-top:8px">Save pay</button> <span id="tcRMsg" class="small mut"></span>
    <div class="sec">Pay period</div><label class="small mut">First day of a pay period (every 2 weeks from this date)</label><input type="date" id="tsStart" value="${st.periodStart}">
    <div class="sec">Card tips</div><select id="tsTips"><option value="hours" ${st.tipMethod!=='none'?'selected':''}>Split by hours worked each pay period (staff with "tips" ticked)</option><option value="none" ${st.tipMethod==='none'?'selected':''}>Don't split tips in the app</option></select>
    <div class="sec">Bookkeeper</div><input id="tsAcct" type="email" placeholder="Bookkeeper's email (for the payroll report)" value="${esc(st.accountantEmail||'')}">
    <div class="sec">Work spots</div><p class="small mut">Optional. Nobody has to be here to clock in. It only labels counter shifts "at Pasta Packs", or shows how far away someone was, so you can spot a clock-in from home. Pop-up shifts are never flagged.</p>
    <div id="tsSpots">${(st.spots||[]).map((s,i)=>`<div class="ih"><span>${esc(s.name)}</span><button class="link" data-rmspot="${i}">Remove</button></div>`).join('')||'<p class="small mut">None saved yet.</p>'}</div>
    <div class="two"><input id="tsSpotName" placeholder="Name (e.g. Pasta Packs)" maxlength="40"><button class="btn ghost sm" id="tsSpotAdd">📍 Save where I am</button></div>
    <button class="btn sm" id="tsSave" style="margin-top:10px">Save settings</button> <span id="tsMsg" class="small mut"></span></details>`;
}
function wireOwner(){
  let spots=[...(B.settings.spots||[])];
  $('#tcRates').onclick=async()=>{const list=B.team.map(m=>m.role==='owner'?{uid:m.uid,salary:Number(document.querySelector(`[data-sal="${m.uid}"]`).value)||0}:{uid:m.uid,rate:Number(document.querySelector(`[data-rate="${m.uid}"]`).value)||0,tips:document.querySelector(`[data-tips="${m.uid}"]`).checked});
    try{await growthApi('clockRates',{list});$('#tcRMsg').textContent='Saved ✓ (applies to shifts from now on)';}catch(e){$('#tcRMsg').textContent=e.message;}};
  const save=async()=>{try{await growthApi('clockSettings',{periodStart:$('#tsStart').value,tipMethod:$('#tsTips').value,accountantEmail:$('#tsAcct').value,spots});$('#tsMsg').textContent='Saved ✓';drawBoard();}catch(e){$('#tsMsg').textContent=e.message;}};
  $('#tsSave').onclick=save;
  $('#tsSpotAdd').onclick=async()=>{const n=$('#tsSpotName').value.trim();if(!n){alert('Name this spot first.');return;}$('#tsMsg').textContent='Getting your location…';const g=await geo();if(!g){$('#tsMsg').textContent='Location is off for this browser. Turn it on and try again.';return;}spots.push({name:n,lat:g.lat,lng:g.lng,radius:150});save();};
  document.querySelectorAll('[data-rmspot]').forEach(b=>b.onclick=()=>{spots.splice(Number(b.dataset.rmspot),1);save();});
}
