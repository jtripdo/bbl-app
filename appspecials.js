// Team app → App Specials (managers): specials only customers in the BBL app see,
// with an optional phone notification. AI can write the title and text.
import {$,esc,setView,topbar,growthApi,S} from './core.js';
import {functionsBase} from './kiosk-config.js';

const when=ms=>ms?new Date(ms).toLocaleString([], {weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'';
const localInput=ms=>{const d=new Date(ms-new Date(ms).getTimezoneOffset()*60000);return d.toISOString().slice(0,16);};
const LINKS=[['order','Order now (menu)'],['popups','Pop-up dates'],['catering','Catering'],['giftcards','Gift cards'],['none','No button']];
const fmtDay=d=>new Date(d+'T12:00:00').toLocaleDateString([], {month:'short',day:'numeric'});
const STATE={live:['Live','good'],scheduled:['Scheduled','warn'],ended:['Ended','mut']};

// Shrinks a photo to a JPEG the app loads fast.
function shrink(file,max=900,q=0.8){return new Promise((ok,bad)=>{const u=URL.createObjectURL(file);const i=new Image();i.onload=()=>{const k=Math.min(1,max/Math.max(i.width,i.height));const c=document.createElement('canvas');c.width=Math.round(i.width*k);c.height=Math.round(i.height*k);c.getContext('2d').drawImage(i,0,0,c.width,c.height);URL.revokeObjectURL(u);ok(c.toDataURL('image/jpeg',q));};i.onerror=()=>bad(new Error("That photo couldn't be opened."));i.src=u;});}

export async function showAppSpecials(){
  setView(topbar('App Specials','dash')+`<p class="mut small">Specials only BBL app customers see, at the top of their app. You can also send them a phone notification.</p>
    <div id="asLaunch"></div><div id="asStats"></div><div id="asOffer"></div><button class="btn full" id="asNew">+ New app special</button><div id="asForm"></div><div class="sec">Your specials</div><div id="asList"><p class="mut">Loading…</p></div>`);
  $('#asNew').onclick=()=>form({});
  load();
}
let DATA=null;
async function load(){
  try{DATA=await growthApi('appSpecials');}catch(e){$('#asList').innerHTML=`<p class="bad">${esc(e.message)}</p>`;return;}
  $('#asStats').innerHTML=`<div class="two" style="margin-bottom:12px"><div class="card"><div class="mut small">App users</div><b style="font-size:26px">${DATA.appUsers}</b></div><div class="card"><div class="mut small">Get notifications</div><b style="font-size:26px">${DATA.notifyUsers}</b></div></div>`;
  drawLaunch(DATA.launch||{live:false,testers:[]});
  drawOffer(DATA.offer||{});
  $('#asList').innerHTML=DATA.specials.length?DATA.specials.map(x=>{const [l,c]=STATE[x.state];return `<div class="card" style="display:flex;gap:12px">${x.img?`<img src="${x.img}" alt="" style="width:72px;height:72px;object-fit:cover;border-radius:12px;flex:none">`:''}
    <div style="flex:1;min-width:0"><b>${esc(x.title)}</b> <span class="small ${c}">· ${l}</span><div class="small mut">${esc(x.body)}</div>${x.dealText?`<div class="small good">🏷️ ${esc(x.dealText)} · applied automatically</div>`:''}
    <div class="small mut" style="margin-top:4px">${when(x.startMs)}${x.endMs?' → '+when(x.endMs):' · no end'}${x.notify?(x.sentAt?` · 🔔 sent to ${x.sent||0} phone${x.sent===1?'':'s'}`:' · 🔔 sends when it starts'):''}</div>
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn ghost sm" data-edit="${x.id}">Edit</button>${x.state!=='ended'?`<button class="btn ghost sm" data-end="${x.id}">End now</button>`:''}<button class="btn ghost sm" data-del="${x.id}">Delete</button></div></div></div>`;}).join(''):`<p class="mut">No app specials yet.</p>`;
  $('#asList').onclick=async e=>{const b=e.target.closest('button');if(!b)return;
    if(b.dataset.edit)form(DATA.specials.find(x=>x.id===b.dataset.edit));
    if(b.dataset.end&&confirm('End this special now? It disappears from the app.')){DATA=await growthApi('appSpecialEnd',{id:b.dataset.end});load();}
    if(b.dataset.del&&confirm('Delete this special?')){DATA=await growthApi('appSpecialDelete',{id:b.dataset.del});load();}};
}
function form(x){
  let img=x.img||'';
  const start=x.startMs||Date.now(),end=x.endMs||0;
  $('#asForm').innerHTML=`<div class="card" style="margin-top:12px"><h3 style="margin:0 0 8px">${x.id?'Edit special':'New app special'}</h3>
    <div id="asImg">${img?`<img src="${img}" alt="" style="width:100%;border-radius:12px;display:block">`:''}</div>
    <label class="btn ghost sm" style="display:block;text-align:center;margin-top:8px">📷 <span id="asPhLbl">${img?'Change photo':'Add a photo (optional)'}</span><input type="file" accept="image/*" id="asFile" style="display:none"></label>
    ${img?'<button class="link" id="asNoImg">Remove photo</button>':''}
    <label class="small">Title</label><input id="asTitle" maxlength="60" value="${esc(x.title||'')}" placeholder="e.g. 🔥 Hot honey Friday">
    <label class="small">Text</label><textarea id="asBody" rows="3" maxlength="280" placeholder="What's the special?">${esc(x.body||'')}</textarea>
    <div style="display:flex;gap:6px;align-items:center;margin-top:6px"><button class="btn ghost sm" id="asAi" style="flex:1">✨ Write it for me</button><select id="asTone" style="flex:1;margin:0"><option value="fun">Fun</option><option value="short">Short</option><option value="hype">Hype</option></select></div>
    <input id="asNote" placeholder="What should it say? (e.g. new hot honey biscuit, today only)" style="margin-top:6px;width:100%">
    <p class="small" id="asAiMsg" style="margin:4px 0 0"></p>
    <label class="small">App-only deal (applied automatically at app checkout)</label>
    <select id="asDealType"><option value="">No deal, just an announcement</option><option value="pct">% off the whole order</option><option value="off">$ off the whole order</option><option value="item">$ off one menu item</option><option value="points2x">Double points on app orders</option></select>
    <div id="asDealBox"></div>
    <label class="small">Button</label><select id="asLink">${LINKS.map(([v,l])=>`<option value="${v}" ${(x.link||'order')===v?'selected':''}>${l}</option>`).join('')}</select>
    <label class="small">Starts</label><input type="datetime-local" id="asStart" value="${localInput(start)}" style="width:100%;box-sizing:border-box">
    <label class="small">Ends (optional)</label><input type="datetime-local" id="asEnd" value="${end?localInput(end):''}" style="width:100%;box-sizing:border-box">
    <label style="display:flex;gap:10px;align-items:center;font-weight:600;margin-top:10px"><input type="checkbox" id="asNotify" ${x.notify?'checked':''} ${x.sentAt?'disabled':''} style="width:auto;margin:0"> 🔔 Send a phone notification${x.sentAt?' (already sent)':' when it starts'}</label>
    <p class="mut small">${DATA?`${DATA.notifyUsers} app user${DATA.notifyUsers===1?'':'s'} get notifications.`:''} One deal per order: if a few are live, the app gives the biggest. A customer's first app order gets the first-order discount instead.</p>
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn" id="asSave" style="flex:1">${x.id?'Save':'Publish'}</button><button class="btn ghost" id="asCancel">Cancel</button></div><p class="small" id="asMsg"></p></div>`;
  $('#asForm').scrollIntoView({behavior:'smooth'});
  $('#asCancel').onclick=()=>{$('#asForm').innerHTML='';};
  const d0=x.deal||{};
  const drawDeal=async()=>{const t=$('#asDealType').value,box=$('#asDealBox');
    if(!t){box.innerHTML='';return;}
    if(t==='points2x'){box.innerHTML='<p class="mut small" style="margin:4px 0 0">App orders earn double points while this special is live. <b>Set an end time below</b> (required).</p>';return;}
    const v=d0.type===t?(t==='pct'?d0.value:(d0.value/100)):'';
    box.innerHTML=t==='pct'?`<div style="display:flex;gap:8px;align-items:center"><input id="asDealVal" type="number" min="1" max="100" value="${esc(v)}" placeholder="20" style="flex:1"><span>% off</span></div>`
      :t==='off'?`<div style="display:flex;gap:8px;align-items:center"><span>$</span><input id="asDealVal" type="number" step="0.25" min="0.25" value="${esc(v)}" placeholder="3" style="flex:1"><span>off orders of $</span><input id="asDealMin" type="number" min="0" value="${esc(d0.min?d0.min/100:'')}" placeholder="0" style="flex:1"><span>+</span></div>`
      :`<select id="asDealItem"><option value="">Loading menu…</option></select><div style="display:flex;gap:8px;align-items:center;margin-top:6px"><span>$</span><input id="asDealVal" type="number" step="0.25" min="0.25" value="${esc(v)}" placeholder="2" style="flex:1"><span>off each one</span></div>`;
    if(t==='item'){try{const m=await (await fetch(`${functionsBase}/kioskMenu?loc={{brand.square.counterLocation}}`)).json();
      $('#asDealItem').innerHTML='<option value="">Pick the item</option>'+(m.items||[]).map(i=>`<option value="${esc(i.id)}" ${d0.itemId===i.id?'selected':''}>${esc(i.name)}</option>`).join('');}
      catch(e){$('#asDealItem').innerHTML='<option value="">Menu didn\'t load. Try again.</option>';}}
  };
  if(d0.type){$('#asDealType').value=d0.type;}
  $('#asDealType').onchange=drawDeal;drawDeal();
  const dealVal=()=>{const t=$('#asDealType').value;if(!t)return null;if(t==='points2x')return{type:t};const it=$('#asDealItem');
    return {type:t,value:+$('#asDealVal').value,min:$('#asDealMin')?+$('#asDealMin').value:0,itemId:it?it.value:'',itemName:it&&it.selectedIndex>0?it.options[it.selectedIndex].text:''};};
  $('#asFile').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{img=await shrink(f);$('#asPhLbl').textContent='Change photo';$('#asImg').innerHTML=`<img src="${img}" alt="" style="width:100%;border-radius:12px;display:block">`;}catch(err){alert(err.message);}};
  const ni=$('#asNoImg');if(ni)ni.onclick=()=>{img='';$('#asImg').innerHTML='';ni.remove();};
  $('#asAi').onclick=async()=>{const b=$('#asAi');b.disabled=true;b.textContent='✨ Writing…';$('#asAiMsg').textContent='';
    try{const small=img?await shrinkData(img):'';const r=await growthApi('aiSpecial',{tone:$('#asTone').value,note:$('#asNote').value,title:$('#asTitle').value,photo:small});
      $('#asTitle').value=r.title;$('#asBody').value=r.body;$('#asAiMsg').innerHTML='<span class="mut">Check it over: edit it, or tap again for another version.</span>';}
    catch(err){$('#asAiMsg').innerHTML=`<span class="bad">${esc(err.message)}</span>`;}
    b.disabled=false;b.textContent='✨ Write it for me';};
  $('#asSave').onclick=async()=>{const b=$('#asSave');
    const startMs=new Date($('#asStart').value).getTime()||Date.now(),endMs=$('#asEnd').value?new Date($('#asEnd').value).getTime():0;
    const notify=$('#asNotify').checked&&!x.sentAt;
    if(notify&&startMs<=Date.now()+60000&&!confirm(`Send a notification to ${DATA?DATA.notifyUsers:'all'} app users now?`))return;
    b.disabled=true;$('#asMsg').textContent='Saving…';
    try{DATA=await growthApi('appSpecialSave',{id:x.id,title:$('#asTitle').value,body:$('#asBody').value,img,link:$('#asLink').value,deal:dealVal(),startMs,endMs,notify:notify||!!x.sentAt});
      $('#asForm').innerHTML=`<p class="good" style="margin-top:10px">${startMs>Date.now()+60000?'Scheduled. It shows in the app '+when(startMs)+'.':'Live in the app now.'}</p>`;load();}
    catch(err){$('#asMsg').innerHTML=`<span class="bad">${esc(err.message)}</span>`;b.disabled=false;}};
}
// Small copy of the photo for the AI.
function shrinkData(src){return new Promise(ok=>{const i=new Image();i.onload=()=>{const k=Math.min(1,512/Math.max(i.width,i.height));const c=document.createElement('canvas');c.width=Math.round(i.width*k);c.height=Math.round(i.height*k);c.getContext('2d').drawImage(i,0,0,c.width,c.height);ok(c.toDataURL('image/jpeg',0.8));};i.onerror=()=>ok('');i.src=src;});}

// Owner: the app's standing deal (first order, ongoing %, double points).
function drawOffer(o){
  const el=$('#asOffer');if(!el)return;
  const summary=[o.firstPct?`<b>${o.firstPct}% off</b> the first app order${o.firstCap?` (up to $${(o.firstCap/100).toFixed(0)})`:''}`:'',o.ongoingPct?`<b>${o.ongoingPct}% off</b> every app order after`:'',o.doublePoints&&o.doubleUntil?`<b>double points</b> ${o.doubleFrom?'from '+fmtDay(o.doubleFrom)+' ':''}through ${fmtDay(o.doubleUntil)}`:''].filter(Boolean).join(', ')||'No standing app deal';
  if(S.role!=='owner'){el.innerHTML=`<div class="card"><div class="mut small">App deal</div><div class="small">${summary}, plus your app specials.</div></div>`;return;}
  el.innerHTML=`<div class="card"><div style="display:flex;justify-content:space-between;align-items:center"><b>App deal</b><button class="btn ghost sm" id="aoEdit">Change</button></div>
    <div class="small" style="margin-top:4px">${summary}, plus your app specials.</div>
    <div id="aoBox" hidden>
      <label class="small">First app order: % off</label><input id="aoFirst" type="number" min="0" max="100" value="${o.firstPct??50}">
      <label class="small">…up to this many dollars off (0 = no limit)</label><input id="aoCap" type="number" min="0" value="${((o.firstCap??1000)/100)}">
      <label class="small">Every app order after that: % off (0 = none)</label><input id="aoOn" type="number" min="0" max="50" value="${o.ongoingPct??0}">
      <label style="display:flex;gap:10px;align-items:center;font-weight:600;margin-top:10px"><input type="checkbox" id="aoPts" ${o.doublePoints?'checked':''} style="width:auto;margin:0"> Double points on app orders, for a set time</label>
      <div id="aoDates" ${o.doublePoints?'':'hidden'}><label class="small">Starts (blank = today)</label><input type="date" id="aoFrom" value="${esc(o.doubleFrom||'')}" style="width:100%;box-sizing:border-box">
      <label class="small">Last day</label><input type="date" id="aoUntil" value="${esc(o.doubleUntil||'')}" style="width:100%;box-sizing:border-box">
      <p class="mut small" style="margin:4px 0 0">It turns off by itself after the last day. For a quick one (like a double points weekend), you can also make a special with the "Double points" deal.</p></div>
      <p class="mut small">Catering orders never get these. Changes show up in the app within a minute.</p>
      <button class="btn full" id="aoSave">Save app deal</button><p class="small" id="aoMsg"></p></div></div>`;
  $('#aoEdit').onclick=()=>{$('#aoBox').hidden=!$('#aoBox').hidden;};
  $('#aoPts').onchange=()=>{$('#aoDates').hidden=!$('#aoPts').checked;};
  $('#aoSave').onclick=async()=>{try{const r=await growthApi('appOfferSet',{firstPct:$('#aoFirst').value,firstCapDollars:$('#aoCap').value,ongoingPct:$('#aoOn').value,doublePoints:$('#aoPts').checked,doubleFrom:$('#aoFrom').value,doubleUntil:$('#aoUntil').value});DATA.offer=r;drawOffer(r);}catch(e){$('#aoMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}};
}

// Owner: launch switch. Before "Go live", only tester phones can sign in and nothing public mentions the app.
function drawLaunch(l){
  const el=$('#asLaunch');if(!el)return;
  const pretty=p=>`(${p.slice(0,3)}) ${p.slice(3,6)}-${p.slice(6)}`;
  if(l.live){el.innerHTML=`<div class="card" style="box-shadow:inset 4px 0 0 #7fc48a,var(--shadow)"><b>🚀 The BBL app is live</b><div class="small mut">Since ${new Date(l.liveAt||Date.now()).toLocaleDateString([], {month:'short',day:'numeric'})}. Anyone can get it at {{brand.domain}}/bbl.</div>
    ${S.role==='owner'?'<button class="link" id="lnOff" style="margin-top:6px">Hide it again</button>':''}</div>`;
    const off=$('#lnOff');if(off)off.onclick=async()=>{if(!confirm("Hide the app again? New people won't be able to sign in, and the website, menu board, kiosk and emails stop mentioning it. People already signed in keep using it."))return;DATA.launch=await growthApi('appLaunchSet',{live:false});drawLaunch(DATA.launch);};
    return;}
  if(S.role!=='owner'){el.innerHTML=`<div class="card"><b>🧪 The BBL app isn't live yet</b><div class="small mut">Only testers can sign in.</div></div>`;return;}
  el.innerHTML=`<div class="card" style="box-shadow:inset 4px 0 0 var(--acc,#F4B931),var(--shadow)"><b>🧪 App launch: testing</b>
    <p class="small mut" style="margin:4px 0 8px">Nothing public mentions the app yet. Only these phone numbers can sign in to it (use their BBL Rewards number):</p>
    <div id="lnList">${(l.testers||[]).map(p=>`<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0"><span>${pretty(p)}</span><button class="link" data-rm="${p}">Remove</button></div>`).join('')||'<p class="small mut">No testers yet. Add your own number.</p>'}</div>
    <div style="display:flex;gap:8px;margin-top:6px"><input id="lnPhone" type="tel" placeholder="(813) 555-0123" style="flex:1;margin:0"><button class="btn ghost" id="lnAdd">Add</button></div>
    <p class="small" style="margin:10px 0 6px">To test: on your iPhone open <b>{{brand.domain}}/bbl</b> in Safari, add it to your home screen, open it and sign in.</p>
    <button class="btn full" id="lnGo" style="margin-top:6px">🚀 Go live</button><p class="small" id="lnMsg"></p></div>`;
  const save=async(body,msg)=>{try{DATA.launch=await growthApi('appLaunchSet',body);drawLaunch(DATA.launch);if(msg)$('#lnMsg').innerHTML=msg;}catch(e){$('#lnMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}};
  $('#lnAdd').onclick=()=>{const d=$('#lnPhone').value.replace(/\D/g,'').slice(-10);if(d.length!==10){$('#lnMsg').innerHTML='<span class="bad">Enter a 10-digit phone number.</span>';return;}save({testers:[...(l.testers||[]),d]});};
  $('#lnList').onclick=e=>{const b=e.target.closest('[data-rm]');if(b)save({testers:(l.testers||[]).filter(p=>p!==b.dataset.rm)});};
  $('#lnGo').onclick=()=>{if(!confirm('Launch the BBL app?\n\nAnyone can sign in, and the website, menu board, kiosk and emails start promoting it (50% off the first app order).'))return;save({live:true});};
}
