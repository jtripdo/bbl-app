import {db,S,$,esc,sub,today,dd,dlabel,t12,setView,topbar,collection,doc,addDoc,updateDoc,onSnapshot,serverTimestamp} from './core.js';
import {icon} from './icons.js';
import {growthApi} from './core.js';
import {showPostMaker,autoSchedule} from './igpost.js';

// Same rule as the server (functions/online.js kitchenFor): pop-ups at Pasta Packs are Pasta Packs orders
// (Pasta Packs menu, sales and kitchen screen).
const atCounter=e=>e.kds==='counter'||(e.kds!=='popups'&&/pasta\s*packs|4334\s+s\.?\s+manhattan/i.test(`${e.location||''} ${e.title||''}`));
export function showEvents(){
  setView(topbar('Events')+`<p class="small"><button class="link" data-go="poptemplate">Pop-up load out template</button></p>${S.role==='owner'||S.role==='manager'?`<details class="add" id="slotBox"><summary>Pop-up pre-order limit</summary><div><p class="mut small">Most pre-orders allowed per 15-minute pickup time at pop-ups. When a time fills up, it disappears from online ordering. 0 = no limit.</p><div class="two"><input id="slotN" type="number" min="0" max="200" inputmode="numeric" placeholder="e.g. 8"><button class="btn" id="slotSave">Save</button></div><p id="slotMsg" class="small"></p></div></details>`:''}<details class="add"><summary>+ Add an event</summary><div>
  <input id="et" placeholder="Event name" maxlength="120">
  <div class="two"><input id="ed" type="date"><input id="etm" type="time" aria-label="Start time"></div>
  <div class="two"><span class="mut small" style="align-self:center">Ends at (optional)</span><input id="ete" type="time" aria-label="End time"></div>
  <input id="el" placeholder="Location" maxlength="150">
  <textarea id="en" rows="2" placeholder="Notes (optional, never shown on the website)" maxlength="500"></textarea>
  <label class="ib" style="gap:8px;margin:6px 0"><input type="checkbox" id="epu" style="width:auto"> Show on website pop-up calendar</label>
  <label class="ib" style="gap:8px;margin:6px 0"><input type="checkbox" id="epre" style="width:auto" checked> Customers can pre-order online</label>
  <div class="two"><span class="mut small" style="align-self:center">Repeat</span><select id="erep" style="margin:0"><option value="">Doesn't repeat</option><option value="w1">Every week</option><option value="w2">Every 2 weeks</option><option value="mw">Every month (same weekday)</option><option value="md">Every month (same date)</option></select></div>
  <div class="two" id="erepEnd" hidden><span class="mut small" style="align-self:center">Repeat until</span><input id="eunt" type="date" aria-label="Repeat until"></div>
  <p class="mut small" id="erepMsg" style="margin:4px 0"></p>
  <button class="btn" id="ea">Add event</button></div></details>${S.role==='owner'||S.role==='manager'?`<details class="add" id="pmBox"><summary>Pop-up special items</summary><div><p class="mut small">Items you check here only show at pop-ups where you turn them on (on each pop-up below). Everything else is on every pop-up's menu. Items must be available at the Pop Ups location in Square to show up here.</p><div id="pmList"><p class="mut small">Loading the pop-up menu…</p></div><button class="btn" id="pmSave">Save</button><p class="small" id="pmMsg"></p></div></details>`:''}<div id="ev"></div><details class="add" style="margin-top:14px"><summary>Past events (last 60 days)</summary><div id="past"></div></details>`);
  if($('#slotSave')){
    growthApi('slotsGet').then(r=>{$('#slotN').value=r.perSlot||0;$('#slotMsg').textContent=r.perSlot?`Limit: ${r.perSlot} per pickup time.`:'No limit right now.';}).catch(()=>{});
    $('#slotSave').onclick=async()=>{try{const r=await growthApi('slotsSet',{perSlot:$('#slotN').value});$('#slotMsg').innerHTML=`<span class="good">Saved. ${r.perSlot?`Limit: ${r.perSlot} per pickup time.`:'No limit.'}</span>`;}catch(e){$('#slotMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}};
  }
  let evList=[],LIMITED=[],prefillExtras=[],prefillKds='',lastSnap=null;
  // Pop-up special items (managers): which items only show at pop-ups you pick.
  if($('#pmBox'))growthApi('popupMenuGet').then(r=>{
    const lim=new Set(r.limited||[]);LIMITED=(r.items||[]).filter(i=>lim.has(i.id));if(lastSnap)lastSnap();
    $('#pmList').innerHTML=(r.items||[]).length?r.items.map(i=>`<label class="ib" style="gap:8px;margin:6px 0;display:flex"><input type="checkbox" data-pm="${esc(i.id)}" ${lim.has(i.id)?'checked':''} style="width:auto;margin:0"> ${esc(i.name)}</label>`).join(''):'<p class="mut small">No items on the Pop Ups menu in Square yet.</p>';
    $('#pmSave').onclick=async()=>{const ids=[...document.querySelectorAll('[data-pm]:checked')].map(x=>x.dataset.pm);
      try{await growthApi('popupMenuSet',{limited:ids});LIMITED=(r.items||[]).filter(i=>ids.includes(i.id));if(lastSnap)lastSnap();$('#pmMsg').innerHTML='<span class="good">Saved. Turn them on for a pop-up with the buttons on that pop-up below.</span>';}
      catch(x){$('#pmMsg').innerHTML=`<span class="bad">${esc(x.message)}</span>`;}};
  }).catch(e=>{$('#pmList').innerHTML=`<p class="bad small">${esc(e.message)}</p>`;});
  sub(onSnapshot(collection(db,'events'),s=>{lastSnap=()=>draw(s);draw(s);}));
  function draw(s){
    const t=today();
    evList=s.docs.map(dd);
    clearTimeout(window._bblAuto);window._bblAuto=setTimeout(()=>autoSchedule(evList).catch(()=>{}),2500); // Instagram auto-posts
    const rows=s.docs.map(dd).filter(e=>e.active!==false&&e.date&&e.date>=t).sort((a,b)=>(a.date+(a.time||'')).localeCompare(b.date+(b.time||'')));
    $('#ev').innerHTML=rows.length?rows.map(e=>`<div class="card"><div><span class="mut small">${dlabel(e.date)}${e.time?' · '+t12(e.time):''}${e.endTime?' – '+t12(e.endTime):''}</span> ${e.date===t?'<span class="tag today">TODAY</span>':''} ${e.seriesId?'<span class="tag">🔁 REPEATS</span>':''} ${e.popup&&atCounter(e)?'<span class="tag">🍳 PASTA PACKS ORDER</span>':''} ${e.popup?'<span class="tag">ON WEBSITE</span>':''} ${e.popup?(e.preorder===false?'<span class="tag">WALK-UP ONLY</span>':'<span class="tag">PRE-ORDERS ON</span>'):''}</div>
    <h3 style="margin:4px 0">${esc(e.title)}</h3>
    ${e.location?`<div class="ib mut">${icon('pin',16)} ${esc(e.location)}</div>`:''}${e.popup&&LIMITED.length?`<div class="small" style="margin-top:6px">Special items here: ${LIMITED.map(it=>{const on=(e.extraItems||[]).includes(it.id);return `<button class="btn ${on?'':'ghost '}sm" data-xi="${e.id}" data-item="${esc(it.id)}" style="margin:2px">${on?'✓ ':''}${esc(it.name)}</button>`;}).join('')}</div>`:''}${e.notes?`<div class="mut small">${esc(e.notes)}</div>`:''}
    <div style="margin-top:8px"><button class="btn sm" data-go="${e.popup?'popload':'load'}" data-arg="${e.id}" data-title="${esc(e.title)}">Load Out Sheet</button>${!e.catering?` <button class="btn ghost sm" data-ig="${e.id}">📸 Instagram post</button>`:''} <button class="link" data-pop="${e.id}" data-on="${e.popup?1:0}">${e.popup?'Hide from website':'Show on website'}</button>${e.popup?` <button class="link" data-pre="${e.id}" data-on="${e.preorder===false?0:1}">${e.preorder===false?'Turn on pre-orders':'Turn off pre-orders'}</button>`:''}  ${e.popup&&(S.role==='owner'||S.role==='manager')?`<button class="link" data-kds="${e.id}">${atCounter(e)?'Run as a regular pop-up':'Run as a Pasta Packs order'}</button>`:''} <button class="link" data-rpt="${e.id}">Repeat…</button> <button class="link" data-rme="${e.id}">Remove</button></div></div>`).join(''):'<p class="mut center">No upcoming events. Add one above.</p>';
    const cut=new Date(Date.now()-60*864e5).toLocaleDateString('en-CA');
    const past=s.docs.map(dd).filter(e=>e.active!==false&&e.date&&e.date<t&&e.date>=cut).sort((a,b)=>b.date.localeCompare(a.date));
    $('#past').innerHTML=past.length?past.map(e=>`<div class="card"><span class="mut small">${dlabel(e.date)}</span><h3 style="margin:4px 0">${esc(e.title)}</h3><button class="btn sm" data-go="${e.popup?'popload':'load'}" data-arg="${e.id}" data-title="${esc(e.title)}">Load Out Sheet</button></div>`).join(''):'<p class="mut small">No past events.</p>';
  }
  $('#ev').addEventListener('click',e=>{const g=e.target.closest('[data-ig]');if(g){const ev=evList.find(x=>x.id===g.dataset.ig);if(ev)showPostMaker(ev);}});
  $('#ev').onclick=e=>{
    const p=e.target.closest('[data-pop]');
    if(p){const on=p.dataset.on!=='1';updateDoc(doc(db,'events',p.dataset.pop),on?{popup:true,needsAnnounce:true}:{popup:false});return;}
    const pr=e.target.closest('[data-pre]');
    if(pr){updateDoc(doc(db,'events',pr.dataset.pre),{preorder:pr.dataset.on!=='1'});return;}
    const xi=e.target.closest('[data-xi]');
    if(xi){const ev=evList.find(x=>x.id===xi.dataset.xi);if(!ev)return;const cur=new Set(ev.extraItems||[]);cur.has(xi.dataset.item)?cur.delete(xi.dataset.item):cur.add(xi.dataset.item);updateDoc(doc(db,'events',ev.id),{extraItems:[...cur]});return;}
    const kd=e.target.closest('[data-kds]');
    if(kd){const ev=evList.find(x=>x.id===kd.dataset.kds);if(ev)updateDoc(doc(db,'events',ev.id),{kds:atCounter(ev)?'popups':'counter'});return;}
    const rp=e.target.closest('[data-rpt]');
    if(rp){const ev=evList.find(x=>x.id===rp.dataset.rpt);if(ev)repeatFrom(ev);return;}
    const r=e.target.closest('[data-rme]');
    if(r){
      const ev=evList.find(x=>x.id===r.dataset.rme);
      const later=ev&&ev.seriesId?evList.filter(x=>x.seriesId===ev.seriesId&&x.active!==false&&x.id!==ev.id&&x.date>ev.date):[];
      if(!confirm('Remove this date?'))return;
      updateDoc(doc(db,'events',r.dataset.rme),{active:false});
      if(later.length&&confirm(`This pop-up repeats. Also remove the ${later.length} later date${later.length>1?'s':''} (through ${dlabel(later[later.length-1].date)})?`))later.forEach(x=>updateDoc(doc(db,'events',x.id),{active:false}));
    }
  };
  const showRep=()=>{const rule=$('#erep').value;$('#erepEnd').hidden=!rule;
    if(rule&&!$('#eunt').value&&$('#ed').value){const[y,m,d]=$('#ed').value.split('-').map(Number);$('#eunt').value=new Date(Date.UTC(y,m-1,d)+(rule[0]==='m'?182:56)*864e5).toISOString().slice(0,10);}
    const n=rule&&$('#ed').value?repeatDates($('#ed').value,rule,$('#eunt').value).length:0;
    $('#erepMsg').textContent=rule?(n>1?`Adds ${n} dates. Each one works like its own event (load out sheet, pre-orders, Instagram).`:'Pick a first date and a "repeat until" date.'):'';};
  ['#erep','#eunt','#ed'].forEach(id=>$(id).addEventListener('change',showRep));
  // Fill the form from an existing event so it can be repeated (starts the week after it).
  const repeatFrom=ev=>{
    const box=$('#et').closest('details');box.open=true;
    $('#et').value=ev.title||'';$('#etm').value=ev.time||'';$('#ete').value=ev.endTime||'';$('#el').value=ev.location||'';$('#en').value=ev.notes||'';
    $('#epu').checked=!!ev.popup;$('#epre').checked=ev.preorder!==false;
    const[y,m,d]=ev.date.split('-').map(Number);$('#ed').value=new Date(Date.UTC(y,m-1,d)+7*864e5).toISOString().slice(0,10);
    prefillExtras=ev.extraItems||[];prefillKds=ev.kds||'';$('#erep').value='w1';$('#eunt').value='';showRep();box.scrollIntoView({behavior:'smooth'});
  };
  $('#ea').onclick=()=>{
    const title=$('#et').value.trim(),date=$('#ed').value;
    if(!title||!date){alert('Please enter an event name and date.');return;}
    if($('#epu').checked&&$('#epre').checked&&!$('#etm').value){alert('Add a start time so customers can pre-order pickup times for this pop-up.');return;}
    const rule=$('#erep').value,dates=rule?repeatDates(date,rule,$('#eunt').value):[date];
    if(rule&&dates.length<2){alert('Pick a "Repeat until" date after the first date.');return;}
    if(rule&&!confirm(`Add ${dates.length} dates, ${dlabel(dates[0])} through ${dlabel(dates[dates.length-1])}?`))return;
    const seriesId=rule?Date.now().toString(36)+Math.random().toString(36).slice(2,6):null;
    const base={...(prefillKds?{kds:prefillKds}:{}),extraItems:prefillExtras,title,time:$('#etm').value,endTime:$('#ete').value,location:$('#el').value.trim(),notes:$('#en').value.trim(),popup:$('#epu').checked,preorder:$('#epre').checked,by:S.me,active:true};
    // Only the first date of a series sends the "new pop-up" email, so customers don't get one per date.
    dates.forEach((d,i)=>addDoc(collection(db,'events'),{...base,date:d,needsAnnounce:base.popup&&i===0,...(seriesId?{seriesId,repeat:rule}:{}),at:serverTimestamp()}));
    prefillExtras=[];prefillKds='';['et','ed','etm','ete','el','en','eunt'].forEach(i=>$('#'+i).value='');$('#epu').checked=false;$('#epre').checked=true;$('#erep').value='';$('#erepEnd').hidden=true;$('#erepMsg').textContent='';
    $('#et').closest('details').open=false;
  };
}
// Dates for a repeating event, from the first date through "until" (at most 52).
// w1 = weekly, w2 = every 2 weeks, mw = same weekday each month (e.g. 1st Friday), md = same date each month.
export function repeatDates(first,rule,until){
  const[y,m,d]=first.split('-').map(Number),start=Date.UTC(y,m-1,d);
  const end=until?Date.UTC(...until.split('-').map((v,i)=>i===1?v-1:+v)):start;
  const out=[],key=t=>new Date(t).toISOString().slice(0,10);
  if(rule==='w1'||rule==='w2'){const step=(rule==='w1'?7:14)*864e5;for(let t=start;t<=end&&out.length<52;t+=step)out.push(key(t));return out;}
  const dow=new Date(start).getUTCDay(),nth=Math.ceil(d/7);
  for(let k=0;out.length<52;k++){
    const mm=m-1+k,yy=y+Math.floor(mm/12),mo=((mm%12)+12)%12;let t;
    if(rule==='md'){t=Date.UTC(yy,mo,d);if(new Date(t).getUTCMonth()!==mo)continue;} // e.g. no 31st this month
    else{const f=new Date(Date.UTC(yy,mo,1)).getUTCDay();const day=1+((dow-f+7)%7)+(nth-1)*7;t=Date.UTC(yy,mo,day);if(new Date(t).getUTCMonth()!==mo)continue;} // e.g. no 5th Friday
    if(t>end)break;out.push(key(t));
  }
  return out;
}
// END
