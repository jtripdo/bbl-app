// Team app → Gift Cards: look up a card, take it off at the counter, sell one at the counter,
// resend the email, and (managers) see what's outstanding.
import {$,esc,setView,topbar,S,growthApi} from './core.js';

const money=c=>'$'+(c/100).toFixed(2);
const when=ms=>new Date(ms).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const KIND={sent:'Sent to someone',saved:'Saved to Rewards',issue:'Bought',online:'Online order',kiosk:'Kiosk order',counter:'At the counter',adjust:'Adjusted',refund:'Refunded',void:'Voided'};

export function showGifts(){
  const mgr=S.role==='owner'||S.role==='manager';
  setView(topbar('Gift Cards')+`
  <div class="card">
    <label for="gcCode"><b>Look up a gift card</b></label>
    <div style="display:flex;gap:8px;margin-top:6px"><input id="gcCode" placeholder="GIFT-XXXX-XXXX" autocapitalize="characters" autocomplete="off" style="flex:1;margin:0;letter-spacing:.05em"><button class="btn" id="gcFind">Look up</button></div>
    <div id="gcOut"></div>
  </div>
  <div class="sec">Sell a gift card at the counter</div>
  <div class="card"><p class="mut small">1) Ring it up in Square as a custom amount named <b>BBL Gift Card</b> (no tax) and take payment. 2) Then make the card here. It's emailed to them if you add an email, and the code shows here to write down.</p>
    <div class="two"><input id="gsAmt" type="number" inputmode="decimal" min="5" max="500" placeholder="Amount ($)"><input id="gsTo" maxlength="60" placeholder="For (name)"></div>
    <input id="gsEmail" type="email" maxlength="120" placeholder="Their email (optional)">
    <div class="two"><input id="gsFrom" maxlength="60" placeholder="From (buyer's name)"><input id="gsMsg" maxlength="240" placeholder="Message (optional)"></div>
    <div id="gsBonusRow" hidden><p class="small" style="margin:8px 0 4px"><b>🎁 Holiday bonus is on.</b> The buyer gets a bonus card. Add their email or phone so they get it:</p>
    <div class="two"><input id="gsBEmail" type="email" maxlength="120" placeholder="Buyer's email"><input id="gsBPhone" type="tel" maxlength="16" placeholder="Buyer's phone (Rewards)"></div></div>
    <button class="btn full" id="gsGo">Make gift card</button><div id="gsOut" class="small"></div></div>
  ${S.role==='owner'?`<div class="sec">Holiday bonus</div><div class="card" id="gbSet"><p class="mut small">Loading…</p></div>`:''}
  ${mgr?`<div class="sec">Overview</div><div class="card" id="gcSum"><p class="mut small">Loading…</p></div>`:''}`);
  $('#gcFind').onclick=()=>lookup($('#gcCode').value);
  $('#gcCode').onkeydown=e=>{if(e.key==='Enter')lookup($('#gcCode').value);};
  $('#gsGo').onclick=sell;
  if(mgr)summary();
  growthApi('giftPromo').then(p=>{const r=$('#gsBonusRow');if(r)r.hidden=!p.on;}).catch(()=>{});
}

async function lookup(code){
  code=String(code||'').trim();if(!code)return;
  const out=$('#gcOut');out.innerHTML='<p class="mut small">Looking it up…</p>';
  try{
    const g=await growthApi('giftLookup',{code});
    const owner=S.role==='owner';
    out.innerHTML=`<div style="margin-top:12px;padding:14px;border-radius:14px;background:#1F1A14;color:#FBF8F2">
      <div class="small" style="color:#F4B931;letter-spacing:.14em">${esc(g.code)}${g.bonus?' · BONUS':''}${g.status!=='active'?' · '+esc(g.status.toUpperCase()):''}</div>
      ${g.bonus?`<div class="small" style="color:#E3D6B6">${g.validFrom?'Good from '+esc(g.validFrom):''}${g.validFrom&&g.validTo?' to ':''}${g.validTo?(g.validFrom?'':'Good until ')+esc(g.validTo):''}${g.note?' · '+esc(g.note):''}</div>`:''}
      <div style="font-size:34px;font-weight:800;margin:4px 0">${money(g.balance)} <span style="font-size:15px;font-weight:500;color:#E3D6B6">of ${money(g.initial)}</span></div>
      <div class="small" style="color:#E3D6B6">${g.to&&g.to.name?'For '+esc(g.to.name):''}${g.to&&g.to.email?' · '+esc(g.to.email):''}${g.from&&g.from.name?' · from '+esc(g.from.name):''}</div></div>
    ${g.status==='active'&&g.balance>0&&!g.note?`<label class="small" style="margin-top:12px;display:block"><b>Use it at the counter</b></label>
      <div style="display:flex;gap:8px"><input id="guAmt" type="number" inputmode="decimal" step="0.01" min="0.01" placeholder="Amount to take off ($)" style="flex:1;margin:0"><button class="btn" id="guGo">Take off</button></div>
      <p class="mut small">Then in Square, tender that amount as <b>Other Gift Card</b>.</p><div id="guOut" class="small"></div>`:''}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn ghost sm" id="grGo">Resend email</button>${owner?'<button class="btn ghost sm" id="gaGo">Adjust balance</button><button class="btn ghost sm" id="gvGo">Void card</button>':''}</div>
    <div id="gxOut" class="small"></div>
    <div class="sec" style="margin-top:14px">History</div>
    ${(g.history||[]).map(h=>`<div style="display:flex;justify-content:space-between;gap:8px;padding:8px 0;border-top:1px solid var(--line,#eee)"><span>${esc(KIND[h.kind]||h.kind)}${h.by&&h.kind!=='issue'?` · <span class="mut">${esc(h.by)}</span>`:''}${h.note?` · <span class="mut">${esc(h.note)}</span>`:''}<br><span class="mut small">${when(h.at)}</span></span><b style="color:${h.amt<0?'#C8553D':'inherit'}">${h.amt<0?'−':'+'}${money(Math.abs(h.amt))}</b></div>`).join('')}`;
    const gu=$('#guGo');if(gu)gu.onclick=async()=>{const a=+$('#guAmt').value;if(!(a>0))return;gu.disabled=true;
      try{const r=await growthApi('giftUse',{code:g.code,amount:a});$('#guOut').innerHTML=`<span class="good">Took off ${money(r.took)}. ${money(r.left)} left.</span> Now tender ${money(r.took)} in Square as Other Gift Card.`;setTimeout(()=>lookup(g.code),1500);}
      catch(e){$('#guOut').innerHTML=`<span class="bad">${esc(e.message)}</span>`;gu.disabled=false;}};
    $('#grGo').onclick=async()=>{const e=prompt('Send to which email?',(g.to&&g.to.email)||'');if(e===null)return;
      try{await growthApi('giftResend',{code:g.code,email:e});$('#gxOut').innerHTML='<span class="good">Sent.</span>';}catch(x){$('#gxOut').innerHTML=`<span class="bad">${esc(x.message)}</span>`;}};
    const ga=$('#gaGo');if(ga)ga.onclick=async()=>{const a=prompt('Add or remove how much? Use a minus sign to remove (e.g. -5).');if(!a)return;const note=prompt('Why? (shows in history)')||'';
      try{await growthApi('giftAdjust',{code:g.code,amount:+a,note});lookup(g.code);}catch(x){$('#gxOut').innerHTML=`<span class="bad">${esc(x.message)}</span>`;}};
    const gv=$('#gvGo');if(gv)gv.onclick=async()=>{if(!confirm(`Void ${g.code}? It won't work anymore. This can't be undone here.`))return;
      try{await growthApi('giftAdjust',{code:g.code,void:true,note:'voided'});lookup(g.code);}catch(x){$('#gxOut').innerHTML=`<span class="bad">${esc(x.message)}</span>`;}};
  }catch(e){out.innerHTML=`<p class="bad small" style="margin-top:10px">${esc(e.message)}</p>`;}
}

async function sell(){
  const b=$('#gsGo'),out=$('#gsOut');
  const amount=+$('#gsAmt').value;
  if(!(amount>=5&&amount<=500)){out.innerHTML='<span class="bad">Enter an amount from $5 to $500.</span>';return;}
  b.disabled=true;out.textContent='Making it…';
  try{
    const r=await growthApi('giftSell',{amount,toName:$('#gsTo').value,toEmail:$('#gsEmail').value,fromName:$('#gsFrom').value,message:$('#gsMsg').value,buyerEmail:$('#gsBEmail').value,buyerPhone:$('#gsBPhone').value});
    out.innerHTML=`<div style="margin-top:10px;padding:12px;border-radius:12px;background:#F4B931;color:#1F1A14"><div class="small">Gift card code</div><div style="font-size:24px;font-weight:800;letter-spacing:.06em">${esc(r.code)}</div><div class="small">${r.emailed?'Emailed to them.':'Write this code down for them.'}</div></div>${r.bonus?`<div style="margin-top:8px;padding:12px;border-radius:12px;background:#1F1A14;color:#FBF8F2"><div class="small" style="color:#F4B931">Buyer's ${money(r.bonus.amount)} bonus card</div><div style="font-size:22px;font-weight:800;letter-spacing:.06em">${esc(r.bonus.code)}</div><div class="small">${r.bonus.saved?'Saved to their Rewards. ':''}${r.bonus.emailed?'Emailed to them. ':'Write this down for them. '}${esc(r.bonus.when)}</div></div>`:''}`;
    ['gsAmt','gsTo','gsEmail','gsFrom','gsMsg','gsBEmail','gsBPhone'].forEach(id=>$('#'+id).value='');
    if($('#gcSum'))summary();
  }catch(e){out.innerHTML=`<span class="bad">${esc(e.message)}</span>`;}
  b.disabled=false;
}

async function summary(){
  try{
    const s=await growthApi('giftSummary');
    const p=s.promo||{};
    const pAct=$('#gsBonusRow');if(pAct)pAct.hidden=!p.live;
    if($('#gbSet'))drawPromo(p);
    $('#gcSum').innerHTML=`${s.bonusCount?`<p class="small" style="margin:0 0 10px">🎁 <b>${s.bonusCount} bonus cards</b> given (${money(s.bonusGiven)}). ${money(s.bonusOut)} of bonus money can still be used. Not counted below since nobody paid for it.</p>`:''}<div class="two"><div><div class="mut small">Still to be spent</div><div style="font-size:26px;font-weight:800">${money(s.outstanding)}</div></div><div><div class="mut small">Sold (${s.count} cards)</div><div style="font-size:26px;font-weight:800">${money(s.sold)}</div></div></div>
      <p class="mut small">"Still to be spent" is money you've collected that customers can still use. Your accountant may call it a gift card liability.</p>
      ${s.recent.map(g=>`<button class="link" data-code="${esc(g.code)}" style="display:flex;width:100%;justify-content:space-between;padding:8px 0;border-top:1px solid var(--line,#eee);text-align:left"><span>${esc(g.code)}<br><span class="mut small">${esc(g.to||'')} · ${g.bonus?'bonus':g.source==='counter'?'counter':g.source==='sent'?'sent from Rewards':'online'} · ${new Date(g.createdMs).toLocaleDateString()}</span></span><b>${money(g.balance)}<span class="mut small"> / ${money(g.initial)}</span></b></button>`).join('')||'<p class="mut small">No gift cards yet.</p>'}`;
    $('#gcSum').querySelectorAll('[data-code]').forEach(x=>x.onclick=()=>{$('#gcCode').value=x.dataset.code;lookup(x.dataset.code);scrollTo({top:0,behavior:'smooth'});});
  }catch(e){$('#gcSum').innerHTML=`<p class="bad small">${esc(e.message)}</p>`;}
}

// Owner: holiday bonus (buy a gift card, get a % bonus card for yourself).
function drawPromo(p){
  const el=$('#gbSet');
  el.innerHTML=`<label style="display:flex;gap:10px;align-items:center;font-weight:600"><input type="checkbox" id="gbOn" ${p.on?'checked':''} style="width:auto;margin:0"> Give a bonus card with every gift card bought</label>
    <p class="mut small">${p.live?'<span class="good">Live now</span> on the website and at the counter.':p.on?'On, but the offer end date has passed.':'Off.'}</p>
    <label class="small">Bonus (% of the gift card)</label><input id="gbPct" type="number" min="1" max="100" value="${p.pct||20}">
    <label class="small">Offer ends (last day to buy)</label><input id="gbEnd" type="date" value="${esc(p.endsOn||'')}" style="width:100%;box-sizing:border-box">
    <label style="display:flex;gap:10px;align-items:center;font-weight:600;margin-top:10px"><input type="checkbox" id="gbNow" ${p.useFrom?'':'checked'} style="width:auto;margin:0"> Bonus can be used right away</label>
    <div id="gbFromRow" ${p.useFrom?'':'hidden'}><label class="small">Bonus works starting</label><input id="gbFrom" type="date" value="${esc(p.useFrom||'')}" style="width:100%;box-sizing:border-box"></div>
    <label class="small">Bonus works until</label><input id="gbTo" type="date" value="${esc(p.useTo||'')}" style="width:100%;box-sizing:border-box">
    <button class="btn full" id="gbSave">Save</button><div id="gbMsg" class="small"></div>`;
  $('#gbNow').onchange=()=>{$('#gbFromRow').hidden=$('#gbNow').checked;};
  $('#gbSave').onclick=async()=>{const b=$('#gbSave');b.disabled=true;
    try{const r=await growthApi('giftPromoSet',{on:$('#gbOn').checked,pct:+$('#gbPct').value,endsOn:$('#gbEnd').value,useFrom:$('#gbNow').checked?'':$('#gbFrom').value,useTo:$('#gbTo').value});
      drawPromo(r);$('#gbMsg').innerHTML=`<span class="good">Saved.</span>`;const row=$('#gsBonusRow');if(row)row.hidden=!r.live;}
    catch(e){$('#gbMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;b.disabled=false;}};
}
