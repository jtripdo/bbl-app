// Owner calendars: each owner's personal dates (separate from BBL events). Every owner sees every owner's
// calendar, each person in their own color, and BBL events are checked against them for conflicts.
// Only owners can read these (database rules); each owner can only add, change or remove their own.
import {db,S,$,esc,sub,today,dd,dlabel,t12,setView,topbar,overlay,collection,doc,addDoc,updateDoc,deleteDoc,setDoc,onSnapshot,serverTimestamp,growthApi} from './core.js';

// Gold is BBL's own color (BBL events), so people get other colors.
export const PALETTE=['#7BC47F','#5BB5D9','#E07A9A','#B58BE0','#F08A4B','#4FD1C5'];
const toMin=t=>{if(!t)return null;const[h,m]=String(t).split(':').map(Number);return h*60+(m||0);};

// Does a BBL event ({date,time,endTime}) overlap a personal entry ({date,endDate,allDay,start,end})?
// Events with no start time, and all-day entries, conflict with anything that day.
// Events with no end time count as 2 hours; entries with no end time count as 1 hour.
export function overlap(ev,it){
  const d=ev&&ev.date;if(!d||!it||!it.date)return false;
  const last=it.endDate&&it.endDate>it.date?it.endDate:it.date;
  if(d<it.date||d>last)return false;
  if(it.allDay||!it.start||!ev.time)return true;
  let s,e;
  if(d===it.date){s=toMin(it.start);e=last>it.date?1440:(toMin(it.end)??s+60);}
  else if(d===last){s=0;e=toMin(it.end)??1440;}
  else{s=0;e=1440;}
  if(e<=s)e=1440; // ends after midnight
  const es=toMin(ev.time);let ee=toMin(ev.endTime)??es+120;if(ee<=es)ee=1440;
  return es<e&&s<ee;
}
export const conflictsFor=(ev,items)=>(items||[]).filter(i=>overlap(ev,i));
export const whenTxt=i=>{
  const days=i.endDate&&i.endDate>i.date?`${dlabel(i.date)} – ${dlabel(i.endDate)}`:'';
  const time=i.allDay||!i.start?'all day':t12(i.start)+(i.end?' – '+t12(i.end):'');
  return days?`${days}${i.allDay||!i.start?'':', from '+time}`:time;
};
export const conflictLine=c=>`${c.who}: ${c.title} (${whenTxt(c)})`;
export const conflictChips=list=>list.map(c=>`<span class="tag" style="background:${c.color};color:#1F1A14;white-space:nowrap">⚠️ ${esc(c.who)} busy</span>`).join(' ');

// Live owner calendars. cb(items, people) runs on every change; items carry who + color.
export function watchCal(cb){
  let items=[],people={},loaded=false;
  const go=()=>cb(items.map(i=>({...i,who:(people[i.uid]||{}).name||i.who||'Owner',color:(people[i.uid]||{}).color||'#999'})),people,loaded);
  sub(onSnapshot(collection(db,'ownerCal'),s=>{items=s.docs.map(dd);go();},()=>{}));
  sub(onSnapshot(collection(db,'ownerCalPeople'),s=>{people={};s.docs.forEach(d=>{people[d.id]=d.data();});loaded=true;go();},()=>{}));
}
// First visit: give this owner the first color nobody else has.
async function ensureMe(people){
  if(people[S.uid]&&people[S.uid].name===S.me)return;
  const used=Object.entries(people).filter(([u])=>u!==S.uid).map(([,p])=>p.color);
  const color=(people[S.uid]&&people[S.uid].color)||PALETTE.find(c=>!used.includes(c))||PALETTE[0];
  await setDoc(doc(db,'ownerCalPeople',S.uid),{name:S.me||'Owner',color}).catch(()=>{});
}

// Links in an entry: its email first, then any https links in the notes, as buttons.
function calLinks(i){
  const urls=[...new Set([i.emailLink,...String(i.note||'').match(/https:\/\/[^\s<>"']+/g)||[]].filter(u=>u&&/^https:\/\//.test(u)))].slice(0,5);
  return urls.length?`<div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0">${urls.map(u=>{let h='';try{h=new URL(u).hostname.replace(/^www\./,'');}catch(e){}
    return `<a class="btn ${u===i.emailLink||h==='mail.google.com'?'':'ghost '}sm" href="${esc(u)}" target="_blank" rel="noopener">${h==='mail.google.com'?'✉️ Open the email':'🔗 '+esc(h)}</a>`;}).join('')}</div>`:'';
}

export function showOwnerCal(openId){
  let month=today().slice(0,7),items=[],people={},events=[],hide=new Set(),selDay=null,ensured=false;
  setView(topbar('Our Calendars')+`<div id="ocPage"><p class="mut small">Personal dates for the owners, separate from BBL events. You all see each other's calendars here, each person in their own color. The Events page warns you when a BBL event lands on one of these.</p>
  <div id="ocLegend" style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0"></div>
  <div id="ocConf"></div>
  <details class="add" id="ocAdd"><summary id="ocSum">+ Add to my calendar</summary><div>
    <input id="ocT" placeholder="What is it? (e.g. Dentist, Family trip)" maxlength="100">
    <div class="two"><div><label class="small mut">Date</label><input id="ocD" type="date"></div><div><label class="small mut">Until (trips, optional)</label><input id="ocE" type="date"></div></div>
    <label class="ib" style="gap:8px;margin:6px 0"><input type="checkbox" id="ocAll" style="width:auto" checked> All day</label>
    <div class="two" id="ocTimes" hidden><div><label class="small mut">From</label><input id="ocS" type="time"></div><div><label class="small mut">To</label><input id="ocTo" type="time"></div></div>
    <textarea id="ocN" rows="3" maxlength="1500" placeholder="Notes (optional)"></textarea>
    <p class="small" id="ocWarn"></p>
    <button class="btn" id="ocSave">Add</button> <button class="link" id="ocCancel" hidden>Cancel</button>
  </div></details><p class="small" id="ocMsg"></p>
  <div class="card" style="padding:12px;margin-top:10px"><div style="display:flex;justify-content:space-between;align-items:center"><button class="link" id="ocPrev" aria-label="Previous month" style="font-size:22px">‹</button><b id="ocMon"></b><button class="link" id="ocNext" aria-label="Next month" style="font-size:22px">›</button></div><div id="ocGrid"></div>
  <p class="mut small" style="margin:8px 0 0">Dots = personal dates · <span style="display:inline-block;width:10px;height:10px;border:2px solid var(--acc,#F4B931);border-radius:3px;vertical-align:-1px"></span> = BBL event · red = conflict. Tap a day to see it.</p></div>
  <div id="ocDay"></div>
  <h3 style="margin-top:16px">Coming up (next 60 days)</h3><div id="ocList"></div>
  <details class="card" id="ocSync" style="margin-top:14px"><summary><b>📲 Show this on my phone's calendar</b></summary>
    <p class="small mut" style="margin:8px 0">Adds a "BBL" calendar to Apple Calendar or Google Calendar with every BBL event (pop-ups, catering) and both owners' dates. It updates by itself when things change here (Apple about every hour; Google can take up to a day). Add your own dates here in the app, not in the phone calendar.</p>
    <div id="ocSyncBody"><p class="small mut">Loading…</p></div></details></div>`);
  let editId=null;
  const form=()=>({title:$('#ocT').value.trim(),date:$('#ocD').value,endDate:$('#ocE').value&&$('#ocE').value>$('#ocD').value?$('#ocE').value:'',allDay:$('#ocAll').checked,start:$('#ocAll').checked?'':$('#ocS').value,end:$('#ocAll').checked?'':$('#ocTo').value,note:$('#ocN').value.trim()});
  const bblHits=it=>events.filter(e=>overlap(e,it));
  const warn=()=>{const f=form();if(!f.date){$('#ocWarn').innerHTML='';return;}
    const h=bblHits(f);$('#ocWarn').innerHTML=h.length?`<span class="bad">⚠️ Conflicts with BBL: ${h.map(e=>`${esc(e.title)} (${dlabel(e.date)}${e.time?' '+t12(e.time):''})`).join(', ')}</span>`:'';};
  $('#ocAll').onchange=()=>{$('#ocTimes').hidden=$('#ocAll').checked;warn();};
  ['#ocD','#ocE','#ocS','#ocTo'].forEach(id=>$(id).addEventListener('change',warn));
  const reset=()=>{editId=null;['ocT','ocD','ocE','ocS','ocTo','ocN'].forEach(i=>$('#'+i).value='');$('#ocAll').checked=true;$('#ocTimes').hidden=true;$('#ocSave').textContent='Add';$('#ocSum').textContent='+ Add to my calendar';$('#ocCancel').hidden=true;$('#ocWarn').innerHTML='';};
  $('#ocCancel').onclick=()=>{reset();$('#ocAdd').open=false;};
  $('#ocSave').onclick=async()=>{
    const f=form();
    if(!f.title||!f.date){$('#ocMsg').innerHTML='<span class="bad">Add what it is and a date.</span>';return;}
    if(!f.allDay&&!f.start){$('#ocMsg').innerHTML='<span class="bad">Add a start time, or tick All day.</span>';return;}
    try{
      if(editId)await updateDoc(doc(db,'ownerCal',editId),{...f,uid:S.uid,who:S.me,updated:serverTimestamp()});
      else await addDoc(collection(db,'ownerCal'),{...f,uid:S.uid,who:S.me,at:serverTimestamp()});
      const h=bblHits(f);
      $('#ocMsg').innerHTML=`<span class="good">Saved.</span>${h.length?` <span class="bad">Heads up: it overlaps ${h.map(e=>esc(e.title)).join(', ')}.</span>`:''}`;
      reset();$('#ocAdd').open=false;
    }catch(e){$('#ocMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}
  };
  // Private calendar link for Apple / Google Calendar.
  const syncDraw=(r,msg='')=>{$('#ocSyncBody').innerHTML=`
      <a class="btn full" href="${esc(r.webcal)}" style="display:block;text-align:center;margin-bottom:6px">Add to Apple Calendar</a>
      <a class="btn full ghost" href="https://calendar.google.com/calendar/r?cid=${encodeURIComponent(r.webcal)}" target="_blank" rel="noopener" style="display:block;text-align:center;margin-bottom:6px">Add to Google Calendar</a>
      <div style="display:flex;gap:14px;margin-top:4px"><button class="link" id="ocCopy">Copy link</button><button class="link" id="ocReset" style="color:#e07a6a">Reset link</button></div>
      <p class="small mut" style="margin-top:6px">Keep this link private: anyone with it can see the calendar. Reset it if it gets shared, then add the new one.</p><p class="small">${msg}</p>`;
    $('#ocCopy').onclick=async()=>{try{await navigator.clipboard.writeText(r.https);syncDraw(r,'<span class="good">Copied.</span>');}catch(e){syncDraw(r,esc(r.https));}};
    $('#ocReset').onclick=async()=>{if(!confirm('Make a new link? The old one stops working, so remove the old BBL calendar from your phone and add the new one.'))return;
      try{syncDraw(await growthApi('calLink',{reset:true}),'<span class="good">New link made.</span>');}catch(e){syncDraw(r,`<span class="bad">${esc(e.message)}</span>`);}};
  };
  $('#ocSync').addEventListener('toggle',async()=>{if(!$('#ocSync').open||$('#ocSync').dataset.ok)return;
    try{const r=await growthApi('calLink',{});$('#ocSync').dataset.ok='1';syncDraw(r);}catch(e){$('#ocSyncBody').innerHTML=`<p class="small bad">${esc(e.message)}</p>`;}});
  $('#ocPrev').onclick=()=>{month=shift(month,-1);draw();};
  $('#ocNext').onclick=()=>{month=shift(month,1);draw();};
  const shift=(m,k)=>{const[y,mo]=m.split('-').map(Number);const d=new Date(y,mo-1+k,1);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');};

  const onDay=(d,list)=>list.filter(i=>!hide.has(i.uid)&&d>=i.date&&d<=(i.endDate&&i.endDate>i.date?i.endDate:i.date));
  const evOn=d=>events.filter(e=>e.date===d);
  const short=t=>{const x=String(t||'').replace(/https:\/\/\S+/g,'').replace(/\s+/g,' ').trim();return x.length>90?x.slice(0,88)+'…':x;};
  const row=i=>{const mine=i.uid===S.uid;const hit=bblHits(i);
    return `<div class="card" data-oc="${esc(i.id)}" style="box-shadow:inset 5px 0 0 ${i.color},var(--shadow);padding:10px 12px;margin:6px 0;cursor:pointer">
      <div class="small"><span class="tag" style="background:${i.color};color:#1F1A14">${esc(i.who)}</span> <span class="mut">${i.endDate&&i.endDate>i.date?'':dlabel(i.date)+' · '}${esc(whenTxt(i))}</span></div>
      <b style="display:block;margin-top:4px">${esc(i.title)}</b>${i.location?`<div class="mut small">📍 ${esc(i.location)}</div>`:''}${i.note&&short(i.note)?`<div class="mut small">${esc(short(i.note))}</div>`:''}
      ${hit.length?`<div class="small bad" style="margin-top:4px">⚠️ Conflicts with BBL: ${hit.map(e=>`${esc(e.title)} (${dlabel(e.date)}${e.time?' '+t12(e.time):''})`).join(', ')}</div>`:''}
      <div style="margin-top:6px;display:flex;gap:14px;align-items:center"><span class="small" style="color:var(--acc,#E0A04A)">${i.emailLink?'✉️ ':''}Tap for details ›</span>${mine?`<button class="link" data-ed="${i.id}">Edit</button><button class="link" data-rm="${i.id}" style="color:#e07a6a">Remove</button>`:''}</div></div>`;};
  // One entry, everything about it: when, where, whose, full notes and the email about it.
  const openItem=i=>{const mine=i.uid===S.uid;const hit=bblHits(i);
    const w=document.createElement('div');
    w.innerHTML=`<div style="max-width:460px;margin:auto;background:var(--bg,#12110f);border-radius:20px;padding:16px">
      <div class="small"><span class="tag" style="background:${i.color};color:#1F1A14">${esc(i.who)}</span></div>
      <h2 style="margin:8px 0 4px">${esc(i.title)}</h2>
      <div>${i.endDate&&i.endDate>i.date?'':esc(dlabel(i.date))+' · '}${esc(whenTxt(i))}</div>
      ${i.location?`<div class="mut" style="margin-top:4px">📍 ${esc(i.location)}</div>`:''}
      ${calLinks(i)}
      ${i.note?`<label class="small mut" style="display:block;margin-top:10px">Notes</label><div style="white-space:pre-wrap;word-break:break-word;margin-top:4px">${esc(i.note)}</div>`:''}
      ${hit.length?`<div class="small bad" style="margin-top:10px">⚠️ Conflicts with BBL: ${hit.map(e=>`${esc(e.title)} (${dlabel(e.date)}${e.time?' '+t12(e.time):''})`).join(', ')}</div>`:''}
      ${mine?`<div style="margin-top:16px;display:flex;gap:14px"><button class="btn ghost sm" data-ed="${i.id}">Edit</button><button class="link" data-rm="${i.id}" style="color:#e07a6a">Remove</button></div>`:''}</div>`;
    document.body.appendChild(w);overlay(w);
    w.addEventListener('click',x=>{const b=x.target.closest('[data-ed],[data-rm]');if(!b)return;w.remove();act(b);});
  };
  const evRow=e=>{const c=conflictsFor(e,items.filter(i=>!hide.has(i.uid)));
    return `<div class="card" style="border:2px solid ${c.length?'#e0604a':'var(--acc,#F4B931)'};padding:10px 12px;margin:6px 0"><div class="small"><span class="tag" style="background:transparent;border:1px solid var(--acc,#F4B931);color:var(--acc,#F4B931)">BBL</span> <span class="mut">${dlabel(e.date)}${e.time?' · '+t12(e.time):''}${e.endTime?' – '+t12(e.endTime):''}</span> ${conflictChips(c)}</div><b style="display:block;margin-top:4px">${esc(e.title)}</b>${c.length?`<div class="small bad">${c.map(x=>esc(conflictLine(x))).join('<br>')}</div>`:''}</div>`;};

  function draw(){
    // who's who
    const ppl=Object.entries(people).sort((a,b)=>(a[1].name||'').localeCompare(b[1].name||''));
    $('#ocLegend').innerHTML=ppl.map(([u,p])=>`<button class="tag" data-who="${esc(u)}" style="background:${hide.has(u)?'transparent':p.color};color:${hide.has(u)?'inherit':'#1F1A14'};border:2px solid ${p.color};font-size:13px;padding:4px 10px;cursor:pointer">${esc(p.name)}${u===S.uid?' (you)':''}</button>`).join('')+`<span class="mut small" style="align-self:center">Tap a name to hide or show them</span>`;
    // conflicts
    const t=today();
    const up=events.filter(e=>e.date>=t);
    const conf=up.map(e=>({e,c:conflictsFor(e,items)})).filter(x=>x.c.length);
    $('#ocConf').innerHTML=conf.length?`<div class="card" style="border:2px solid #e0604a;padding:10px 12px"><b class="bad">⚠️ ${conf.length} BBL event${conf.length>1?'s':''} conflict${conf.length>1?'':'s'} with someone's calendar</b>${conf.map(x=>`<div class="small" style="margin-top:6px"><b>${esc(x.e.title)}</b> · ${dlabel(x.e.date)}${x.e.time?' '+t12(x.e.time):''}<br>${x.c.map(c=>`<span style="color:${c.color}">●</span> ${esc(conflictLine(c))}`).join('<br>')}</div>`).join('')}</div>`:'';
    // month grid
    const[y,mo]=month.split('-').map(Number);
    $('#ocMon').textContent=new Date(y,mo-1,1).toLocaleDateString([], {month:'long',year:'numeric'});
    const first=new Date(y,mo-1,1).getDay(),n=new Date(y,mo,0).getDate();
    let cells=['S','M','T','W','T','F','S'].map(d=>`<div class="mut small" style="text-align:center">${d}</div>`).join('');
    for(let i=0;i<first;i++)cells+='<div></div>';
    for(let d=1;d<=n;d++){
      const ds=month+'-'+String(d).padStart(2,'0');
      const mine=onDay(ds,items),ev=evOn(ds);
      const bad=ev.some(e=>conflictsFor(e,mine).length);
      const dots=[...new Set(mine.map(i=>i.color))].map(c=>`<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${c};margin:0 1px"></span>`).join('');
      cells+=`<button data-day="${ds}" style="aspect-ratio:1;border-radius:9px;border:2px solid ${bad?'#e0604a':ev.length?'var(--acc,#F4B931)':'transparent'};background:${bad?'rgba(224,96,74,.18)':ds===selDay?'rgba(255,255,255,.12)':'rgba(255,255,255,.04)'};color:inherit;font:inherit;padding:2px;cursor:pointer;${ds===t?'font-weight:900;text-decoration:underline;':''}"><div>${d}</div><div style="line-height:7px;min-height:7px">${dots}</div></button>`;
    }
    $('#ocGrid').innerHTML=`<div style="display:grid;grid-template-columns:repeat(7,1fr);gap:3px;margin-top:8px">${cells}</div>`;
    // one day
    if(selDay){const a=onDay(selDay,items),b=evOn(selDay);
      $('#ocDay').innerHTML=`<h3 style="margin-top:14px">${dlabel(selDay)}</h3>${b.map(evRow).join('')}${a.map(row).join('')}${!a.length&&!b.length?'<p class="mut small">Nothing on this day.</p>':''}`;}
    else $('#ocDay').innerHTML='';
    // coming up
    const end=new Date(Date.now()+60*864e5).toLocaleDateString('en-CA');
    const list=[...items.filter(i=>!hide.has(i.uid)&&(i.endDate||i.date)>=t&&i.date<=end).map(i=>({k:(i.date<t?t:i.date)+(i.start||''),h:row(i)})),
      ...up.filter(e=>e.date<=end).map(e=>({k:e.date+(e.time||''),h:evRow(e)}))].sort((a,b)=>a.k.localeCompare(b.k));
    $('#ocList').innerHTML=list.length?list.map(x=>x.h).join(''):'<p class="mut small">Nothing coming up.</p>';
  }
  async function act(b){
    if(b.dataset.ed){const i=items.find(z=>z.id===b.dataset.ed);if(!i)return;editId=i.id;
      $('#ocT').value=i.title||'';$('#ocD').value=i.date||'';$('#ocE').value=i.endDate||'';$('#ocAll').checked=!!i.allDay||!i.start;$('#ocTimes').hidden=$('#ocAll').checked;$('#ocS').value=i.start||'';$('#ocTo').value=i.end||'';$('#ocN').value=i.note||'';
      $('#ocSave').textContent='Save changes';$('#ocSum').textContent='Edit: '+(i.title||'');$('#ocCancel').hidden=false;$('#ocAdd').open=true;warn();$('#ocAdd').scrollIntoView({behavior:'smooth'});return;}
    if(b.dataset.rm){if(!confirm('Remove this from your calendar?'))return;await deleteDoc(doc(db,'ownerCal',b.dataset.rm)).catch(e=>alert(e.message));}
  }
  $('#ocPage').addEventListener('click',async x=>{
    const w=x.target.closest('[data-who]');if(w){const u=w.dataset.who;hide.has(u)?hide.delete(u):hide.add(u);draw();return;}
    const d=x.target.closest('[data-day]');if(d){selDay=d.dataset.day===selDay?null:d.dataset.day;draw();if(selDay)$('#ocDay').scrollIntoView({behavior:'smooth',block:'nearest'});return;}
    const b=x.target.closest('[data-ed],[data-rm]');if(b){act(b);return;}
    const o=x.target.closest('[data-oc]');if(o){const i=items.find(z=>z.id===o.dataset.oc);if(i)openItem(i);}
  });
  watchCal((list,p,loaded)=>{items=list;people=p;if(loaded&&!ensured){ensured=true;ensureMe(p);}draw();
    // Opened from a phone alert or from Events: show that entry once it has loaded.
    if(openId&&loaded){const i=items.find(z=>z.id===openId);if(i){openId=null;if(i.date>=today()){selDay=i.date;month=i.date.slice(0,7);draw();}openItem(i);}}});
  sub(onSnapshot(collection(db,'events'),s=>{events=s.docs.map(dd).filter(e=>e.active!==false&&e.date);draw();},()=>{}));
}
