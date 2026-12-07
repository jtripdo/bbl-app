// Home screen card for cashier mode ("register"): one compact card for everyone.
// - Everyone: set or change your own 4-number cashier PIN.
// - Managers/owners: who is signed in on which device right now, and reset a team member's PIN.
// - Owners: set your private 6-number owner code for comps (VIP).
import {S,esc,growthApi} from './core.js';

export function mountRegCard(el){
  if(!el)return;
  const mgr=S.role==='owner'||S.role==='manager', owner=S.role==='owner';
  let pin=null,comp=null,ov=null,msg='';
  const ago=t=>{const m=Math.round((Date.now()-t)/60000);return m<1?'just now':m<60?`${m} min ago`:`${Math.round(m/60)} hr ago`;};
  const draw=()=>{
    const now=ov?ov.now:[];
    el.innerHTML=`<div class="card" style="margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b>Cashier register</b>
        <span class="small ${pin&&pin.hasPin?'good':'mut'}">${pin==null?'':pin.hasPin?'Your PIN is set ✓':'No PIN yet'}</span></div>
      ${mgr&&now.length?`<div class="small" style="margin-top:8px">${now.map(s=>`<div style="display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-top:1px solid var(--line,#3A3128)"><span>🟢 <b>${esc(s.name)}</b> on ${esc(s.device)}${s.location?` at ${esc(s.location)}`:''}</span><span class="mut">${s.orders} order${s.orders===1?'':'s'} · ${ago(s.lastAt)}</span></div>`).join('')}</div>`:mgr&&ov?'<div class="small mut" style="margin-top:6px">Nobody is signed in on a register right now.</div>':''}
      <details style="margin-top:8px"><summary class="small" style="cursor:pointer">${pin&&pin.hasPin?'Change my cashier PIN':'Set my cashier PIN'}</summary>
        <p class="small mut" style="margin:6px 0">Your own 4 numbers for signing in to a register. Different from your time clock PIN. Every order you ring up is tagged with your name.</p>
        <div style="display:flex;gap:8px"><input id="rgPin" type="password" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="4 numbers" style="flex:1"><button class="btn" id="rgPinSave">Save</button></div></details>
      ${owner?`<details style="margin-top:6px"><summary class="small" style="cursor:pointer">${comp&&comp.hasCode?'Change my owner comp code ✓':'Set my owner comp code'}</summary>
        <p class="small mut" style="margin:6px 0">On a register, tap <b>Comp (owner)</b> at checkout and type this to make the check free (reason: VIP). Every comp is logged with your name. Keep it to yourself.</p>
        <div style="display:flex;gap:8px"><input id="rgComp" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="6 numbers" style="flex:1"><button class="btn" id="rgCompSave">Save</button></div></details>`:''}
      ${mgr&&ov?`<details style="margin-top:6px"><summary class="small" style="cursor:pointer">Team PINs</summary>
        <div class="small" style="margin-top:6px">${ov.team.map(t=>`<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0">${esc(t.name)} <span>${t.hasPin?`<span class="good">set</span> <button class="link" data-rgreset="${esc(t.uid)}" data-n="${esc(t.name)}" style="margin-left:8px;color:#e07a6a">Reset</button>`:'<span class="mut">not set</span>'}</span></div>`).join('')}</div>
        <p class="small mut">To ring up: on any phone or iPad, Device Mode → <b>Cashier register</b>.</p></details>`:''}
      <div class="small" style="margin-top:6px">${msg}</div></div>`;
  };
  const load=()=>Promise.all([
    growthApi('regPinStatus').then(r=>{pin=r;}).catch(()=>{}),
    owner?growthApi('compStatus').then(r=>{comp=r;}).catch(()=>{}):null,
    mgr?growthApi('regOverview').then(r=>{ov=r;}).catch(()=>{}):null,
  ]).then(draw);
  el.addEventListener('click',async e=>{
    const id=e.target.id;
    const say=(m,ok)=>{msg=`<span class="${ok?'good':'bad'}">${esc(m)}</span>`;draw();};
    if(id==='rgPinSave'){const v=el.querySelector('#rgPin').value;if(!/^\d{4}$/.test(v))return say('Use 4 numbers.');
      try{await growthApi('regPinSet',{pin:v});pin={hasPin:true};say('Cashier PIN saved.',true);}catch(x){say(x.message);}}
    if(id==='rgCompSave'){const v=el.querySelector('#rgComp').value;if(!/^\d{6}$/.test(v))return say('Use 6 numbers.');
      try{await growthApi('compSet',{code:v});comp={hasCode:true};say('Owner comp code saved.',true);}catch(x){say(x.message);}}
    const r=e.target.dataset&&e.target.dataset.rgreset;
    if(r){if(!confirm(`Reset ${e.target.dataset.n}'s cashier PIN? They'll be signed out and need to set a new one.`))return;
      try{await growthApi('regClearPin',{uid:r});await load();say('PIN reset.',true);}catch(x){say(x.message);}}
  });
  draw();load();
  if(mgr){const t=setInterval(()=>{if(!el.isConnected){clearInterval(t);return;}if(el.querySelector('details[open]'))return;growthApi('regOverview').then(r=>{ov=r;draw();}).catch(()=>{});},60000);}
}
