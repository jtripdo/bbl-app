// Team app → App Specials (managers): specials only customers in the BBL app see,
// with an optional phone notification. AI can write the title and text.
import {$,esc,setView,topbar,growthApi} from './core.js';

const when=ms=>ms?new Date(ms).toLocaleString([], {weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'';
const localInput=ms=>{const d=new Date(ms-new Date(ms).getTimezoneOffset()*60000);return d.toISOString().slice(0,16);};
const LINKS=[['order','Order now (menu)'],['popups','Pop-up dates'],['catering','Catering'],['giftcards','Gift cards'],['none','No button']];
const STATE={live:['Live','good'],scheduled:['Scheduled','warn'],ended:['Ended','mut']};

// Shrinks a photo to a JPEG the app loads fast.
function shrink(file,max=900,q=0.8){return new Promise((ok,bad)=>{const u=URL.createObjectURL(file);const i=new Image();i.onload=()=>{const k=Math.min(1,max/Math.max(i.width,i.height));const c=document.createElement('canvas');c.width=Math.round(i.width*k);c.height=Math.round(i.height*k);c.getContext('2d').drawImage(i,0,0,c.width,c.height);URL.revokeObjectURL(u);ok(c.toDataURL('image/jpeg',q));};i.onerror=()=>bad(new Error("That photo couldn't be opened."));i.src=u;});}

export async function showAppSpecials(){
  setView(topbar('App Specials','dash')+`<p class="mut small">Specials only BBL app customers see, at the top of their app. You can also send them a phone notification.</p>
    <div id="asStats"></div><button class="btn full" id="asNew">+ New app special</button><div id="asForm"></div><div class="sec">Your specials</div><div id="asList"><p class="mut">Loading…</p></div>`);
  $('#asNew').onclick=()=>form({});
  load();
}
let DATA=null;
async function load(){
  try{DATA=await growthApi('appSpecials');}catch(e){$('#asList').innerHTML=`<p class="bad">${esc(e.message)}</p>`;return;}
  $('#asStats').innerHTML=`<div class="two" style="margin-bottom:12px"><div class="card"><div class="mut small">App users</div><b style="font-size:26px">${DATA.appUsers}</b></div><div class="card"><div class="mut small">Get notifications</div><b style="font-size:26px">${DATA.notifyUsers}</b></div></div>`;
  $('#asList').innerHTML=DATA.specials.length?DATA.specials.map(x=>{const [l,c]=STATE[x.state];return `<div class="card" style="display:flex;gap:12px">${x.img?`<img src="${x.img}" alt="" style="width:72px;height:72px;object-fit:cover;border-radius:12px;flex:none">`:''}
    <div style="flex:1;min-width:0"><b>${esc(x.title)}</b> <span class="small ${c}">· ${l}</span><div class="small mut">${esc(x.body)}</div>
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
    <label class="small">Button</label><select id="asLink">${LINKS.map(([v,l])=>`<option value="${v}" ${(x.link||'order')===v?'selected':''}>${l}</option>`).join('')}</select>
    <label class="small">Starts</label><input type="datetime-local" id="asStart" value="${localInput(start)}" style="width:100%;box-sizing:border-box">
    <label class="small">Ends (optional)</label><input type="datetime-local" id="asEnd" value="${end?localInput(end):''}" style="width:100%;box-sizing:border-box">
    <label style="display:flex;gap:10px;align-items:center;font-weight:600;margin-top:10px"><input type="checkbox" id="asNotify" ${x.notify?'checked':''} ${x.sentAt?'disabled':''} style="width:auto;margin:0"> 🔔 Send a phone notification${x.sentAt?' (already sent)':' when it starts'}</label>
    <p class="mut small">${DATA?`${DATA.notifyUsers} app user${DATA.notifyUsers===1?'':'s'} get notifications.`:''} The app already gives 15% off every order. If the special has its own price or deal, ring it up at the counter for now.</p>
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn" id="asSave" style="flex:1">${x.id?'Save':'Publish'}</button><button class="btn ghost" id="asCancel">Cancel</button></div><p class="small" id="asMsg"></p></div>`;
  $('#asForm').scrollIntoView({behavior:'smooth'});
  $('#asCancel').onclick=()=>{$('#asForm').innerHTML='';};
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
    try{DATA=await growthApi('appSpecialSave',{id:x.id,title:$('#asTitle').value,body:$('#asBody').value,img,link:$('#asLink').value,startMs,endMs,notify:notify||!!x.sentAt});
      $('#asForm').innerHTML=`<p class="good" style="margin-top:10px">${startMs>Date.now()+60000?'Scheduled. It shows in the app '+when(startMs)+'.':'Live in the app now.'}</p>`;load();}
    catch(err){$('#asMsg').innerHTML=`<span class="bad">${esc(err.message)}</span>`;b.disabled=false;}};
}
// Small copy of the photo for the AI.
function shrinkData(src){return new Promise(ok=>{const i=new Image();i.onload=()=>{const k=Math.min(1,512/Math.max(i.width,i.height));const c=document.createElement('canvas');c.width=Math.round(i.width*k);c.height=Math.round(i.height*k);c.getContext('2d').drawImage(i,0,0,c.width,c.height);ok(c.toDataURL('image/jpeg',0.8));};i.onerror=()=>ok('');i.src=src;});}
