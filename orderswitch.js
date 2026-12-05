// Team app: one switch to turn website ordering on or off (managers). Also per location.
import {$,esc,growthApi,db,doc,getDoc,setDoc,serverTimestamp,today,dlabel,S} from './core.js';

export function mountOrderSwitch(el){
  if(!el)return;
  let st=null;
  const draw=(msg='')=>{
    if(!st){el.innerHTML='';return;}
    const on=st.on;
    el.innerHTML=`<div class="card" style="margin-bottom:12px;box-shadow:inset 4px 0 0 ${on?'#7fc48a':'#ef8a6f'},var(--shadow)">
      <div style="display:flex;align-items:center;gap:12px">
        <div style="flex:1"><b>Online ordering</b><div class="small ${on?'good':'bad'}">${on?'ON: the website is taking orders':'OFF: no counter orders on the website. Scheduled pop-ups still take orders (uncheck Pop Ups below to stop those too).'}</div></div>
        <button class="btn" id="osToggle" style="min-width:96px;${on?'':'background:#7fc48a;color:#1F1A14'}">${on?'Turn off':'Turn on'}</button>
      </div>
      <details style="margin-top:8px"><summary class="small mut">Locations and message</summary>
        ${st.locations.map(l=>`<label style="display:flex;gap:10px;align-items:center;margin:10px 0"><input type="checkbox" data-loc="${esc(l.id)}" ${l.on?'checked':''} style="width:auto;margin:0"> ${esc(l.name)}</label>`).join('')}
        <label class="small">Message customers see when ordering is off</label>
        <input id="osMsg" maxlength="160" value="${esc(st.message)}" placeholder="Online ordering is paused right now. Come see us in person!">
        <button class="btn full" id="osMsgSave" style="margin-top:8px">Save message</button>
      </details>
      <div class="small" id="osOut">${msg}</div></div>`;
  };
  const save=async(body,okMsg)=>{
    try{st=await growthApi('orderingSet',body);draw(`<span class="good">${okMsg}</span>`);}
    catch(e){draw(`<span class="bad">${esc(e.message)}</span>`);}
  };
  el.onclick=e=>{
    if(e.target.id==='osToggle'){
      if(st.on&&!confirm('Turn OFF online ordering? Customers won\'t be able to order counter pickup on the website until you turn it back on. Scheduled pop-ups still take orders.'))return;
      e.target.disabled=true;save({on:!st.on},st.on?'Online ordering is off.':'Online ordering is on.');
    }
    if(e.target.id==='osMsgSave'){save({message:$('#osMsg').value},'Message saved.');}
  };
  el.onchange=e=>{const id=e.target.dataset&&e.target.dataset.loc;if(id)save({locationId:id,locationOn:e.target.checked},'Saved.');};
  growthApi('orderingGet').then(r=>{st=r;draw();const cd=mountClosedDays(el);const tm=mountTerminal(cd,r.locations||[]);if(S.role==='owner')mountComp(tm);}).catch(()=>{el.innerHTML='';});
}

// Counter closed days: online ordering skips them, the Pasta Packs dates drop off the pop-up calendar,
// and the website shows a notice. Past days clear themselves.
function mountClosedDays(host){
  const box=document.createElement('div');box.className='card';box.style.marginBottom='12px';
  host.after(box);
  let dates=[],note='';
  const ref=doc(db,'site','closed');
  const draw=(msg='')=>{
    const up=dates.filter(d=>d>=today()).sort();
    box.innerHTML=`<b>Counter closed days</b>
      <div class="small mut" style="margin:2px 0 10px">Online ordering skips these days, Pasta Packs drops off the pop-up calendar, and the website shows a notice. Turns back on by itself after.</div>
      ${up.length?up.map(d=>`<span style="display:inline-flex;align-items:center;gap:6px;background:#ef8a6f22;border:1px solid #ef8a6f;border-radius:999px;padding:6px 12px;margin:0 6px 6px 0">${esc(dlabel(d))}<button data-rm="${d}" aria-label="Remove" style="background:none;border:0;color:inherit;font-size:18px;line-height:1;cursor:pointer">×</button></span>`).join(''):'<div class="small good" style="margin-bottom:8px">No closed days coming up.</div>'}
      <div style="display:flex;gap:8px;margin-top:6px"><input type="date" id="cdDate" min="${today()}" style="flex:1"><button class="btn" id="cdAdd">Close this day</button></div>
      <input id="cdNote" maxlength="120" placeholder="Optional note, e.g. Back next weekend!" value="${esc(note)}" style="margin-top:8px">
      <div class="small" id="cdMsg">${msg}</div>`;
  };
  const save=async(ok)=>{
    dates=[...new Set(dates)].filter(d=>d>=today()).sort();
    note=($('#cdNote')||{}).value?.trim()||note;
    try{await setDoc(ref,{dates,note,at:serverTimestamp(),by:S.me||''});draw(`<span class="good">${ok}</span>`);}
    catch(e){draw(`<span class="bad">${esc(e.message)}</span>`);}
  };
  box.onclick=e=>{
    if(e.target.id==='cdAdd'){const v=$('#cdDate').value;if(!v)return;dates.push(v);save('Closed '+dlabel(v)+'.');}
    const rm=e.target.dataset&&e.target.dataset.rm;if(rm){dates=dates.filter(d=>d!==rm);save('Reopened '+dlabel(rm)+'.');}
  };
  box.onchange=e=>{if(e.target.id==='cdNote'){note=e.target.value.trim();save('Note saved.');}};
  getDoc(ref).then(d=>{if(d.exists()){dates=d.data().dates||[];note=d.data().note||'';}draw();}).catch(()=>draw());
  return box;
}

// Square Terminal for the kiosk: pair it with a code, then the kiosk sends totals to it.
// If the Terminal is off or left at home, the kiosk falls back to phone pay or card on screen.
function mountTerminal(after,locs){
  const box=document.createElement('div');box.className='card';box.style.marginBottom='12px';
  after.after(box);
  let byLoc={},timer=0;
  const draw=(msg='')=>{
    box.innerHTML=`<b>Square Terminal (kiosk card reader)</b>
      <div class="small mut" style="margin:2px 0 10px">Kiosk customers tap their card or phone on the Terminal. If it's off, dead or not there, the kiosk takes payment on the screen or by QR code instead.</div>
      ${locs.map(l=>{const t=byLoc[l.id]||{};return `<div style="border-top:1px solid var(--line,#3A3128);padding:10px 0">
        <div style="display:flex;align-items:center;gap:10px"><div style="flex:1"><b>${esc(l.name)}</b><div class="small ${t.paired?'good':'mut'}">${t.paired?'Paired ✓':t.code?'Waiting for the code…':'Not paired'}</div></div>
        ${t.paired?`<button class="btn" data-unpair="${esc(l.id)}">Unpair</button>`:`<button class="btn" data-pair="${esc(l.id)}">${t.code?'New code':'Pair'}</button>`}</div>
        ${!t.paired&&t.code?`<div style="margin-top:8px;font-size:34px;font-weight:800;letter-spacing:.12em;text-align:center">${esc(t.code)}</div>
        <div class="small mut" style="text-align:center">On the Terminal: Sign in → <b>Use a device code</b> → enter this code.</div>`:''}
      </div>`;}).join('')}
      <div class="small" id="tmMsg">${msg}</div>`;
  };
  const load=()=>growthApi('terminalGet').then(r=>{byLoc=r.byLoc||{};draw();watch();}).catch(()=>draw());
  const watch=()=>{
    clearTimeout(timer);
    const waiting=locs.filter(l=>byLoc[l.id]&&byLoc[l.id].code&&!byLoc[l.id].paired);
    if(!waiting.length||!box.isConnected)return;
    timer=setTimeout(async()=>{
      for(const l of waiting){try{const r=await growthApi('terminalCheck',{locationId:l.id});if(r.paired){byLoc[l.id]={paired:true};draw(`<span class="good">Terminal paired at ${esc(l.name)}.</span>`);}}catch(e){}}
      watch();
    },4000);
  };
  box.onclick=async e=>{
    const p=e.target.dataset&&e.target.dataset.pair,u=e.target.dataset&&e.target.dataset.unpair;
    if(p){e.target.disabled=true;try{const r=await growthApi('terminalPair',{locationId:p});byLoc[p]={code:r.code,paired:false};draw();watch();}catch(x){draw(`<span class="bad">${esc(x.message)}</span>`);}}
    if(u){if(!confirm('Unpair the Terminal? The kiosk will take payment on screen or by QR code until you pair again.'))return;
      try{await growthApi('terminalUnpair',{locationId:u});delete byLoc[u];draw('<span class="good">Unpaired. Sign out on the Terminal to use it as a normal register.</span>');}catch(x){draw(`<span class="bad">${esc(x.message)}</span>`);}}
  };
  draw();load();
  return box;
}

// Owner comp code: typed on the kiosk (Owner comp) to make an order free. Owners only, private to each owner.
function mountComp(after){
  const box=document.createElement('div');box.className='card';box.style.marginBottom='12px';
  after.after(box);
  let has=false;
  const draw=(msg='')=>{
    box.innerHTML=`<b>My comp code (owners only)</b>
      <div class="small mut" style="margin:2px 0 10px">On the kiosk checkout, tap <b>Owner comp</b> and type your code to make the order free. Every comp is logged with your name. ${has?'<span class="good">Your code is set.</span>':'No code set yet.'}</div>
      <div style="display:flex;gap:8px"><input id="cmpCode" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="6 numbers" style="flex:1"><button class="btn" id="cmpSave">${has?'Change code':'Set code'}</button></div>
      <div class="small" id="cmpMsg">${msg}</div>`;
  };
  box.onclick=async e=>{
    if(e.target.id!=='cmpSave')return;
    const v=($('#cmpCode')||{}).value||'';
    if(!/^\d{6}$/.test(v)){draw('<span class="bad">Use 6 numbers.</span>');return;}
    try{await growthApi('compSet',{code:v});has=true;draw('<span class="good">Saved. Keep it to yourself.</span>');}
    catch(x){draw(`<span class="bad">${esc(x.message)}</span>`);}
  };
  draw();
  growthApi('compStatus').then(r=>{has=!!r.hasCode;draw();}).catch(()=>{});
}
