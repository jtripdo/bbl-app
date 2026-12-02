// Back Office → Bills & expenses, and the monthly P&L statement (restaurant-standard layout, like
// QuickBooks): Sales → Cost of goods → Gross profit → Labor (hourly wages, overtime, owner salaries, payroll
// taxes) → Prime cost → Operating expenses → Occupancy → Net operating income → Net income. Every line shows % of sales and last month.
import {db,S,$,esc,setView,topbar,collection,doc,addDoc,updateDoc,deleteDoc,onSnapshot,getDocs,serverTimestamp,query,where,setDoc,auth} from './core.js';

const FN='https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/backOffice';
async function boApi(action,body={}){const h={'Content-Type':'application/json'};if(auth.currentUser)h.Authorization='Bearer '+(await auth.currentUser.getIdToken());const r=await fetch(FN,{method:'POST',headers:h,body:JSON.stringify({action,...body})});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Something went wrong.');return d;}
const money=n=>(n<0?'−':'')+'$'+Math.abs(Number(n)||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const money0=n=>(n<0?'−':'')+'$'+Math.abs(Math.round(Number(n)||0)).toLocaleString('en-US');
const today=()=>new Date().toLocaleDateString('en-CA');
const monthOf=d=>String(d||'').slice(0,7);
const monthName=m=>new Date(m+'-15T12:00:00').toLocaleDateString([], {month:'long',year:'numeric'});
const lastDay=m=>{const [y,mo]=m.split('-').map(Number);return new Date(Date.UTC(y,mo,0)).toISOString().slice(0,10);};
const prevMonth=m=>{const [y,mo]=m.split('-').map(Number);return new Date(Date.UTC(y,mo-2,15)).toISOString().slice(0,7);};
const vkey=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60)||'x';

// Same list as functions/backoffice.js BILL_CATS (keep in step).
const BILL_CATS=[["Rent","occupancy"],["CAM / common area fees","occupancy"],["Insurance","occupancy"],["Property taxes","occupancy"],
  ["Utilities","operating"],["Phone & internet","operating"],["Repairs & maintenance","operating"],["Smallwares & small equipment","operating"],
  ["Cleaning & supplies","operating"],["Marketing & advertising","operating"],["Software & subscriptions","operating"],["Delivery app fees","operating"],
  ["Card processing fees","operating"],["Accounting & legal","operating"],["Licenses & permits","operating"],["Pop-up & event fees","operating"],
  ["Vehicle & fuel","operating"],["Uniforms","operating"],["Bank fees","operating"],["Office & admin","operating"],["Meals & travel","operating"],
  ["Food purchases (not on an invoice)","cogs"],["Paper & packaging","cogs"],["Other operating","operating"],
  ["Loan interest","other"],["Big equipment purchase (ask accountant)","notpl"],["Loan principal payment","notpl"],["Owner draw / personal","notpl"]];
const GROUP=Object.fromEntries(BILL_CATS);
const GLABEL={occupancy:'Occupancy',operating:'Operating expenses',cogs:'Cost of goods',other:'Other (below operating income)',notpl:'Not a P&L expense'};
const catSelect=(cur)=>`<select id="bCat"><option value="">Pick one…</option>${Object.keys(GLABEL).map(g=>`<optgroup label="${GLABEL[g]}">${BILL_CATS.filter(c=>c[1]===g).map(c=>`<option ${c[0]===cur?'selected':''}>${esc(c[0])}</option>`).join('')}</optgroup>`).join('')}</select>`;

function fileData(f){return new Promise((ok,bad)=>{
  if(f.type==='application/pdf'){if(f.size>9e6)return bad(new Error('That PDF is over 9 MB.'));const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=()=>bad(new Error('Couldn\'t open that PDF.'));r.readAsDataURL(f);return;}
  const u=URL.createObjectURL(f),i=new Image();i.onload=()=>{const k=Math.min(1,1800/Math.max(i.width,i.height));const c=document.createElement('canvas');c.width=Math.round(i.width*k);c.height=Math.round(i.height*k);c.getContext('2d').drawImage(i,0,0,c.width,c.height);URL.revokeObjectURL(u);ok(c.toDataURL('image/jpeg',0.85));};i.onerror=()=>bad(new Error('Couldn\'t open that photo.'));i.src=u;});}

// ---------- Bills & expenses ----------
export function showBills(){
  setView(topbar('Bills & expenses','bo')+`<p class="mut small">Rent, insurance, utilities and every other business cost that isn't a food invoice. Snap it, pick what it's for, and it lands on the P&amp;L.</p>
    <label class="btn full" style="cursor:pointer">📷 Snap a bill or receipt<input type="file" id="bFile" accept="image/*" capture="environment" multiple hidden></label>
    <div class="two" style="margin-top:6px"><label class="btn ghost sm" style="text-align:center;cursor:pointer">📄 Upload a PDF<input type="file" id="bPdf" accept="application/pdf,image/*" multiple hidden></label><input id="bPaste" placeholder="…or paste a copied bill here" aria-label="Paste a bill"></div>
    <div id="bMsg" class="small mut" style="margin:6px 0"></div><button class="btn ghost sm" id="bNew">+ Type one in</button>
    <div id="bForm"></div><div class="sec" style="display:flex;justify-content:space-between"><span id="bMonthL"></span><span><button class="link" id="bPrev">‹</button> <button class="link" id="bNext">›</button></span></div><div id="bList"><p class="mut">Loading…</p></div>`);
  let bills=[],vend={},m=monthOf(today());
  const draw=()=>{
    $('#bMonthL').textContent=monthName(m);
    const here=bills.filter(b=>monthOf(b.date)===m||(b.repeat==='monthly'&&monthOf(b.date)<m&&(!b.repeatUntil||b.repeatUntil>=m)));
    const by={};here.forEach(b=>{(by[b.category]=by[b.category]||[]).push(b);});
    const tot=here.filter(b=>GROUP[b.category]!=='notpl').reduce((a,b)=>a+(Number(b.amount)||0),0);
    $('#bList').innerHTML=here.length?`<div class="card"><div class="ih"><b>On the P&amp;L this month</b><b>${money(tot)}</b></div></div>`+Object.keys(by).sort().map(c=>`<div class="sec">${esc(c)} <span class="small mut">· ${GLABEL[GROUP[c]]||''}</span></div><div class="card">${by[c].map(b=>`<div class="ih" data-bill="${b.id}" style="cursor:pointer"><span>${esc(b.vendor||'')}<div class="small mut">${esc(b.date)}${b.note?' · '+esc(b.note):''}${b.repeat==='monthly'?' · 🔁 monthly':''}</div></span><b>${money(b.amount)}</b></div>`).join('')}</div>`).join('')
      :'<p class="mut small">No bills this month yet.</p>';
    document.querySelectorAll('[data-bill]').forEach(r=>r.onclick=()=>form(bills.find(b=>b.id===r.dataset.bill)));
  };
  const form=(b={},fromScan=false)=>{
    $('#bForm').innerHTML=`<div class="card" style="margin-top:10px;border:2px solid #F4B931"><b>${b.id?'Edit bill':fromScan?'Check what was read':'New bill'}</b>
      <input id="bV" placeholder="Who is it from? (e.g. landlord, TECO, State Farm)" maxlength="60" value="${esc(b.vendor||'')}">
      <div class="two"><label class="small mut" style="display:block">Bill date<input type="date" id="bD" value="${b.date||today()}" style="width:100%"></label><label class="small mut" style="display:block">Amount<input id="bA" inputmode="decimal" placeholder="$" value="${b.amount||''}" style="width:100%"></label></div>
      <label class="small mut" style="display:block">What is this for?</label>${catSelect(b.category||'')}
      <input id="bN" placeholder="Note (e.g. December rent)" maxlength="120" value="${esc(b.note||'')}">
      <label class="small" style="display:flex;gap:6px;align-items:center;margin-top:6px"><input type="checkbox" id="bR" style="width:auto" ${b.repeat==='monthly'?'checked':''}> Same amount every month (rent, insurance plan…)</label>
      <div id="bRU" ${b.repeat==='monthly'?'':'hidden'}><label class="small mut">Until (leave blank if ongoing)<input type="month" id="bU" value="${b.repeatUntil||''}"></label></div>
      <button class="btn sm" id="bSave" style="margin-top:8px">Save</button> ${b.id?'<button class="link" id="bDel">Delete</button>':''} <button class="link" id="bX">Cancel</button> <span id="bFM" class="small"></span></div>`;
    $('#bForm').scrollIntoView({behavior:'smooth'});
    $('#bR').onchange=()=>{$('#bRU').hidden=!$('#bR').checked;};
    $('#bV').oninput=()=>{const v=vend[vkey($('#bV').value)];if(v&&!b.id)$('#bCat').value=v;};
    $('#bX').onclick=()=>{$('#bForm').innerHTML='';};
    if($('#bDel'))$('#bDel').onclick=async()=>{if(confirm('Delete this bill?')){await deleteDoc(doc(db,'boBills',b.id));$('#bForm').innerHTML='';}};
    $('#bSave').onclick=async()=>{
      const d={vendor:$('#bV').value.trim(),date:$('#bD').value,amount:Math.round((Number(String($('#bA').value).replace(/[$,]/g,''))||0)*100)/100,category:$('#bCat').value,note:$('#bN').value.trim(),repeat:$('#bR').checked?'monthly':'',repeatUntil:$('#bR').checked?($('#bU').value||''):''};
      if(!d.vendor||!d.date||!(d.amount>0)||!d.category){$('#bFM').innerHTML='<span class="bad">Add who it\'s from, the date, the amount and what it\'s for.</span>';return;}
      d.group=GROUP[d.category]||'operating';
      if(b.id)await updateDoc(doc(db,'boBills',b.id),{...d,editedBy:S.me,editedAt:serverTimestamp()});
      else await addDoc(collection(db,'boBills'),{...d,by:S.me,at:serverTimestamp()});
      await setDoc(doc(db,'boBillVendors',vkey(d.vendor)),{vendor:d.vendor,category:d.category},{merge:true});
      m=monthOf(d.date);$('#bForm').innerHTML='';draw();
    };
  };
  $('#bNew').onclick=()=>form({});
  $('#bPrev').onclick=()=>{m=prevMonth(m);draw();};
  $('#bNext').onclick=()=>{const [y,mo]=m.split('-').map(Number);m=new Date(Date.UTC(y,mo,15)).toISOString().slice(0,7);draw();};
  // Photos, an emailed PDF (from Files or Mail), or a pasted copy all go through the same reader.
  const readBill=async list=>{
    const files=[...list].filter(f=>/^image\/|application\/pdf/.test(f.type)).slice(0,4);if(!files.length){$('#bMsg').innerHTML='<span class="bad">That wasn\'t a photo or PDF.</span>';return;}
    $('#bMsg').innerHTML='<b>Reading the bill…</b> about 10–20 seconds.';
    try{const data=await Promise.all(files.map(fileData));const r=await boApi('billRead',{files:data.map(x=>({data:x}))});
      const known=vend[vkey(r.vendor)];$('#bMsg').textContent='';
      form({vendor:r.vendor,date:r.date||today(),amount:r.total,category:known||r.category,note:[r.description,r.servicePeriod].filter(Boolean).join(' · ')},true);}
    catch(err){$('#bMsg').innerHTML=`<span class="bad">${esc(err.message)}</span>`;}
  };
  $('#bFile').onchange=e=>{const f=[...e.target.files];e.target.value='';if(f.length)readBill(f);};
  $('#bPdf').onchange=e=>{const f=[...e.target.files];e.target.value='';if(f.length)readBill(f);};
  $('#bPaste').onpaste=e=>{const f=[...(e.clipboardData&&e.clipboardData.files||[])];e.preventDefault();$('#bPaste').value='';if(f.length)readBill(f);else $('#bMsg').innerHTML='<span class="warn">Nothing to read was pasted. In Mail, open the PDF, tap Share → Save to Files, then use Upload a PDF.</span>';};
  onSnapshot(collection(db,'boBills'),s=>{bills=s.docs.map(d=>({id:d.id,...d.data()}));draw();});
  onSnapshot(collection(db,'boBillVendors'),s=>{vend={};s.docs.forEach(d=>vend[d.id]=d.data().category);});
}

// ---------- Other sales (outside Square) ----------
const OS_TYPES=['Catering','Event or pop-up','Wholesale','Other'];
const OS_PAY=['Check','Cash','Zelle / Venmo / Cash App','Bank transfer','Other'];
export function showOtherSales(){
  setView(topbar('Other sales','bo')+`<p class="mut small">Money you're paid outside Square, like catering paid by check, cash or Zelle. It's added to sales everywhere: the P&amp;L, reports and food cost. Don't add anything that was also rung up in Square, or it counts twice.</p>
    <button class="btn full" id="osNew">+ Add a sale</button><div id="osForm"></div>
    <div class="sec" style="display:flex;justify-content:space-between"><span id="osMonthL"></span><span><button class="link" id="osPrev">‹</button> <button class="link" id="osNext">›</button></span></div><div id="osList"><p class="mut">Loading…</p></div>`);
  let list=[],m=monthOf(today());
  const draw=()=>{
    $('#osMonthL').textContent=monthName(m);
    const here=list.filter(x=>monthOf(x.date)===m).sort((a,b)=>b.date.localeCompare(a.date));
    const tot=here.reduce((a,x)=>a+(Number(x.amount)||0),0),tax=here.reduce((a,x)=>a+(Number(x.tax)||0),0);
    $('#osList').innerHTML=here.length?`<div class="card"><div class="ih"><b>Sales this month</b><b>${money(tot)}</b></div>${tax?`<div class="ih small mut"><span>Sales tax collected (owed to Florida, not sales)</span><span>${money(tax)}</span></div>`:''}</div><div class="card" style="margin-top:8px">${here.map(x=>`<div class="ih" data-os="${x.id}" style="cursor:pointer"><span>${esc(x.customer||x.type)}<div class="small mut">${esc(x.date)} · ${esc(x.type)} · ${esc(x.method)}${x.ref?' #'+esc(x.ref):''}${x.note?' · '+esc(x.note):''}</div></span><b>${money(x.amount)}</b></div>`).join('')}</div>`:'<p class="mut small">No outside sales this month.</p>';
    document.querySelectorAll('[data-os]').forEach(r=>r.onclick=()=>form(list.find(x=>x.id===r.dataset.os)));
  };
  const sel=(id,opts,cur)=>`<select id="${id}">${opts.map(o=>`<option ${o===cur?'selected':''}>${esc(o)}</option>`).join('')}</select>`;
  const form=(x={})=>{
    $('#osForm').innerHTML=`<div class="card" style="margin-top:10px;border:2px solid #F4B931"><b>${x.id?'Edit sale':'New sale'}</b>
      <input id="osC" placeholder="Customer (e.g. Tampa Prep, Smith wedding)" maxlength="60" value="${esc(x.customer||'')}">
      <div class="two"><label class="small mut" style="display:block">Date of the sale/event<input type="date" id="osD" value="${x.date||today()}" style="width:100%"></label><label class="small mut" style="display:block">What was sold<br>${sel('osT',OS_TYPES,x.type||'Catering')}</label></div>
      <label class="small mut" style="display:block">Sale amount: food, delivery and fees, <b>before sales tax and tip</b><input id="osA" inputmode="decimal" placeholder="$" value="${x.amount||''}" style="width:100%"></label>
      <div class="two"><label class="small mut" style="display:block">Sales tax collected<input id="osX" inputmode="decimal" placeholder="$0" value="${x.tax||''}" style="width:100%"></label><label class="small mut" style="display:block">Tip / gratuity<input id="osG" inputmode="decimal" placeholder="$0" value="${x.tip||''}" style="width:100%"></label></div>
      <div class="two"><label class="small mut" style="display:block">Paid by<br>${sel('osP',OS_PAY,x.method||'Check')}</label><label class="small mut" style="display:block">Check # / reference<input id="osR" maxlength="30" value="${esc(x.ref||'')}" style="width:100%"></label></div>
      <input id="osN" placeholder="Note (optional)" maxlength="120" value="${esc(x.note||'')}">
      <div class="small mut" id="osTot" style="margin-top:6px"></div>
      <button class="btn sm" id="osSave" style="margin-top:8px">Save</button> ${x.id?'<button class="link" id="osDel">Delete</button>':''} <button class="link" id="osX2">Cancel</button> <span id="osMsg" class="small"></span></div>`;
    const n=v=>Math.round((Number(String(v).replace(/[$,]/g,''))||0)*100)/100;
    const tot=()=>{$('#osTot').textContent=`Customer paid ${money(n($('#osA').value)+n($('#osX').value)+n($('#osG').value))} in total. Only the sale amount counts as sales.`;};
    ['osA','osX','osG'].forEach(i=>$('#'+i).oninput=tot);tot();
    $('#osForm').scrollIntoView({behavior:'smooth'});
    $('#osX2').onclick=()=>{$('#osForm').innerHTML='';};
    if($('#osDel'))$('#osDel').onclick=async()=>{if(confirm('Delete this sale?')){await deleteDoc(doc(db,'boOtherSales',x.id));$('#osForm').innerHTML='';}};
    $('#osSave').onclick=async()=>{
      const d={customer:$('#osC').value.trim(),date:$('#osD').value,type:$('#osT').value,amount:n($('#osA').value),tax:n($('#osX').value),tip:n($('#osG').value),method:$('#osP').value,ref:$('#osR').value.trim(),note:$('#osN').value.trim()};
      if(!d.date||!(d.amount>0)){$('#osMsg').innerHTML='<span class="bad">Add the date and the sale amount.</span>';return;}
      if(x.id)await updateDoc(doc(db,'boOtherSales',x.id),{...d,editedBy:S.me,editedAt:serverTimestamp()});
      else await addDoc(collection(db,'boOtherSales'),{...d,by:S.me,at:serverTimestamp()});
      m=monthOf(d.date);$('#osForm').innerHTML='';draw();
    };
  };
  $('#osNew').onclick=()=>form({});
  $('#osPrev').onclick=()=>{m=prevMonth(m);draw();};
  $('#osNext').onclick=()=>{const [y,mo]=m.split('-').map(Number);m=new Date(Date.UTC(y,mo,15)).toISOString().slice(0,7);draw();};
  onSnapshot(collection(db,'boOtherSales'),s=>{list=s.docs.map(d=>({id:d.id,...d.data()}));draw();});
}

// ---------- the P&L statement ----------
const COGS_MAP={'Proteins':'Food: proteins','Dairy & eggs':'Food: dairy & eggs','Produce':'Food: produce','Dry goods':'Food: dry goods','Frozen':'Food: frozen','Beverages':'Beverages','Paper & packaging':'Paper & packaging','Other':'Other purchases','Not coded':'Other purchases'};

// Builds one month's numbers from everything the app knows.
async function monthData(m,all){
  const from=m+'-01',to=lastDay(m)<today()?lastDay(m):today(),nDays=Number(lastDay(m).slice(8));
  const [sales,lab,fees]=await Promise.all([
    boApi('sales',{from,to}),
    boApi('labor',{from,to}).catch(e=>({error:e.message,days:[]})),
    boApi('fees',{from,to}).catch(()=>null)]);
  const L={};const add=(sec,line,v,est)=>{if(!v)return;const k=sec+'|'+line;L[k]=L[k]||{sec,line,v:0,est:false};L[k].v+=v;if(est)L[k].est=true;};
  // Sales
  const S$=sales.days.reduce((a,d)=>a+d.sales,0)/100,C$=sales.days.reduce((a,d)=>a+(d.catering||0),0)/100;
  const O$=sales.days.reduce((a,d)=>a+(d.outside||0),0)/100,OC$=sales.days.reduce((a,d)=>a+(d.outsideCatering||0),0)/100;
  add('Sales','Counter & pop-ups',S$-C$-(O$-OC$));add('Sales','Catering',C$);add('Sales','Other sales (outside Square)',O$-OC$);
  const tips=sales.days.reduce((a,d)=>a+(d.tips||0),0)/100,gift=sales.days.reduce((a,d)=>a+(d.giftCards||0),0)/100;
  // Cost of goods: food invoices by section, plus bills coded to cost of goods, plus inventory change
  const invs=all.invoices.filter(i=>i.date>=from&&i.date<=to);
  invs.forEach(i=>{const by=i.byCategory||{};const keys=Object.keys(by);if(!keys.length){add('COGS','Other purchases',Number(i.total)||0);return;}
    keys.forEach(c=>{if(c==='Cleaning & supplies')add('Operating','Cleaning & supplies',by[c]);else add('COGS',COGS_MAP[c]||'Other purchases',by[c]);});});
  const bills=all.bills.filter(b=>monthOf(b.date)===m||(b.repeat==='monthly'&&monthOf(b.date)<m&&(!b.repeatUntil||b.repeatUntil>=m)));
  const notpl=[];
  bills.forEach(b=>{const g=GROUP[b.category]||'operating',v=Number(b.amount)||0;
    if(g==='cogs')add('COGS',b.category==='Paper & packaging'?'Paper & packaging':'Food: other purchases',v);
    else if(g==='occupancy')add('Occupancy',b.category,v);else if(g==='other')add('Other',b.category,v);else if(g==='notpl')notpl.push(b);else add('Operating',b.category,v);});
  const counts=[...all.counts].sort((a,b)=>a.date.localeCompare(b.date));
  const begin=counts.filter(c=>c.date<from).pop(),end=counts.filter(c=>c.date>=from&&c.date<=to).pop();
  if(begin&&end)add('COGS','Inventory change (start − end)',(Number(begin.value)||0)-(Number(end.value)||0));
  if(fees&&fees.fees)add('Operating','Card processing fees (Square)',fees.fees/100);
  // Labor: recorded payrolls first (spread evenly over their pay period), estimates for days not covered yet
  const covered=new Set();
  all.runs.forEach(r=>{const days=[];for(let t=Date.parse(r.periodFrom+'T12:00:00Z');t<=Date.parse(r.periodTo+'T12:00:00Z');t+=86400000)days.push(new Date(t).toISOString().slice(0,10));
    const inM=days.filter(d=>d>=from&&d<=lastDay(m));if(!inM.length)return;const k=inM.length/days.length,T=r.totals;
    inM.forEach(d=>covered.add(d));
    add('Labor','Hourly wages',T.staffWages*k);add('Labor','Overtime',T.staffOvertime*k);add('Labor','Payroll taxes',T.employerTaxes*k);add('Labor','Benefits',T.benefits*k);add('Operating','Payroll service fees',T.fees*k);
    add('Labor','Owner salaries',T.ownerPay*k);});
  let estDays=0;
  // Time clock estimate, split the same way payroll is: regular wages, and overtime at 1.5× (premium = 0.5×).
  (lab.days||[]).forEach(d=>{if(covered.has(d.date))return;estDays++;add('Labor','Hourly wages',(d.wages-2*d.overtime)/100,true);add('Labor','Overtime',3*d.overtime/100,true);add('Labor','Payroll taxes',d.taxes/100,true);});
  const daysIn=Math.round((Date.parse(to)-Date.parse(from))/86400000)+1,uncovered=[...Array(daysIn).keys()].filter(i=>!covered.has(new Date(Date.parse(from+'T12:00:00Z')+i*86400000).toISOString().slice(0,10))).length;
  // Owner salaries (from Pay settings) for days without a recorded payroll, with their payroll taxes.
  if(uncovered)(lab.ownerPay||[]).forEach(o=>{add('Labor','Owner salaries',o.pay/100*uncovered/daysIn,true);add('Labor','Payroll taxes',o.taxes/100*uncovered/daysIn,true);});
  return {m,from,to,lines:L,tips,gift,notpl,partial:to<lastDay(m),labErr:lab.error||'',covered:covered.size,estDays,feesOk:!!fees};
}

const SECTIONS=[['Sales','Sales'],['COGS','Cost of goods sold'],['Labor','Labor'],['Operating','Operating expenses'],['Occupancy','Occupancy'],['Other','Other expenses']];
function totals(d){const t={};SECTIONS.forEach(([k])=>t[k]=0);Object.values(d.lines).forEach(l=>t[l.sec]+=l.v);
  t.gross=t.Sales-t.COGS;t.prime=t.COGS+t.Labor;t.noi=t.gross-t.Labor-t.Operating-t.Occupancy;t.net=t.noi-t.Other;return t;}

export function showStatement(){
  setView(topbar('P&L statement','bo')+`<style>.bo-tot td{border-top:1.5px solid currentColor;font-weight:700}.bo-net td{font-size:17px}@media print{header,nav,.topbar,#stM,#stCsv,#stPrint,button{display:none!important}body::before{display:none}}</style><div style="display:flex;gap:8px;align-items:center"><input type="month" id="stM" value="${monthOf(today())}" style="max-width:200px"><button class="btn ghost sm" id="stCsv">⬇︎ CSV</button><button class="btn ghost sm" id="stPrint">🖨︎ Print</button></div><div id="st"><p class="mut">Loading…</p></div>`);
  let cur=null;
  const load=async()=>{
    const m=$('#stM').value||monthOf(today());$('#st').innerHTML='<p class="mut">Adding up '+esc(monthName(m))+'… (sales, payroll, bills, Square fees)</p>';
    try{
      const [inv,cnt,bil,runs]=await Promise.all([getDocs(query(collection(db,'boInvoices'),where('date','>=',prevMonth(m)+'-01'),where('date','<=',lastDay(m)))),getDocs(collection(db,'boCounts')),getDocs(collection(db,'boBills')),getDocs(collection(db,'payrollRuns'))]);
      const all={invoices:inv.docs.map(d=>d.data()),counts:cnt.docs.map(d=>d.data()),bills:bil.docs.map(d=>d.data()),runs:runs.docs.map(d=>d.data())};
      const [a,b]=await Promise.all([monthData(m,all),monthData(prevMonth(m),all).catch(()=>null)]);
      cur={a,b};draw();
    }catch(e){$('#st').innerHTML=`<p class="bad">${esc(e.message)}</p>`;}
  };
  const draw=()=>{
    const {a,b}=cur,ta=totals(a),tb=b?totals(b):null,sales=ta.Sales||0;
    const pct=v=>sales?(Math.round(v/sales*1000)/10)+'%':'';
    const row=(label,v,pv,cls='',est=false)=>`<tr class="${cls}"><td>${label}${est?' <span class="small warn" title="Estimated until the payroll is recorded">est.</span>':''}</td><td class="r">${money0(v)}</td><td class="r small mut">${pct(v)}</td><td class="r small mut">${pv==null?'':money0(pv)}</td></tr>`;
    const lines=sec=>{const keys=new Set([...Object.values(a.lines).filter(l=>l.sec===sec).map(l=>l.line),...(b?Object.values(b.lines).filter(l=>l.sec===sec).map(l=>l.line):[])]);
      return [...keys].sort().map(k=>{const x=a.lines[sec+'|'+k]||{v:0},y=b&&b.lines[sec+'|'+k];return row('&nbsp;&nbsp;'+esc(k),x.v,y?y.v:(b?0:null),'',x.est);}).join('');};
    const tot=(label,k,cls='bo-tot')=>row(`<b>${label}</b>`,ta[k],tb?tb[k]:null,cls);
    $('#st').innerHTML=`<div class="card" style="margin-top:10px;overflow-x:auto"><div style="display:flex;justify-content:space-between"><b>{{brand.name}}</b><b>${esc(monthName(a.m))}</b></div>
      <div class="small mut">${a.partial?`Month to date (through ${esc(a.to)}). `:''}By bill/invoice date.</div>
      <table class="bo-t" style="margin-top:8px;min-width:320px"><tr><th></th><th class="r">${esc(monthName(a.m).split(' ')[0])}</th><th class="r">%</th><th class="r">${b?esc(monthName(b.m).split(' ')[0]):''}</th></tr>
      <tr><td colspan="4"><b>Sales</b></td></tr>${lines('Sales')}${tot('Total sales','Sales')}
      <tr><td colspan="4"><b>Cost of goods sold</b></td></tr>${lines('COGS')}${tot('Total cost of goods','COGS')}
      ${tot('Gross profit','gross')}
      <tr><td colspan="4"><b>Labor</b></td></tr>${lines('Labor')}${tot('Total labor','Labor')}
      ${tot('Prime cost (goods + labor)','prime')}
      <tr><td colspan="4"><b>Operating expenses</b></td></tr>${lines('Operating')}${tot('Total operating expenses','Operating')}
      <tr><td colspan="4"><b>Occupancy</b></td></tr>${lines('Occupancy')}${tot('Total occupancy','Occupancy')}
      ${tot('Net operating income','noi')}
      ${ta.Other||(tb&&tb.Other)?`<tr><td colspan="4"><b>Other expenses</b></td></tr>${lines('Other')}`:''}
      ${tot('Net income','net','bo-tot bo-net')}</table></div>
      <div class="small mut" style="margin-top:6px">
        ${a.estDays?`⚠︎ Labor marked <span class="warn">est.</span> is from the time clock until that pay period's finished payroll is recorded (Back Office → Payroll). `:''}
        ${a.labErr?`Labor couldn't load: ${esc(a.labErr)}. `:''}${a.feesOk?'':'Square card fees couldn\'t load. '}
        Not counted as sales or costs: card tips ${money0(a.tips)} (they belong to staff)${a.gift?`, gift cards sold ${money0(a.gift)}`:''}.
        ${a.notpl.length?`Not on the P&L (tell your accountant): ${a.notpl.map(x=>esc(x.category)+' '+money0(x.amount)).join(', ')}.`:''}</div>`;
  };
  $('#stM').onchange=load;
  $('#stPrint').onclick=()=>window.print();
  $('#stCsv').onclick=()=>{if(!cur)return;const {a,b}=cur,ta=totals(a),tb=b?totals(b):null;const q=v=>`"${String(v??'').replace(/"/g,'""')}"`;const rows=[['Line',monthName(a.m),'% of sales',b?monthName(b.m):'']];
    const put=(l,v,pv)=>rows.push([l,(v||0).toFixed(2),ta.Sales?(v/ta.Sales*100).toFixed(1)+'%':'',pv==null?'':(pv||0).toFixed(2)]);
    SECTIONS.forEach(([k,label])=>{Object.values(a.lines).filter(l=>l.sec===k).forEach(l=>put(label+': '+l.line+(l.est?' (est.)':''),l.v,b&&b.lines[k+'|'+l.line]?b.lines[k+'|'+l.line].v:null));put('Total '+label.toLowerCase(),ta[k],tb?tb[k]:null);});
    [['Gross profit','gross'],['Prime cost','prime'],['Net operating income','noi'],['Net income','net']].forEach(([l,k])=>put(l,ta[k],tb?tb[k]:null));
    const x=document.createElement('a');x.href=URL.createObjectURL(new Blob([rows.map(r=>r.map(q).join(',')).join('\r\n')],{type:'text/csv'}));x.download=`BBL-PL-${a.m}.csv`;x.click();};
  load();
}
