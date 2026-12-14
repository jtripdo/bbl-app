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
const vids={}; // draft id -> {file,url} picked video (Instagram Reel)

export async function showMarketing(){
  setView(topbar('Marketing')+`<p class="mut small">Your marketing team: it learns from sales, Rewards and Instagram, plans the week every Monday, and drafts posts for you. Nothing goes out until you approve it.</p>
    <div class="sec">📣 Waiting for your OK</div><div id="mkQ"><p class="mut">Loading…</p></div>
    ${owner()?`<button class="btn ghost full" id="mkDraft" style="margin-top:8px">✨ Make this week's drafts now</button>`:''}
    <div class="sec">This week's game plan</div><div id="mkPlan"></div>
    <div class="sec">Google reviews</div><div id="mkRev"></div>
    <div class="sec">Report card</div><div id="mkReport"></div>
    ${owner()?`<button class="btn ghost sm" id="mkRepNow">📊 Make this month's report card now</button>`:''}
    <div class="sec">Customers · last 4 weeks</div><div id="mkIns"><p class="mut">Loading sales and Rewards…</p></div>
    <div class="sec">Instagram results</div><div id="mkIg"></div>
    <button class="btn ghost sm" id="mkRefresh">↻ Refresh numbers</button>`);
  if($('#mkDraft'))$('#mkDraft').onclick=async()=>{const b=$('#mkDraft');b.disabled=true;b.textContent='✨ Planning the week and researching Tampa… (about 1 minute)';
    try{drawQueue(await growthApi('mktDraft'));b.textContent='✨ Make more drafts';}catch(e){alert(e.message);b.textContent="✨ Make this week's drafts now";}b.disabled=false;};
  $('#mkRefresh').onclick=()=>loadInsights(true);
  if($('#mkRepNow'))$('#mkRepNow').onclick=async()=>{const b=$('#mkRepNow');b.disabled=true;b.textContent='📊 Grading the month…';try{drawQueue(await growthApi('mktReport'));}catch(e){alert(e.message);}b.disabled=false;b.textContent="📊 Make this month's report card now";};
  loadQueue();loadInsights(false);
}

async function loadQueue(){
  try{drawQueue(await growthApi('mktQueue'));}catch(e){$('#mkQ').innerHTML=`<p class="bad">${esc(e.message)}</p>`;}
}
function drawQueue(q){
  const P=q.plan||{};const ul=a=>`<ul style="margin:6px 0 0;padding-left:18px">${a.map(x=>`<li style="margin:4px 0">${esc(x)}</li>`).join('')}</ul>`;
  const box=(t,inner,open)=>`<details class="card" style="margin-bottom:8px" ${open?'open':''}><summary><b>${t}</b></summary>${inner}</details>`;
  $('#mkPlan').innerHTML=P.plan&&P.plan.length?
    box('🎯 Focus',ul(P.plan),true)+
    (P.shots&&P.shots.length?box('📷 Shot list for the team',ul(P.shots)):'')+
    (P.reels&&P.reels.length?box('🎬 Reels to film',P.reels.map((r,i)=>`<div style="margin-top:8px"><b>Reel ${i+1}: ${esc(r.hook)}</b><div class="small">${esc(r.shots)}</div><div class="small mut">${esc(r.caption)}</div></div>`).join('')):'')+
    (P.stories&&P.stories.length?box('📱 Stories, day by day',ul(P.stories)):'')+
    (P.seasonal&&P.seasonal.length?box('📅 Coming up (next 6 weeks)',ul(P.seasonal)):'')+
    (P.inspiration&&P.inspiration.length?box('🔥 Ideas from the brands we study',ul(P.inspiration),true):'')+
    (P.competitors&&P.competitors.length?box('👀 What Tampa competitors are doing',ul(P.competitors)):'')+
    `<div class="small mut">Planned ${when(P.atMs)}</div>`
    :`<p class="mut small">The first plan arrives Monday morning${owner()?', or tap "Make this week\'s drafts now"':''}.</p>`;
  $('#mkPlan').insertAdjacentHTML('beforeend',`<details class="card" style="margin-top:8px"><summary><b>⭐ Brands we study</b> <span class="small mut">· ${esc((q.inspo||[]).length)}</span></summary>
    <div class="small mut" style="margin:6px 0">Every week the AI looks at what these brands are doing and plans BBL's content in their style. One per line.</div>
    <textarea id="mkInspo" rows="7" style="width:100%" ${owner()?'':'disabled'}>${esc((q.inspo||[]).join('\n'))}</textarea>${owner()?`<button class="btn ghost sm" id="mkInspoSave">Save list</button>`:''}</details>`);
  if($('#mkInspoSave'))$('#mkInspoSave').onclick=async()=>{try{drawQueue(await growthApi('mktInspo',{list:$('#mkInspo').value}));}catch(e){alert(e.message);}};
  const R=q.report;
  $('#mkReport').innerHTML=R?`<div class="card"><div style="display:flex;justify-content:space-between;align-items:center"><b>${new Date(R.month+'-15').toLocaleDateString([], {month:'long',year:'numeric'})}</b><b style="font-size:28px">${esc(R.grade)}</b></div>
    <div class="small" style="margin-top:6px"><b>Wins</b></div>${ul(R.wins)}<div class="small" style="margin-top:6px"><b>Misses</b></div>${ul(R.misses)}<div class="small" style="margin-top:6px"><b>Next month</b></div>${ul(R.next)}</div>`
    :`<p class="mut small">Arrives on the 1st of each month.</p>`;
  $('#mkRev').innerHTML=`<div class="card"><div class="two"><div><b style="font-size:22px">${q.reviews?q.reviews.total:'–'}</b><div class="small mut">Google reviews${q.reviews&&q.reviews.avg?` · ${(+q.reviews.avg).toFixed(1)} ★`:''}</div></div><div><b style="font-size:22px">${q.reviewClicks}</b><div class="small mut">taps on "Leave us a review"</div></div></div>
    <div class="small mut" style="margin-top:6px">Customers see a review button when their order is ready. New reviews get a drafted reply here every morning${q.reviews?'':' once Google is connected (Website → Google)'}.</div></div>`;
  $('#mkQ').innerHTML=q.pending.length?q.pending.map(card).join(''):`<p class="mut small">All caught up. 🎉 You'll get a phone alert when new drafts are ready.</p>`;
  if(q.done.length)$('#mkQ').insertAdjacentHTML('beforeend',`<details style="margin-top:8px"><summary class="small mut">Recently handled (${q.done.length})</summary>${q.done.map(x=>`<div class="small" style="margin:6px 0">${x.status==='skipped'?'⏭️ Skipped':'✅ Approved'} · ${KIND[x.kind]||x.kind}: ${esc((x.caption||x.title||x.text||x.subject||x.name||x.reply||x.message||'')).slice(0,70)}${x.credited!=null?` <span class="mut">· ${x.credited} credited</span>`:''}</div>`).join('')}</details>`);
  $('#mkQ').onclick=onQueueClick;
  $('#mkQ').onchange=async e=>{const f=e.target.closest('input[type=file]');if(!f||!f.files[0])return;
    const file=f.files[0],id=f.dataset.id;
    if(/^video\//.test(file.type)){
      if(file.size>60*1024*1024){alert('That video is over 60 MB. Trim it or pick a shorter one (Reels work best under 90 seconds).');return;}
      if(vids[id])URL.revokeObjectURL(vids[id].url);
      vids[id]={file,url:URL.createObjectURL(file)};delete photos[id];
      $(`#mkImg_${id}`).innerHTML=`<video src="${vids[id].url}" controls playsinline muted style="width:100%;max-height:calc(60vh / var(--tz,1));border-radius:12px;display:block;background:#000"></video><div class="small mut" style="margin-top:4px">Posts as a Reel (also shows in your feed).</div>`;return;}
    if(vids[id]){URL.revokeObjectURL(vids[id].url);delete vids[id];}
    try{photos[f.dataset.id]=await shrink(f.files[0]);const im=$(`#mkImg_${f.dataset.id}`);im.innerHTML=`<img src="${photos[f.dataset.id]}" alt="" style="width:100%;border-radius:12px;display:block">`;}catch(err){alert(err.message);}};
}
const KIND={ig:'📸 Instagram post',special:'📱 App special',gbp:'🗺️ Google post',newsletter:'✉️ Email to subscribers',winback:'💛 Win-back offer',boost:'🚀 Boost a post',outreach:'🤝 Outreach',review:'⭐ Google review reply'};
const OUT={influencer:'Food creator',press:'Local press',catering:'Catering prospect'};
const area=(x,f,v,rows,ro)=>`<textarea data-f="${f}" rows="${rows}" ${ro} style="width:100%">${esc(v||'')}</textarea>`;
const line=(f,v,ro,extra='')=>`<input data-f="${f}" value="${esc(v??'')}" ${ro} ${extra} style="width:100%;margin-top:8px">`;
const pic=x=>`<div id="mkImg_${x.id}" style="margin:8px 0">${vids[x.id]?`<video src="${vids[x.id].url}" controls playsinline muted style="width:100%;max-height:calc(60vh / var(--tz,1));border-radius:12px;display:block;background:#000"></video>`:photos[x.id]?`<img src="${photos[x.id]}" alt="" style="width:100%;border-radius:12px;display:block">`:x.imgUrl?`<img src="${esc(x.imgUrl)}" alt="" style="width:100%;border-radius:12px;display:block">`:x.kind==='ig'?`<div class="small warn" style="padding:16px;border:1.5px dashed currentColor;border-radius:12px;text-align:center">No menu photo yet. Add one to approve.</div>`:''}</div>`;
function card(x){
  const ro=!owner()?'disabled':'';
  let body='',ok='✅ Approve',extra='';
  if(x.kind==='ig'){body=`${pic(x)}${area(x,'caption',x.caption,7,ro)}<label class="small mut">Posts on <input type="datetime-local" data-f="postAt" value="${localInput(x.postAt)}" ${ro}></label>`;
    extra=`<label class="btn ghost sm" style="cursor:pointer">📷 ${x.imgUrl||photos[x.id]||vids[x.id]?'Change photo or video':'Add photo or video'}<input type="file" accept="image/*,video/*" data-id="${x.id}" hidden></label>`;}
  else if(x.kind==='special')body=`<div class="small mut">Shows in the customer app for 2 days and sends app users a phone notification.</div>${line('title',x.title,ro,'maxlength="60" style="font-weight:700"')}${area(x,'body',x.body,3,ro)}<label class="small mut">Starts <input type="datetime-local" data-f="startMs" value="${localInput(x.startMs)}" ${ro}></label>`;
  else if(x.kind==='gbp')body=`<div class="small mut">Posts on your Google Business page with an "Order online" button.</div>${pic(x)}${area(x,'text',x.text,5,ro)}`;
  else if(x.kind==='newsletter'){body=`<div class="small mut">Goes to everyone on your email list (needs customer emails turned on).</div>${line('subject',x.subject,ro,'style="font-weight:700"')}${area(x,'body',x.body,8,ro)}`;ok='✅ Approve & send';}
  else if(x.kind==='winback'){body=`<div class="small mut">For the <b>${x.count}</b> Rewards members who haven't ordered in 30–90 days. Each gets a credit in their Rewards, plus a note in the BBL app (and an email if customer emails are on).</div>
    <div class="two" style="margin-top:8px"><label class="small mut">Credit $<input type="number" data-f="amount" value="${x.amount}" min="1" max="20" step="1" ${ro}></label><label class="small mut">Good for (days)<input type="number" data-f="days" value="${x.days}" min="3" max="60" ${ro}></label></div>${area(x,'message',x.message,3,ro)}
    <div class="small mut">Most it could cost: $${(x.amount*x.count).toLocaleString()} if everyone uses it.</div>`;ok='✅ Approve & send';}
  else if(x.kind==='boost'){body=`<a href="${esc(x.link)}" target="_blank" rel="noopener" style="display:flex;gap:10px;align-items:center;color:inherit;text-decoration:none;margin:8px 0">${x.img?`<img src="${esc(x.img)}" alt="" style="width:64px;height:64px;object-fit:cover;border-radius:10px">`:''}<span class="small">${esc(x.cap)}</span></a>
    <div class="small">Suggested: <b>$${x.budget}</b> for <b>${x.days} days</b>, people within about 5 miles of Pasta Packs, goal "More profile visits".</div>
    <div class="small mut" style="margin-top:4px">Instagram only lets you pay from the app: open the post → <b>Boost post</b> → set the budget, then tap Done here.</div>`;ok='✅ Done, I boosted it';}
  else if(x.kind==='outreach'){body=`<div style="margin-top:6px"><b>${esc(x.name)}</b> <span class="small mut">· ${OUT[x.type]||''}${x.handle?' · '+esc(x.handle):''}</span></div>
    ${x.url?`<a class="small" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.url.replace(/^https:\/\//,'').slice(0,50))}</a>`:''}${area(x,'pitch',x.pitch,6,ro)}`;
    extra=`<button class="btn ghost sm" data-copy="${x.id}">📋 Copy message</button>${x.handle?`<a class="btn ghost sm" href="https://instagram.com/${esc(x.handle.replace('@',''))}" target="_blank" rel="noopener">Open Instagram</a>`:''}`;ok='✅ Sent it';}
  else if(x.kind==='review'){body=`<div style="margin-top:6px"><b>${'★'.repeat(x.stars||0)}${'☆'.repeat(5-(x.stars||0))}</b> <span class="small mut">${esc(x.reviewer)}</span></div><div class="small" style="margin:4px 0 8px">${esc(x.comment||'(no comment, just stars)')}</div>${area(x,'reply',x.reply,4,ro)}`;ok='✅ Post reply';}
  return `<div class="card" data-card="${x.id}" style="margin-bottom:12px"><div class="small"><b>${KIND[x.kind]||x.kind}</b>${x.item?` <span class="mut">· ${esc(x.item)}</span>`:''}</div>${body}
    ${x.why?`<div class="small mut" style="margin-top:6px">💡 ${esc(x.why)}</div>`:''}
    ${owner()?`<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn sm" data-ok="${x.id}">${ok}</button>${extra}<button class="btn ghost sm" data-skip="${x.id}">Skip</button></div>`:''}</div>`;
}
// Sends a video to the server in pieces (each under 1 MB) and returns its id, like the pop-up post maker.
async function uploadVideo(v,progress){
  if(v.id)return v.id;
  const PART=570000,n=Math.ceil(v.file.size/PART);let id='';
  for(let i=0;i<n;i++){
    progress(Math.round(i/n*100));
    const b64=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]||'');r.onerror=no;r.readAsDataURL(v.file.slice(i*PART,(i+1)*PART));});
    let tries=0;for(;;){try{const r=await growthApi('igVideoPart',{id,i,n,b64,type:v.file.type});id=r.id;break;}catch(x){if(++tries>=3)throw x;await new Promise(r=>setTimeout(r,1500));}}
  }
  v.id=id;return id;
}
async function onQueueClick(e){
  const c=e.target.closest('button[data-copy]');
  if(c){const t=$(`[data-card="${c.dataset.copy}"] [data-f="pitch"]`).value;try{await navigator.clipboard.writeText(t);c.textContent='✓ Copied';}catch(err){alert(t);}return;}
  const b=e.target.closest('button[data-ok],button[data-skip]');if(!b)return;
  const id=b.dataset.ok||b.dataset.skip;
  const body={id,decision:b.dataset.ok?'approve':'skip'};
  if(b.dataset.ok){
    document.querySelectorAll(`[data-card="${id}"] [data-f]`).forEach(f=>{body[f.dataset.f]=f.type==='datetime-local'?(f.value?new Date(f.value).getTime():0):f.value;});
    if(vids[id]){
      b.disabled=true;
      try{body.videoId=await uploadVideo(vids[id],p=>{b.textContent=`Uploading video… ${p}%`;});}
      catch(err){alert('The video didn\u2019t upload: '+err.message);b.disabled=false;b.textContent='✅ Approve';return;}
    } else if(photos[id])body.image=photos[id];
    const w=document.querySelector(`[data-card="${id}"] [data-f="amount"]`);
    if(w&&!confirm(`Send a $${w.value} credit to these members now?`))return;
  }
  b.disabled=true;const old=b.textContent;b.textContent=b.dataset.ok?'Working…':'Skipping…';
  try{const q=await growthApi('mktDecide',body);delete photos[id];if(vids[id]){URL.revokeObjectURL(vids[id].url);delete vids[id];}drawQueue(q);}catch(err){alert(err.message);b.disabled=false;b.textContent=old;}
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
