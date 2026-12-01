// Team app: one switch to turn website ordering on or off (managers). Also per location.
import {$,esc,growthApi} from './core.js';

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
  growthApi('orderingGet').then(r=>{st=r;draw();}).catch(()=>{el.innerHTML='';});
}
