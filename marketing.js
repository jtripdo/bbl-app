// Team app → Marketing: what customers are doing, how Instagram is landing, this week's plan,
// and drafts waiting for the owner's OK. Nothing posts or sends until the owner approves it.
import {$,esc,setView,topbar,growthApi,S} from './core.js';

const money=c=>'$'+Math.round((c||0)/100).toLocaleString();
const pct=(a,b)=>b?Math.round((a-b)/b*100):null;
const when=ms=>ms?new Date(ms).toLocaleString([], {weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'';
const localInput=ms=>{const d=new Date(ms-new Date(ms).getTimezoneOffset()*60000);return d.toISOString().slice(0,16);};
const CH={register:'Register',online:'Website',app:'Customer app',kiosk:'Kiosk',catering:'Catering'};
function shrink(file,max=1080,q=0.85){return new Promise((ok,bad)=>{const u=URL.createObjectURL(file);const i=new Image();i.onload=()=>{const k=Math.min(1,max/Math.max(i.width,i.height));const c=document.createElement('canvas');c.width=Math.round(i.width*k);c.height=Math.round(i.height*k);c.getContext('2d').drawImage(i,0,0,c.width,c.height);URL.revokeObjectURL(u);ok(c.toDataURL('image/jpeg',q));};i.onerror=()=>bad(new Error("That photo couldn't be opened."));i.src=u;});}

const owner=()=>S.role==='owner';
const photos={}; // draft id -> picked photo (data URL)

export async function showMarketing(){
  setView(topbar('Marketing','dash')+`<p class="mut small">Your marketing team: it learns from sales, Rewards and Instagram, plans the week every Monday, and drafts posts for you. Nothing goes out until you approve it.</p>
    <div class="sec">📣 Waiting for your OK</div><div id="mkQ"><p class="mut">Loading…</p></div>
    ${owner()?`<button class="btn ghost full" id="mkDraft" style="margin-top:8px">✨ Make this week's drafts now</button>`:''}
    <div class="sec">This week's game plan</div><div id="mkPlan"></div>
    <div class="sec">Customers · last 4 weeks</div><div id="mkIns"><p class="mut">Loading sales and Rewards…</p></div>
    <div class="sec">Instagram results</div><div id="mkIg"></div>
    <button class="btn ghost sm" id="mkRefresh">↻ Refresh numbers</button>`);
  if($('#mkDraft'))$('#mkDraft').onclick=async()=>{const b=$('#mkDraft');b.disabled=true;b.textContent='✨ Planning the week… (about 30 seconds)';
    try{drawQueue(await growthApi('mktDraft'));b.textContent='✨ Make more drafts';}catch(e){alert(e.message);b.textContent="✨ Make this week's drafts now";}b.disabled=false;};
  $('#mkRefresh').onclick=()=>loadInsights(true);
  loadQueue();loadInsights(false);
}

async function loadQueue(){
  try{drawQueue(await growthApi('mktQueue'));}catch(e){$('#mkQ').innerHTML=`<p class="bad">${esc(e.message)}</p>`;}
}
function drawQueue(q){
  $('#mkPlan').innerHTML=q.plan&&q.plan.plan&&q.plan.plan.length?`<div class="card"><ul style="margin:0;padding-left:18px">${q.plan.plan.map(x=>`<li style="margin:4px 0">${esc(x)}</li>`).join('')}</ul><div class="small mut" style="margin-top:6px">Planned ${when(q.plan.atMs)}</div></div>`:`<p class="mut small">The first plan arrives Monday morning${owner()?', or tap "Make this week\'s drafts now"':''}.</p>`;
  $('#mkQ').innerHTML=q.pending.length?q.pending.map(card).join(''):`<p class="mut small">All caught up. 🎉 You'll get a phone alert when new drafts are ready.</p>`;
  if(q.done.length)$('#mkQ').insertAdjacentHTML('beforeend',`<details style="margin-top:8px"><summary class="small mut">Recently handled (${q.done.length})</summary>${q.done.map(x=>`<div class="small" style="margin:6px 0">${x.status==='skipped'?'⏭️ Skipped':'✅ Approved'} · ${x.kind==='ig'?'Instagram':'App special'}: ${esc((x.kind==='ig'?x.caption:x.title)||'').slice(0,70)}${x.status!=='skipped'?` <span class="mut">· ${when(x.postAt||x.startMs)}</span>`:''}</div>`).join('')}</details>`);
  $('#mkQ').onclick=onQueueClick;
  $('#mkQ').onchange=async e=>{const f=e.target.closest('input[type=file]');if(!f||!f.files[0])return;
    try{photos[f.dataset.id]=await shrink(f.files[0]);const im=$(`#mkImg_${f.dataset.id}`);im.innerHTML=`<img src="${photos[f.dataset.id]}" alt="" style="width:100%;border-radius:12px;display:block">`;}catch(err){alert(err.message);}};
}
function card(x){
  const ro=!owner()?'disabled':'';
  if(x.kind==='ig')return `<div class="card" style="margin-bottom:12px"><div class="small"><b>📸 Instagram post</b> <span class="mut">· ${esc(x.item||'')}</span></div>
    <div id="mkImg_${x.id}" style="margin:8px 0">${photos[x.id]?`<img src="${photos[x.id]}" alt="" style="width:100%;border-radius:12px;display:block">`:x.imgUrl?`<img src="${esc(x.imgUrl)}" alt="" style="width:100%;border-radius:12px;display:block">`:`<div class="small warn" style="padding:16px;border:1.5px dashed currentColor;border-radius:12px;text-align:center">No menu photo yet. Add one to approve.</div>`}</div>
    <textarea id="mkCap_${x.id}" rows="7" ${ro} style="width:100%">${esc(x.caption)}</textarea>
    <label class="small mut">Posts on <input type="datetime-local" id="mkAt_${x.id}" value="${localInput(x.postAt)}" ${ro}></label>
    <div class="small mut" style="margin-top:6px">💡 ${esc(x.why||'')}</div>
    ${owner()?`<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn sm" data-ok="${x.id}">✅ Approve</button><label class="btn ghost sm" style="cursor:pointer">📷 ${x.imgUrl||photos[x.id]?'Change photo':'Add photo'}<input type="file" accept="image/*" data-id="${x.id}" hidden></label><button class="btn ghost sm" data-skip="${x.id}">Skip</button></div>`:''}</div>`;
  return `<div class="card" style="margin-bottom:12px"><div class="small"><b>📱 App special</b> <span class="mut">· shows in the customer app for 2 days and sends app users a phone notification</span></div>
    <input id="mkT_${x.id}" value="${esc(x.title)}" maxlength="60" ${ro} style="width:100%;margin-top:8px;font-weight:700">
    <textarea id="mkB_${x.id}" rows="3" ${ro} style="width:100%">${esc(x.body)}</textarea>
    <label class="small mut">Starts <input type="datetime-local" id="mkAt_${x.id}" value="${localInput(x.startMs)}" ${ro}></label>
    <div class="small mut" style="margin-top:6px">💡 ${esc(x.why||'')}</div>
    ${owner()?`<div style="display:flex;gap:8px;margin-top:8px"><button class="btn sm" data-ok="${x.id}">✅ Approve</button><button class="btn ghost sm" data-skip="${x.id}">Skip</button></div>`:''}</div>`;
}
async function onQueueClick(e){
  const b=e.target.closest('button[data-ok],button[data-skip]');if(!b)return;
  const id=b.dataset.ok||b.dataset.skip;
  const body={id,decision:b.dataset.ok?'approve':'skip'};
  if(b.dataset.ok){
    const t=$(`#mkAt_${id}`).value?new Date($(`#mkAt_${id}`).value).getTime():0;
    if($(`#mkCap_${id}`)){body.caption=$(`#mkCap_${id}`).value;body.postAt=t;if(photos[id])body.image=photos[id];}
    else{body.title=$(`#mkT_${id}`).value;body.body=$(`#mkB_${id}`).value;body.startMs=t;}
  }
  b.disabled=true;const old=b.textContent;b.textContent=b.dataset.ok?'Scheduling…':'Skipping…';
  try{delete photos[id];drawQueue(await growthApi('mktDecide',body));}catch(err){alert(err.message);b.disabled=false;b.textContent=old;}
}

async function loadInsights(force){
  $('#mkIns').innerHTML='<p class="mut">Loading sales and Rewards…</p>';
  let d;try{d=await growthApi('mktInsights',{force});}catch(e){$('#mkIns').innerHTML=`<p class="bad">${esc(e.message)}</p>`;return;}
  const q=d.square,m=d.members;
  const trend=(a,b)=>{const p=pct(a,b);return p===null?'':`<div class="small ${p>=0?'good':'bad'}">${p>=0?'▲':'▼'} ${Math.abs(p)}% vs the 4 weeks before</div>`;};
  const maxDow=Math.max(1,...q.dow.map(x=>x.orders));
  const chTot=Object.values(q.channels).reduce((a,b)=>a+b,0)||1;
  $('#mkIns').innerHTML=`<div class="two"><div class="card"><div class="mut small">Sales</div><b style="font-size:24px">${money(q.sales)}</b>${trend(q.sales,q.prevSales)}</div>
      <div class="card"><div class="mut small">Orders</div><b style="font-size:24px">${q.orders}</b>${trend(q.orders,q.prevOrders)}<div class="small mut">avg ${money(q.avgTicket)} each</div></div></div>
    <div class="card" style="margin-top:8px"><b>Rewards members</b><div class="two" style="margin-top:6px">
      <div><b style="font-size:22px">${m.total}</b><div class="small mut">members · ${m.newInPeriod} new</div></div>
      <div><b style="font-size:22px">${m.active}</b><div class="small mut">ordered in the last 30 days (${m.regulars} regulars)</div></div>
      <div><b style="font-size:22px" class="warn">${m.slipping}</b><div class="small mut">slipping away: 30–90 days since an order</div></div>
      <div><b style="font-size:22px">${m.neverOrdered}</b><div class="small mut">joined but never ordered</div></div></div>
      ${m.birthdaysNextMonth?`<div class="small mut" style="margin-top:6px">🎂 ${m.birthdaysNextMonth} birthday${m.birthdaysNextMonth===1?'':'s'} next month</div>`:''}</div>
    <div class="card" style="margin-top:8px"><b>Best sellers</b>${q.top.map((i,n)=>`<div style="display:flex;justify-content:space-between;margin-top:4px"><span>${n+1}. ${esc(i.name)}</span><span class="mut">${i.qty} · ${money(i.sales)}</span></div>`).join('')||'<p class="mut small">No sales yet.</p>'}
      ${q.slow.length?`<div class="small mut" style="margin-top:8px">Slowest: ${q.slow.map(i=>esc(i.name)).join(', ')}</div>`:''}</div>
    <div class="card" style="margin-top:8px"><b>Busiest days</b>${q.dow.map(x=>`<div style="display:flex;align-items:center;gap:8px;margin-top:4px"><span class="small" style="width:34px">${x.day}</span><span style="flex:1;background:rgba(0,0,0,.06);border-radius:6px;height:14px"><span style="display:block;height:14px;border-radius:6px;background:var(--acc);width:${Math.round(x.orders/maxDow*100)}%"></span></span><span class="small mut" style="width:34px;text-align:right">${x.orders}</span></div>`).join('')}</div>
    <div class="card" style="margin-top:8px"><b>How people order</b>${Object.entries(q.channels).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`<div style="display:flex;justify-content:space-between;margin-top:4px"><span>${CH[k]||k}</span><span class="mut">${v} · ${Math.round(v/chTot*100)}%</span></div>`).join('')}
      ${q.locations.length>1?`<div class="small mut" style="margin-top:8px">${q.locations.map(l=>`${esc(l.name)}: ${money(l.sales)}`).join(' · ')}</div>`:''}</div>
    <div class="small mut" style="margin-top:6px">Updated ${when(d.atMs)}</div>`;
  const ig=d.ig||{};
  if(!ig.connected){$('#mkIg').innerHTML='<p class="mut small">Connect Instagram in Website → Instagram to see results here.</p>';return;}
  if(ig.error){$('#mkIg').innerHTML=`<p class="bad small">Instagram: ${esc(ig.error)}</p>`;return;}
  const best=[...ig.posts].sort((a,b)=>b.score-a.score)[0];
  $('#mkIg').innerHTML=(ig.insightsOk?'':`<p class="small warn">To see reach, saves and shares, reconnect Instagram once (Website → Instagram → Disconnect, then Connect).</p>`)+
    `<div class="small mut" style="margin-bottom:6px">Website, app and kiosk orders on an average day: ${ig.avgDigital}</div>`+
    ig.posts.map(p=>`<a class="card" href="${esc(p.link)}" target="_blank" rel="noopener" style="display:flex;gap:12px;margin-bottom:8px;color:inherit;text-decoration:none${best&&p.id===best.id?';box-shadow:inset 4px 0 0 var(--acc),var(--shadow)':''}">
      ${p.img?`<img src="${esc(p.img)}" alt="" style="width:64px;height:64px;object-fit:cover;border-radius:10px;flex:none">`:''}
      <div style="min-width:0;flex:1"><div class="small" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${best&&p.id===best.id?'🏆 ':''}${p.video?'🎬 ':''}${esc(p.cap||'(no caption)')}</div>
      <div class="small mut">${new Date(p.t).toLocaleDateString([], {month:'short',day:'numeric'})} · ❤️ ${p.likes} · 💬 ${p.comments}${p.reach!=null?` · 👀 ${p.reach}`:''}${p.saves!=null?` · 🔖 ${p.saves}`:''}${p.shares!=null?` · ↗️ ${p.shares}`:''}</div>
      ${p.ordersThatDay!=null?`<div class="small ${p.ordersThatDay>ig.avgDigital?'good':'mut'}">🛒 ${p.ordersThatDay} online orders that day</div>`:''}</div></a>`).join('');
}
