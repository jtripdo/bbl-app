// Catering quotes: build a custom quote, send the customer a pay link (email + text).
import {db,S,$,esc,sub,dd,setView,topbar,collection,onSnapshot,growthApi} from './core.js';

const money=c=>'$'+(Math.round(c)/100).toFixed(2);
const STYLE=`<style>
.q-row{display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line)}.q-row .t{flex:1}
.q-step{display:flex;align-items:center;gap:6px}.q-step button{width:36px;height:36px;border-radius:50%;border:0;background:var(--card2);color:var(--ink);font-size:20px;font-weight:700}
.q-step b{min-width:28px;text-align:center}
.q-tot{font-size:22px;font-weight:800;text-align:right;margin:8px 0}
.q-st{font-size:12px;font-weight:700;padding:3px 9px;border-radius:99px;background:var(--card2)}.q-st.paid{background:var(--ok);color:#111}
</style>`;

export function showQuotes(){
  setView(STYLE+topbar('Catering Quotes','bo')+`<p class="mut small">Build a custom quote and send the customer a link to pay. Once they pay, it lands on the Events calendar and the kitchen screen like any catering order. Deleted quotes keep the customer in <button class="link" data-go="bocater">Catering Customers</button>.</p>
    <button class="btn full" id="qNew">+ New quote</button><div class="sec">Sent quotes</div><div id="qList"><p class="mut">Loading…</p></div>`);
  $('#qNew').onclick=()=>newQuote();
  sub(onSnapshot(collection(db,'quotes'),s=>{
    const list=s.docs.map(dd).filter(q=>!q.archived).sort((a,b)=>(b.atMs||0)-(a.atMs||0)).slice(0,50);
    $('#qList').innerHTML=list.length?list.map(q=>`<div class="card"><div class="ih"><b>${esc(q.name)}${q.company?` <span class="mut small">· ${esc(q.company)}</span>`:''}</b><span class="q-st ${q.status==='paid'?'paid':''}">${q.status==='paid'?'PAID':'Waiting'}</span></div>
      <div class="mut small">${esc(q.date)} ${esc(q.time)} · ${q.people} people · ${q.method==='delivery'?'Delivery':'Pickup'} · <b>${money(q.total)}</b></div>
      <div class="mut small">${(q.lines||[]).map(l=>`${l.qty}× ${esc(l.name)}`).join(', ')}</div>
      ${q.status!=='paid'?`<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">${q.phone?`<a class="btn sm" href="sms:${esc(q.phone)}&body=${encodeURIComponent(`Hi ${q.name.split(' ')[0]}, here's your Buttermilk Biscuit Lab catering quote (${money(q.total)}). Review & pay here: ${q.url}`)}">Text link</a>`:''}<button class="btn ghost sm" data-copy="${esc(q.url)}">Copy link</button></div>`:''}
      <p style="margin:8px 0 0"><button class="link" data-del="${q.id}" style="color:#ef8a6f">Delete quote</button></p>
      ${q.emailError?`<div class="small bad">Email didn't send: ${esc(q.emailError)}</div>`:''}</div>`).join(''):'<p class="mut small">No quotes yet.</p>';
  }));
  $('#qList').onclick=async e=>{
    const d=e.target.closest('[data-del]');
    if(d){if(!confirm('Delete this quote? Its pay link stops working. The customer stays in Catering Customers so you can still email or text them.'))return;d.disabled=true;try{await growthApi('quoteDelete',{id:d.dataset.del});}catch(x){alert(x.message);d.disabled=false;}return;}
    const c=e.target.closest('[data-copy]');if(!c)return;try{await navigator.clipboard.writeText(c.dataset.copy);c.textContent='Copied!';}catch(x){prompt('Copy this link:',c.dataset.copy);}};
}

async function newQuote(){
  setView(STYLE+topbar('New Quote','boquote')+`<div class="card">
    <input id="qn" placeholder="Customer name" maxlength="60"><input id="qco" placeholder="Company (optional)" maxlength="60">
    <div class="two"><input id="qe" type="email" placeholder="Email" maxlength="80"><input id="qp" type="tel" placeholder="Phone (for texting)" maxlength="20"></div>
    <div class="two"><input id="qd" type="date"><input id="qt" type="time" value="11:00"></div>
    <div class="two"><input id="qppl" type="number" min="1" placeholder="How many people"><select id="qm"><option value="pickup">Pickup</option><option value="delivery">Delivery</option></select></div>
    <div id="qdel" style="display:none"><input id="qa" placeholder="Delivery address" maxlength="160"><input id="qf" type="number" step="0.01" placeholder="Delivery fee $"></div>
    <textarea id="qnotes" rows="2" placeholder="Notes for the kitchen (optional)" maxlength="400"></textarea></div>
    <div class="sec">Menu</div><div class="card" id="qItems"><p class="mut small">Loading the catering menu…</p></div>
    <div class="sec">Custom items</div><div class="card"><div id="qCustom"></div><button class="btn ghost sm" id="qAdd">+ Add a custom item</button></div>
    <div class="card"><div class="two"><input id="qdisc" type="number" step="0.01" placeholder="Discount $ (optional)"><input id="qdn" placeholder="Discount name" maxlength="40"></div>
    <div class="q-tot" id="qTot">$0.00 <span class="mut small">+ tax</span></div>
    <label class="ib" style="gap:8px;margin:6px 0"><input type="checkbox" id="qmail" style="width:auto" checked> Email the quote to the customer</label>
    <button class="btn full" id="qGo">Create quote & pay link</button><p id="qMsg" class="small"></p></div>`);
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
  try{menu=await growthApi('quoteMenu');$('#qf').value=(menu.deliveryFee/100).toFixed(2);}catch(e){$('#qItems').innerHTML=`<p class="small bad">${esc(e.message)}</p>`;}
  drawItems();
  $('#qGo').onclick=async()=>{
    const items=[...Object.entries(qty).filter(([,n])=>n>0).map(([variationId,n])=>({variationId,qty:n})),...custom.filter(c=>c.name.trim()).map(c=>({name:c.name,qty:c.qty,price:c.price}))];
    const b={name:$('#qn').value,company:$('#qco').value,email:$('#qe').value,phone:$('#qp').value,date:$('#qd').value,time:$('#qt').value,people:$('#qppl').value,method:$('#qm').value,address:$('#qa').value,deliveryFee:$('#qf').value,notes:$('#qnotes').value,discount:$('#qdisc').value,discountName:$('#qdn').value,items,sendEmail:$('#qmail').checked};
    $('#qGo').disabled=true;$('#qMsg').textContent='Creating…';
    try{const r=await growthApi('quoteCreate',b);
      $('#qMsg').innerHTML=`<span class="good">Quote created: ${money(r.total)} with tax.${r.emailed?' Emailed to the customer.':''}</span>${r.emailError?`<br><span class="bad">Email didn't send: ${esc(r.emailError)}</span>`:''}<br><a class="btn sm" href="${esc(r.url)}" target="_blank" rel="noopener">Open pay link</a> ${b.phone?`<a class="btn ghost sm" href="sms:${esc(b.phone)}&body=${encodeURIComponent(`Hi ${b.name.split(' ')[0]}, here's your Buttermilk Biscuit Lab catering quote (${money(r.total)}). Review & pay here: ${r.url}`)}">Text it</a>`:''} <button class="link" data-go="boquote">Back to quotes</button>`;}
    catch(e){$('#qMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;$('#qGo').disabled=false;}
  };
}
// END
