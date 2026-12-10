// Catering quotes: paste a customer's email → draft quote → manager approves → branded menu emailed → customer approves → pays.
import {overlay,db,S,$,esc,sub,dd,setView,topbar,collection,onSnapshot,growthApi} from './core.js';
import {addressAuto} from './addr.js';

const money=c=>'$'+(Math.round(c)/100).toFixed(2);
const STYLE=`<style>
.q-row{display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line)}.q-row .t{flex:1}
.q-step{display:flex;align-items:center;gap:6px}.q-step button{width:36px;height:36px;border-radius:50%;border:0;background:var(--card2);color:var(--ink);font-size:20px;font-weight:700}
.q-step b{min-width:28px;text-align:center}
.q-tot{font-size:22px;font-weight:800;text-align:right;margin:8px 0}
.q-st{font-size:12px;font-weight:700;padding:3px 9px;border-radius:99px;background:var(--card2)}.q-st.paid{background:var(--ok);color:#111}.q-st.ok{background:#F4B931;color:#1F1A14}.q-st.chg{background:#b5452c;color:#fff}
.q-ai{border:2px solid var(--acc)}.q-ai li{margin:3px 0}.q-hl{outline:2px solid #F4B931;border-radius:8px}
</style>`;

export function showQuotes(){
  setView(STYLE+topbar('Catering Quotes','bo')+`<p class="mut small">Build a custom quote and send the customer a link to pay by card, or they can choose to pay by check. Once they pay (or you mark a check paid), it lands on the Events calendar and the kitchen screen like any catering order. Deleted quotes keep the customer in <button class="link" data-go="bocater">Catering Customers</button>.</p>
    <button class="btn full" id="qMail">✉️ Quote from a customer's email</button><button class="btn ghost full" id="qNew" style="margin-top:8px">+ New quote by hand</button><div id="qRep"></div><div class="sec">Sent quotes</div><div id="qList"><p class="mut">Loading…</p></div>`);
  $('#qNew').onclick=()=>newQuote();$('#qMail').onclick=fromEmail;repliesCard();
  let all=[];
  sub(onSnapshot(collection(db,'quotes'),s=>{
    all=s.docs.map(dd);const list=all.filter(q=>!q.archived).sort((a,b)=>(b.atMs||0)-(a.atMs||0)).slice(0,50);
    const st=q=>q.status==='paid'?['paid',q.completedAt||q.thanksAt?'Complete ✓':q.paidBy==='check'?'PAID · check':'PAID']:q.payBy==='check'&&(q.payByAt||0)>=Math.max(q.replyAt||0,q.changeAt||0)?['ok','Paying by check · not paid']:(q.replyAt||0)>Math.max(q.approvedAt||0,q.changeAt||0)?['chg','Replied']:(q.changes||[]).length&&(q.changeAt||0)>(q.approvedAt||0)?['chg','Changes asked']:q.approvedAt?['ok','Approved · not paid']:q.viewedAt?['','Viewed']:['','Sent'];
    $('#qList').innerHTML=list.length?list.map(q=>`<div class="card">${q.fuDue&&q.status!=='paid'?`<button class="btn sm" data-open="${q.id}" style="width:100%;margin-bottom:8px;background:${q.fuDue.waiting?'#ef8a6f':'var(--acc,#F4B931)'}">${q.fuDue.waiting?'✉️ They wrote back. Answer them ›':'⏰ Follow-up due. Tap to send ›'}</button>`:''}<div class="ih" data-open="${q.id}" style="cursor:pointer"><b>${esc(q.name)}${q.company?` <span class="mut small">· ${esc(q.company)}</span>`:''}</b><span class="q-st ${st(q)[0]}">${st(q)[1]}</span></div>
      <div class="mut small">${esc(q.date)} ${esc(q.time)} · ${q.people} people · ${q.method==='delivery'?'Delivery':'Pickup'} · <b>${money(q.total)}</b></div>
      <div class="mut small">${(q.lines||[]).map(l=>`${l.qty}× ${esc(l.name)}`).join(', ')}</div>
      ${convo(q)}
      <button class="btn ghost sm" data-open="${q.id}" style="margin-top:8px">Open: history, follow-ups &amp; message ›</button>
      ${q.status!=='paid'?`<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">${q.view?`<a class="btn sm" href="${esc(q.view)}&preview=1" target="_blank" rel="noopener">View menu</a>`:''}<button class="btn ghost sm" data-edit="${q.id}">Edit &amp; resend</button>${q.phone?`<a class="btn sm" href="sms:${esc(q.phone)}&body=${encodeURIComponent(`Hi ${q.name.split(' ')[0]}, here's your {{brand.name}} catering quote (${money(q.total)}). Review & pay here: ${q.url}`)}">Text link</a>`:''}<button class="btn ghost sm" data-copy="${esc(q.url)}">Copy link</button><button class="btn sm" data-chk="${q.id}">Mark paid by check</button></div>`
        :q.completedAt||q.thanksAt?`<p class="small good" style="margin:8px 0 0">${q.completedAt?'Complete. Thank-you email sent':'Thank-you email sent automatically the day after'}${q.thanksCode?` with team code <b>${esc(q.thanksCode)}</b> (15% off, once per person)`:''}.</p>`
        :`<p class="small mut" style="margin:8px 0 4px">${q.paidBy==='check'?`Paid by check${q.checkNo?' #'+esc(q.checkNo):''}. It's on the Events calendar and in Back Office → Other sales. `:''}When the catering is done:</p><button class="btn sm" data-done="${q.id}">Mark complete &amp; send thank-you</button>`}
      <p style="margin:8px 0 0"><button class="link" data-del="${q.id}" style="color:#ef8a6f">Delete quote</button></p>
      ${q.emailError?`<div class="small bad">Email didn't send: ${esc(q.emailError)}</div>`:''}</div>`).join(''):'<p class="mut small">No quotes yet.</p>';
  }));
  $('#qList').onclick=async e=>{
    const ck=e.target.closest('[data-chk]');
    if(ck){const q=all.find(x=>x.id===ck.dataset.chk);if(!q)return;const no=prompt(`Mark ${q.name}'s quote (${money(q.total)}) as PAID by check?\n\nType the check number (or leave it empty) and tap OK.`,'');if(no===null)return;
      ck.disabled=true;try{await growthApi('quotePaidCheck',{id:q.id,checkNo:no});}catch(x){alert(x.message);ck.disabled=false;}return;}
    const dn=e.target.closest('[data-done]');
    if(dn){const q=all.find(x=>x.id===dn.dataset.done);if(!q)return;if(!confirm(`Mark this catering complete and email ${q.email} the thank-you?\n\nIt has a Google review link, Catering Rewards, and a 15% off code their team can each use once.`))return;
      dn.disabled=true;dn.textContent='Sending…';try{await growthApi('quoteComplete',{id:q.id});}catch(x){alert(x.message);dn.disabled=false;dn.textContent='Mark complete & send thank-you';}return;}
    const o=e.target.closest('[data-open]');if(o){const q=all.find(x=>x.id===o.dataset.open);if(q)openQuote(q,()=>all.find(x=>x.id===q.id));return;}
    const d=e.target.closest('[data-del]');
    if(d){if(!confirm('Delete this quote? Its pay link stops working. The customer stays in Catering Customers so you can still email or text them.'))return;d.disabled=true;try{await growthApi('quoteDelete',{id:d.dataset.del});}catch(x){alert(x.message);d.disabled=false;}return;}
    const ed=e.target.closest('[data-edit]');if(ed){const q=all.find(x=>x.id===ed.dataset.edit);if(q)newQuote({...q,phone:String(q.phone||'').replace(/\D/g,'').slice(-10),custom:(q.items||[]).filter(l=>!l.variationId).map(l=>({name:l.name,qty:l.qty,price:l.price??(l.unit/100)})),lines:(q.items||[]).filter(l=>l.variationId).map(l=>({variationId:l.variationId,qty:l.qty})),deliveryFee:q.deliveryFee,discount:q.discount},ed.dataset.edit);return;}
    const c=e.target.closest('[data-copy]');if(!c)return;try{await navigator.clipboard.writeText(c.dataset.copy);c.textContent='Copied!';}catch(x){prompt('Copy this link:',c.dataset.copy);}};
}

async function newQuote(pre=null,replaces=''){
  const P=pre||{};
  setView(STYLE+topbar(replaces?'Edit & resend':'New Quote','boquote')+`${P.summary||(P.questions||[]).length?`<div class="card q-ai"><b>${esc(P.from||'From the email')}</b><p class="small" style="margin:4px 0">${esc(P.summary||'')}</p>
      ${(P.questions||[]).length?`<div class="small"><b>Check with the customer:</b><ul style="margin:4px 0;padding-left:18px">${P.questions.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`:''}
      <div class="small mut">Everything below is a draft. Fix anything that's off, then approve.</div></div>`:''}
    ${replaces?'<p class="small mut">Sending this replaces the old quote: its menu and pay link stop working.</p>':''}<div class="card">
    <input id="qn" placeholder="Customer name" maxlength="60"><input id="qco" placeholder="Company (optional)" maxlength="60">
    <div class="two"><input id="qe" type="email" placeholder="Email" maxlength="80"><input id="qp" type="tel" placeholder="Phone (for texting)" maxlength="20"></div>
    <div class="two"><input id="qd" type="date"><input id="qt" type="time" value="11:00"></div>
    <div class="two"><input id="qppl" type="number" min="1" placeholder="How many people"><select id="qm"><option value="pickup">Pickup</option><option value="delivery">Delivery</option></select></div>
    <div id="qdel" style="display:none"><input id="qa" placeholder="Delivery address" maxlength="160"><input id="qf" type="number" step="0.01" placeholder="Delivery fee $"><p class="mut small" id="qfNote" style="margin:2px 0 8px">Fee fills in from the address: free within 10 mi of the counter, then $20 / $35 / $50; free on food orders $300+. You can change it.</p></div>
    <textarea id="qnotes" rows="2" placeholder="Notes for the kitchen (optional)" maxlength="400"></textarea></div>
    <div class="sec">Menu</div><div class="card" id="qItems"><p class="mut small">Loading the catering menu…</p></div>
    <div class="sec">Custom items</div><div class="card"><div id="qCustom"></div><button class="btn ghost sm" id="qAdd">+ Add a custom item</button></div>
    <div class="card"><div class="two"><input id="qdisc" type="number" step="0.01" placeholder="Discount $ (optional)"><input id="qdn" placeholder="Discount name" maxlength="40"></div>
    <div class="q-tot" id="qTot">$0.00 <span class="mut small">+ tax</span></div>
    <label class="ib" style="gap:8px;margin:6px 0"><input type="checkbox" id="qmail" style="width:auto" checked> Email the branded menu to the customer</label>
    <label class="mut small" style="display:block;margin-top:10px">Note to the customer, shown at the top of their menu</label><textarea id="qintro" rows="3" maxlength="600" placeholder="Thanks for thinking of us for your team breakfast! Here's what we put together…"></textarea>
    <button class="btn full" id="qGo">Approve &amp; send menu</button><p id="qMsg" class="small"></p></div>`);
  addressAuto($('#qa'));
  const qty={},custom=[];let menu={items:[],deliveryFee:2500};
  const total=()=>{let t=0;menu.items.forEach(i=>i.variations.forEach(v=>{t+=(qty[v.id]||0)*(v.price||0);}));custom.forEach(c=>{t+=Math.round((Number(c.price)||0)*100)*(Number(c.qty)||0);});
    if($('#qm').value==='delivery')t+=Math.round((Number($('#qf').value)||0)*100);t-=Math.round((Number($('#qdisc').value)||0)*100);$('#qTot').innerHTML=`${money(Math.max(0,t))} <span class="mut small">+ tax</span>`;};
  const drawItems=()=>{$('#qItems').innerHTML=menu.items.length?menu.items.flatMap(i=>i.variations.map(v=>`<div class="q-row"><div class="t"><b>${esc(i.name)}</b>${v.name&&v.name!=='Regular'?` <span class="mut small">${esc(v.name)}</span>`:''}<div class="mut small">${money(v.price||0)}</div></div><div class="q-step"><button data-m="${v.id}">−</button><b>${qty[v.id]||0}</b><button data-p="${v.id}">+</button></div></div>`)).join(''):'<p class="mut small">No catering items in Square yet. Add a "Catering" category in Square, or use custom items below.</p>';};
  const drawCustom=()=>{$('#qCustom').innerHTML=custom.map((c,i)=>`<div class="q-row"><input data-cn="${i}" value="${esc(c.name)}" placeholder="Item name" style="flex:2;margin:0"><input data-cq="${i}" type="number" min="1" value="${c.qty}" style="width:64px;margin:0"><input data-cp="${i}" type="number" step="0.01" value="${c.price}" placeholder="$ each" style="width:84px;margin:0"><button class="x" data-cx="${i}">✕</button></div>`).join('');};
  $('#qItems').onclick=e=>{const p=e.target.closest('[data-p]'),m=e.target.closest('[data-m]');if(p)qty[p.dataset.p]=(qty[p.dataset.p]||0)+1;if(m)qty[m.dataset.m]=Math.max(0,(qty[m.dataset.m]||0)-1);if(p||m){drawItems();total();}};
  $('#qCustom').oninput=e=>{const t=e.target;if(t.dataset.cn)custom[t.dataset.cn].name=t.value;if(t.dataset.cq)custom[t.dataset.cq].qty=t.value;if(t.dataset.cp)custom[t.dataset.cp].price=t.value;total();};
  $('#qCustom').onclick=e=>{const x=e.target.closest('[data-cx]');if(x){custom.splice(Number(x.dataset.cx),1);drawCustom();total();}};
  $('#qAdd').onclick=()=>{custom.push({name:'',qty:1,price:''});drawCustom();};
  $('#qm').onchange=()=>{$('#qdel').style.display=$('#qm').value==='delivery'?'':'none';total();};
  ['qf','qdisc'].forEach(id=>$('#'+id).oninput=total);
  // Delivery fee from the address + food total (free within 10 mi, free on $300+). Typing a fee yourself stops the auto-fill.
  let feeManual=!!(pre&&P.deliveryFee!==undefined&&P.method==='delivery'),feeT=0,feeSeq=0;
  const food=()=>{let t=0;menu.items.forEach(i=>i.variations.forEach(v=>{t+=(qty[v.id]||0)*(v.price||0);}));custom.forEach(c=>{t+=Math.round((Number(c.price)||0)*100)*(Number(c.qty)||0);});return t;};
  const autoFee=()=>{clearTimeout(feeT);feeT=setTimeout(async()=>{if(feeManual||$('#qm').value!=='delivery'||$('#qa').value.trim().length<8)return;const n=++feeSeq;
    try{const r=await growthApi('deliveryFee',{address:$('#qa').value.trim(),subtotal:food()});if(n!==feeSeq||feeManual)return;
      if(r.far){$('#qfNote').textContent=`${r.miles} mi from the counter: past our 40-mile area, so set a custom fee.`;return;}
      $('#qf').value=(r.fee/100).toFixed(2);$('#qfNote').textContent=`${r.miles} mi from the counter · ${r.fee?money(r.fee):'Free'}${r.free&&r.miles>10?' (order is $300+)':''}. You can change it.`;total();
    }catch(e){$('#qfNote').textContent=e.message;}},700);};
  $('#qf').addEventListener('input',()=>{feeManual=true;$('#qfNote').textContent='Fee set by hand.';});
  $('#qa').addEventListener('change',autoFee);$('#qm').addEventListener('change',autoFee);
  $('#qItems').addEventListener('click',autoFee);$('#qCustom').addEventListener('input',autoFee);
  try{menu=await growthApi('quoteMenu');$('#qf').value=(menu.deliveryFee/100).toFixed(2);autoFee();}catch(e){$('#qItems').innerHTML=`<p class="small bad">${esc(e.message)}</p>`;}
  // Fill in a draft (from an email) or an earlier quote being edited.
  if(pre){const v=(id,x)=>{if(x!==undefined&&x!==null&&x!=='')$('#'+id).value=x;};v('qn',P.name);v('qco',P.company);v('qe',P.email);v('qp',P.phone);v('qd',P.date);v('qt',P.time);v('qppl',P.people||'');v('qm',P.method);v('qa',P.address);v('qnotes',P.notes);v('qintro',P.intro);
    if(P.deliveryFee!==undefined&&P.method==='delivery')v('qf',(P.deliveryFee/100).toFixed(2));if(P.discount)v('qdisc',(P.discount/100).toFixed(2));
    (P.lines||[]).forEach(l=>{qty[l.variationId]=(qty[l.variationId]||0)+l.qty;});(P.custom||[]).forEach(c=>custom.push({name:c.name,qty:c.qty,price:c.price??''}));
    $('#qdel').style.display=$('#qm').value==='delivery'?'':'none';drawCustom();
    ['qn','qe','qd','qt','qppl'].forEach(id=>{if(!$('#'+id).value)$('#'+id).classList.add('q-hl');});
    custom.forEach((c,i)=>{if(c.price===''){const el=document.querySelector(`[data-cp="${i}"]`);if(el)el.classList.add('q-hl');}});}
  drawItems();total();
  $('#qGo').onclick=async()=>{
    const items=[...Object.entries(qty).filter(([,n])=>n>0).map(([variationId,n])=>({variationId,qty:n})),...custom.filter(c=>c.name.trim()).map(c=>({name:c.name,qty:c.qty,price:c.price}))];
    const b={name:$('#qn').value,company:$('#qco').value,email:$('#qe').value,phone:$('#qp').value,date:$('#qd').value,time:$('#qt').value,people:$('#qppl').value,method:$('#qm').value,address:$('#qa').value,deliveryFee:$('#qf').value,notes:$('#qnotes').value,discount:$('#qdisc').value,discountName:$('#qdn').value,items,sendEmail:$('#qmail').checked,intro:$('#qintro').value,replaces};
    $('#qGo').disabled=true;$('#qMsg').textContent='Creating…';
    try{const r=await growthApi('quoteCreate',b);
      $('#qMsg').innerHTML=`<span class="good">Quote created: ${money(r.total)} with tax.${r.emailed?' Branded menu emailed to the customer.':''}</span>${r.view?` <a class="btn sm" href="${esc(r.view)}&preview=1" target="_blank" rel="noopener">View their menu</a>`:''}${r.emailError?`<br><span class="bad">Email didn't send: ${esc(r.emailError)}</span>`:''}<br><a class="btn sm" href="${esc(r.url)}" target="_blank" rel="noopener">Open pay link</a> ${b.phone?`<a class="btn ghost sm" href="sms:${esc(b.phone)}&body=${encodeURIComponent(`Hi ${b.name.split(' ')[0]}, here's your {{brand.name}} catering quote (${money(r.total)}). See your menu and approve here: ${r.view||r.url}`)}">Text it</a>`:''} <button class="link" data-go="boquote">Back to quotes</button>`;}
    catch(e){$('#qMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;$('#qGo').disabled=false;}
  };
}


// ---------- Quote from a customer's email ----------
function fileData(f){return new Promise((ok,bad)=>{
  if(f.type==='application/pdf'){if(f.size>9e6)return bad(new Error('That PDF is over 9 MB.'));const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=()=>bad(new Error("Couldn't open that PDF."));r.readAsDataURL(f);return;}
  const u=URL.createObjectURL(f),i=new Image();i.onload=()=>{const k=Math.min(1,1800/Math.max(i.width,i.height));const c=document.createElement('canvas');c.width=Math.round(i.width*k);c.height=Math.round(i.height*k);c.getContext('2d').drawImage(i,0,0,c.width,c.height);URL.revokeObjectURL(u);ok(c.toDataURL('image/jpeg',0.85));};i.onerror=()=>bad(new Error("Couldn't open that picture."));i.src=u;});}
// From a website quote request (Back Office → Catering Customers): same quote builder, filled in.
export function quoteFromInquiry(q){
  const notes=[q.type,q.location?'At: '+q.location:'',q.package&&q.package!=='Not sure yet'?'Interested in: '+q.package:'',q.message].filter(Boolean).join('\n').slice(0,400);
  newQuote({name:q.name||'',email:q.email||'',phone:q.phone||'',date:q.date||'',people:Number(q.guests)||'',notes,from:'From the quote request',summary:`From ${q.name||'their'} quote request${q.date?' for '+q.date:''}. Pick the menu items, then approve.`});
}
export function fromEmail(pre){
  setView(STYLE+topbar('Quote from an email','boquote')+`<div class="card"><p class="small mut" style="margin-top:0">Copy the customer's email (from Gmail: open it, press and hold the text, Select All, Copy) and paste it here, or add screenshots. I'll fill in the event details and suggest an order from your catering menu. Nothing is sent until you approve it.</p>
    <textarea id="em" rows="10" placeholder="Paste the customer's email here…" style="width:100%"></textarea>
    <label class="btn ghost sm" style="display:inline-block;margin-top:6px">📎 Add screenshots or PDF<input type="file" id="ef" accept="image/*,application/pdf" multiple hidden></label> <span id="efn" class="small mut"></span>
    <button class="btn full" id="eGo" style="margin-top:10px">Build the quote</button><p id="eMsg" class="small"></p></div>`);
  if(typeof pre==='string')$('#em').value=pre;
  let files=[];
  $('#ef').onchange=async e=>{files=[];for(const f of [...e.target.files].slice(0,4)){try{files.push({data:await fileData(f)});}catch(x){alert(x.message);}}$('#efn').textContent=files.length?`${files.length} file${files.length>1?'s':''} added`:'';};
  $('#eGo').onclick=async()=>{const text=$('#em').value.trim();if(text.length<15&&!files.length){$('#eMsg').innerHTML='<span class="bad">Paste the email or add a screenshot first.</span>';return;}
    $('#eGo').disabled=true;$('#eMsg').textContent='Reading the email and building the quote… (about 10–20 seconds)';
    try{const d=await growthApi('quoteDraft',{text,files});newQuote(d);}catch(e){$('#eMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;$('#eGo').disabled=false;}};
}

// Everything the customer sent back: email replies and "Request changes" notes, newest last.
function convo(q){
  const all=[...(q.replies||[]).map(r=>({...r,kind:'email'})),...(q.changes||[]).map(c=>({...c,kind:'menu'}))].sort((a,b)=>a.at-b.at);
  if(!all.length)return '';
  const one=r=>`<div style="border-top:1px solid var(--line);padding:6px 0"><div class="small mut">${r.kind==='email'?'✉️ Email reply':'✏️ Change request on the menu'} · ${new Date(r.at).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</div><div class="small" style="white-space:pre-wrap">${esc(r.text)}</div>${(r.files||[]).length?`<div class="small mut">📎 ${r.files.map(esc).join(', ')} (in your Gmail)</div>`:''}</div>`;
  const last=all.slice(-2),older=all.slice(0,-2);
  return `<div class="card" style="margin:8px 0 0;padding:6px 10px"><b class="small">From the customer (${all.length})</b>${older.length?`<details><summary class="small link">Show ${older.length} earlier</summary>${older.map(one).join('')}</details>`:''}${last.map(one).join('')}</div>`;
}
async function repliesCard(){
  if(S.role!=='owner')return;
  let st;try{st=await growthApi('quoteRepliesStatus');}catch(e){return;}
  const el=$('#qRep');if(!el)return;
  if(st.on){el.innerHTML=`<p class="small mut" style="margin:8px 0 0">✉️ Email replies come into each quote. <button class="link small" id="rOff">Turn off</button></p>`;
    $('#rOff').onclick=async()=>{if(!confirm('Turn off email replies? New quote emails will reply to your normal inbox.'))return;await growthApi('quoteRepliesOff');repliesCard();};return;}
  el.innerHTML=`<div class="card" style="margin-top:10px"><b>Get customer email replies in each quote</b>
    <p class="small" style="margin:6px 0">Brevo is set up for you. You just copy a few records into Squarespace, then tap <b>Check &amp; turn on</b>.</p>
    <button class="btn sm" id="rRec">Show my Squarespace records</button><div id="rList"></div>
    <button class="btn sm" id="rGo" style="margin-top:10px">Check &amp; turn on</button><p class="small" id="rMsg">${st.pending?'<span class="good">Waiting on Brevo to verify. The app keeps trying every 30 minutes and will send you a phone alert when replies are on. Nothing else to do.</span>':st.error?`<span class="mut">Last check: ${esc(st.error)}</span>`:''}</p></div>`;
  const copyBtn=(v)=>`<button class="btn ghost sm" data-cp="${esc(v)}">Copy</button>`;
  $('#rRec').onclick=async()=>{$('#rRec').disabled=true;$('#rList').innerHTML='<p class="small mut">Setting it up in Brevo…</p>';
    try{const r=await growthApi('quoteRepliesRecords');
      const all=[...r.mx.map(x=>({...x,done:true})),...r.records];
      $('#rList').innerHTML=`<p class="small" style="margin:8px 0 4px">In Squarespace → Domains → <b>{{brand.domain}}</b> → DNS → <b>Add record</b>. Make one record for each box below, then tap <b>Save</b>. ${r.authenticated?'<b class="good">Brevo says these are all in. ✓</b>':''}</p>`+
        all.map((x,n)=>`<div class="card" style="margin:8px 0;padding:10px"><b>Record ${n+1}</b>${x.done?' <span class="small mut">(you already added this one)</span>':x.ok?' <span class="small good">✓ Brevo sees it</span>':''}
          <div class="small" style="margin-top:6px">Type: <b>${esc(x.type)}</b></div>
          <div class="small" style="display:flex;gap:8px;align-items:center;margin-top:4px">Name: <b style="word-break:break-all">${esc(x.name)}</b> ${copyBtn(x.name)}</div>
          ${x.priority?`<div class="small" style="margin-top:4px">Priority: <b>${x.priority}</b></div>`:'<div class="small mut" style="margin-top:4px">Priority: leave empty</div>'}
          <div class="small mut" style="margin-top:4px">TTL: leave as is</div>
          <div class="small" style="display:flex;gap:8px;align-items:center;margin-top:4px">Data: <span style="word-break:break-all;font-family:monospace;font-size:12px">${esc(x.data.length>60?x.data.slice(0,60)+'…':x.data)}</span> ${copyBtn(x.data)}</div></div>`).join('')+
        `<p class="small mut">Don't change or delete any records that are already in Squarespace. After adding them, wait about 30 minutes, then tap Check &amp; turn on.</p>`;}
    catch(e){$('#rList').innerHTML=`<p class="small bad">${esc(e.message)}</p>`;}$('#rRec').disabled=false;};
  $('#rList').onclick=async e=>{const b=e.target.closest('[data-cp]');if(!b)return;try{await navigator.clipboard.writeText(b.dataset.cp);b.textContent='Copied ✓';setTimeout(()=>b.textContent='Copy',1500);}catch(x){prompt('Copy this:',b.dataset.cp);}};
  $('#rGo').onclick=async()=>{$('#rGo').disabled=true;$('#rMsg').textContent='Checking…';try{const r=await growthApi('quoteRepliesSetup');$('#rMsg').innerHTML=`<span class="${r.on?'good':'bad'}">${esc(r.message)}</span>`;if(r.on)setTimeout(repliesCard,2500);}catch(e){$('#rMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}$('#rGo').disabled=false;};
}

// ---------- One quote: what happened, follow-ups, message the customer ----------
const when=t=>new Date(t).toLocaleString([], {weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
function openQuote(q0,latest){
  const w=document.createElement('div');
  const inner=document.createElement('div');w.appendChild(inner);
  document.body.appendChild(w);overlay(w);
  const close=()=>{clearInterval(tick);w.remove();};
  let info=null;
  const draw=()=>{
    const q=latest()||q0;
    const ev=[{at:q.atMs,t:`📤 Menu sent${q.by?` by ${esc(q.by)}`:''}${q.emailed===false?' (not emailed)':q.email?` to ${esc(q.email)}`:''}`}];
    if(q.viewedAt)ev.push({at:q.viewedAt,t:'👀 Customer opened the menu'});
    if(q.approvedAt)ev.push({at:q.approvedAt,t:'✅ Customer approved the menu'});
    (q.changes||[]).forEach(c=>ev.push({at:c.at,t:'✏️ Asked for changes',body:c.text,cust:1}));
    (q.replies||[]).forEach(r=>ev.push({at:r.at,t:'✉️ Customer emailed',body:r.text,cust:1}));
    (q.followups||[]).forEach(f=>ev.push({at:f.at,t:`${f.auto?'🤖 Auto follow-up sent':`📨 ${esc(f.by||'We')} sent a ${f.key==='msg'?'message':'follow-up'}`}`,body:f.text}));
    if(q.payBy==='check'&&q.payByAt)ev.push({at:q.payByAt,t:'✉️ Customer chose to pay by check'});
    if(q.paidAt||q.status==='paid')ev.push({at:q.paidAt||Date.now(),t:`💰 PAID${q.paidBy==='check'?` by check${q.checkNo?' #'+esc(q.checkNo):''}${q.paidMarkedBy?' · marked by '+esc(q.paidMarkedBy):''}`:''}`});
    if(q.thanksAt&&!q.completedAt)ev.push({at:q.thanksAt,t:`🤖 Thank-you email sent automatically${q.thanksCode?' · team code '+esc(q.thanksCode):''}`});
    if(q.completedAt)ev.push({at:q.completedAt,t:`🎉 Marked complete${q.completedBy?' by '+esc(q.completedBy):''} · thank-you sent${q.thanksCode?' · team code '+esc(q.thanksCode):''}`});
    ev.sort((a,b)=>a.at-b.at);
    const d=info&&info.due,paid=q.status==='paid';
    const fu=paid?'<p class="small good">Paid. No follow-ups needed.</p>'
      :!q.email?'<p class="small mut">No email on this quote, so follow-ups can\'t be emailed. Text them instead.</p>'
      :!info?'<p class="small mut">Checking…</p>'
      :d&&d.waiting?'<p class="small"><b class="bad">The customer wrote last.</b> Answer them below. Follow-ups pause until you do.</p>'
      :d&&!d.later?`<p class="small" style="margin:0 0 6px"><b>⏰ Follow-up due now.</b> Here's a draft. Edit it if you like:</p>`
      :d&&d.later?`<p class="small mut">Next follow-up reminder: <b>${when(d.at)}</b>. You'll get a phone alert with a drafted message.</p>`
      :'<p class="small mut">No more follow-ups planned for this quote (3 max, or the event date has passed).</p>';
    inner.innerHTML=`<div style="max-width:560px;margin:auto;background:var(--bg,#12110f);border-radius:20px;padding:16px">
      <div style="display:flex;justify-content:space-between;align-items:center"><b class="small mut">Catering quote</b><button data-x aria-label="Close" style="background:none;border:0;color:#B9AE9C;font-size:28px;line-height:1;width:44px;height:44px;margin:-8px -8px -8px 0;cursor:pointer">×</button></div>
      <h2 style="margin:6px 0 2px">${esc(q.name)}${q.company?` <span class="mut small">· ${esc(q.company)}</span>`:''}</h2>
      <div class="mut small">${esc(q.date||'')} ${esc(q.time||'')} · ${q.people||'?'} people · ${q.method==='delivery'?'Delivery':'Pickup'} · <b>${money(q.total||0)}</b></div>
      <div class="sec">What happened</div>
      <div class="card" style="padding:6px 12px">${ev.map(e=>`<div style="border-top:1px solid var(--line);padding:8px 0"><div class="small"><b>${e.t}</b> <span class="mut">· ${when(e.at)}</span></div>${e.body?`<div class="small" style="white-space:pre-wrap;margin-top:4px;${e.cust?'':'color:var(--mut,#a99f90)'}">${esc(e.body)}</div>`:''}</div>`).join('')}</div>
      ${paid?'':`<div class="sec">Follow-ups</div><div class="card">${fu}
        ${q.email&&!paid?`<textarea id="fuT" rows="5" maxlength="4000" placeholder="Write a message to ${esc(q.name.split(' ')[0])}…">${esc(d&&!d.later&&!d.waiting?info.draft:'')}</textarea>
        <p class="small mut" style="margin:4px 0">It's emailed from {{brand.email}} with a button to their menu. Their reply comes back into this quote.</p>
        <button class="btn full" id="fuSend">${d&&!d.later&&!d.waiting?'Send follow-up':'Send message'}</button>${d&&!d.later&&!d.waiting?'<p class="center" style="margin:6px 0 0"><button class="link" id="fuSkip">Skip this follow-up</button></p>':''}
        <p class="small" id="fuMsg"></p>
        ${S.role==='owner'?`<label class="ib small" style="gap:8px;margin-top:8px"><input type="checkbox" id="fuAuto" style="width:auto" ${info&&info.auto?'checked':''}> Send follow-ups for this quote automatically (no tap needed)</label>`:''}`:''}</div>`}
    </div>`;
    const $w=x=>w.querySelector(x),msg=h=>{const m=$w('#fuMsg');if(m)m.innerHTML=h;};
    if($w('#fuSend'))$w('#fuSend').onclick=async()=>{const text=$w('#fuT').value.trim();if(!text){msg('<span class="bad">Write a message first.</span>');return;}
      if(!confirm(`Email this to ${q.email}?`))return;$w('#fuSend').disabled=true;msg('Sending…');
      try{await growthApi('quoteFollowSend',{id:q.id,text});msg('<span class="good">Sent ✓</span>');await load();}catch(e){msg(`<span class="bad">${esc(e.message)}</span>`);$w('#fuSend').disabled=false;}};
    if($w('#fuSkip'))$w('#fuSkip').onclick=async()=>{try{await growthApi('quoteFollowSkip',{id:q.id});await load();}catch(e){msg(`<span class="bad">${esc(e.message)}</span>`);}};
    if($w('#fuAuto'))$w('#fuAuto').onchange=async e=>{const on=e.target.checked;if(on&&!confirm('Send this quote\'s follow-ups to the customer automatically, without asking you first?')){e.target.checked=false;return;}
      try{await growthApi('quoteFollowAuto',{id:q.id,on});info.auto=on;}catch(x){alert(x.message);e.target.checked=!on;}};
  };
  const load=async()=>{try{info=await growthApi('quoteFollowInfo',{id:q0.id});}catch(e){info={due:null,draft:''};}draw();};
  w.addEventListener('click',x=>{if(x.target===w||x.target.closest('[data-x]'))close();});
  const tick=setInterval(()=>{if(!document.body.contains(w))clearInterval(tick);},5000);
  draw();load();
}
