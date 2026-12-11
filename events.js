import {overlay,db,S,$,esc,sub,today,dd,dlabel,t12,setView,topbar,collection,doc,addDoc,updateDoc,onSnapshot,serverTimestamp} from './core.js';
import {icon} from './icons.js';
import {addressAuto} from './addr.js';
import {growthApi} from './core.js';
import {showPostMaker,autoSchedule,drawSoldOut,soldOutCaption,toJpeg} from './igpost.js';
import {watchCal,conflictsFor,conflictLine,conflictChips,whenTxt} from './ownercal.js';

// Same rule as the server (functions/online.js kitchenFor): pop-ups at Pasta Packs are Pasta Packs orders
// (Pasta Packs menu, sales and kitchen screen).
const atCounter=e=>e.kds==='counter'||(e.kds!=='popups'&&/pasta\s*packs|4334\s+s\.?\s+manhattan/i.test(`${e.location||''} ${e.title||''}`));
// Catering items typed one per line ("2 x The BBL Dozen", "1 x Biscuit tray (Half)") <-> event lineItems.
// Prep counts catering from lineItems, so a hand-added catering event is counted like a website order.
const itemsToText=li=>(li||[]).map(l=>`${l.qty} x ${l.name}${l.size?` (${l.size})`:''}`).join('\n');
function textToItems(t){
  return String(t||'').split('\n').map(x=>x.trim()).filter(Boolean).map(x=>{const m=x.match(/^(\d+(?:\.\d+)?)\s*[x×]?\s+(.+?)(?:\s*\(([^)]+)\))?$/i);return m?{name:m[2].trim(),size:(m[3]||'').trim(),qty:Number(m[1])}:{name:x,size:'',qty:1};}).slice(0,40);
}
// Tappable links for an event: its email thread, plus any web links typed in its notes.
const evLinks=ev=>{const l=[...new Set([ev.emailLink,...(String(ev.notes||'').match(/https:\/\/[^\s<>"')]+/g)||[])].filter(u=>/^https:\/\//.test(u||'')))].slice(0,5);
  return l.length?`<div style="display:flex;flex-direction:column;gap:6px;margin:2px 0 10px">${l.map(u=>`<a class="btn ghost sm" href="${esc(u)}" target="_blank" rel="noopener" style="text-align:center">${/^https:\/\/mail\.google\.com\//.test(u)?'✉️ Open the email':'🔗 '+esc(u.replace(/^https:\/\/(www\.)?/,'').slice(0,40))}</a>`).join('')}</div>`:'';};
export function showEvents(){
  setView(topbar('Events')+`<p class="small"><button class="link" data-go="poptemplate">Pop-up load out template</button></p>${S.role==='owner'||S.role==='manager'?`<details class="add" id="slotBox"><summary>Pop-up pre-order limit</summary><div><p class="mut small">Most pre-orders allowed per 15-minute pickup time at pop-ups. When a time fills up, it disappears from online ordering. 0 = no limit.</p><div class="two"><input id="slotN" type="number" min="0" max="200" inputmode="numeric" placeholder="e.g. 8"><button class="btn" id="slotSave">Save</button></div><p id="slotMsg" class="small"></p></div></details>`:''}<details class="add"><summary>+ Add an event</summary><div>
  <input id="et" placeholder="Event name" maxlength="120">
  <div class="two"><input id="ed" type="date"><input id="etm" type="time" aria-label="Start time"></div>
  <div class="two"><span class="mut small" style="align-self:center">Ends at (optional)</span><input id="ete" type="time" aria-label="End time"></div>
  <input id="el" placeholder="Location" maxlength="150">
  <textarea id="en" rows="2" placeholder="Notes (optional, never shown on the website)" maxlength="500"></textarea>
  <label class="ib" style="gap:8px;margin:6px 0"><input type="checkbox" id="ecat" style="width:auto"> Catering order (counts in prep)</label>
  <textarea id="ecitems" rows="3" placeholder="Catering items, one per line (e.g. 2 x The BBL Dozen)" maxlength="1500" hidden></textarea>
  <label class="ib" style="gap:8px;margin:6px 0"><input type="checkbox" id="epu" style="width:auto"> Show on website pop-up calendar</label>
  <label class="ib" style="gap:8px;margin:6px 0"><input type="checkbox" id="epre" style="width:auto" checked> Customers can pre-order online</label>
  <div class="two"><span class="mut small" style="align-self:center">Repeat</span><select id="erep" style="margin:0"><option value="">Doesn't repeat</option><option value="w1">Every week</option><option value="w2">Every 2 weeks</option><option value="mw">Every month (same weekday)</option><option value="md">Every month (same date)</option></select></div>
  <div class="two" id="erepEnd" hidden><span class="mut small" style="align-self:center">Repeat until</span><input id="eunt" type="date" aria-label="Repeat until"></div>
  <p class="mut small" id="erepMsg" style="margin:4px 0"></p><p class="small" id="eConf" style="margin:4px 0"></p>
  <button class="btn" id="ea">Add event</button></div></details>${S.role==='owner'||S.role==='manager'?`<details class="add" id="pmBox"><summary>Pop-up special items</summary><div><p class="mut small">Items you check here only show at pop-ups where you turn them on (on each pop-up below). Everything else is on every pop-up's menu. Items must be available at the Pop Ups location in Square to show up here.</p><div id="pmList"><p class="mut small">Loading the pop-up menu…</p></div><button class="btn" id="pmSave">Save</button><p class="small" id="pmMsg"></p></div></details>`:''}<div id="evConf"></div><div id="evOwnToggle"></div><div id="ev"></div><details class="add" style="margin-top:14px"><summary>Past events (last 60 days)</summary><div id="past"></div></details>`);
  if($('#slotSave')){
    growthApi('slotsGet').then(r=>{$('#slotN').value=r.perSlot||0;$('#slotMsg').textContent=r.perSlot?`Limit: ${r.perSlot} per pickup time.`:'No limit right now.';}).catch(()=>{});
    $('#slotSave').onclick=async()=>{try{const r=await growthApi('slotsSet',{perSlot:$('#slotN').value});$('#slotMsg').innerHTML=`<span class="good">Saved. ${r.perSlot?`Limit: ${r.perSlot} per pickup time.`:'No limit.'}</span>`;}catch(e){$('#slotMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}};
  }
  addressAuto($('#el'));
  let evList=[],LIMITED=[],prefillExtras=[],prefillKds='',lastSnap=null,CAL=[];
  // Owners: check BBL events against the owners' personal calendars (Our Calendars).
  const own=S.role==='owner';
  if(own)watchCal(list=>{CAL=list;if(lastSnap)lastSnap();});
  const confOf=e=>own?conflictsFor(e,CAL):[];
  const confText=list=>list.map(c=>'• '+conflictLine(c)).join('\n');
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
    const nConf=rows.filter(e=>confOf(e).length).length;
    $('#evConf').innerHTML=nConf?`<button class="card" data-go="ownercal" style="display:block;width:100%;text-align:left;border:2px solid #e0604a;color:inherit;font:inherit;cursor:pointer;margin-bottom:10px"><b class="bad">⚠️ ${nConf} event${nConf>1?'s':''} conflict${nConf>1?'':'s'} with an owner's calendar</b><div class="small mut">Marked below. Tap to open Our Calendars ›</div></button>`:'';
    // Owners also see both owners' personal dates (Our Calendars) mixed in, in each person's color.
    let showOwn=true;try{showOwn=localStorage.getItem('bblEvOwn')!=='0';}catch(x){}
    const end=new Date(Date.now()+60*864e5).toLocaleDateString('en-CA');
    const pers=own&&showOwn?CAL.filter(i=>(i.endDate||i.date)>=t&&i.date<=end):[];
    const persRow=i=>`<button class="card" data-go="ownercal" data-arg="${esc(i.id)}" style="display:block;width:100%;text-align:left;cursor:pointer;color:inherit;font:inherit;box-shadow:inset 5px 0 0 ${i.color},var(--shadow);padding:10px 12px">
      <div class="small"><span class="tag" style="background:${i.color};color:#1F1A14">${esc(i.who)}</span> <span class="mut">${i.endDate&&i.endDate>i.date?'':dlabel(i.date)+' · '}${esc(whenTxt(i))}</span></div>
      <b style="display:block;margin-top:4px">${esc(i.title)}</b></button>`;
    const mixed=[...rows.map(e=>({k:e.date+(e.time||''),e})),...pers.map(i=>({k:(i.date<t?t:i.date)+(i.start||''),i}))].sort((a,b)=>a.k.localeCompare(b.k));
    $('#evOwnToggle')&&($('#evOwnToggle').innerHTML=own?`<label class="ib small" style="gap:8px;display:flex;margin:0 0 8px"><input type="checkbox" id="evOwnChk" ${showOwn?'checked':''} style="width:auto;margin:0"> Show owners' personal dates</label>`:'');
    $('#ev').innerHTML=mixed.length?mixed.map(({e,i})=>i?persRow(i):`<button class="card ev-card" data-open="${e.id}" style="display:block;width:100%;text-align:left;cursor:pointer;color:inherit;font:inherit">
    <div><span class="mut small">${dlabel(e.date)}${e.time?' · '+t12(e.time):''}${e.endTime?' – '+t12(e.endTime):''}</span> ${e.date===t?'<span class="tag today">TODAY</span>':''} ${e.seriesId?'<span class="tag">🔁</span>':''} ${e.popup&&atCounter(e)?'<span class="tag">🍳 PASTA PACKS</span>':''} ${e.popup?`<span class="tag">${e.preorder===false?'WEBSITE · WALK-UP':'WEBSITE · PRE-ORDER'}</span>`:''}</div>
    <h3 style="margin:4px 0">${esc(e.title)}</h3>
    ${(c=>c.length?`<div class="small" style="margin:2px 0 4px">${conflictChips(c)}<div class="bad">${c.map(x=>esc(conflictLine(x))).join('<br>')}</div></div>`:'')(confOf(e))}
    ${e.location?`<div class="ib mut">${icon('pin',16)} ${esc(e.location)}</div>`:''}
    <div class="small" style="margin-top:6px;color:var(--acc,#E0A04A)">Tap to see and edit ›</div></button>`).join(''):'<p class="mut center">No upcoming events. Add one above.</p>';
    const cut=new Date(Date.now()-60*864e5).toLocaleDateString('en-CA');
    const past=s.docs.map(dd).filter(e=>e.active!==false&&e.date&&e.date<t&&e.date>=cut).sort((a,b)=>b.date.localeCompare(a.date));
    $('#past').innerHTML=past.length?past.map(e=>`<button class="card" data-open="${e.id}" style="display:block;width:100%;text-align:left;cursor:pointer;color:inherit;font:inherit"><span class="mut small">${dlabel(e.date)}</span><h3 style="margin:4px 0">${esc(e.title)}</h3><span class="small" style="color:var(--acc,#E0A04A)">Tap to open ›</span></button>`).join(''):'<p class="mut small">No past events.</p>';
  }
  const opener=e=>{const o=e.target.closest('[data-open]');if(!o)return;const ev=evList.find(x=>x.id===o.dataset.open);if(ev)openEvent(ev);};
  $('#ev').onclick=opener;$('#past').onclick=opener;
  $('#evOwnToggle').addEventListener('change',x=>{if(x.target.id!=='evOwnChk')return;try{localStorage.setItem('bblEvOwn',x.target.checked?'1':'0');}catch(e){}if(lastSnap)lastSnap();});
  // ---------- one event: everything about it, editable ----------
  const mgr=S.role==='owner'||S.role==='manager';
  function openEvent(ev){
    const w=document.createElement('div');
    w.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:60;overflow:auto;padding:max(16px,env(safe-area-inset-top)) 16px 16px';
    const series=ev.seriesId?evList.filter(x=>x.seriesId===ev.seriesId&&x.active!==false&&x.id!==ev.id&&x.date>ev.date):[];
    const kdsVal=ev.kds==='counter'?'counter':ev.kds==='popups'?'popups':'';
    w.innerHTML=`<div style="max-width:460px;margin:auto;background:var(--bg,#12110f);border-radius:20px;padding:16px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2 style="margin:0">Event</h2><button data-x aria-label="Close" style="background:none;border:0;color:#B9AE9C;font-size:28px;line-height:1;width:44px;height:44px;margin:-8px -8px -8px 0;cursor:pointer">×</button></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0"><button class="btn sm" data-go="${ev.popup?'popload':'load'}" data-arg="${ev.id}" data-title="${esc(ev.title)}">Load Out Sheet</button>${!ev.catering?'<button class="btn ghost sm" data-igp>📸 Instagram post</button>':''}</div>
      ${(c=>c.length?`<div class="card" style="border:2px solid #e0604a;padding:8px 10px;margin:8px 0"><b class="bad small">⚠️ Conflicts with an owner's calendar</b><div class="small">${c.map(x=>esc(conflictLine(x))).join('<br>')}</div></div>`:'')(confOf(ev))}
      <label class="small mut">Event name</label><input id="xt" maxlength="120" value="${esc(ev.title||'')}">
      <div class="two"><div><label class="small mut">Date</label><input id="xd" type="date" value="${esc(ev.date||'')}"></div><div><label class="small mut">Starts</label><input id="xtm" type="time" value="${esc(ev.time||'')}"></div></div>
      <div class="two"><div><label class="small mut">Ends</label><input id="xte" type="time" value="${esc(ev.endTime||'')}"></div><div></div></div>
      <label class="small mut">Location</label><input id="xl" maxlength="150" value="${esc(ev.location||'')}">
      <label class="small mut">Notes (never shown on the website)</label><textarea id="xn" rows="3" maxlength="500">${esc(ev.notes||'')}</textarea>${evLinks(ev)}
      <label class="ib" style="gap:8px;margin:8px 0"><input type="checkbox" id="xcat" style="width:auto" ${ev.catering?'checked':''}> Catering order (counts in prep)</label>
      <textarea id="xcitems" rows="3" placeholder="Catering items, one per line (e.g. 2 x The BBL Dozen)" maxlength="1500" ${ev.catering?'':'hidden'}>${esc(itemsToText(ev.lineItems))}</textarea>
      <label class="ib" style="gap:8px;margin:8px 0"><input type="checkbox" id="xpu" style="width:auto" ${ev.popup?'checked':''}> Show on website pop-up calendar</label>
      <label class="ib" style="gap:8px;margin:8px 0"><input type="checkbox" id="xpre" style="width:auto" ${ev.preorder!==false?'checked':''}> Customers can pre-order online</label>
      ${mgr?`<label class="small mut">Orders for this pop-up</label><select id="xk"><option value="" ${kdsVal===''?'selected':''}>Automatic (Pasta Packs if it's at Pasta Packs)</option><option value="counter" ${kdsVal==='counter'?'selected':''}>Pasta Packs order (Pasta Packs menu, sales, KDS)</option><option value="popups" ${kdsVal==='popups'?'selected':''}>Regular pop-up</option></select>`:''}
      ${LIMITED.length?`<div class="small" style="margin-top:8px">Special items here: ${LIMITED.map(it=>`<label class="ib" style="gap:6px;margin:4px 8px 4px 0;display:inline-flex"><input type="checkbox" data-xi="${esc(it.id)}" style="width:auto;margin:0" ${(ev.extraItems||[]).includes(it.id)?'checked':''}> ${esc(it.name)}</label>`).join('')}</div>`:''}
      ${series.length?`<label class="small mut" style="display:block;margin-top:10px">This repeats. Save changes to:</label><select id="xscope"><option value="one">Just this date</option><option value="later">This date and the ${series.length} later date${series.length>1?'s':''}</option></select>`:''}
      <button class="btn" id="xsave" style="width:100%;margin-top:12px">Save changes</button><p class="small" id="xmsg"></p>
      <div style="display:flex;flex-direction:column;gap:10px;margin-top:12px"><button class="btn ghost" data-rpt style="width:100%">🔁 Repeat this event…</button>${mgr&&ev.popup&&ev.date>=today()?(ev.soldOut?`<button class="btn ghost" data-soldout="off" style="width:100%">Undo sold out (online ordering back on)</button>`:`<button class="btn" data-soldout="on" style="width:100%;background:#ef8a6f;color:#1F1A14">🚫 We're sold out</button><div class="small mut" style="margin-top:-4px">Turns off online ordering for this pop-up and posts a sold-out flyer to Instagram right away.</div>`):''}
        ${mgr&&ev.popup?`<button class="btn" data-alert style="width:100%">📣 Send pop-up alert now</button><div class="small mut" style="margin-top:-4px">${ev.lastAlertAt?'Last alert sent '+new Date(ev.lastAlertAt).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):ev.announced?'The new pop-up alert already went out.':'No alert has gone out for this pop-up yet.'}</div><button class="btn ghost" data-near style="width:100%">🧪 Test pop-up alerts</button>`:''}<button class="btn ghost" data-rme style="width:100%;color:#e07a6a;border-color:#e07a6a">Remove this event</button></div>
    </div>`;
    document.body.appendChild(w);overlay(w);
    addressAuto(w.querySelector('#xl'));
    const $w=q=>w.querySelector(q),close=()=>w.remove();
    w.addEventListener('click',x=>{
      if(x.target===w||x.target.closest('[data-x]'))return close();
      if(x.target.closest('[data-go]'))return close(); // the app's router opens the Load Out Sheet
      if(x.target.closest('[data-igp]')){close();showPostMaker(ev);return;}
      if(x.target.closest('[data-rpt]')){close();repeatFrom(ev);return;}
      if(x.target.closest('[data-soldout]')){
        const b=x.target.closest('[data-soldout]'),on=b.dataset.soldout==='on';
        if(!confirm(on?'Mark this pop-up sold out?\n\nOnline ordering for it turns off now, and a sold-out flyer posts to Instagram right away.':'Turn online ordering back on for this pop-up? (The Instagram post stays up. Delete it in Instagram if you want.)'))return;
        b.disabled=true;b.textContent=on?'Turning off ordering…':'Turning ordering back on…';
        growthApi('popSoldOut',{id:ev.id,on}).then(async r=>{
          if(!on){b.textContent='✓ Online ordering is back on';return;}
          b.textContent='Posting to Instagram…';
          try{const c=await drawSoldOut(ev,r.next);await growthApi('igSave',{id:'soldout_'+ev.id+'_'+Date.now(),now:true,eventId:ev.id,caption:soldOutCaption(ev,r.next),image:toJpeg(c)});b.textContent='✓ Sold out: ordering off, posted to Instagram';}
          catch(err){b.textContent='✓ Ordering off';alert('Online ordering is off, but the Instagram post didn\'t go out: '+err.message);}
        }).catch(err=>{b.disabled=false;b.textContent=on?"🚫 We're sold out":'Undo sold out (online ordering back on)';alert(err.message);});
        return;
      }
      if(x.target.closest('[data-alert]')){
        const b=x.target.closest('[data-alert]');
        if(!confirm('Send this pop-up alert to customers on pop-up alerts (email and the BBL app), only those near this pop-up?'))return;
        b.disabled=true;b.textContent='Sending…';
        growthApi('popAlert',{id:ev.id}).then(r=>{b.textContent='✓ Sent';alert(r.message);}).catch(err=>{b.disabled=false;b.textContent='📣 Send pop-up alert now';alert(err.message);});
        return;
      }
      if(x.target.closest('[data-near]')){
        let saved={};try{saved=JSON.parse(localStorage.getItem('bbl-neartest')||'{}');}catch(_){}
        const zip=prompt('Test as a customer with this ZIP:',saved.zip||'33611');if(!zip)return;
        const miles=prompt('Their distance choice: 5, 10, 20 (or 0 for all pop-ups):',saved.miles||'10');if(miles===null)return;
        const phone=prompt('Optional: your phone number, to get a test phone alert in the customer app (leave empty to skip):',saved.phone||'');
        try{localStorage.setItem('bbl-neartest',JSON.stringify({zip,miles,phone:phone||''}));}catch(_){}
        growthApi('nearTest',{id:ev.id,zip,miles,phone:phone||''}).then(r=>alert(r.message)).catch(err=>alert(err.message));
        return;
      }
      if(x.target.closest('[data-rme]')){
        if(!confirm('Remove this date?'))return;
        updateDoc(doc(db,'events',ev.id),{active:false});
        if(series.length&&confirm(`This pop-up repeats. Also remove the ${series.length} later date${series.length>1?'s':''} (through ${dlabel(series[series.length-1].date)})?`))series.forEach(y=>updateDoc(doc(db,'events',y.id),{active:false}));
        close();
      }
    });
    $w('#xcat').onchange=e=>{$w('#xcitems').hidden=!e.target.checked;};
    $w('#xsave').onclick=async()=>{
      const title=$w('#xt').value.trim(),date=$w('#xd').value;
      if(!title||!date){alert('Please enter an event name and date.');return;}
      const popup=$w('#xpu').checked,preorder=$w('#xpre').checked;
      if(popup&&preorder&&!$w('#xtm').value){alert('Add a start time so customers can pre-order pickup times for this pop-up.');return;}
      const shared={title,time:$w('#xtm').value,endTime:$w('#xte').value,location:$w('#xl').value.trim(),notes:$w('#xn').value.trim(),popup,preorder};
      const cat=$w('#xcat').checked;shared.catering=cat;shared.lineItems=cat?textToItems($w('#xcitems').value):(ev.lineItems||[]);
      if($w('#xk'))shared.kds=$w('#xk').value;
      if(LIMITED.length){const on=[...w.querySelectorAll('[data-xi]:checked')].map(c=>c.dataset.xi);shared.extraItems=[...new Set([...(ev.extraItems||[]).filter(id=>!LIMITED.some(l=>l.id===id)),...on])];}
      const wasOn=!!ev.popup;
      const cNow=confOf({date,time:shared.time,endTime:shared.endTime}),cWas=confOf(ev);
      if(cNow.length&&cNow.some(c=>!cWas.some(w=>w.id===c.id))&&!confirm(`Heads up, this conflicts with:\n${confText(cNow)}\n\nSave anyway?`))return;
      try{
        await updateDoc(doc(db,'events',ev.id),{...shared,date,...(popup&&!wasOn?{needsAnnounce:true}:{})});
        if($w('#xscope')&&$w('#xscope').value==='later')await Promise.all(series.map(y=>updateDoc(doc(db,'events',y.id),shared)));
        $w('#xmsg').innerHTML='<span class="good">Saved.</span>';setTimeout(close,600);
      }catch(err){$w('#xmsg').innerHTML=`<span class="bad">${esc(err.message)}</span>`;}
    };
  }
  const showRep=()=>{const rule=$('#erep').value;$('#erepEnd').hidden=!rule;
    if(rule&&!$('#eunt').value&&$('#ed').value){const[y,m,d]=$('#ed').value.split('-').map(Number);$('#eunt').value=new Date(Date.UTC(y,m-1,d)+(rule[0]==='m'?182:56)*864e5).toISOString().slice(0,10);}
    const n=rule&&$('#ed').value?repeatDates($('#ed').value,rule,$('#eunt').value).length:0;
    $('#erepMsg').textContent=rule?(n>1?`Adds ${n} dates. Each one works like its own event (load out sheet, pre-orders, Instagram).`:'Pick a first date and a "repeat until" date.'):'';};
  ['#erep','#eunt','#ed'].forEach(id=>$(id).addEventListener('change',showRep));
  const liveConf=()=>{if(!own||!$('#ed').value){$('#eConf').innerHTML='';return;}
    const rule=$('#erep').value,dates=rule?repeatDates($('#ed').value,rule,$('#eunt').value):[$('#ed').value];
    const hits=dates.map(d=>({d,c:confOf({date:d,time:$('#etm').value,endTime:$('#ete').value})})).filter(x=>x.c.length);
    $('#eConf').innerHTML=hits.length?`<span class="bad">⚠️ Conflicts with an owner's calendar:<br>${hits.slice(0,6).map(x=>`${dlabel(x.d)}: ${x.c.map(c=>esc(conflictLine(c))).join('; ')}`).join('<br>')}</span>`:'';};
  ['#ed','#etm','#ete','#erep','#eunt'].forEach(id=>$(id).addEventListener('change',liveConf));
  // Fill the form from an existing event so it can be repeated (starts the week after it).
  const repeatFrom=ev=>{
    const box=$('#et').closest('details');box.open=true;
    $('#et').value=ev.title||'';$('#etm').value=ev.time||'';$('#ete').value=ev.endTime||'';$('#el').value=ev.location||'';$('#en').value=ev.notes||'';
    $('#epu').checked=!!ev.popup;$('#epre').checked=ev.preorder!==false;
    const[y,m,d]=ev.date.split('-').map(Number);$('#ed').value=new Date(Date.UTC(y,m-1,d)+7*864e5).toISOString().slice(0,10);
    prefillExtras=ev.extraItems||[];prefillKds=ev.kds||'';$('#erep').value='w1';$('#eunt').value='';showRep();box.scrollIntoView({behavior:'smooth'});
  };
  $('#ecat').onchange=e=>{$('#ecitems').hidden=!e.target.checked;};
  $('#ea').onclick=()=>{
    const title=$('#et').value.trim(),date=$('#ed').value;
    if(!title||!date){alert('Please enter an event name and date.');return;}
    if($('#epu').checked&&$('#epre').checked&&!$('#etm').value){alert('Add a start time so customers can pre-order pickup times for this pop-up.');return;}
    const rule=$('#erep').value,dates=rule?repeatDates(date,rule,$('#eunt').value):[date];
    if(rule&&dates.length<2){alert('Pick a "Repeat until" date after the first date.');return;}
    if(own){const hits=dates.map(d=>({d,c:confOf({date:d,time:$('#etm').value,endTime:$('#ete').value})})).filter(x=>x.c.length);
      if(hits.length&&!confirm(`Heads up, ${hits.length>1?hits.length+' of these dates conflict':'this conflicts'} with an owner's calendar:\n${hits.slice(0,6).map(x=>dlabel(x.d)+':\n'+confText(x.c)).join('\n')}${hits.length>6?'\n…':''}\n\nAdd anyway?`))return;}
    if(rule&&!confirm(`Add ${dates.length} dates, ${dlabel(dates[0])} through ${dlabel(dates[dates.length-1])}?`))return;
    const seriesId=rule?Date.now().toString(36)+Math.random().toString(36).slice(2,6):null;
    const base={...(prefillKds?{kds:prefillKds}:{}),extraItems:prefillExtras,title,time:$('#etm').value,endTime:$('#ete').value,location:$('#el').value.trim(),notes:$('#en').value.trim(),popup:$('#epu').checked,preorder:$('#epre').checked,by:S.me,active:true};
    if($('#ecat').checked){base.catering=true;base.lineItems=textToItems($('#ecitems').value);if(!base.lineItems.length&&!confirm('No catering items typed, so prep won\'t count anything for it. Add anyway?'))return;}
    // Only the first date of a series sends the "new pop-up" email, so customers don't get one per date.
    dates.forEach((d,i)=>addDoc(collection(db,'events'),{...base,date:d,needsAnnounce:base.popup&&i===0,...(seriesId?{seriesId,repeat:rule}:{}),at:serverTimestamp()}));
    prefillExtras=[];prefillKds='';['et','ed','etm','ete','el','en','eunt','ecitems'].forEach(i=>$('#'+i).value='');$('#ecat').checked=false;$('#ecitems').hidden=true;$('#epu').checked=false;$('#epre').checked=true;$('#erep').value='';$('#erepEnd').hidden=true;$('#erepMsg').textContent='';$('#eConf').innerHTML='';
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
