// Team app: BBL Rewards — look up members, add register sales, redeem, adjust, email the list.
import {auth,S,$,esc,setView,topbar} from './core.js';

const FN='https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/loyaltyAdmin';
async function api(action,body={}){
  const h={'Content-Type':'application/json'};
  if(auth.currentUser)h.Authorization='Bearer '+(await auth.currentUser.getIdToken());
  const r=await fetch(FN,{method:'POST',headers:h,body:JSON.stringify({action,...body})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(d.error||'Something went wrong. Please try again.');
  return d;
}
const isMgr=()=>S.role==='owner'||S.role==='manager';
const money=c=>'$'+((c||0)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const ago=ms=>{if(!ms)return'—';const d=Math.floor((Date.now()-ms)/86400000);return d<1?'today':d===1?'yesterday':d<30?d+' days ago':new Date(ms).toLocaleDateString();};
const STYLE=`<style>
.ly-kpis{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px}
.ly-kpi{background:var(--card);border-radius:18px;padding:14px 16px;box-shadow:var(--shadow)}
.ly-kpi b{display:block;font-size:26px;letter-spacing:-.02em}
.ly-row{display:flex;align-items:center;gap:10px;background:var(--card);border-radius:16px;padding:12px 14px;margin-bottom:8px;box-shadow:var(--shadow);cursor:pointer}
.ly-row .t{flex:1}.ly-pts{font-size:20px;font-weight:800}
.ly-big{font-size:54px;font-weight:800;letter-spacing:-.03em;line-height:1}
.ly-bar{height:10px;border-radius:999px;background:var(--card2);overflow:hidden;margin:8px 0}
.ly-bar i{display:block;height:100%;background:var(--acc)}
.ly-h td{padding:8px 4px;border-top:1px solid var(--line);font-size:14px;vertical-align:top}
.ly-h td:last-child{text-align:right;font-weight:700;white-space:nowrap}
.bad{color:#ef8a6f}.good{color:var(--ok)}
</style>`;

export function showLoyalty(){
  setView(STYLE+topbar('BBL Rewards')+`
  <div class="ly-kpis"><div class="ly-kpi"><span class="mut small">Members</span><b id="k1">…</b></div><div class="ly-kpi"><span class="mut small">Pop-up email list</span><b id="k2">…</b></div></div>
  <input id="lq" placeholder="Phone number or name" inputmode="search" maxlength="40">
  <div id="ll"><p class="mut">Loading…</p></div>
  <details class="add" id="ljoin"><summary>+ Sign up a customer</summary><div>
    <input id="jn" placeholder="Name" maxlength="40"><input id="jp" type="tel" placeholder="Phone" maxlength="16"><input id="je" type="email" placeholder="Email" maxlength="80">
    <button class="btn" id="jgo">Sign up (+25 points)</button><p id="jm" class="small"></p></div></details>
  ${S.role==='owner'?`<details class="add" id="lsw"><summary>⚙️ Customer emails (owner)</summary><div>
    <p class="mut small" id="swready"></p>
    <label class="ib" style="gap:8px;margin:6px 0"><input type="checkbox" id="swc" style="width:auto"> Rewards codes (lets customers use rewards and credit at the kiosk and online)</label>
    <label class="ib" style="gap:8px;margin:6px 0"><input type="checkbox" id="swa" style="width:auto"> All other emails: welcome, birthday, credit earned, order ready + review, pop-up alerts</label>
    <button class="btn" id="swgo">Save</button><p id="swmsg" class="small"></p></div></details>`:''}
  ${isMgr()?`<details class="add" id="lmail"><summary>✉️ Email the pop-up list</summary><div>
    <input id="ms" placeholder="Subject (e.g. Double points this Saturday!)" maxlength="90">
    <textarea id="mm" rows="6" placeholder="Your message" maxlength="3000"></textarea>
    <button class="btn" id="mgo">Send to everyone on the list</button><p id="mmsg" class="small"></p></div></details>`:''}`);
  let seq=0;
  const search=async()=>{
    const my=++seq;const q=$('#lq').value.trim();
    try{const r=await api('search',{q});if(my!==seq)return;
      $('#ll').innerHTML=r.members.length?(q?'':'<div class="sec">Top regulars</div>')+r.members.map(m=>`<div class="ly-row" data-ph="${esc(m.phone)}"><div class="t"><b>${esc(m.name||m.pretty)}</b><div class="mut small">${esc(m.pretty)} · ${m.visits} visit${m.visits===1?'':'s'} · last ${esc(ago(m.lastVisit))}</div></div><div class="ly-pts">${m.points}</div></div>`).join('')
        :`<p class="mut">${q?'No member found. Sign them up below.':'No members yet.'}</p>`;
    }catch(e){if(my===seq)$('#ll').innerHTML=`<p class="bad">${esc(e.message)}</p>`;}
  };
  api('stats').then(s=>{$('#k1').textContent=s.members;$('#k2').textContent=s.subscribers;}).catch(()=>{$('#k1').textContent='—';$('#k2').textContent='—';});
  search();
  let t;$('#lq').oninput=()=>{clearTimeout(t);t=setTimeout(search,350);};
  $('#ll').onclick=e=>{const r=e.target.closest('[data-ph]');if(r)showMember(r.dataset.ph);};
  $('#jgo').onclick=async()=>{
    $('#jgo').disabled=true;$('#jm').textContent='';
    try{const r=await api('join',{name:$('#jn').value.trim(),phone:$('#jp').value,email:$('#je').value.trim(),alerts:true});showMember(r.member.phone);}
    catch(e){$('#jm').innerHTML=`<span class="bad">${esc(e.message)}</span>`;$('#jgo').disabled=false;}
  };
  if(S.role==='owner'){
    const show=r=>{$('#swc').checked=r.codes;$('#swa').checked=r.auto;$('#swready').innerHTML=r.ready?'Email service is connected. Nothing is sent while these are off.':'<span class="bad">Email service key isn\'t set up yet (BREVO_API_KEY).</span> You can still set these now.';};
    api('emailGet').then(show).catch(()=>{});
    $('#swgo').onclick=async()=>{try{show(await api('emailSet',{codes:$('#swc').checked,auto:$('#swa').checked}));$('#swmsg').innerHTML='<span class="good">Saved.</span>';}catch(e){$('#swmsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}};
  }
  if(isMgr())$('#mgo').onclick=async()=>{
    const subject=$('#ms').value.trim(),message=$('#mm').value.trim();
    if(!subject||!message){$('#mmsg').innerHTML='<span class="bad">Add a subject and a message.</span>';return;}
    if(!confirm(`Email "${subject}" to everyone on the pop-up list?`))return;
    $('#mgo').disabled=true;$('#mmsg').textContent='Sending…';
    try{const r=await api('broadcast',{subject,message});$('#mmsg').innerHTML=`<span class="good">Sent to ${r.sent} people.</span>`;$('#ms').value='';$('#mm').value='';}
    catch(e){$('#mmsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}
    $('#mgo').disabled=false;
  };
}

async function showMember(phone){
  setView(STYLE+topbar('Rewards member','loyalty')+`<div id="lm"><p class="mut">Loading…</p></div>`);
  const draw=(d)=>{
    const m=d.member,R=100;
    $('#lm').innerHTML=`<div class="card"><b style="font-size:18px">${esc(m.name||'Member')}</b><div class="mut small">${esc(m.pretty)} · ${esc(m.email)}</div>
      <div class="ly-big" style="margin-top:10px">${m.points}</div><div class="mut small">points</div>
      <div class="ly-bar"><i style="width:${Math.min(100,m.points/R*100)}%"></i></div>
      <div class="small">${m.points>=R?'<b class="good">Has a free biscuit sandwich ready</b>':`${R-m.points} to a free biscuit sandwich`}</div>
      ${m.credit>0?`<div style="margin-top:8px"><b style="font-size:20px">${money(m.credit)}</b> catering credit <span class="mut small">· next expires ${new Date(m.creditExpires).toLocaleDateString()}</span></div>`:''}
      <div class="mut small" style="margin-top:6px">${m.visits} visits · ${money(m.spent)} spent · joined ${esc(ago(m.joinedAt))}${m.birthday?` · birthday ${esc(m.birthday.replace('-','/'))}`:''} · friend code ${esc(m.refCode)}</div></div>
    <div class="card"><b>Register sale</b><p class="mut small" style="margin:2px 0 8px">Rang them up on the Square register? Add the sale total so they earn points.</p>
      <div class="two"><input id="sa" inputmode="decimal" placeholder="$ total before tax"><label class="ib" style="gap:6px"><input type="checkbox" id="sp" style="width:auto"> At a pop-up (2×)</label></div>
      <button class="btn" id="sgo">Add points</button>
      ${m.points>=R?'<button class="btn ghost" id="rgo">Redeem free biscuit sandwich (−100)</button>':''}<p id="smsg" class="small"></p></div>
    ${m.credit>0?`<div class="card"><b>Use credit at the register</b><p class="mut small" style="margin:2px 0 8px">Up to <b>$20 or half the ticket</b>, whichever is less. Take it off their Square ticket as a discount, then record it here. Not for catering.</p>
      <input id="ca" inputmode="decimal" placeholder="$ amount (max ${money(Math.min(m.credit,2000))})"><button class="btn" id="cgo">Use credit</button><p id="cmsg" class="small"></p></div>`:''}
    ${isMgr()?`<details class="add"><summary>Adjust points or add credit (managers)</summary><div><div class="two"><input id="ad" inputmode="numeric" placeholder="Points: +20 or -20"><input id="ar" placeholder="Reason" maxlength="80"></div><button class="btn" id="ago">Save points</button>
      <div class="two" style="margin-top:10px"><input id="cd" inputmode="decimal" placeholder="Credit $ to add"><input id="cr" placeholder="Reason" maxlength="80"></div><button class="btn" id="cadd">Add credit</button><p id="amsg" class="small"></p></div></details>`:''}
    <div class="sec">History</div><div class="card"><table style="width:100%;border-collapse:collapse" class="ly-h">${d.history.map(h=>`<tr><td>${esc(h.reason)}<div class="mut small">${h.at?new Date(h.at).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):''}${h.by?' · '+esc(h.by):''}</div></td><td class="${(h.credit||h.delta)<0?'bad':'good'}">${h.credit?`${h.credit>0?'+':'−'}${money(Math.abs(h.credit))}`:`${h.delta>0?'+':''}${h.delta}`}</td></tr>`).join('')}</table></div>`;
    const busy=(id,msg)=>{$('#'+id).innerHTML=msg;};
    $('#sgo').onclick=async()=>{busy('smsg','Saving…');try{draw(await api('sale',{phone:m.phone,amount:$('#sa').value.replace(/[^0-9.]/g,''),popup:$('#sp').checked}));}catch(e){busy('smsg',`<span class="bad">${esc(e.message)}</span>`);}};
    if($('#rgo'))$('#rgo').onclick=async()=>{if(!confirm('Give them a free biscuit sandwich and take 100 points?'))return;try{draw(await api('redeem',{phone:m.phone}));}catch(e){busy('smsg',`<span class="bad">${esc(e.message)}</span>`);}};
    if($('#cgo'))$('#cgo').onclick=async()=>{try{draw(await api('useCredit',{phone:m.phone,amount:$('#ca').value.replace(/[^0-9.]/g,'')}));}catch(e){busy('cmsg',`<span class="bad">${esc(e.message)}</span>`);}};
    if($('#cadd'))$('#cadd').onclick=async()=>{try{draw(await api('addCredit',{phone:m.phone,amount:$('#cd').value.replace(/[^0-9.]/g,''),reason:$('#cr').value}));}catch(e){busy('amsg',`<span class="bad">${esc(e.message)}</span>`);}};
    if($('#ago'))$('#ago').onclick=async()=>{try{draw(await api('adjust',{phone:m.phone,delta:$('#ad').value,reason:$('#ar').value}));}catch(e){busy('amsg',`<span class="bad">${esc(e.message)}</span>`);}};
  };
  try{draw(await api('member',{phone}));}catch(e){$('#lm').innerHTML=`<p class="bad">${esc(e.message)}</p>`;}
}
