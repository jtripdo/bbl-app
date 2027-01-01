// Back Office: the brain of the app. Grouped by what the info is about:
//   Food & Inventory (products, invoices, recipes, counts, order guide, prep plan), Sales & Money, Customers, Reports & Settings.
// The Prep section (count → prep sheet → order guide) reads and writes the Food & Inventory numbers.
// Data lives in Firestore (boProducts, boPrices, boInvoices, boRecipes, boCounts).
// Square sales and menu come from the backOffice server function.
import {recipeCardHtml,STYLE as CARD_STYLE} from './training.js';
import {takePhoto} from './photo.js';
import {db,auth,S,$,esc,sub,dd,setView,topbar,today,dstr,dlabel,collection,doc,addDoc,updateDoc,deleteDoc,onSnapshot,getDocs,getDoc,serverTimestamp,query,where,orderBy,limit,growthApi,setDoc} from './core.js';
const INV_CATS=["Dry goods","Produce","Dairy & eggs","Proteins","Frozen","Beverages","Paper & packaging","Cleaning & supplies","Other"];

const FN='https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/backOffice';
async function boApi(action,body={}){
  const h={'Content-Type':'application/json'};
  if(auth.currentUser)h.Authorization='Bearer '+(await auth.currentUser.getIdToken());
  const r=await fetch(FN,{method:'POST',headers:h,body:JSON.stringify({action,...body})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(d.error||'Something went wrong. Please try again.');
  return d;
}

const ALERT_PCT=0; // flag every price change, up or down
const money=n=>'$'+(Number(n)||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const money0=n=>((Number(n)||0)<0?'−':'')+'$'+Math.abs(Math.round(Number(n)||0)).toLocaleString('en-US');
const per=(n,u)=>money(n)+(u?'/'+esc(u):'');
const num=v=>{const n=parseFloat(String(v).replace(/[$,]/g,''));return isFinite(n)?n:0;};
const pct=(a,b)=>b?(a/b*100):0;
const pctTxt=n=>(n<1?Math.round(n*100)/100:Math.round(n*10)/10)+'%';
// After saving an invoice: every price that moved since the last invoice, and the dollar effect.
function showPriceSummary(vendor,changes){
  const up=changes.filter(c=>c.pct>0).sort((a,b)=>b.pct-a.pct),down=changes.filter(c=>c.pct<0).sort((a,b)=>a.pct-b.pct);
  const net=changes.reduce((a,c)=>a+c.impact,0);
  const row=c=>`<tr><td>${esc(c.name)}<div class="mut small">${money(c.old)} → ${money(c.now)}${c.unit?' / '+esc(c.unit):''}</div></td><td class="r"><div class="${c.pct>0?'bo-up':'bo-down'}">${c.pct>0?'▲':'▼'} ${Math.abs(c.pct).toFixed(Math.abs(c.pct)<1?2:1)}%</div><div class="mut small">${c.impact>=0?'+':'-'}${money(Math.abs(c.impact))}</div></td></tr>`;
  setView(topbar('Invoice saved','boinv')+(changes.length?`<div class="card"><b>${esc(vendor||'This invoice')}: ${up.length} went up, ${down.length} went down</b>
    <div class="${net>0?'bo-up':'bo-down'}" style="font-size:22px;font-weight:800;margin-top:4px">${net>=0?'+':'-'}${money(Math.abs(net))} on this invoice</div><div class="mut small">compared with what you paid last time</div></div>
    ${up.length?`<div class="sec">▲ Went up</div><div class="card"><table class="bo-t">${up.map(row).join('')}</table></div>`:''}
    ${down.length?`<div class="sec">▼ Went down</div><div class="card"><table class="bo-t">${down.map(row).join('')}</table></div>`:''}`
    :`<div class="card"><b>✓ No price changes</b><div class="mut small">Everything on this invoice cost the same as last time (new items get their first price today).</div></div>`)
    +`<button class="btn full" data-go="boinv" style="margin-top:12px">Done</button>`);
}
const chg=p=>p.prevPrice&&p.lastPrice?(p.lastPrice-p.prevPrice)/p.prevPrice*100:0;
const byName=(a,b)=>(a.name||'').localeCompare(b.name||'');
const live=r=>r.active!==false;
const fcClass=p=>p>=35?'bad':p>=28?'warn':'good';
const STYLE=`<style>
.bo-kpis{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:6px}
.bo-kpi{background:var(--card);border-radius:18px;padding:14px 16px;box-shadow:var(--shadow)}
.bo-kpi b{display:block;font-size:24px;letter-spacing:0;margin-top:2px}
.bo-t{width:100%;border-collapse:collapse;font-size:14px}
.bo-t th{text-align:left;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);font-weight:700;padding:6px 4px}
.bo-t td{padding:9px 4px;border-top:1px solid var(--line);vertical-align:top}
.bo-t .r{text-align:right;white-space:nowrap}
.bo-up{color:#ef8a6f;font-weight:700}.bo-down{color:var(--ok);font-weight:700}
.good{color:var(--ok)}.warn{color:var(--acc)}.bad{color:#ef8a6f}
.bo-line{display:grid;grid-template-columns:1fr 52px 62px 76px 24px;gap:5px;align-items:start}.bo-line .pk{grid-column:1/-1;margin:-4px 0 10px;font-size:14px;display:flex;gap:6px;align-items:center}.bo-line .pk input{width:80px}
.bo-line select{grid-column:1/-1;margin:-4px 0 10px;padding:6px 10px;font-size:14px;width:auto;justify-self:start}.bo-line select.as{width:100%;max-width:100%;justify-self:stretch;border-color:#F4B931}
.bo-line input{margin-bottom:6px}
.bo-ing{display:grid;grid-template-columns:1fr 84px 30px;gap:6px;align-items:start}.bo-ing.u{grid-template-columns:1fr 66px 64px 24px;align-items:center}.bo-ing select.un{padding:8px 4px;font-size:14px;min-width:0}.bo-ing .un{font-size:13px;color:var(--mut,#7a6f5f);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bo-chk{display:flex!important;align-items:center;gap:8px;margin-top:10px}.bo-chk input{width:auto!important;margin:0}
.bo-ing input{margin-bottom:6px}
.bo-pill{display:inline-block;font-size:12px;font-weight:700;border-radius:999px;padding:2px 9px;background:var(--card2)}
.bo-range{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
.bo-range button{background:var(--card);color:var(--ink);border:0;border-radius:999px;padding:8px 14px;font-size:14px;font-weight:600;box-shadow:var(--shadow)}
.bo-range button.on{background:var(--acc);color:#1a1208}
.bo-cnt{display:grid;grid-template-columns:1fr 96px;gap:8px;align-items:center;padding:6px 0;border-top:1px solid var(--line)}
.bo-cnt input{margin:0;text-align:right}
</style>`;

// Live product list shared by the screens
function watchProducts(cb){
  sub(onSnapshot(collection(db,'boProducts'),s=>cb(s.docs.map(dd).filter(live).sort(byName))));
}
const prodOpts=list=>list.map(p=>`<option value="${esc(p.name)}">`).join('');
const findProd=(list,name)=>{const n=String(name||'').trim().toLowerCase();return n?list.find(p=>(p.name||'').toLowerCase()===n)||list.find(p=>(p.aliases||[]).some(a=>a.toLowerCase()===n)):undefined;};

// Units: recipes can be written in grams (or cups, tsp…) while invoices buy by the lb (or qt, gal…).
// Weight converts to weight and volume to volume; anything else (each, case, slice) must match.
const UNITS={each:['n',1],slice:['n',1],dozen:['n',12],g:['w',1],kg:['w',1000],oz:['w',28.3495],lb:['w',453.592],ml:['v',1],l:['v',1000],tsp:['v',4.92892],tbsp:['v',14.7868],cup:['v',236.588],floz:['v',29.5735],pt:['v',473.176],qt:['v',946.353],gal:['v',3785.41]};
const ALIAS={slices:'slice',slc:'slice',sl:'slice',ct:'each',count:'each','#':'lb',ea:'each',each:'each',pc:'each',pcs:'each',piece:'each',pieces:'each',doz:'dozen',dz:'dozen',cs:'case',cases:'case',bags:'bag',bg:'bag',bx:'box',boxes:'box',gram:'g',grams:'g',gr:'g',kilo:'kg',kilos:'kg',kilogram:'kg',kilograms:'kg',ounce:'oz',ounces:'oz',lbs:'lb',pound:'lb',pounds:'lb',milliliter:'ml',milliliters:'ml',liter:'l',liters:'l',litre:'l',litres:'l',teaspoon:'tsp',teaspoons:'tsp',tablespoon:'tbsp',tablespoons:'tbsp',tbs:'tbsp',cups:'cup',c:'cup','fl oz':'floz','fl. oz':'floz','fluid ounce':'floz','fluid ounces':'floz',pint:'pt',pints:'pt',quart:'qt',quarts:'qt',qts:'qt',gallon:'gal',gallons:'gal',gals:'gal'};
const normU=u=>{const x=String(u||'').trim().toLowerCase().replace(/\.$/,'');return ALIAS[x]||x;};
const UNIT_LABEL={floz:'fl oz',l:'L',ml:'mL'};const uLabel=u=>UNIT_LABEL[u]||u;
// An invoice amount → the product's own unit. Packs (case, bag…) use the product's pack size.
function toProductUnit(qty,unit,p){
  const u=normU(unit),pu=normU(p&&p.unit);
  if(!u||!pu||u===pu)return qty;
  if(p.packName&&u===normU(p.packName)&&Number(p.packQty)>0){const inner=normU(p.packUnit||p.unit);const c=convU(qty*Number(p.packQty),inner,pu);return c;}
  return convU(qty,u,pu);
}
// A product switched to a different kind of unit (lb → slice): recipes that used it in the old kind
// (e.g. "1 g") now use the new unit with the same amount, and we list them so they can be checked.
async function switchRecipeUnits(productId,unit){
  const rs=await getDocs(collection(db,'boRecipes')),changed=[];
  for(const d of rs.docs){const ings=d.data().ingredients||[];let hit=false;
    const next=ings.map(i=>{if(i.productId===productId&&i.unit&&convU(1,i.unit,unit)===null){hit=true;return {...i,unit};}return i;});
    if(hit){await updateDoc(d.ref,{ingredients:next});changed.push(d.data().name||'a recipe');}}
  return changed;
}
// qty in `from` → the same amount in `to` (null if they can't be converted)
function convU(qty,from,to){const f=normU(from),t=normU(to);if(!f||!t||f===t)return qty;const a=UNITS[f],b=UNITS[t];return a&&b&&a[0]===b[0]?qty*a[1]/b[1]:null;}

// Cost of one batch of a recipe and per portion (or per yield unit for a batch recipe).
// A batch used by weight: if the batch says what one piece weighs (eachG), an amount in g/kg/oz/lb is turned into pieces.
export function batQty(i,b){const q=Number(i.qty)||0,u=normU(i.unit),g=Number(b&&b.eachG)||0;if(u&&g>0&&UNITS[u]&&UNITS[u][0]==='w')return convU(q,u,'g')/g;return q;}
// An ingredient is a product ({productId, qty in its unit}) or a batch recipe ({recipeId, qty in its yield unit, or by weight}).
export function recipeCost(r,prods,recs=[],depth=0){
  let batch=0,missing=0;
  (r.ingredients||[]).forEach(i=>{
    if(i.recipeId){const b=recs.find(x=>x.id===i.recipeId);if(b&&b.id!==r.id&&depth<6){const c=recipeCost(b,prods,recs,depth+1);batch+=c.each*batQty(i,b);missing+=c.missing;}else missing++;return;}
    const p=prods.find(x=>x.id===i.productId);const q=p?convU(Number(i.qty)||0,i.unit,p.unit):null;if(p&&p.lastPrice&&q!==null)batch+=p.lastPrice*q;else missing++;
  });
  // Waste %: the share of a batch you usually lose (trim, scraps, burnt). Cost is spread over what's left.
  const portions=Math.max(1e-9,Number(r.portions)||1),good=portions*(1-wasteOf(r));
  return {batch,each:batch/good,missing,good};
}
const isBatch=r=>r&&r.type==='batch';
function wasteOf(r){const w=Number(r&&r.waste)||0;return Math.min(0.9,Math.max(0,w/100));}
const yUnit=r=>isBatch(r)?(r.yieldUnit||'units'):'portions';
// Ingredient amounts for `make` yield units (or portions), with batch recipes broken down underneath.
function scaledRows(r,make,prods,recs,open=true,depth=0){
  const f=make/Math.max(1e-9,(Number(r.portions)||1)*(1-wasteOf(r))),rows=[];
  (r.ingredients||[]).forEach(i=>{
    const q=(Number(i.qty)||0)*f;
    if(i.recipeId){const b=recs.find(x=>x.id===i.recipeId);if(!b)return;const wt=i.unit&&batQty(i,b)!==(Number(i.qty)||0);rows.push({name:b.name,qty:q,unit:wt?uLabel(normU(i.unit)):yUnit(b),depth,batch:true});
      if(open&&depth<5&&b.id!==r.id)rows.push(...scaledRows(b,batQty(i,b)*f,prods,recs,open,depth+1));return;}
    const p=prods.find(x=>x.id===i.productId);rows.push({name:p?p.name:'?',qty:q,unit:uLabel(normU(i.unit||(p&&p.unit)||'')),depth});
  });
  return rows;
}
const amt=n=>{const a=Math.abs(n);return a>=100?Math.round(n).toLocaleString():a>=10?(Math.round(n*10)/10).toString():(Math.round(n*100)/100).toString();};

// ---------- Home ----------
export function showBO(){
  setView(STYLE+topbar('Back Office')+`
  <div class="bo-kpis">
    <div class="bo-kpi"><span class="mut small">Sales, last 7 days</span><b id="k1">…</b></div>
    <div class="bo-kpi"><span class="mut small">Purchases, last 7 days</span><b id="k2">…</b></div>
    <div class="bo-kpi"><span class="mut small">Purchases ÷ sales</span><b id="k3">…</b></div>
    <div class="bo-kpi"><span class="mut small">Inventory on hand</span><b id="k4">…</b></div>
  </div>
  <p class="mut small" style="margin:10px 0 0">The brain of the app. Everything it knows lives here, grouped by what it's about. Prep, the order guide and the owner emails all read from these.</p>
  <div class="sec">Food &amp; Inventory</div><p class="mut small" style="margin:-4px 0 8px">What we buy, what we make, what we have, what to order.</p>
  <div class="grid"><button class="tile" data-go="boprod">Products &amp; Prices</button><button class="tile" data-go="boinv">Invoices</button><button class="tile" data-go="borec">Recipes &amp; Costing</button><button class="tile" data-go="prepcount">Count On Hand</button><button class="tile" data-go="boorder">Order Guide</button><button class="tile" data-go="prepplan">Prep Plan</button></div>
  <details class="card" style="margin-top:8px"><summary><b>Price alerts</b> <span class="mut small">from your latest invoices</span></summary><div id="alerts"><p class="mut small">Loading…</p></div></details>
  <div class="sec">Sales &amp; Money</div><p class="mut small" style="margin:-4px 0 8px">What came in, what went out.</p>
  <div class="grid"><button class="tile" data-go="bostmt">P&amp;L statement</button><button class="tile" data-go="bobills">Bills &amp; expenses</button><button class="tile" data-go="bosales">Other sales</button><button class="tile" data-go="bopay">Payroll</button></div>
  <div class="sec">Customers</div><p class="mut small" style="margin:-4px 0 8px">Who buys from us and how it went.</p>
  <div class="grid"><button class="tile" data-go="bocater">Catering Customers</button><button class="tile" data-go="boquote">Catering Quotes</button><button class="tile" data-go="bopop">Pop-up Profit</button><button class="tile" data-go="bowhole">Wholesale Prices</button><button class="tile" data-go="bowsacct">Wholesale Accounts</button><button class="tile" data-go="bofb">Customer Feedback</button></div>
  <div class="sec">Reports &amp; Settings</div>
  <div class="grid"><button class="tile" data-go="bodefs">How numbers work</button></div>
  ${S.role==='owner'?`<details class="add" id="rep"><summary>✉️ Owner emails (nightly + Monday)</summary><div>
    <p class="mut small"><b>Every night at 10 PM:</b> sales vs last week, labor, purchases, prime cost, top sellers, waste, what's 86'd, new Rewards members, and tomorrow's events.<br><b>Mondays at 8 AM:</b> last week's sales, labor, purchases, prime cost, top sellers, catering inquiries and what's coming up this week.</p>
    <input id="repTo" placeholder="Email addresses (comma separated)" maxlength="200">
    <label class="ib" style="gap:8px;margin:6px 0"><input type="checkbox" id="repOn" style="width:auto"> Send these emails</label>
    <button class="btn" id="repSave">Save</button> <button class="btn ghost" id="repTest">Test nightly</button> <button class="btn ghost" id="repWk">Test Monday</button><p id="repMsg" class="small"></p></div></details>`:''}`);
  if(S.role==='owner'){
    const show=r=>{$('#repTo').value=(r.emails||[]).join(', ');$('#repOn').checked=!!r.enabled;if(!r.ready)$('#repMsg').innerHTML='<span class="warn">Email key (BREVO_API_KEY) isn\'t set up yet.</span>';};
    boApi('reportGet').then(show).catch(()=>{});
    $('#repSave').onclick=async()=>{try{show(await boApi('reportSet',{emails:$('#repTo').value,enabled:$('#repOn').checked}));$('#repMsg').innerHTML='<span class="good">Saved.</span>';}catch(e){$('#repMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}};
    $('#repWk').onclick=async()=>{$('#repMsg').textContent='Sending…';try{const r=await growthApi('weeklyTest');$('#repMsg').innerHTML=`<span class="good">Sent to ${r.sent} address${r.sent>1?'es':''}. Check your inbox.</span>`;}catch(e){$('#repMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}};
    $('#repTest').onclick=async()=>{$('#repMsg').textContent='Sending…';try{const r=await boApi('reportTest');$('#repMsg').innerHTML=`<span class="good">Sent to ${r.sent} address${r.sent>1?'es':''}. Check your inbox.</span>`;}catch(e){$('#repMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}};
  }
  const from=dstr(new Date(Date.now()-6*86400000)),to=today();
  let sales=null,purch=null;
  const k3=()=>{if(sales!=null&&purch!=null)$('#k3').innerHTML=sales?`<span class="${fcClass(pct(purch,sales))}">${pctTxt(pct(purch,sales))}</span>`:'—';};
  boApi('sales',{from,to}).then(r=>{sales=r.days.reduce((a,d)=>a+d.sales,0)/100;$('#k1').textContent=money0(sales);k3();})
    .catch(e=>{$('#k1').textContent='—';$('#k1').title=e.message;});
  sub(onSnapshot(query(collection(db,'boInvoices'),where('date','>=',from)),s=>{
    purch=s.docs.map(dd).filter(i=>i.date<=to).reduce((a,i)=>a+(Number(i.total)||0),0);$('#k2').textContent=money0(purch);k3();
  }));
  sub(onSnapshot(query(collection(db,'boCounts'),orderBy('date','desc'),limit(1)),s=>{
    const c=s.docs.map(dd)[0];$('#k4').innerHTML=c?`${money0(c.value)}<div class="mut small" style="font-size:12px;font-weight:400">${esc(dlabel(c.date))}</div>`:'—';
  }));
  watchProducts(list=>{
    const a=list.filter(p=>Math.abs(chg(p))>ALERT_PCT).sort((x,y)=>Math.abs(chg(y))-Math.abs(chg(x))).slice(0,30);
    $('#alerts').innerHTML=a.length?`<div class="card"><table class="bo-t">${a.map(p=>{const c=chg(p);return `<tr><td>${esc(p.name)}<div class="mut small">${esc(p.vendor||'')}</div></td><td class="r">${per(p.lastPrice,p.unit)}<div class="${c>0?'bo-up':'bo-down'}">${c>0?'▲':'▼'} ${pctTxt(Math.abs(c))}</div></td></tr>`;}).join('')}</table></div>`
      :'<p class="mut small">No price changes on your latest invoices.</p>';
  });
}

// ---------- Invoices ----------
export function showInvoices(){
  setView(STYLE+topbar('Invoices','bo')+`<button class="btn full" data-go="boinvnew">+ Enter an invoice</button><div id="il"><p class="mut">Loading…</p></div>`);
  sub(onSnapshot(query(collection(db,'boInvoices'),orderBy('date','desc'),limit(100)),s=>{
    const rows=s.docs.map(dd);
    $('#il').innerHTML=rows.length?rows.map(i=>`<div class="card" data-go="boinvnew" data-arg="${i.id}"><div class="ih"><b>${esc(i.vendor)}</b><b>${money(i.total)}</b></div><div class="mut small">${esc(dlabel(i.date))}${i.number?' · #'+esc(i.number):''} · ${(i.lines||[]).length} item${(i.lines||[]).length===1?'':'s'}</div>${i.byCategory?`<div class="mut small">${Object.keys(i.byCategory).sort().map(c=>`${esc(c)} ${money(i.byCategory[c])}`).join(' · ')}</div>`:''}</div>`).join('')
      :'<p class="mut center">No invoices yet. Enter your first one above.</p>';
  }));
}

export function showInvoiceForm(id){
  setView(STYLE+topbar(id?'Invoice':'Enter an invoice','boinv')+`
  ${id?'':`<label class="btn full" style="display:block;text-align:center;margin-top:0">📷 Snap the invoice<input id="scan" type="file" accept="image/*" capture="environment" multiple hidden></label>
  <div class="two" style="margin-top:6px"><label class="btn ghost sm" style="text-align:center;cursor:pointer">📄 Upload a PDF<input id="scanPdf" type="file" accept="application/pdf,image/*" multiple hidden></label><input id="scanPaste" placeholder="…or paste a copied invoice here" aria-label="Paste an invoice"></div>
  <p class="mut small" id="scanMsg" style="margin-top:-8px">Take a photo (or up to 4 for long invoices). The lines fill in below so you can check them before saving.</p>`}
  <div class="card">
    <input id="iv" list="ivs" placeholder="Vendor (e.g. Sysco, Restaurant Depot)" maxlength="60"><datalist id="ivs"></datalist>
    <div class="two"><input id="idt" type="date"><input id="inum" placeholder="Invoice # (optional)" maxlength="40"></div>
  </div>
  <p class="mut small">One line per product, entered the way the invoice shows it: 2 case, 50 lb, 12 each. Cases and bags convert using each product's pack size (set once, remembered). Enter the line total from the invoice.</p>
  <div class="bo-line mut small" style="font-weight:700"><span>Product</span><span>Qty</span><span>Unit</span><span>Line total</span><span></span></div>
  <div id="lines"></div><datalist id="pl"></datalist><datalist id="ul">${['lb','oz','kg','g','each','dozen','qt','gal','L','case','bag','box'].map(u=>`<option value="${u}">`).join('')}</datalist>
  <button class="link" id="addl">+ Add a line</button>
  <div class="card" style="margin-top:12px"><div class="ih"><span>Invoice total</span><b id="itot">$0.00</b></div><div id="icats" class="mut" style="margin-top:6px"></div><div id="new" class="mut small"></div></div>
  <button class="btn full" id="isave">${id?'Save changes':'Save invoice'}</button>
  ${id?'<button class="link" id="idel">Delete this invoice</button>':''}
  <p id="imsg" class="mut small"></p>`);
  let prods=[],inv=null;
  $('#idt').value=today();
  const catSel=c=>`<select data-f="cat" aria-label="Section"><option value="">Section…</option>${INV_CATS.map(x=>`<option ${x===c?'selected':''}>${esc(x)}</option>`).join('')}</select>`;
  const lineHtml=(l={})=>`<div class="bo-line" data-l data-unit="${esc(l.unit||'')}"><input data-f="name" list="pl" placeholder="Product" maxlength="80" value="${esc(l.name||'')}"><input data-f="qty" inputmode="decimal" placeholder="Qty" value="${l.qty??''}"><input data-f="lu" list="ul" placeholder="unit" maxlength="12" value="${esc(l.unit||'')}"><input data-f="total" inputmode="decimal" placeholder="$" value="${l.total??''}"><button class="x" data-rml>✕</button>${catSel(l.category||'')}<select data-f="as" class="as" hidden aria-label="Same product as"></select></div>`;
  const read=()=>[...document.querySelectorAll('[data-l]')].map(r=>({as:r.querySelector('[data-f=as]').hidden?'':r.querySelector('[data-f=as]').value,unit:normU(r.querySelector('[data-f=lu]').value),pack:num((r.querySelector('[data-f=pk]')||{}).value),name:r.querySelector('[data-f=name]').value.trim(),qty:num(r.querySelector('[data-f=qty]').value),total:num(r.querySelector('[data-f=total]').value),category:r.querySelector('[data-f=cat]').value})).filter(l=>l.name);
  const tally=()=>{
    const ls=read();$('#itot').textContent=money(ls.reduce((a,l)=>a+l.total,0));
    const by={};ls.forEach(l=>{const c=l.category||'Not coded';by[c]=(by[c]||0)+l.total;});
    $('#icats').innerHTML=Object.keys(by).length?Object.keys(by).sort().map(c=>`<div class="ih small"><span>${esc(c)}</span><span>${money(by[c])}</span></div>`).join(''):'';
    // Bought by the case/bag but we don't know how much is in one yet: ask once.
    document.querySelectorAll('[data-l]').forEach(r=>{const n=r.querySelector('[data-f=name]').value.trim(),u=normU(r.querySelector('[data-f=lu]').value);
      const asId=(r.querySelector('[data-f=as]')||{}).value;const p=(asId&&prods.find(x=>x.id===asId))||findProd(prods,n);
      const need=p&&u&&p.unit&&toProductUnit(1,u,p)===null;let box=r.querySelector('.pk');
      if(!need){if(box)box.remove();return;}
      if(!box){r.insertAdjacentHTML('beforeend',`<div class="pk"><span>How many ${esc(p.unit)} in 1 ${esc(u)}?</span><input data-f="pk" inputmode="decimal" placeholder="e.g. 50"></div>`);}});
    // A name we haven't bought before: ask if it's another brand of something we already have.
    document.querySelectorAll('[data-l]').forEach(r=>{const n=r.querySelector('[data-f=name]').value.trim(),sel=r.querySelector('[data-f=as]');const unseen=n&&!findProd(prods,n)&&prods.length;
      if(!unseen){sel.hidden=true;return;}
      if(sel.hidden||sel.dataset.for!==n){const keep=sel.value;const words=n.toLowerCase().split(/[^a-z]+/).filter(w=>w.length>2);
        const ranked=[...prods].map(p=>({p,score:words.filter(w=>(p.name+' '+(p.aliases||[]).join(' ')).toLowerCase().includes(w)).length})).sort((a,b)=>b.score-a.score||a.p.name.localeCompare(b.p.name));
        sel.innerHTML=`<option value="">🆕 New product: "${esc(n)}"</option><optgroup label="Or another brand of…">${ranked.map(x=>`<option value="${x.p.id}" ${x.p.id===keep?'selected':''}>Another brand of: ${esc(x.p.name)}</option>`).join('')}</optgroup>`;
        sel.dataset.for=n;sel.hidden=false;}});
    const fresh=[...new Set(read().filter(l=>!l.as&&!findProd(prods,l.name)).map(l=>l.name))];
    $('#new').innerHTML=fresh.length?'New products will be added: '+fresh.map(esc).join(', ')+'. If one is just another brand of something you already buy, pick it under that line.':'';
  };
  const addLine=l=>{$('#lines').insertAdjacentHTML('beforeend',lineHtml(l));};
  watchProducts(list=>{prods=list;$('#pl').innerHTML=prodOpts(list);$('#ivs').innerHTML=[...new Set(list.map(p=>p.vendor).filter(Boolean))].map(v=>`<option value="${esc(v)}">`).join('');tally();});
  if(id){
    sub(onSnapshot(doc(db,'boInvoices',id),s=>{
      if(inv||!s.exists())return;inv={id:s.id,...s.data()};
      $('#iv').value=inv.vendor||'';$('#idt').value=inv.date||today();$('#inum').value=inv.number||'';
      $('#lines').innerHTML='';(inv.lines||[]).forEach(l=>{const p=findProd(prods,l.name)||{};addLine({...l,category:l.category||(INV_CATS.includes(p.category)?p.category:'')});});addLine();tally();
    }));
  } else {for(let i=0;i<3;i++)addLine();}
  $('#lines').addEventListener('input',e=>{
    tally();
    const rows=[...document.querySelectorAll('[data-l]')];
    if(rows.length&&rows[rows.length-1].querySelector('[data-f=name]').value.trim())addLine();
    const r=e.target.closest('[data-l]');
    if(r&&e.target.dataset.f==='name'){const p=findProd(prods,e.target.value);r.querySelector('[data-f=qty]').placeholder=p&&p.unit?p.unit:'Qty';const cs=r.querySelector('[data-f=cat]');if(p&&p.category&&INV_CATS.includes(p.category)&&!cs.value)cs.value=p.category;}
  });
  $('#lines').addEventListener('click',e=>{if(e.target.closest('[data-rml]')){e.target.closest('[data-l]').remove();tally();}});
  $('#addl').onclick=()=>addLine();
  // Photos, an emailed PDF (from Files or Mail), or a pasted copy all go through the same reader.
  const readFile=f=>f.type==='application/pdf'?new Promise((ok,bad)=>{if(f.size>9e6)return bad(new Error('That PDF is over 9 MB. Send only the invoice pages.'));const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=()=>bad(new Error('Couldn\'t open that PDF.'));r.readAsDataURL(f);}):shrink(f);
  const scanFiles=async list=>{
    const files=[...list].filter(f=>/^image\/|application\/pdf/.test(f.type)).slice(0,4);if(!files.length){$('#scanMsg').innerHTML='<span class="bad">That wasn\'t a photo or PDF.</span>';return;}
    $('#scanMsg').innerHTML='<b>Reading the invoice…</b> this takes about 10–20 seconds.';
    try{
      const images=await Promise.all(files.map(readFile));
      const r=await boApi('scan',{images,known:prods.map(p=>p.name)});
      if(r.vendor&&!$('#iv').value.trim())$('#iv').value=r.vendor;
      if(r.date)$('#idt').value=r.date;
      if(r.invoiceNumber)$('#inum').value=r.invoiceNumber;
      $('#lines').innerHTML='';(r.lines||[]).forEach(l=>{const p=findProd(prods,l.name)||{};addLine({name:p.name||l.name,qty:l.qty,unit:l.unit,total:l.total.toFixed(2),category:INV_CATS.includes(p.category)?p.category:l.category});});addLine();tally();
      const sum=(r.lines||[]).reduce((a,l)=>a+l.total,0);
      const off=r.invoiceTotal&&Math.abs(r.invoiceTotal-sum)>0.05;
      $('#scanMsg').innerHTML=`Found ${(r.lines||[]).length} lines. <b>Check each one</b>, then save.`+(off?` <span class="warn">Lines add up to ${money(sum)} but the invoice says ${money(r.invoiceTotal)} (tax or fees may explain it).</span>`:'');
    }catch(err){$('#scanMsg').innerHTML=`<span class="bad">${esc(err.message)}</span> You can still type the lines in.`;}
  };
  if(!id){
    $('#scan').onchange=e=>{const f=[...e.target.files];e.target.value='';if(f.length)scanFiles(f);};
    $('#scanPdf').onchange=e=>{const f=[...e.target.files];e.target.value='';if(f.length)scanFiles(f);};
    $('#scanPaste').onpaste=e=>{const f=[...(e.clipboardData&&e.clipboardData.files||[])];e.preventDefault();$('#scanPaste').value='';if(f.length)scanFiles(f);else $('#scanMsg').innerHTML='<span class="warn">Nothing to read was pasted. In Mail, open the PDF, tap Share → Save to Files, then use Upload a PDF.</span>';};
  }
  if(id)$('#idel').onclick=async()=>{if(!confirm('Delete this invoice? Product prices already updated from it stay as they are.'))return;await deleteDoc(doc(db,'boInvoices',id));document.querySelector('[data-go=boinv]').click();};
  $('#isave').onclick=async()=>{
    const vendor=$('#iv').value.trim(),date=$('#idt').value,ls=read();
    if(!vendor){alert('Please enter the vendor.');return;}
    if(!date){alert('Please pick the invoice date.');return;}
    if(!ls.length){alert('Add at least one line.');return;}
    if(ls.some(l=>!(l.qty>0)||!(l.total>=0))){alert('Each line needs a quantity and a line total.');return;}
    const stuck=ls.filter(l=>{const p=(l.as&&prods.find(x=>x.id===l.as))||findProd(prods,l.name);return p&&l.unit&&p.unit&&toProductUnit(1,l.unit,p)===null&&!(l.pack>0);});
    if(stuck.length){alert('Tell me how much is in one '+stuck[0].unit+' of '+stuck[0].name+' (the box under that line). It\'s remembered for next time.');return;}
    if(ls.some(l=>!l.category)&&!confirm('Some lines have no section (dry, produce…). Save anyway?'))return;
    $('#isave').disabled=true;$('#imsg').textContent='Saving…';
    try{
      const lines=[],changes=[];
      for(const l of ls){
        let p=l.as?prods.find(x=>x.id===l.as):findProd(prods,l.name);
        if(p&&l.as&&!findProd([p],l.name)){const al=[...new Set([...(p.aliases||[]),l.name])].slice(0,30);await updateDoc(doc(db,'boProducts',p.id),{aliases:al});p.aliases=al;}
        // Pack size entered on this invoice: remember it on the product.
        if(p&&l.pack>0&&l.unit&&toProductUnit(1,l.unit,p)===null){const pk={packName:l.unit,packQty:l.pack,packUnit:normU(p.unit)};await updateDoc(doc(db,'boProducts',p.id),pk);Object.assign(p,pk);}
        // Price per the product's own unit (2 cases of 50 lb at $60 → $0.60/lb).
        const qP=p&&p.unit?toProductUnit(l.qty,l.unit,p):l.qty;
        const unitPrice=Math.round(l.total/(qP||l.qty)*10000)/10000;
        if(!p){
          const ref=await addDoc(collection(db,'boProducts'),{name:l.name,unit:l.unit||'',category:l.category||'',vendor,lastPrice:unitPrice,prevPrice:null,lastDate:date,by:S.me,at:serverTimestamp(),active:true});
          p={id:ref.id,name:l.name,unit:l.unit||'',category:l.category||'',lastPrice:unitPrice,lastDate:date};prods.push(p);
        } else if(!p.lastDate||date>=p.lastDate){
          // Newest invoice sets the current price; older ones only go into history
          const upd={lastPrice:unitPrice,lastDate:date,vendor};
          if(p.lastPrice!==unitPrice)upd.prevPrice=p.lastPrice??null;
          // Any change at all from the last invoice, and what it cost (or saved) on this one.
          if(!id&&p.lastPrice>0&&p.lastPrice!==unitPrice)changes.push({name:p.name,unit:p.unit||l.unit||'',old:p.lastPrice,now:unitPrice,pct:Math.round((unitPrice-p.lastPrice)/p.lastPrice*10000)/100,impact:Math.round((unitPrice-p.lastPrice)*(qP||l.qty)*100)/100});
          await updateDoc(doc(db,'boProducts',p.id),upd);Object.assign(p,upd);
        }
        // The section chosen on the invoice becomes the product's section (Products & Prices groups by it).
        if(l.category&&p.category!==l.category){await updateDoc(doc(db,'boProducts',p.id),{category:l.category});p.category=l.category;}
        await addDoc(collection(db,'boPrices'),{productId:p.id,price:unitPrice,date,vendor,...(l.name.toLowerCase()!==p.name.toLowerCase()?{brand:l.name}:{}),at:serverTimestamp()});
        lines.push({productId:p.id,name:p.name,qty:l.qty,unit:l.unit||'',total:l.total,unitPrice,category:l.category||''});
      }
      const byCat={};lines.forEach(l=>{const c=l.category||'Not coded';byCat[c]=Math.round(((byCat[c]||0)+l.total)*100)/100;});
      const d={vendor,date,number:$('#inum').value.trim(),lines,byCategory:byCat,total:Math.round(lines.reduce((a,l)=>a+l.total,0)*100)/100};
      if(id){await updateDoc(doc(db,'boInvoices',id),{...d,editedBy:S.me,editedAt:serverTimestamp()});document.querySelector('[data-go=boinv]').click();return;}
      const ref=await addDoc(collection(db,'boInvoices'),{...d,changes,by:S.me,at:serverTimestamp()});
      if(changes.length)growthApi('alert',{kind:'prices',id:ref.id}).catch(()=>{});
      showPriceSummary(vendor,changes);
    }catch(e){$('#imsg').textContent='Couldn\'t save: '+e.message;$('#isave').disabled=false;}
  };
}

// Shrinks a phone photo so it uploads fast but stays readable.
function shrink(file){
  return new Promise((ok,bad)=>{
    const img=new Image(),url=URL.createObjectURL(file);
    img.onload=()=>{const max=2000,k=Math.min(1,max/Math.max(img.width,img.height));const c=document.createElement('canvas');c.width=Math.round(img.width*k);c.height=Math.round(img.height*k);c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(url);ok(c.toDataURL('image/jpeg',0.85));};
    img.onerror=()=>{URL.revokeObjectURL(url);bad(new Error('That photo couldn\'t be opened.'));};
    img.src=url;
  });
}

// ---------- Products & prices ----------
// "How you bought it": 1 bag of 25 lb for $18.99 → $0.76/lb, and the bag size is remembered.
const boughtHtml=(pre,p={})=>`<div class="bought"><div class="mut small" style="margin:8px 0 4px"><b>How you bought it</b> (optional)</div>
  <div style="display:grid;grid-template-columns:44px 1fr 18px 82px 1fr;gap:5px;align-items:center"><input id="${pre}c" inputmode="decimal" value="1"><input id="${pre}k" placeholder="bag, case… or blank" maxlength="12" value="${esc(p.packName||'')}"><span class="small center">of</span><input id="${pre}s" placeholder="25 or 4x120" value="${p.packQty||''}"><input id="${pre}u" placeholder="lb, each, qt" maxlength="12" value="${esc(p.unit||'')}"></div>
  <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:5px;margin-top:5px"><input id="${pre}p" inputmode="decimal" placeholder="$ paid"><input id="${pre}d" type="date" value="${today()}"><input id="${pre}v" placeholder="Where (optional)" maxlength="40"></div>
  <div id="${pre}o" class="small mut" style="margin-top:4px"></div></div>`;
// "4x120" (4 packages of 120 slices) = 480. Also 4 x 120, 4*120, 4×120 and 6/10 (6 bags of 10 lb).
const sizeOf=v=>{const parts=String(v||'').split(/\s*[x×*\/]\s*/i).map(x=>num(x)).filter(x=>x>0);return parts.length?parts.reduce((a,b)=>a*b,1):0;};
function boughtRead(pre){
  const n=num($('#'+pre+'c').value)||1,pk=normU($('#'+pre+'k').value),sz=sizeOf($('#'+pre+'s').value),u=normU($('#'+pre+'u').value),paid=num($('#'+pre+'p').value);
  // Always count × size: 24 boxes of 1 lb = 24 lb, whether or not the box/bag name is filled in.
  const qty=n*(sz>0?sz:1);const per=paid>0&&qty>0?Math.round(paid/qty*10000)/10000:0;
  return {pk,sz,u,paid,qty,per,date:$('#'+pre+'d').value||today(),vendor:$('#'+pre+'v').value.trim()};
}
function boughtWire(pre){
  if(!$('#'+pre+'c'))return; // that product's row isn't on screen (yet)
  const f=()=>{const b=boughtRead(pre);$('#'+pre+'o').innerHTML=b.per&&b.u?`${amt(num($('#'+pre+'c').value)||1)} × ${amt(b.sz||1)} ${esc(b.u)} = ${amt(b.qty)} ${esc(b.u)} → <b>${money(b.per)} per ${esc(b.u)}</b>${b.pk&&b.sz?` · 1 ${esc(b.pk)} = ${amt(b.sz)} ${esc(b.u)} (remembered for invoices)`:''}`:b.paid?'Add the size and unit (e.g. 1 bag of 25 lb).':'';};
  ['c','k','s','u','p'].forEach(k=>{const el=$('#'+pre+k);if(el)el.oninput=f;});f();
}
export function showProducts(){
  setView(STYLE+topbar('Products & Prices','bo')+`<input id="pq" placeholder="Search products" maxlength="60">
  <p class="mut small">Prices update from your newest invoice. Set each product's unit (how you measure it in recipes and counts) and a section. Sections are remembered for every future invoice.</p>
  <details class="card" id="addP"><summary><b>+ Add a product</b> <span class="mut small">· stock on hand, not on an invoice yet</span></summary>
    <input id="apn" placeholder="Name (e.g. H&amp;R Flour)" maxlength="80"><select id="apSec"><option value="">Section…</option>${INV_CATS.map(x=>`<option>${esc(x)}</option>`).join('')}</select>
    ${boughtHtml('ap')}<button class="btn sm" id="apSave" style="margin-top:8px">Add</button> <span id="apMsg" class="small mut"></span></details>
  <div id="sortBox"></div><div id="pl"></div>`);
  let list=[],open=null;
  boughtWire('ap');
  $('#apSave').onclick=async()=>{
    const name=$('#apn').value.trim(),b=boughtRead('ap'),unit=b.u||'each',price=b.per;
    if(!name){alert('Give it a name.');return;}
    if(b.paid&&!(b.qty>0&&b.u)){alert('Add the size and unit, like 1 bag of 25 lb.');return;}
    const clear=()=>{$('#apn').value='';['c','k','s','u','p','v'].forEach(k=>{const el=$('#ap'+k);if(el)el.value=k==='c'?'1':'';});boughtWire('ap');};
    const show=id=>{open=id;draw();setTimeout(()=>{const r=document.querySelector(`[data-p="${id}"]`);if(r)r.scrollIntoView({behavior:'smooth',block:'center'});},50);};
    // Already in your products (e.g. added from a recipe with no price): put this purchase on it instead.
    const ex=findProd(list,name);
    if(ex){
      if(!(price>0)){alert('"'+ex.name+'" is already in your products. Add what you paid to update its price.');show(ex.id);return;}
      let k=ex.unit&&b.u?convU(1,ex.unit,b.u):1,switched=false;
      if(k===null){if(!confirm(`Price "${ex.name}" per ${b.u} instead of per ${ex.unit}? Recipes that use it will switch to ${b.u}.`)){show(ex.id);return;}k=1;switched=true;}
      const per=Math.round(price*(k||1)*10000)/10000,vend=b.vendor||'Manual price',upd={};
      if(!ex.lastDate||b.date>=ex.lastDate)Object.assign(upd,{lastPrice:per,prevPrice:ex.lastPrice??null,lastDate:b.date,vendor:vend});
      if(!ex.unit||switched)upd.unit=b.u;
      if(!ex.category&&$('#apSec').value)upd.category=$('#apSec').value;
      if(b.pk&&b.sz){const q=ex.unit&&!switched?convU(b.sz,b.u,ex.unit):b.sz;if(q!==null)Object.assign(upd,{packName:b.pk,packQty:Math.round(q*10000)/10000,packUnit:normU(ex.unit||b.u)});}
      await updateDoc(doc(db,'boProducts',ex.id),upd);
      await addDoc(collection(db,'boPrices'),{productId:ex.id,price:per,date:b.date,vendor:vend,paid:b.paid,at:serverTimestamp()});
      const fixed=switched?await switchRecipeUnits(ex.id,b.u):[];
      clear();$('#apMsg').textContent=`Updated "${ex.name}" ✓ ${money(per)}/${switched?b.u:(ex.unit||b.u)}${fixed.length?` · now in ${b.u} in: ${fixed.join(', ')} (check the amounts)`:''}`;show(ex.id);return;
    }
    const vend=b.vendor||(price>0?'Manual price':'');
    const ref=await addDoc(collection(db,'boProducts'),{name,unit,category:$("#apSec").value,vendor:vend,lastPrice:price>0?price:null,prevPrice:null,lastDate:price>0?b.date:'',...(b.pk&&b.sz?{packName:b.pk,packQty:b.sz,packUnit:unit}:{}),by:S.me,at:serverTimestamp(),active:true,addedFrom:'manual'});
    if(price>0)await addDoc(collection(db,'boPrices'),{productId:ref.id,price,date:b.date,vendor:vend,paid:b.paid,at:serverTimestamp()});
    clear();$('#apMsg').textContent=`Added "${name}" ✓${price>0?' '+money(price)+'/'+unit:''}`;show(ref.id);
  };
  const draw=()=>{
    const q=($('#pq').value||'').trim().toLowerCase();
    const rows=list.filter(p=>!q||((p.name||'')+' '+(p.category||'')+' '+(p.vendor||'')).toLowerCase().includes(q));
    const g={};rows.forEach(p=>{const c=p.category||'Uncategorized';(g[c]=g[c]||[]).push(p);});
    const unsorted=list.filter(p=>!p.category||!INV_CATS.includes(p.category));
    $('#sortBox').innerHTML=unsorted.length?`<div class="card"><b>${unsorted.length} product${unsorted.length>1?'s':''} without a section</b><div class="mut small">Sort them into Dry goods, Produce, Dairy & eggs, Proteins and so on in one tap. You can change any of them after.</div><button class="btn sm" id="sortGo" style="margin-top:8px">✨ Sort them for me</button> <span class="small" id="sortMsg"></span></div>`:'';
    if($('#sortGo'))$('#sortGo').onclick=async()=>{
      $('#sortGo').disabled=true;$('#sortMsg').textContent='Sorting…';
      try{const r=await boApi('categorize',{names:unsorted.map(p=>p.name)});let n=0;
        for(const p of unsorted){const c=r.categories[p.name];if(c){await updateDoc(doc(db,'boProducts',p.id),{category:c});n++;}}
        $('#sortMsg').innerHTML=`<span class="good">Sorted ${n}.</span>`;}
      catch(x){$('#sortMsg').innerHTML=`<span class="bad">${esc(x.message)}</span>`;$('#sortGo').disabled=false;}};
    const cats=[...new Set(list.map(p=>p.category).filter(Boolean))];
    $('#pl').innerHTML=rows.length?Object.keys(g).sort().map(c=>`<div class="sec">${esc(c)}</div><div class="card"><table class="bo-t">`+g[c].map(p=>{const ch=chg(p);return `<tr data-p="${p.id}"><td><b>${esc(p.name)}</b><div class="mut small">${esc(p.vendor||'')}${p.lastDate?' · '+esc(dlabel(p.lastDate)):''}${p.packName&&p.packQty?` · 1 ${esc(p.packName)} = ${amt(p.packQty)} ${esc(p.unit||'')}`:''}</div>${(p.aliases||[]).length?`<div class="mut small">Also bought as: ${p.aliases.map(esc).join(', ')}</div>`:''}${!p.unit?'<span class="bo-pill warn">Set unit</span>':''}${!p.lastPrice?'<span class="bo-pill warn">Needs price</span>':''}</td><td class="r">${p.lastPrice?per(p.lastPrice,p.unit):'—'}${Math.abs(ch)>0?`<div class="${ch>0?'bo-up':'bo-down'} small">${ch>0?'▲':'▼'} ${pctTxt(Math.abs(ch))}</div>`:''}</td></tr>`+(open===p.id?`<tr><td colspan="2"><div class="two"><input id="eu" placeholder="Unit (lb, each, oz)" maxlength="12" value="${esc(p.unit||'')}"><select id="ec" aria-label="Section"><option value="">Section…</option>${[...new Set([...INV_CATS,...cats])].map(x=>`<option ${x===p.category?'selected':''}>${esc(x)}</option>`).join('')}</select></div><input id="en" placeholder="Name" maxlength="80" value="${esc(p.name)}">
      ${boughtHtml('ep',p)}
      <div class="mut small" style="margin-top:6px">Comes in (optional): 1 <input id="epn" placeholder="case" maxlength="12" style="width:72px;display:inline-block" value="${esc(p.packName||'')}"> = <input id="epq" inputmode="decimal" placeholder="50" style="width:64px;display:inline-block" value="${p.packQty||''}"> ${esc(p.unit||'units')}</div><div id="ph" class="mut small">Loading price history…</div><button class="btn sm" data-sv="${p.id}">Save</button> <button class="link" data-rm="${p.id}">Remove product</button>
      <div class="sec" style="margin-top:10px">Same thing, different brand?</div><div class="mut small">Merge this into the product it's a brand of. Its prices, invoice names and recipes move over, and future invoices with this name count as that product.</div>
      <select id="mg"><option value="">Merge into…</option>${list.filter(x=>x.id!==p.id).map(x=>`<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select> <button class="btn ghost sm" data-mg="${p.id}">Merge</button></td></tr>`:'');}).join('')+'</table></div>').join('')
      :`<p class="mut center">${list.length?'No products match.':'No products yet. They\'re added automatically when you enter an invoice.'}</p>`;
    if(open){
      boughtWire('ep');
      getHistory(open).then(h=>{const el=$('#ph');if(el)el.innerHTML=h.length?'<div class="sec" style="margin-top:6px">Price history</div>'+h.map(x=>`<div class="hl ih"><span>${esc(dlabel(x.date))} · ${esc(x.vendor||'')}${x.brand?' · '+esc(x.brand):''}</span><span>${money(x.price)}</span></div>`).join(''):'No price history yet.';});
    }
  };
  watchProducts(l=>{list=l;draw();});
  $('#pq').oninput=draw;
  $('#pl').onclick=async e=>{
    const sv=e.target.closest('[data-sv]'),rm=e.target.closest('[data-rm]'),row=e.target.closest('[data-p]');
    if(sv){const name=$('#en').value.trim();if(!name){alert('Name can\'t be empty.');return;}const cur=list.find(x=>x.id===sv.dataset.sv)||{},bt=boughtRead('ep');let switchTo='';
      if(bt.paid&&!(bt.qty>0&&bt.u)){alert('Add the size and unit, like 1 bag of 25 lb.');return;}
      if(bt.per>0){
        // Price it in the product's own unit (bought in kg but product is per lb → converted).
        let k=bt.u&&$('#eu').value?convU(1,$('#eu').value,bt.u):1;if(k===null){if(!confirm(`Price "${cur.name}" per ${bt.u} instead of per ${$('#eu').value}? Recipes that use it will switch to ${bt.u}.`))return;$('#eu').value=bt.u;k=1;switchTo=bt.u;}
        const per=Math.round(bt.per*(k||1)*10000)/10000,vend=bt.vendor||'Manual price';
        const upd={lastPrice:per,prevPrice:cur.lastPrice??null,lastDate:bt.date,vendor:vend};if(cur.lastDate&&bt.date<cur.lastDate){delete upd.lastPrice;delete upd.prevPrice;delete upd.lastDate;delete upd.vendor;}
        await updateDoc(doc(db,'boProducts',sv.dataset.sv),upd);
        await addDoc(collection(db,'boPrices'),{productId:sv.dataset.sv,price:per,date:bt.date,vendor:vend,paid:bt.paid,at:serverTimestamp()});
      }
      // Pack size is stored in the product's own unit (1 jug of 1 gal on a per-qt product = 4 qt).
      if(bt.pk&&bt.sz){const k2=bt.u&&$('#eu').value?convU(bt.sz,bt.u,$('#eu').value):bt.sz;if(k2!==null){$('#epn').value=bt.pk;$('#epq').value=Math.round(k2*10000)/10000;}}
      const pq=num($('#epq').value),pn=normU($('#epn').value);await updateDoc(doc(db,'boProducts',sv.dataset.sv),{unit:$('#eu').value.trim(),category:$('#ec').value.trim(),name,packName:pq>0&&pn?pn:'',packQty:pq>0&&pn?pq:0,packUnit:normU($('#eu').value)});{const nu=normU($('#eu').value);if(nu&&cur.unit&&convU(1,cur.unit,nu)===null){const fx=await switchRecipeUnits(sv.dataset.sv,nu);if(fx.length)alert(`"${cur.name}" is now per ${nu}. These recipes now use ${nu}, so check the amounts: ${fx.join(', ')}`);}}open=null;draw();return;}
    const mg=e.target.closest('[data-mg]');
    if(mg){const to=list.find(x=>x.id===$('#mg').value),from=list.find(x=>x.id===mg.dataset.mg);if(!to||!from){alert('Pick the product to merge into.');return;}
      if(!confirm(`Merge "${from.name}" into "${to.name}"? "${from.name}" will count as "${to.name}" from now on.`))return;
      mg.disabled=true;mg.textContent='Merging…';
      try{
        const al=[...new Set([...(to.aliases||[]),from.name,...(from.aliases||[])])].filter(a=>a.toLowerCase()!==to.name.toLowerCase()).slice(0,30);
        const upd={aliases:al};
        // Keep the newest price of the two as the current price.
        if((from.lastDate||'')>(to.lastDate||'')&&from.lastPrice){const k=convU(1,to.unit,from.unit);if(k!==null||!from.unit||!to.unit){upd.prevPrice=to.lastPrice??null;upd.lastPrice=Math.round(from.lastPrice*(k||1)*10000)/10000;upd.lastDate=from.lastDate;upd.vendor=from.vendor||to.vendor||'';}}
        await updateDoc(doc(db,'boProducts',to.id),upd);
        const ph=await getDocs(query(collection(db,'boPrices'),where('productId','==',from.id)));
        for(const d of ph.docs)await updateDoc(d.ref,{productId:to.id,brand:from.name});
        const rs=await getDocs(collection(db,'boRecipes'));
        for(const d of rs.docs){const ings=d.data().ingredients||[];if(ings.some(i=>i.productId===from.id))await updateDoc(d.ref,{ingredients:ings.map(i=>i.productId===from.id?{...i,productId:to.id,unit:i.unit||from.unit||''}:i)});}
        await updateDoc(doc(db,'boProducts',from.id),{active:false,mergedInto:to.id});
        open=to.id;draw();
      }catch(err){alert('Couldn\'t merge: '+err.message);mg.disabled=false;mg.textContent='Merge';}
      return;}
    if(rm){if(confirm('Remove this product? Recipes using it will show it as missing.')){await updateDoc(doc(db,'boProducts',rm.dataset.rm),{active:false});open=null;}return;}
    if(row){open=open===row.dataset.p?null:row.dataset.p;draw();}
  };
}
async function getHistory(pid){
  const s=await getDocs(query(collection(db,'boPrices'),where('productId','==',pid)));
  return s.docs.map(dd).sort((a,b)=>(b.date||'').localeCompare(a.date||'')).slice(0,12);
}

// ---------- How numbers are calculated ----------
export function showNumbersHelp(){
  const D=[
    ['Net food sales','Square orders marked completed, plus sales outside Square you add in Other sales (catering by check, cash…): total after discounts and refunds, minus sales tax and tips. Gift card sales are left out (that food is counted when the card is spent). Catering is included and also shown on its own line.'],
    ['Orders','Completed Square orders that include food. A gift-card-only sale is not an order.'],
    ['Recipe cost','Each ingredient × its price from your newest invoice, converted to the product\'s unit (grams → lb, cases → lb using the pack size). Batch recipes (like biscuit dough) are costed the same way, then per unit.'],
    ['Waste %','The share of a batch you usually lose. Cost is spread over what\'s left: a $49 batch of 100 biscuits with 5% waste = $49 ÷ 95 = $0.52 a biscuit. Scaling adds the extra so you still end up with the amount you asked for.'],
    ['Ideal food cost %','What sold (by item and size) × each item\'s recipe cost, ÷ net food sales. Items without a recipe aren\'t included, so check "Recipes cover X% of sales".'],
    ['Actual food cost %','Inventory at the start + purchases − inventory at the end, ÷ net food sales. Needs two inventory counts.'],
    ['Purchases','Invoice totals by invoice date, before tax.'],
    ['Staff labor','Hours from the app time clock (and Square timecards from before the app clock started), minus unpaid breaks, × the hourly rate on each shift, plus overtime (half-time extra for hours past 40 in a workweek, using the workweek set in Square: the federal rule Florida follows), plus employer payroll taxes (the % in Pay settings). Owners\' timecards are left out.'],
    ['Owner salaries','Owners are paid a salary through payroll. Recorded payrolls give the real amount. Until a period is recorded, the weekly salary in Pay settings is spread over the days, plus payroll taxes. Counted in labor and prime cost.'],
    ['Tips','Tips customers left in Square. They belong to staff, so they\'re shown for reference but are never counted as sales or as a cost.'],
    ['Prime cost','Food cost + all labor (hourly wages, overtime, owner salaries, payroll taxes), ÷ net food sales (hourly staff only is shown too). Food cost is the actual one when you have counts, otherwise the ideal one, otherwise purchases. Aim for under 60%.'],
    ['Price changes','Every change from the last invoice for that product, up or down, in its own unit. A switch to a different brand counts as a price change.'],
    ['Pop-up profit','Square sales for that pop-up (pre-orders, online and app, walk-up) − recipe food cost − labor − fees you enter. Items without a recipe use the same food cost % as the costed ones.'],
    ['Marketing numbers','Same sales rules as above, for the last 4 weeks compared with the 4 weeks before. "Online orders that day" next to a post counts all website, app and kiosk orders that day: a hint, not proof the post caused them.'],
  ];
  setView(STYLE+topbar('How numbers work','bo')+`<p class="mut small">Every screen uses these same rules, so the numbers always match.</p>`+D.map(([t,d])=>`<div class="card" style="margin-bottom:8px"><b>${esc(t)}</b><div class="small" style="margin-top:4px">${esc(d)}</div></div>`).join(''));
}

// ---------- Recipe costing ----------
let menuCache=null;
async function squareMenu(){if(!menuCache)menuCache=await boApi('menu').then(r=>r.items).catch(()=>[]);return menuCache;}

export function showRecipeCosts(){
  setView(STYLE+topbar('Recipes & Costing','bo')+`<div class="two"><button class="btn" data-go="borecedit">+ Menu item</button><button class="btn ghost" data-go="borecedit" data-arg="new-batch">+ Batch recipe</button></div>
  <p class="mut small">Batch recipes are things you make in bulk (biscuit dough per 100 biscuits, sauces, spreads). Use them as ingredients in menu items. Food cost % = ingredient cost ÷ menu price. Green under 28%, amber 28–35%, red 35% and up.</p><div id="rl"><p class="mut">Loading…</p></div>`);
  let prods=[],recs=[];
  const draw=()=>{
    const menu=recs.filter(r=>!isBatch(r)),bat=recs.filter(isBatch);
    $('#rl').innerHTML=(bat.length?`<div class="sec">Batch recipes</div><div class="card"><table class="bo-t"><tr><th>Batch</th><th class="r">Makes</th><th class="r">Cost each</th></tr>${bat.map(r=>{const c=recipeCost(r,prods,recs);return `<tr data-go="borecedit" data-arg="${r.id}"><td><b>${esc(r.name)}</b><div class="mut small">${money(c.batch)} a batch</div>${c.missing?`<div class="warn small">${c.missing} ingredient${c.missing>1?'s':''} without a price</div>`:''}</td><td class="r">${amt(r.portions||1)} ${esc(yUnit(r))}</td><td class="r"><b>${money(c.each)}</b><div class="mut small">per ${esc(String(yUnit(r)).replace(/s$/,''))}</div></td></tr>`;}).join('')}</table></div>`:'')+
      `<div class="sec">Menu items</div>`+(menu.length?`<div class="card"><table class="bo-t"><tr><th>Item</th><th class="r">Cost</th><th class="r">Price</th><th class="r">Food cost</th></tr>${menu.map(r=>{const c=recipeCost(r,prods,recs);const fc=pct(c.each,r.price);return `<tr data-go="borecedit" data-arg="${r.id}"><td><b>${esc(r.name)}</b>${c.missing?`<div class="warn small">${c.missing} ingredient${c.missing>1?'s':''} without a price</div>`:''}</td><td class="r">${money(c.each)}</td><td class="r">${r.price?money(r.price):'—'}</td><td class="r ${r.price?fcClass(fc):''}"><b>${r.price?pctTxt(fc):'—'}</b></td></tr>`;}).join('')}</table></div>`
      :'<p class="mut center">No menu items costed yet.</p>');
  };
  watchProducts(l=>{prods=l;draw();});
  sub(onSnapshot(collection(db,'boRecipes'),s=>{recs=s.docs.map(dd).filter(live).sort(byName);draw();}));
}

// ---------- Wholesale prices ----------
// Plain biscuits (from the biscuit batch recipe) and the breakfast sandwiches (menu recipes), costed from real invoice prices.
// Suggested = 3× what it costs to make (ingredients + packaging), rounded up to the next 25¢. Lowest = 2×.
export function showWholesale(){
  setView(STYLE+topbar('Wholesale Prices','bo')+`<button class="btn ghost sm full" data-go="bowsacct" style="margin:0 0 8px">Wholesale accounts &amp; order links</button><p class="mut small">Type a price for 100–250 pieces. Bigger orders drop $0.75 (251–450) and $1.50 (451+) on their own, or type your own prices for those. Special prices for one customer are set on their account. What each item costs you to make, from your recipes and latest invoice prices. Type your wholesale price and you'll see what you make on each one. Private: only owners and managers see this page.</p>
  <div class="card"><label class="small"><b>Packaging per item</b> <span class="mut">(box, wrap, label; leave 0 if they bring their own)</span><input id="wpack" type="number" step="0.01" min="0" inputmode="decimal" placeholder="0.00"></label></div>
  <div id="wl"><p class="mut">Loading…</p></div>`);
  let prods=[],recs=[],set={prices:{},pack:0,lows:{},tiers:{}},saveT=null,loaded=false;
  const up=n=>Math.ceil(n*4-1e-9)/4;
  const save=()=>{clearTimeout(saveT);saveT=setTimeout(()=>setDoc(doc(db,'boWholesale','settings'),{...set,by:S.me||'',at:serverTimestamp()}).catch(e=>alert('Couldn\'t save: '+e.message)),600);};
  const rows=()=>{
    const out=[];const bis=recs.find(r=>isBatch(r)&&/biscuit/i.test(r.name));
    if(bis){const c=recipeCost(bis,prods,recs);out.push({key:'biscuit',name:'Plain biscuit',sub:'from '+bis.name,cost:c.each,missing:c.missing});}
    recs.filter(r=>!isBatch(r)).forEach(r=>{const c=recipeCost(r,prods,recs);out.push({key:r.id,name:r.name,sub:'breakfast sandwich',cost:c.each,missing:c.missing});});
    return out;
  };
  const draw=()=>{
    const pk=Number(set.pack)||0,list=rows();
    // Keep the "lowest we'd go" prices saved: wholesale order links never price below them.
    if(loaded&&prods.length&&recs.length){const lows={};list.forEach(r=>{if(!r.missing)lows[r.key]=up((r.cost+pk)*2);});if(JSON.stringify(lows)!==JSON.stringify(set.lows||{})){set.lows=lows;save();}}
    if(document.activeElement!==$('#wpack'))$('#wpack').value=pk?pk.toFixed(2):'';
    $('#wl').innerHTML=list.length?list.map(r=>{const all=r.cost+pk,sug=up(all*3),low=up(all*2),p=Number(set.prices[r.key])||0,profit=p-all;
      return `<div class="card"><div class="ih"><b>${esc(r.name)}</b><span class="mut small">${esc(r.sub)}</span></div>
      ${r.missing?`<div class="warn small">${r.missing} ingredient${r.missing>1?'s have':' has'} no price yet, so this cost is low. Add an invoice for ${r.missing>1?'them':'it'}.</div>`:''}
      <table class="bo-t"><tr><td>Costs you to make</td><td class="r"><b>${money(all)}</b>${pk?`<div class="mut small">${money(r.cost)} food + ${money(pk)} pack</div>`:''}</td></tr>
      <tr><td><b>Suggested wholesale</b><div class="mut small">lowest we'd go: ${money(low)}</div></td><td class="r"><b>${money(sug)}</b></td></tr>
      <tr><td>Your price <span class="mut small">100–250 pcs</span></td><td class="r"><input data-wp="${r.key}" type="number" step="0.05" min="0" inputmode="decimal" style="width:96px;text-align:right" value="${p?p.toFixed(2):''}" placeholder="${sug.toFixed(2)}"></td></tr>
      ${p?[1,2].map(i=>{const t=(set.tiers[r.key]||[])[i]||0,auto=Math.max(r.key==='biscuit'?Math.min(1,p):0.25,Math.round((p-Math.min(i*0.75,1.5))*100)/100);return `<tr><td>${i===1?'251–450 pcs':'451+ pcs'}</td><td class="r"><input data-wt="${r.key}:${i}" type="number" step="0.05" min="0" inputmode="decimal" style="width:96px;text-align:right" value="${t?Number(t).toFixed(2):''}" placeholder="${auto.toFixed(2)}"></td></tr>`;}).join(''):''}
      ${p?`<tr><td>You make on each</td><td class="r"><b style="color:${profit<all?'#c0392b':'inherit'}">${money(profit)}</b><div class="mut small">cost is ${Math.round(pct(all,p))}% of price</div></td></tr>
      <tr><td class="mut small">On 100</td><td class="r mut small">${money(p*100)} in, ${money(profit*100)} kept</td></tr>`:''}</table></div>`;}).join('')
      :'<p class="mut center">Add the biscuit batch recipe and the sandwich recipes in Recipes &amp; Costing first.</p>';
  };
  $('#wpack').oninput=e=>{set.pack=Math.max(0,Number(e.target.value)||0);save();draw();};
  $('#wl').addEventListener('change',e=>{const w=e.target.dataset.wt;if(!w)return;const [k,i]=w.split(':');const v=Number(e.target.value);const t=(set.tiers[k]||[0,0,0]).slice();t[+i]=v>0?Math.round(v*100)/100:0;if(t[1]||t[2])set.tiers[k]=t;else delete set.tiers[k];save();});
  $('#wl').oninput=e=>{const k=e.target.dataset.wp;if(!k)return;const v=Number(e.target.value);if(v>0)set.prices[k]=Math.round(v*100)/100;else delete set.prices[k];save();
    clearTimeout(draw.t);draw.t=setTimeout(()=>{const f=document.activeElement&&document.activeElement.dataset.wp;draw();if(f){const el=document.querySelector(`[data-wp="${f}"]`);if(el){el.focus();const l=el.value.length;try{el.setSelectionRange(l,l);}catch(_){}}}},900);};
  watchProducts(l=>{prods=l;draw();});
  sub(onSnapshot(collection(db,'boRecipes'),s=>{recs=s.docs.map(dd).filter(live).sort(byName);draw();}));
  getDoc(doc(db,'boWholesale','settings')).then(s=>{if(s.exists()){const d=s.data();set={prices:d.prices||{},pack:Number(d.pack)||0,lows:d.lows||{},tiers:d.tiers||{}};}loaded=true;draw();}).catch(()=>{});
}

// ---------- Wholesale accounts ----------
// Each approved business gets a private order link. Their prices show only inside it.
export function showWsAccounts(){
  setView(STYLE+topbar('Wholesale Accounts','bo')+`<p class="mut small">Add a business once you've agreed to sell to them. They get their own private order link: their prices, address and last order are saved, and they pay by card when they order. Paid orders show up on the calendar and send you an alert.</p>
  <button class="btn full" id="wsNew">+ Add a wholesale account</button><div id="wsl"><p class="mut">Loading…</p></div>`);
  const form=(a={})=>{const w=overlayBox(`<h3 style="margin:0 0 10px">${a.id?'Edit account':'New wholesale account'}</h3>
    <label class="small">Business name<input id="wb" value="${esc(a.business||'')}"></label>
    <label class="small">Contact name<input id="wc" value="${esc(a.contact||'')}"></label>
    <label class="small">Phone<input id="wp" inputmode="tel" value="${esc(a.phone||'')}"></label>
    <label class="small">Email<input id="we" inputmode="email" value="${esc(a.email||'')}"></label>
    <label class="small">Delivery address <span class="mut">(optional)</span><input id="wa" value="${esc(a.address||'')}"></label>
    ${items.length?`<div class="small" style="margin-top:12px"><b>Special pricing</b> <span class="mut">(optional: one price for any amount, only for this account. Leave blank for normal pricing.)</span></div>
    <table class="bo-t">${items.map(i=>`<tr><td>${esc(i.name)}<div class="mut small">normal ${money(i.price)}</div></td><td class="r"><input data-sp="${esc(i.key)}" type="number" step="0.05" min="0" inputmode="decimal" style="width:96px;text-align:right" value="${(a.special||{})[i.key]?Number(a.special[i.key]).toFixed(2):''}" placeholder="normal"></td></tr>`).join('')}</table>`:''}
    ${a.id?`<label class="small" style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="wact" ${a.active!==false?'checked':''} style="width:auto"> Link is active</label>`:''}
    <div class="two" style="margin-top:12px"><button class="btn ghost" data-close>Cancel</button><button class="btn" id="wsave">Save</button></div>`);
    w.querySelector('#wsave').onclick=async e=>{e.target.disabled=true;try{await growthApi('wsAdmin',{op:'save',id:a.id,business:w.querySelector('#wb').value,contact:w.querySelector('#wc').value,phone:w.querySelector('#wp').value,email:w.querySelector('#we').value,address:w.querySelector('#wa').value,special:Object.fromEntries([...w.querySelectorAll('[data-sp]')].map(x=>[x.dataset.sp,x.value])),active:a.id?w.querySelector('#wact').checked:true});w.remove();load();}catch(err){alert(err.message);e.target.disabled=false;}};};
  let accts=[],items=[];
  const load=async()=>{try{const r=await growthApi('wsAdmin',{op:'list'});accts=r.accounts;items=r.items||[];
    $('#wsl').innerHTML=(r.hasPrices?'':`<div class="card warn small">Set your prices first in <a data-go="bowhole" href="#">Wholesale Prices</a>. Order links show only the items you've priced.</div>`)
      +(accts.length?accts.map((a,i)=>`<div class="card" style="${a.active?'':'opacity:.55'}"><div class="ih"><b>${esc(a.business)}</b><span class="mut small">${a.orders?`${a.orders} order${a.orders>1?'s':''} · ${money(a.spent)}`:'no orders yet'}</span></div>
        <div class="mut small">${esc([a.contact,a.phone,a.email].filter(Boolean).join(' · '))}${a.active?'':' · link turned off'}${Object.keys(a.special||{}).length?' · <b>special pricing</b>':''}</div>
        <div class="two" style="margin-top:10px"><button class="btn" data-share="${i}">Send order link</button><button class="btn ghost" data-edit="${i}">Edit</button></div></div>`).join('')
        :'<p class="mut center">No wholesale accounts yet.</p>')
      +(r.orders.length?`<div class="sec">Recent paid orders</div><div class="card"><table class="bo-t">${r.orders.map(o=>`<tr><td><b>${esc(o.business)}</b><div class="mut small">${esc(o.label||o.date)} · ${o.method==='delivery'?'Delivery':'Pickup'}</div></td><td class="r">${o.pieces} pcs<div class="mut small">${money(o.total)}</div></td></tr>`).join('')}</table></div>`:'');
  }catch(e){$('#wsl').innerHTML=`<p class="warn">${esc(e.message)}</p>`;}};
  $('#wsNew').onclick=()=>form();
  $('#wsl').onclick=async e=>{const s=e.target.closest('[data-share]'),ed=e.target.closest('[data-edit]');
    if(ed)return form(accts[ed.dataset.edit]);
    if(s){const a=accts[s.dataset.share];const text=`Here's your private Buttermilk Biscuit Lab wholesale order link. Order anytime, at least 48 hours ahead, and pay right on the page: ${a.link}`;
      // Joe sends it himself from his phone's share sheet (nothing goes out automatically).
      try{if(navigator.share){await navigator.share({title:'BBL wholesale order link',text});return;}}catch(_){return;}
      try{await navigator.clipboard.writeText(text);alert('Link copied. Paste it in a text or email to '+a.business+'.');}catch(_){prompt('Copy this link:',a.link);}}};
  load();
}
function overlayBox(html){const w=document.createElement('div');w.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:60;display:flex;align-items:flex-end;justify-content:center';
  w.innerHTML=`<div class="card" style="width:min(520px,100%);max-height:calc(90vh / var(--tz,1));overflow:auto;border-radius:20px 20px 0 0;margin:0">${html}</div>`;
  w.onclick=e=>{if(e.target===w||e.target.closest('[data-close]'))w.remove();};document.body.appendChild(w);return w;}

export function showRecipeForm(id){
  let batch=id==='new-batch';if(batch)id=null;
  setView(STYLE+topbar(id?'Edit recipe':batch?'New batch recipe':'New menu item','borec')+`
  <div class="card">
    <input id="rn" placeholder="Name (e.g. Biscuit dough)" maxlength="80">
    <div id="menuF"><label class="mut small">Square item (links sales to this recipe)</label>
    <select id="rsq"><option value="">Loading Square menu…</option></select>
    <div class="two"><div><label class="mut small">Menu price</label><input id="rp" inputmode="decimal" placeholder="$"></div><div><label class="mut small">Portions per batch</label><input id="rpo" inputmode="decimal" value="1"></div></div></div>
    <label class="mut small">Waste % <span class="small">(share you usually lose: trim, scraps, burnt; 0 if none)</span></label><input id="rw" inputmode="decimal" placeholder="0" style="max-width:120px">
    <div id="batchF" hidden><label class="mut small">One batch makes</label><div class="two"><input id="ryq" inputmode="decimal" placeholder="100"><input id="ryu" placeholder="biscuits" maxlength="20"></div>
      <label class="mut small" style="display:block;margin-top:8px">Each one weighs (grams, optional)</label><input id="rew" inputmode="decimal" placeholder="e.g. 85">
      <div class="small mut">Fill this in to use this batch by weight in other recipes (e.g. 1200 g of biscuits in bread pudding).</div></div>
  </div>
  <div class="sec">Ingredients for one batch</div>
  <div class="bo-ing u mut small" style="font-weight:700"><span>Product or batch recipe</span><span>Amount</span><span>Unit</span><span></span></div>
  <style>.bo-sugg{grid-column:1/-1;margin:2px 0 6px;background:var(--card,#1c1915);border:1px solid var(--line,#3A3128);border-radius:12px;max-height:300px;overflow:auto;box-shadow:0 8px 24px rgba(0,0,0,.4)}
    .bo-sugg button{display:flex;flex-direction:column;align-items:flex-start;width:100%;text-align:left;background:none;border:0;border-top:1px solid var(--line,#3A3128);color:inherit;font:inherit;padding:9px 12px;cursor:pointer}.bo-sugg button:first-child{border-top:0}</style>
  <div id="ings"></div><datalist id="pl"></datalist>
  <button class="link" id="addi">+ Add an ingredient</button>
  <div class="card" style="margin-top:12px" id="sum"></div>
  <div class="sec">Method (optional)</div><textarea id="rsteps" rows="4" placeholder="1. Cut cold butter into flour…" style="width:100%"></textarea>
  <div id="cardF" hidden><div class="sec">Recipe card</div><div class="card"><p class="small mut" style="margin-top:0">Saving this batch recipe makes a branded recipe card in <b>Recipes/Training</b> for the team, with the ingredients and method above (no prices). Add the extras here:</p>
    <input id="rcCat" list="rcCats" placeholder="Category (e.g. Biscuits, Sauces, Prep)" maxlength="30"><datalist id="rcCats"><option value="Biscuits"><option value="Sauces &amp; gravy"><option value="Proteins"><option value="Prep"><option value="Sweets"><option value="Batch recipes"></datalist>
    <textarea id="rcNotes" rows="3" maxlength="1500" placeholder="Good to know: allergens, shelf life, common mistakes (optional)" style="width:100%"></textarea>
    <input id="rcVid" placeholder="Video link (YouTube, Instagram, Google Drive…) optional" maxlength="300">
    <div id="rcPh" class="tr-ph"></div><button class="btn ghost sm" id="rcAddPh">📷 Add a photo</button> <span class="mut small">up to 4</span>
    <button class="btn ghost full" id="rcPrev" style="margin-top:10px">👀 Preview the recipe card</button><div id="rcPrevBox" style="margin-top:10px"></div></div></div>
  <div class="sec">Scale it up or down</div>
  <div class="card"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span>Make</span><input id="sx" inputmode="decimal" style="width:90px"><b id="sxu">portions</b></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">${['¼','½','1','2','3','4','10'].map(m=>`<button class="btn ghost sm" data-mult="${m==='¼'?0.25:m==='½'?0.5:m}">${m}×</button>`).join('')}</div>
    <label class="small bo-chk"><input type="checkbox" id="sxo" checked> Break down batch recipes too</label>
    <div id="sxr" style="margin-top:8px"></div></div>
  <button class="btn full" id="rsave">Save</button>${id?'<button class="link" id="rdel">Remove this recipe</button>':''}`);
  let prods=[],recs=[],rec=null,menu=[],make=null;
  const bats=()=>recs.filter(r=>isBatch(r)&&r.id!==id);
  const setType=()=>{$('#menuF').hidden=batch;$('#batchF').hidden=!batch;$('#cardF').hidden=!batch;};setType();
  // Recipe card extras (category, notes, video, photos) live with the batch recipe and sync to Recipes/Training.
  if(!document.getElementById('cardStyle')){const st=document.createElement('div');st.id='cardStyle';st.innerHTML=CARD_STYLE;document.head.appendChild(st.firstElementChild);}
  let cardPh=[],cardLoaded=false;
  const drawPh=()=>{$('#rcPh').innerHTML=cardPh.map((p,i)=>`<span style="position:relative"><img src="${p}"><button class="x" data-rp="${i}" style="position:absolute;top:2px;right:2px">✕</button></span>`).join('');};
  $('#rcPh').onclick=e=>{const b=e.target.closest('[data-rp]');if(b){cardPh.splice(Number(b.dataset.rp),1);drawPh();}};
  $('#rcAddPh').onclick=async()=>{if(cardPh.length>=4){alert('Up to 4 photos.');return;}try{const p=await takePhoto();if(p){cardPh.push(p);drawPh();}}catch(e){alert(e.message);}};
  const loadCard=async(r)=>{if(cardLoaded||!r||!r.id)return;cardLoaded=true;
    let c=r.card;if(!c){const t=await getDoc(doc(db,'training','bo_'+r.id)).catch(()=>null);if(t&&t.exists()){const v=t.data();c={category:v.category,notes:v.notes,video:v.video,photoCount:v.photoCount||0};}}
    if(!c)return;$('#rcCat').value=c.category&&c.category!=='Batch recipes'?c.category:'';$('#rcNotes').value=c.notes||'';$('#rcVid').value=c.video||'';
    for(let i=0;i<(c.photoCount||0);i++){const p=await getDoc(doc(db,'trainingPhotos',`bo_${r.id}_${i}`)).catch(()=>null);if(p&&p.exists())cardPh.push(p.data().img);}drawPh();};
  $('#rcPrev').onclick=()=>{const name=$('#rn').value.trim()||'Your recipe',w=num($('#rw').value);
    const ing=read().filter(i=>i.name&&i.qty).map(i=>{const b=i.recipeId&&recs.find(x=>x.id===i.recipeId);return `${+i.qty.toFixed(2)} ${i.unit||(b?(b.yieldUnit||''):'')} ${i.name}`.replace(/\s+/g,' ');}).join('\n');
    $('#rcPrevBox').innerHTML=recipeCardHtml({title:name,yield:`${num($('#ryq').value)||1} ${$('#ryu').value.trim()||'units'}${w?` (plan on about ${w}% waste)`:''}`,category:$('#rcCat').value.trim()||'Batch recipes',ingredients:ing,steps:$('#rsteps').value,notes:$('#rcNotes').value.trim(),video:$('#rcVid').value.trim(),auto:true},cardPh,1);};
  const findBat=n=>bats().find(r=>r.name.toLowerCase()===String(n||'').trim().toLowerCase());
  const unitOf=i=>{if(i.recipeId){const b=recs.find(x=>x.id===i.recipeId);return b?yUnit(b):'';}const p=prods.find(x=>x.id===i.productId);return p&&p.unit||'';};
  // Weight-bought products default to your recipe weight unit (grams unless you change it).
  let prefW='g',prefV='ml';try{prefW=localStorage.getItem('boRecipeW')||'g';prefV=localStorage.getItem('boRecipeV')||'ml';}catch(e){}
  const unitChoices=p=>{const u=normU(p&&p.unit);const fam=UNITS[u]&&UNITS[u][0];return fam?Object.keys(UNITS).filter(k=>UNITS[k][0]===fam):u?[u]:[];};
  const defUnit=p=>{const u=normU(p&&p.unit);const fam=UNITS[u]&&UNITS[u][0];return fam==='w'?prefW:fam==='v'?prefV:u;};
  const ALLU=['g','kg','oz','lb','mL','L','tsp','tbsp','cup','floz','qt','gal','each','dozen'].map(normU);
  const unitCell=(p,b,cur,name)=>{if(b){if(!(Number(b.eachG)>0))return `<span class="un">${esc(yUnit(b))}</span>`;const c=normU(cur)||'';return `<select class="un" data-f="unit"><option value="">${esc(yUnit(b))}</option>${['g','kg','oz','lb'].map(u=>`<option value="${u}" ${u===c?'selected':''}>${u}</option>`).join('')}</select>`;}if(!p&&name){const c=normU(cur)||prefW;return `<select class="un" data-f="unit" title="New item">${ALLU.map(u=>`<option value="${u}" ${u===c?'selected':''}>${esc(uLabel(u))}</option>`).join('')}</select>`;}const ch=unitChoices(p);if(!p||!ch.length)return `<span class="un">${esc(p&&p.unit||'')}</span>`;let c=normU(cur)||defUnit(p),fix=false;if(!ch.includes(c)){c=normU(p.unit)||ch[0];fix=true;}return `<select class="un" data-f="unit" ${fix?'style="border-color:#e0a020" title="Changed to match how this product is priced; check the amount"':''}>${ch.map(u=>`<option value="${u}" ${u===c?'selected':''}>${esc(uLabel(u))}</option>`).join('')}</select>`;};
  const ingHtml=(i={})=>{const p=prods.find(x=>x.id===i.productId),b=i.recipeId&&recs.find(x=>x.id===i.recipeId);return `<div class="bo-ing u" data-i><input data-f="name" autocomplete="off" placeholder="Search what you buy, or a batch" maxlength="80" value="${esc(b?b.name:p?p.name:(i.name||''))}"><input data-f="qty" inputmode="decimal" placeholder="0" value="${i.qty??''}">${unitCell(p,b,b?i.unit:(i.unit||(p&&p.unit)),i.name)}<button class="x" data-rmi>✕</button></div>`;};
  const read=()=>[...document.querySelectorAll('[data-i]')].map(r=>{const name=r.querySelector('[data-f=name]').value.trim();const p=findProd(prods,name),b=!p&&findBat(name);const us=r.querySelector('[data-f=unit]');return {name,productId:p?p.id:null,recipeId:b?b.id:null,qty:num(r.querySelector('[data-f=qty]').value),unit:p?(us?us.value:normU(p.unit)):(b?(us?us.value:''):(us?us.value:''))};}).filter(i=>i.name);
  const cur=()=>({id,waste:num($('#rw').value),type:batch?'batch':'menu',ingredients:read(),portions:batch?(num($('#ryq').value)||1):(num($('#rpo').value)||1),yieldUnit:$('#ryu').value.trim()||'units',eachG:batch?num($('#rew').value)||0:0});
  const scale=()=>{
    const r=cur(),u=yUnit(r);$('#sxu').textContent=u;
    if(make===null||!$('#sx').value)$('#sx').value=amt(r.portions);
    const m=num($('#sx').value)||r.portions,c=recipeCost(r,prods,recs);
    const rows=scaledRows(r,m,prods,recs,$('#sxo').checked);
    $('#sxr').innerHTML=rows.length?`<table class="bo-t">${rows.map(x=>`<tr><td style="padding-left:${x.depth*18}px">${x.depth?'↳ ':''}${x.batch?'<b>':''}${esc(x.name)}${x.batch?'</b>':''}</td><td class="r"><b>${amt(x.qty)}</b> ${esc(x.unit)}${x.unit==='g'&&x.qty>=1000?` <span class="mut small">(${amt(x.qty/1000)} kg)</span>`:x.unit==='mL'&&x.qty>=1000?` <span class="mut small">(${amt(x.qty/1000)} L)</span>`:''}</td></tr>`).join('')}</table>
      <div class="small mut" style="margin-top:6px">${amt(m/(r.portions*(1-wasteOf(r))))}× the recipe${wasteOf(r)?` (includes ${amt(wasteOf(r)*100)}% extra for waste)`:''} · costs about ${money(c.each*m)}</div>`:'<p class="mut small">Add ingredients to scale.</p>';
  };
  const calc=()=>{
    const r=cur();const c=recipeCost(r,prods,recs);const price=num($('#rp').value);
    const unknown=r.ingredients.filter(i=>!i.productId&&!i.recipeId).map(i=>i.name);
    const noConv=r.ingredients.filter(i=>{const p=i.productId&&prods.find(x=>x.id===i.productId);return p&&convU(1,i.unit,p.unit)===null;}).map(i=>i.name);
    $('#sum').innerHTML=`<div class="ih"><span>Batch cost</span><b>${money(c.batch)}</b></div>${wasteOf(r)?`<div class="ih small mut"><span>After ${amt(wasteOf(r)*100)}% waste you get</span><span>${amt(c.good)} ${esc(yUnit(r))}</span></div>`:''}<div class="ih"><span>Cost per ${esc(batch?String(yUnit(r)).replace(/s$/,''):'portion')}</span><b>${money(c.each)}</b></div>${batch&&r.eachG>0?`<div class="ih"><span>Cost per gram</span><b>$${(c.each/r.eachG).toFixed(4)}</b></div><div class="ih small mut"><span>Per 100 g</span><span>${money(c.each/r.eachG*100)}</span></div>`:''}`+
      (!batch&&price?`<div class="ih"><span>Food cost</span><b class="${fcClass(pct(c.each,price))}">${pctTxt(pct(c.each,price))}</b></div><div class="ih"><span>Profit per portion</span><b>${money(price-c.each)}</b></div>`:'')+
      (c.missing?`<div class="warn small">Cost is low: ${c.missing} ingredient${c.missing>1?'s have':' has'} no price yet, so ${c.missing>1?'they\'re':'it\'s'} counted as $0.</div>`:'')+
      (noConv.length?`<div class="warn small">Can't convert units for: ${noConv.map(esc).join(', ')}. Set that product's unit in Products & Prices (lb, oz, qt…).</div>`:'')+
      (unknown.length?`<div class="warn small">New items: ${unknown.map(esc).join(', ')}. When you save, they're added to Products &amp; Prices with no price yet. Add the price there anytime, or it fills in from your next invoice.</div>`:'');
    scale();
  };
  const opts=()=>{$('#pl').innerHTML=prodOpts(prods)+bats().map(b=>`<option value="${esc(b.name)}">Batch · ${esc(yUnit(b))}</option>`).join('');};
  let gotP=false,gotR=false;
  watchProducts(l=>{prods=l;gotP=true;opts();if(gotR&&!document.querySelector('[data-i]'))init();calc();});
  sub(onSnapshot(collection(db,'boRecipes'),s=>{recs=s.docs.map(dd).filter(live);gotR=true;
    if(id&&!rec){const r=recs.find(x=>x.id===id);if(r){rec=r;batch=isBatch(r);setType();const h=document.querySelector('#view h1,#view h2,.topbar h1');if(h)h.textContent=batch?'Edit batch recipe':'Edit menu item';$('#rn').value=r.name||'';$('#rp').value=r.price||'';$('#rpo').value=r.portions||1;$('#ryq').value=batch?r.portions||'':'';$('#ryu').value=r.yieldUnit||'';$('#rew').value=r.eachG||'';$('#rsteps').value=r.steps||'';$('#rw').value=r.waste||'';fillMenu();if(batch)loadCard(r);}}
    opts();if(gotP&&!document.querySelector('[data-i]'))init();calc();}));
  const init=()=>{
    if(id&&!rec)return;
    $('#ings').innerHTML='';((rec&&rec.ingredients)||[]).forEach(i=>$('#ings').insertAdjacentHTML('beforeend',ingHtml(i)));
    $('#ings').insertAdjacentHTML('beforeend',ingHtml());calc();
  };
  const fillMenu=()=>{
    const want=(rec&&rec.squareName)||'';
    const o2=menu.flatMap(m=>(m.variations.length>1?m.variations:[{name:'',price:(m.variations[0]||{}).price||0}]).map(v=>({label:m.name+(v.name&&m.variations.length>1?' · '+v.name:''),name:m.name+(v.name&&m.variations.length>1?' · '+v.name:''),price:v.price})));
    $('#rsq').innerHTML='<option value="">Not linked</option>'+o2.map(o=>`<option value="${esc(o.name)}" data-price="${o.price}" ${o.name===want?'selected':''}>${esc(o.label)}${o.price?' · '+money(o.price/100):''}</option>`).join('')+(want&&!o2.some(o=>o.name===want)?`<option selected value="${esc(want)}">${esc(want)}</option>`:'');
  };
  squareMenu().then(m=>{menu=m;fillMenu();});
  $('#rsq').onchange=e=>{const o=e.target.selectedOptions[0];if(o&&o.value){if(!$('#rn').value.trim())$('#rn').value=o.value;if(o.dataset.price&&Number(o.dataset.price))$('#rp').value=(Number(o.dataset.price)/100).toFixed(2);calc();}};
  $('#ings').addEventListener('input',e=>{
    const rows=[...document.querySelectorAll('[data-i]')];
    if(rows[rows.length-1].querySelector('[data-f=name]').value.trim())$('#ings').insertAdjacentHTML('beforeend',ingHtml());
    const r=e.target.closest('[data-i]');if(r&&e.target.dataset.f==='name')suggest(r,e.target);if(r&&e.target.dataset.f==='name'){const p=findProd(prods,e.target.value),b=!p&&findBat(e.target.value);{const cu=r.querySelector('[data-f=unit]');r.querySelector('.un').outerHTML=unitCell(p,b,p?defUnit(p):(cu?cu.value:''),e.target.value.trim());}}
    calc();
  });
  $('#ings').addEventListener('change',e=>{const u=e.target.closest('[data-f=unit]');if(u){const f=UNITS[u.value]&&UNITS[u.value][0];try{if(f==='w')localStorage.setItem('boRecipeW',u.value);if(f==='v')localStorage.setItem('boRecipeV',u.value);}catch(err){}if(f==='w')prefW=u.value;if(f==='v')prefV=u.value;calc();}});
  $('#ings').addEventListener('click',e=>{
    const pick=e.target.closest('[data-pick]');
    if(pick){const r=pick.closest('[data-i]'),inp=r.querySelector('[data-f=name]');const [kind,pid]=pick.dataset.pick.split(':');
      const p=kind==='p'&&prods.find(x=>x.id===pid),b=kind==='b'&&recs.find(x=>x.id===pid);
      inp.value=p?p.name:b?b.name:inp.value;r.querySelector('.un').outerHTML=unitCell(p,b,p?defUnit(p):'',inp.value);
      closeSugg();const q=r.querySelector('[data-f=qty]');if(q&&!q.value)q.focus();calc();return;}
    if(e.target.closest('[data-rmi]')){e.target.closest('[data-i]').remove();calc();}});
  $('#ings').addEventListener('focusin',e=>{if(e.target.dataset.f==='name'){const r=e.target.closest('[data-i]');suggest(r,e.target);setTimeout(()=>r.scrollIntoView({block:'start',behavior:'smooth'}),250);}});
  document.addEventListener('click',e=>{if(!e.target.closest('[data-i]'))closeSugg();});
  // Search list of everything bought (Products & Prices, from invoices) and batch recipes, by any word.
  function closeSugg(){document.querySelectorAll('.bo-sugg').forEach(x=>x.remove());}
  function suggest(r,inp){
    closeSugg();const q=inp.value.trim().toLowerCase(),words=q.split(/\s+/).filter(Boolean);
    const hit=(t)=>words.every(w=>t.includes(w));
    const P=prods.map(p=>({p,t:[p.name,p.vendor,...(p.aliases||[])].join(' ').toLowerCase()})).filter(x=>!words.length||hit(x.t))
      .sort((a,b)=>(b.p.name.toLowerCase().startsWith(q)-a.p.name.toLowerCase().startsWith(q))||a.p.name.localeCompare(b.p.name)).slice(0,words.length?8:40);
    const B=bats().filter(b=>!words.length||hit(String(b.name).toLowerCase())).slice(0,4);
    if(!P.length&&!B.length){if(q)r.insertAdjacentHTML('beforeend',`<div class="bo-sugg"><div class="mut small" style="padding:8px">Nothing bought matches "${esc(inp.value)}". It'll be added as a new product.</div></div>`);return;}
    r.insertAdjacentHTML('beforeend',`<div class="bo-sugg">${B.map(b=>`<button type="button" data-pick="b:${b.id}"><b>${esc(b.name)}</b><span class="mut small">Batch recipe · ${esc(yUnit(b))}</span></button>`).join('')}${P.map(({p})=>`<button type="button" data-pick="p:${p.id}"><b>${esc(p.name)}</b><span class="mut small">${esc([p.vendor,p.unit?'by the '+p.unit:'',p.lastPrice?money(p.lastPrice)+'/'+(p.unit||'unit'):''].filter(Boolean).join(' · '))}</span></button>`).join('')}</div>`);
  }
  ['rp','rpo','ryq','ryu','rw','rew'].forEach(i=>$('#'+i).oninput=()=>{make=null;calc();});
  $('#sx').oninput=()=>{make=num($('#sx').value);scale();};
  $('#sxo').onchange=scale;
  document.querySelectorAll('[data-mult]').forEach(b=>b.onclick=()=>{const r=cur();make=r.portions*Number(b.dataset.mult);$('#sx').value=amt(make);scale();});
  $('#addi').onclick=()=>$('#ings').insertAdjacentHTML('beforeend',ingHtml());
  if(id)$('#rdel').onclick=async()=>{
    if(recs.some(r=>(r.ingredients||[]).some(i=>i.recipeId===id))&&!confirm('Other recipes use this batch. Remove it anyway? They will show it as missing.'))return;
    if(confirm('Remove this recipe?')){await updateDoc(doc(db,'boRecipes',id),{active:false});growthApi('syncRecipeCards').catch(()=>{});document.querySelector('[data-go=borec]').click();}};
  $('#rsave').onclick=async()=>{
    const name=$('#rn').value.trim();if(!name){alert('Please enter a name.');return;}
    if(batch&&!(num($('#ryq').value)>0)){alert('How much does one batch make? (e.g. 100 biscuits)');return;}
    // Stock on hand that's never been on an invoice: add it as a product now, price later.
    const fresh=read().filter(i=>!i.productId&&!i.recipeId&&i.name);
    for(const i of fresh){
      const dup=findProd(prods,i.name);if(dup){i.productId=dup.id;continue;}
      const fam=UNITS[normU(i.unit)]&&UNITS[normU(i.unit)][0];const unit=fam==='w'?'lb':fam==='v'?'qt':(normU(i.unit)||'each');
      const ref=await addDoc(collection(db,'boProducts'),{name:i.name,unit,category:'',vendor:'',lastPrice:null,prevPrice:null,lastDate:'',by:S.me,at:serverTimestamp(),active:true,addedFrom:'recipe'});
      i.productId=ref.id;prods.push({id:ref.id,name:i.name,unit});
    }
    const ings=read().filter(i=>i.productId||i.recipeId).map(({productId,recipeId,qty,unit})=>recipeId?(unit?{recipeId,qty,unit}:{recipeId,qty}):{productId,qty,unit});
    const waste=Math.min(90,Math.max(0,num($('#rw').value)));
    const vid=$('#rcVid').value.trim();if(batch&&vid&&!/^https:\/\//.test(vid)){alert('The video link should start with https://');return;}
    const card={category:$('#rcCat').value.trim()||'Batch recipes',notes:$('#rcNotes').value.trim(),video:vid,photoCount:cardPh.length};
    const d=batch?{type:'batch',card,waste,name,eachG:num($('#rew').value)||0,yieldUnit:$('#ryu').value.trim()||'units',portions:num($('#ryq').value),ingredients:ings,steps:$('#rsteps').value.trim(),squareName:'',price:0}
      :{type:'menu',waste,name,squareName:$('#rsq').value,price:num($('#rp').value),portions:Math.max(0.01,num($('#rpo').value)||1),ingredients:ings,steps:$('#rsteps').value.trim()};
    let rid=id;
    if(id)await updateDoc(doc(db,'boRecipes',id),{...d,editedBy:S.me,editedAt:serverTimestamp()});
    else rid=(await addDoc(collection(db,'boRecipes'),{...d,by:S.me,at:serverTimestamp(),active:true})).id;
    if(batch&&rid){const old=(rec&&rec.card&&rec.card.photoCount)||8;
      for(let i=0;i<cardPh.length;i++)await setDoc(doc(db,'trainingPhotos',`bo_${rid}_${i}`),{img:cardPh[i],cardId:'bo_'+rid});
      for(let i=cardPh.length;i<old;i++)await deleteDoc(doc(db,'trainingPhotos',`bo_${rid}_${i}`)).catch(()=>{});}
    growthApi('syncRecipeCards').catch(()=>{});
    document.querySelector('[data-go=borec]').click();
  };
}

// ---------- Inventory counts ----------
export function showCount(){
  setView(STYLE+topbar('Inventory Count','bo')+`<p class="mut small">Count what's on the shelves in each product's unit. Leave blank anything you didn't count (it counts as zero).</p>
  <input type="date" id="cd"><div id="cl"><p class="mut">Loading…</p></div>
  <div class="card"><div class="ih"><span>Value on hand</span><b id="cv">$0.00</b></div></div>
  <button class="btn full" id="csave">Save count</button><p id="cmsg" class="mut small"></p>
  <div class="sec">Past counts</div><div id="ch"></div>`);
  $('#cd').value=today();
  let prods=[],last=null,vals={};
  const draw=()=>{
    const g={};prods.forEach(p=>{const c=p.category||'Uncategorized';(g[c]=g[c]||[]).push(p);});
    $('#cl').innerHTML=prods.length?Object.keys(g).sort().map(c=>`<div class="sec">${esc(c)}</div><div class="card">`+g[c].map(p=>`<div class="bo-cnt"><div>${esc(p.name)}<div class="mut small">${p.lastPrice?per(p.lastPrice,p.unit):'no price yet'}${last&&last[p.id]!=null?' · last '+last[p.id]:''}</div></div><input data-c="${p.id}" inputmode="decimal" placeholder="${esc(p.unit||'qty')}" value="${vals[p.id]??''}"></div>`).join('')+'</div>').join('')
      :'<p class="mut center">No products yet. Enter an invoice first.</p>';
    total();
  };
  const total=()=>{$('#cv').textContent=money(prods.reduce((a,p)=>a+(num(vals[p.id])*(p.lastPrice||0)),0));};
  watchProducts(l=>{prods=l;draw();});
  sub(onSnapshot(query(collection(db,'boCounts'),orderBy('date','desc'),limit(12)),s=>{
    const rows=s.docs.map(dd);last=rows[0]?Object.fromEntries((rows[0].lines||[]).map(l=>[l.productId,l.qty])):null;
    $('#ch').innerHTML=rows.length?'<div class="card">'+rows.map(c=>`<div class="hl ih"><span>${esc(dlabel(c.date))} · ${esc(c.by||'')}</span><b>${money(c.value)}</b></div>`).join('')+'</div>':'<p class="mut small">No counts yet.</p>';
    if(!document.activeElement||!document.activeElement.dataset.c)draw();
  }));
  $('#cl').addEventListener('input',e=>{if(e.target.dataset.c){vals[e.target.dataset.c]=e.target.value;total();}});
  $('#csave').onclick=async()=>{
    const date=$('#cd').value;if(!date){alert('Pick the count date.');return;}
    const lines=prods.filter(p=>String(vals[p.id]??'').trim()!=='').map(p=>({productId:p.id,name:p.name,qty:num(vals[p.id]),price:p.lastPrice||0}));
    if(!lines.length){alert('Enter at least one count.');return;}
    const value=Math.round(lines.reduce((a,l)=>a+l.qty*l.price,0)*100)/100;
    $('#csave').disabled=true;
    try{await addDoc(collection(db,'boCounts'),{date,lines,value,by:S.me,at:serverTimestamp()});vals={};$('#cmsg').textContent='Saved. Value on hand: '+money(value);draw();}
    catch(e){$('#cmsg').textContent='Couldn\'t save: '+e.message;}
    $('#csave').disabled=false;
  };
}

// ---------- Order guide: par − on hand, by vendor ----------
// Everything is shown the way we BUY it: a product with a pack ("1 case = 30 lb") is ordered in whole cases.
const plural=(w,n)=>n===1?w:/(s|x|ch|sh)$/.test(w)?w+'es':/[^aeiou]y$/.test(w)?w.slice(0,-1)+'ies':w+'s';
const r2=n=>Math.round(n*100)/100;
function packOf(p){const q=Number(p.packQty)||0;return p.packName&&q>0?{name:normU(p.packName)||p.packName,qty:q,unit:normU(p.packUnit||p.unit)}:null;}
// base-unit amount -> how many packs (decimal), or null when the units don't convert
function inPacks(p,amt){const k=packOf(p);if(!k)return null;const v=convU(amt,normU(p.unit),k.unit);return v===null?null:v/k.qty;}
function fromPacks(p,packs){const k=packOf(p);const v=convU(packs*k.qty,k.unit,normU(p.unit));return v===null?packs*k.qty:v;}
// What to order: whole packs if we know the pack, otherwise whole units.
function buy(p,need){
  if(!(need>0))return {n:0,label:'',sub:'',cost:0};
  const k=packOf(p),pk=inPacks(p,need);
  if(k&&pk!==null){const n=Math.ceil(pk-1e-9);const base=fromPacks(p,n);return {n,label:`${n} ${plural(k.name,n)}`,sub:`${r2(n*k.qty)} ${k.unit}`,cost:base*(p.lastPrice||0)};}
  const n=Math.ceil(need-1e-9);return {n,label:`${n} ${p.unit||''}`.trim(),sub:'',cost:n*(p.lastPrice||0)};
}
const r1=n=>Math.round(n*10)/10;
const showAmt=(p,amt)=>{const pk=inPacks(p,amt);return pk===null?`${r2(amt)}`:`${r1(pk)}`;};
const buyUnit=p=>{const k=packOf(p);return k?`${k.name} (${k.qty} ${k.unit})`:(p.unit||'units');};
export function showOrderGuide(){
  setView(STYLE+topbar('Order Guide')+`<button class="btn ghost sm full" data-go="prepcount" data-arg="ingredients" style="margin:0 0 8px">Inventory: what's on hand now</button><p class="mut small">Step 3 of prep. Shown the way you buy: by the case, bag or box, rounded up to whole ones. Tap "how do you buy it?" under an item to set its pack. Par and Have are in the same packs. It also adds the ingredients today's and tomorrow's prep sheet needs and we don't have (marked "for prep"). Tap a par to change it.</p><div id="og"><p class="mut">Loading…</p></div>`);
  let prods=[],count=null,vendors={},plan={},forWhat={},run=null,noRecipe=[],flag={};
  // Prep flow: ingredients that today's and tomorrow's prep needs (batch recipes) beyond what we have, on top of pars.
  // Order = par + what prep still needs − running on hand (last count + invoices − prep, sales and waste since).
  growthApi('stockOrder',{}).then(p=>{forWhat={};(p.ingredients||[]).forEach(g=>{forWhat[g.productId]=g.for;});noRecipe=p.noRecipe||[];draw();}).catch(()=>{});
  growthApi('stockIngState',{}).then(x=>{plan={};run={};flag={};(x.items||[]).forEach(i=>{run[i.id]=i.onHand;if(i.prepNeed>0)plan[i.id]=i.prepNeed;if(i.needsCount)flag[i.id]=1;});draw();}).catch(()=>{});
  const vkey=v=>v.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,60)||'none';
  const draw=()=>{
    const have={};(count?count.lines:[]).forEach(l=>{have[l.productId]=l.qty;});if(run)Object.assign(have,run);
    const g={};prods.forEach(p=>{const v=p.vendor||'No vendor';(g[v]=g[v]||[]).push(p);});
    const head=count?`<div class="card"><b>Based on the count from ${esc(dlabel(count.date))}</b><div class="mut small">by ${esc(count.by||'')} · do a new count in Count On Hand → Shelf stock for a fresh order</div></div>`:'<div class="card"><b>No inventory count yet.</b><div class="mut small">Do one in Prep → Count On Hand → Shelf stock. Until then, order amounts assume nothing on hand.</div></div>';
    const nr=noRecipe.length?`<p class="mut small">No batch recipe linked yet, so their ingredients aren't counted: ${esc(noRecipe.join(', '))}. Link them in Prep → Count On Hand → Set up.</p>`:'';
    $('#og').innerHTML=prods.length?head+nr+Object.keys(g).sort().map(v=>{
      const rows=g[v].map(p=>{const h=have[p.id]??0,par=Number(p.par)||0,fp=plan[p.id]||0,need=Math.max(0,par+fp-h);return {p,h,par,need,fp,b:buy(p,need)};});
      const order=rows.filter(r=>r.b.n>0);
      const total=order.reduce((a,r)=>a+r.b.cost,0);
      const text=`${v} order from {{brand.name}}:\n`+order.map(r=>`- ${r.p.name}: ${r.b.label}`).join('\n');
      return `<div class="sec">${esc(v)}</div><div class="card"><table class="bo-t"><tr><th>Item</th><th class="r">Par</th><th class="r">Have</th><th class="r">Order</th></tr>${rows.map(r=>`<tr><td>${esc(r.p.name)}<div class="mut small">${packOf(r.p)?`by the ${esc(buyUnit(r.p))}`:`by the ${esc(r.p.unit||'unit')}`} · <button class="link small" data-pack="${r.p.id}">${packOf(r.p)?'change':'how do you buy it?'}</button></div></td><td class="r"><button class="link" data-par="${r.p.id}">${r.par?showAmt(r.p,r.par):'set'}</button></td><td class="r">${showAmt(r.p,r.h)}</td><td class="r"><b class="${r.b.n?'':'mut'}">${r.b.label||'—'}</b>${r.b.sub?`<div class="mut small">${esc(r.b.sub)}</div>`:''}${r.fp&&r.fp>=r.par-r.h&&r.b.n?`<div class="mut small">for prep${forWhat[r.p.id]?': '+esc(forWhat[r.p.id].join(', ')):''}</div>`:''}</td></tr>`).join('')}</table>
        ${order.length?`<div class="ih" style="margin-top:8px"><span class="mut small">About ${money(total)} at last prices</span><span><button class="btn ghost sm" data-copy="${esc(encodeURIComponent(text))}">Copy</button> <button class="btn sm" data-send="${esc(v)}">Email order</button></span></div>`:'<p class="mut small">Nothing to order.</p>'}
        ${v!=='No vendor'?`<p class="mut small" style="margin:6px 0 0">Vendor email: ${vendors[vkey(v)]?.email?esc(vendors[vkey(v)].email):'not set'} · <button class="link" data-vmail="${esc(v)}">${vendors[vkey(v)]?.email?'change':'add'}</button>${vendors[vkey(v)]?.lastSent?` · last emailed ${new Date(vendors[vkey(v)].lastSent).toLocaleDateString()}`:''}</p>`:''}</div>`;
    }).join(''):'<p class="mut">No products yet. They\'re added when you enter invoices.</p>';
  };
  watchProducts(l=>{prods=l;draw();});
  sub(onSnapshot(query(collection(db,'boCounts'),orderBy('date','desc'),limit(1)),s=>{count=s.docs.map(dd)[0]||null;draw();}));
  sub(onSnapshot(collection(db,'boVendors'),s=>{vendors={};s.docs.forEach(d=>{vendors[d.id]=d.data();});draw();}));
  $('#og').onclick=async e=>{
    const vm=e.target.closest('[data-vmail]');
    if(vm){const v=vm.dataset.vmail,cur=vendors[vkey(v)]?.email||'';const em=prompt(`Order email for ${v}`,cur);if(em===null)return;const t=em.trim();if(t&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t)){alert('That email doesn\'t look right.');return;}await setDoc(doc(db,'boVendors',vkey(v)),{name:v,email:t},{merge:true});return;}
    const sb=e.target.closest('[data-send]');
    if(sb){const v=sb.dataset.send,em=vendors[vkey(v)]?.email;
      if(!em){alert(`Add ${v}'s email first (tap "add" under the list).`);return;}
      const have={};(count?count.lines:[]).forEach(l=>{have[l.productId]=l.qty;});if(run)Object.assign(have,run);
      const lines=prods.filter(p=>(p.vendor||'No vendor')===v).map(p=>{const b=buy(p,Math.max(0,(Number(p.par)||0)+(plan[p.id]||0)-(have[p.id]??0)));const k=packOf(p);return {name:p.name,unit:k&&b.sub?plural(k.name,b.n):(p.unit||''),qty:b.n};}).filter(l=>l.qty>0);
      const note=prompt(`Email this order (${lines.length} item${lines.length>1?'s':''}) to ${em}?\n\nAdd a note (delivery day, etc.) or leave blank:`,'');
      if(note===null)return;
      sb.disabled=true;sb.textContent='Sending…';
      try{await growthApi('vendorOrder',{vendor:v,email:em,lines,note});await setDoc(doc(db,'boVendors',vkey(v)),{lastSent:Date.now()},{merge:true});sb.textContent='Sent ✓';}
      catch(x){alert(x.message);sb.disabled=false;sb.textContent='Email order';}
      return;}
    const pb=e.target.closest('[data-par]');
    if(pb){const p=prods.find(x=>x.id===pb.dataset.par);const k=packOf(p);
      const v=prompt(k?`How many ${plural(k.name,2)} of ${p.name} do you want on hand? (1 ${k.name} = ${k.qty} ${k.unit})`:`Par for ${p.name} (in ${p.unit||'units'})`,p.par?showAmt(p,p.par):'');if(v===null)return;
      await updateDoc(doc(db,'boProducts',p.id),{par:k&&inPacks(p,1)!==null?r2(fromPacks(p,num(v))):num(v)});return;}
    const pk=e.target.closest('[data-pack]');
    if(pk){const p=prods.find(x=>x.id===pk.dataset.pack);const k=packOf(p);
      const name=prompt(`How do you buy ${p.name}? (case, bag, box, flat, sleeve… or leave empty to buy by the ${p.unit||'unit'})`,k?k.name:'case');if(name===null)return;
      if(!name.trim()){await updateDoc(doc(db,'boProducts',p.id),{packName:'',packQty:0,packUnit:''});return;}
      const q=prompt(`How many ${p.unit||'units'} come in one ${name.trim()}?`,k?k.qty:'');if(q===null)return;
      if(!(num(q)>0)){alert('Type a number, like 30.');return;}
      await updateDoc(doc(db,'boProducts',p.id),{packName:normU(name.trim())||name.trim().toLowerCase(),packQty:num(q),packUnit:normU(p.unit)});return;}
    const c=e.target.closest('[data-copy]');
    if(c){const t=decodeURIComponent(c.dataset.copy);try{if(navigator.share)await navigator.share({text:t});else{await navigator.clipboard.writeText(t);c.textContent='Copied!';}}catch(x){}}
  };
}

// ---------- Catering customers: rebook follow-ups ----------
export function showCateringCustomers(){
  setView(STYLE+topbar('Catering Customers','bo')+`<div class="sec">Quote requests</div><p class="mut small">From the website form. If someone hasn't booked after 2 days, they get one friendly follow-up email automatically (when customer emails are on).</p><div id="inq"><p class="mut">Loading…</p></div>
    <div class="sec">Monthly email</div><div id="cm"><p class="mut small">Loading…</p></div>
    <div class="sec">Customers</div><p class="mut small">Everyone who has ordered catering or gotten a quote (even deleted quotes). Reach out to people who haven't booked in a while. The catering emails we sent each person are listed on their card.</p><div id="cc"><p class="mut">Loading…</p></div>`);
  const ST={new:['Open','warn'],booked:['Booked','good'],lost:['Not booked','mut']};
  let inqList=[];
  sub(onSnapshot(collection(db,'inquiries'),s=>{
    const list=s.docs.map(dd).sort((a,b)=>(b.atMs||0)-(a.atMs||0)).slice(0,40);inqList=list;
    $('#inq').innerHTML=list.length?list.map(q=>{const st=ST[q.status]||ST.new;const ask=`Hi ${(q.name||'').split(' ')[0]}, it's Joe from {{brand.name}} about your ${q.type||'event'}${q.date?' on '+dlabel(q.date):''}.`;return `<div class="card"><div class="ih"><b>${esc(q.name)}</b><span class="small ${st[1]}">${st[0]}</span></div>
      <div class="mut small">${q.date?esc(dlabel(q.date))+' · ':''}${q.guests?q.guests+' guests · ':''}${esc(q.type||'')}${q.location?' · '+esc(q.location):''}${q.package&&q.package!=='Not sure yet'?' · '+esc(q.package):''}</div>
      ${q.message?`<div class="small" style="margin-top:6px;white-space:pre-wrap">${esc(q.message)}</div>`:''}
      <div class="mut small" style="margin-top:4px">Asked ${new Date(q.atMs||Date.now()).toLocaleDateString()}${q.followupSent?' · follow-up sent':''}</div>
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">${q.phone?`<a class="btn sm" href="sms:${esc(q.phone)}&body=${encodeURIComponent(ask)}">Text</a><a class="btn ghost sm" href="tel:${esc(q.phone)}">Call</a>`:''}<a class="btn ghost sm" href="mailto:${esc(q.email)}?subject=${encodeURIComponent('Your {{brand.name}} catering quote')}&body=${encodeURIComponent(ask)}">Email</a>
      ${q.status!=='booked'?`<button class="btn sm" data-mq="${q.id}">Make a quote</button><button class="btn ghost sm" data-iq="${q.id}" data-s="booked">Booked</button>`:''}${q.status==='new'?`<button class="btn ghost sm" data-iq="${q.id}" data-s="lost">Not booked</button>`:''}</div></div>`;}).join(''):'<p class="mut small">No quote requests yet.</p>';
  }));
  $('#inq').onclick=async e=>{const b=e.target.closest('[data-iq]');if(b)updateDoc(doc(db,'inquiries',b.dataset.iq),{status:b.dataset.s});
    const m=e.target.closest('[data-mq]');if(m){const q=inqList.find(x=>x.id===m.dataset.mq);if(q)(await import('./quotes.js')).quoteFromInquiry(q);}};
  // Customers = everyone who ordered catering or got a quote (deleted quotes too), merged by phone/email.
  // Monthly "order again" email to past catering customers. Nothing sends until someone taps Send.
  const drawCM=async()=>{
    let st;try{st=await growthApi('caterListStatus');}catch(e){$('#cm').innerHTML=`<p class="small bad">${esc(e.message)}</p>`;return;}
    if(!$('#cm'))return;
    const when=t=>new Date(t).toLocaleDateString([], {month:'short',day:'numeric'});
    $('#cm').innerHTML=`<div class="card"><div class="ih"><b>${esc(st.monthName)} email to catering customers</b><span class="small ${st.sentThisMonth?'good':'warn'}">${st.sentThisMonth?'Sent ✓':'Not sent yet'}</span></div>
      <p class="small mut" style="margin:4px 0 8px">Goes to <b>${st.count}</b> past catering customer${st.count===1?'':'s'} with an email${st.unsubscribed?` (${st.unsubscribed} unsubscribed)`:''}. It has a photo of the food, your message, an Order catering button and an unsubscribe link.${st.lastSentAt?` Last one: ${when(st.lastSentAt)} to ${st.lastCount}.`:''}</p>
      <input id="cmS" maxlength="90" placeholder="Subject" value="${esc(st.draft.subject)}">
      <textarea id="cmM" rows="7" maxlength="3000">${esc(st.draft.message)}</textarea>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn sm" id="cmGo">Send to ${st.count} customer${st.count===1?'':'s'}</button><button class="btn ghost sm" id="cmT">Email me a test first</button></div><p class="small" id="cmMsg"></p></div>`;
    const body=()=>({subject:$('#cmS').value,message:$('#cmM').value}),msg=h=>{$('#cmMsg').innerHTML=h;};
    $('#cmM').onchange=$('#cmS').onchange=()=>growthApi('caterListSave',body()).catch(()=>{});
    $('#cmT').onclick=async()=>{$('#cmT').disabled=true;msg('Sending a test…');try{await growthApi('caterListTest',body());msg('<span class="good">Test sent to the owners\' email.</span>');}catch(e){msg(`<span class="bad">${esc(e.message)}</span>`);}$('#cmT').disabled=false;};
    $('#cmGo').onclick=async()=>{if(!st.count){msg('<span class="bad">No catering customers with an email yet.</span>');return;}
      if(!confirm(`Email this to ${st.count} catering customer${st.count===1?'':'s'} now?`))return;
      let again=false;if(st.sentThisMonth){if(!confirm('This month\'s email already went out. Send another one anyway?'))return;again=true;}
      $('#cmGo').disabled=true;msg('Sending…');
      try{const r=await growthApi('caterListSend',{...body(),again});msg(`<span class="good">Sent to ${r.sent} ✓</span>`);setTimeout(drawCM,1500);}catch(e){msg(`<span class="bad">${esc(e.message)}</span>`);$('#cmGo').disabled=false;}};
  };
  drawCM();
  let evs=[],qs=[],sentTo={};
  const drawCC=()=>{
    const by={},key=(p,e,n)=>(String(p||'').replace(/\D/g,'').slice(-10)||String(e||'').toLowerCase()||String(n||'').toLowerCase());
    const get=(k,x)=>by[k]=by[k]||{name:x.name,phone:x.phone||'',email:x.email||'',company:x.company||'',orders:0,spent:0,last:'',next:'',quotes:0,lastQuote:'',quoteTotal:0};
    evs.filter(e=>e.active!==false).forEach(e=>{
      const name=e.contactName||(e.title||'').replace(/^Catering: /,'').replace(/ \(.*\)$/,'');
      const k=key(e.contactPhone,e.contactEmail,name);if(!k)return;
      const c=get(k,{name,phone:e.contactPhone,email:e.contactEmail,company:e.company});
      c.orders++;c.spent+=Number(e.total)||0;c.phone=c.phone||e.contactPhone||'';c.email=c.email||e.contactEmail||'';
      if(e.date<=today()&&e.date>c.last)c.last=e.date;
      if(e.date>today()&&(!c.next||e.date<c.next))c.next=e.date;
    });
    qs.forEach(q=>{
      const k=key(q.phone,q.email,q.name);if(!k)return;
      const c=get(k,q);c.quotes++;c.phone=c.phone||q.phone||'';c.email=c.email||q.email||'';c.company=c.company||q.company||'';
      const d=new Date(q.atMs||Date.now()).toLocaleDateString('en-CA');if(d>c.lastQuote){c.lastQuote=d;c.quoteTotal=(q.total||0)/100;}
    });
    const days=d=>d?Math.floor((Date.now()-new Date(d+'T12:00').getTime())/86400000):9999;
    const list=Object.values(by).sort((a,b)=>(a.next?1:0)-(b.next?1:0)||days(b.last||b.lastQuote)-days(a.last||a.lastQuote));
    const msg=c=>c.orders?`Hi ${c.name.split(' ')[0]}, it's Joe from {{brand.name}}! Thanks again for having us cater${c.company?' for '+c.company:''}. Got another event coming up? We'd love to feed your crew again: https://{{brand.site}}/cater.html`
      :`Hi ${c.name.split(' ')[0]}, it's Joe from {{brand.name}}. Just checking in on the catering quote I sent. Happy to adjust anything, or you can book here: https://{{brand.site}}/cater.html`;
    $('#cc').innerHTML=list.length?list.map(c=>{const d=days(c.last),due=c.orders&&!c.next&&d>=30;return `<div class="card" style="${due?'box-shadow:inset 4px 0 0 var(--acc),var(--shadow)':''}"><div class="ih"><b>${esc(c.name)}${c.company?` <span class="mut small">· ${esc(c.company)}</span>`:''}</b><b>${c.orders?money(c.spent):'<span class="mut small">quote only</span>'}</b></div>
      <div class="mut small">${c.orders?`${c.orders} order${c.orders>1?'s':''} · `:''}${c.next?`<span style="color:var(--ok)">booked ${esc(dlabel(c.next))}</span>`:c.last?`last event ${esc(dlabel(c.last))} (${d} days ago)`:''}${c.quotes?`${c.orders?' · ':''}${c.quotes} quote${c.quotes>1?'s':''}, last ${esc(dlabel(c.lastQuote))} (${money(c.quoteTotal)})`:''}${due?' · <span class="warn">time to follow up</span>':''}</div>
      <div class="mut small">${[c.phone,c.email].filter(Boolean).map(esc).join(' · ')}</div>
      ${(()=>{const k=sentTo[String(c.email||'').toLowerCase()];if(!k)return '';const em=(k.emails||[]).slice().reverse(),row=m=>`<div class="small mut">✉️ ${new Date(m.at).toLocaleDateString([], {month:'short',day:'numeric',year:'numeric'})} · ${esc(m.subject)}</div>`;
        return `${k.active===false?'<div class="small warn">Unsubscribed from catering emails</div>':''}${em.length?`<div style="margin-top:6px"><b class="small">Emails sent (${em.length})</b>${em.slice(0,2).map(row).join('')}${em.length>2?`<details><summary class="small link">Show ${em.length-2} earlier</summary>${em.slice(2).map(row).join('')}</details>`:''}</div>`:''}`;})()}
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">${c.phone?`<a class="btn sm" href="sms:${esc(c.phone)}&body=${encodeURIComponent(msg(c))}">Text</a><a class="btn ghost sm" href="tel:${esc(c.phone)}">Call</a>`:''}${c.email?`<a class="btn ghost sm" href="mailto:${esc(c.email)}?subject=${encodeURIComponent('Catering from {{brand.name}}')}&body=${encodeURIComponent(msg(c))}">Email</a>`:''}</div></div>`;}).join('')
      :'<p class="mut">No catering customers yet. People show up here after they order catering or you send them a quote.</p>';
  };
  sub(onSnapshot(query(collection(db,'events'),where('catering','==',true)),s=>{evs=s.docs.map(dd);drawCC();}));
  sub(onSnapshot(collection(db,'quotes'),s=>{qs=s.docs.map(dd);drawCC();}));
  sub(onSnapshot(collection(db,'caterContacts'),s=>{sentTo={};s.docs.forEach(d=>{const x=d.data();if(x.email)sentTo[x.email]=x;});drawCC();},()=>{}));
}

// ---------- Food cost & P&L ----------
function ranges(){
  const t=new Date(),d=n=>dstr(new Date(t.getFullYear(),t.getMonth(),t.getDate()-n));
  const first=new Date(t.getFullYear(),t.getMonth(),1),lastStart=new Date(t.getFullYear(),t.getMonth()-1,1),lastEnd=new Date(t.getFullYear(),t.getMonth(),0);
  return {today:['Today',today(),today()],week:['Last 7 days',d(6),today()],month:['This month',dstr(first),today()],last:['Last month',dstr(lastStart),dstr(lastEnd)]};
}
export function showPL(){
  const R=ranges();
  setView(STYLE+topbar('Food Cost & P&L','bo')+`<div class="bo-range">${Object.entries(R).map(([k,v])=>`<button data-r="${k}" class="${k==='week'?'on':''}">${v[0]}</button>`).join('')}</div>
  <div id="pl"><p class="mut">Loading sales from Square…</p></div>
  <details class="card" id="lsBox" style="margin-top:12px"><summary><b>Pay settings</b> <span class="mut small">· payroll taxes &amp; owner pay</span></summary><div id="ls"><p class="mut small">Loading…</p></div></details>`);
  let prods=[],recs=[],key='week',seq=0;
  // Pay settings: employer payroll tax % on staff wages, and each owner's weekly pay.
  const drawLS=st=>{
    const own=S.role==='owner',ro=own?'':'disabled';
    const rows=[...(st.owners||[]),{name:'',weekly:'',payroll:true}].map(o=>`<div class="ls-o" style="display:grid;grid-template-columns:1fr 90px;gap:6px;margin-top:6px"><input data-o="name" placeholder="Owner name" value="${esc(o.name)}" ${ro}><input data-o="weekly" inputmode="decimal" placeholder="salary $/wk" value="${o.weekly||''}" ${ro}><label class="small" style="grid-column:1/-1;display:flex;gap:6px;align-items:center"><input type="checkbox" data-o="payroll" style="width:auto" ${o.payroll?'checked':''} ${ro}> Paid through payroll (add payroll taxes)</label></div>`).join('');
    $('#ls').innerHTML=`<label class="mut small">Employer payroll taxes, % of staff wages</label><input id="lsTax" inputmode="decimal" value="${st.taxPct}" style="max-width:120px" ${ro}>
      <p class="mut small">7.65% is the employer share of Social Security and Medicare. Florida reemployment tax and federal unemployment tax (FUTA) only apply to the first $7,000 each person earns a year, so ask your accountant or payroll provider for your rate and add it here.</p>
      <div class="sec">Owner salaries</div><p class="mut small">Each owner's salary per week (before taxes). It's counted in labor and prime cost. Owners' clock-ins don't add hourly pay, so nothing is counted twice. Recorded payrolls replace these estimates.</p>${rows}
      ${own?`<button class="btn sm" id="lsSave" style="margin-top:10px">Save</button> <span id="lsMsg" class="small mut"></span>`:'<p class="mut small">Only owners can change these.</p>'}`;
    if(own)$('#lsSave').onclick=async()=>{
      const owners=[...document.querySelectorAll('.ls-o')].map(r=>({name:r.querySelector('[data-o=name]').value.trim(),weekly:num(r.querySelector('[data-o=weekly]').value),payroll:r.querySelector('[data-o=payroll]').checked})).filter(o=>o.name);
      $('#lsMsg').textContent='Saving…';try{drawLS(await boApi('laborSettingsSet',{taxPct:num($('#lsTax').value),owners}));$('#lsMsg').textContent='Saved ✓';load();}catch(e){$('#lsMsg').textContent=e.message;}};
  };
  boApi('laborSettings').then(drawLS).catch(e=>{$('#ls').innerHTML=`<p class="bad small">${esc(e.message)}</p>`;});
  const load=async()=>{
    const my=++seq;const [,from,to]=R[key];
    $('#pl').innerHTML='<p class="mut">Loading sales from Square…</p>';
    try{
          const [sales,invS,cntS,lab]=await Promise.all([
        boApi('sales',{from,to}),
        getDocs(query(collection(db,'boInvoices'),where('date','>=',from))),
        getDocs(query(collection(db,'boCounts'),orderBy('date','desc'),limit(60))),
        boApi('labor',{from,to}).catch(e=>({error:e.message,days:[],cents:0,hours:0}))
      ]);
      if(my!==seq)return;
      const invs=invS.docs.map(dd).filter(i=>i.date<=to);
      const counts=cntS.docs.map(dd);
      render(from,to,sales,invs,counts,lab);
    }catch(e){if(my===seq)$('#pl').innerHTML=`<p class="bad">${esc(e.message)}</p>`;}
  };
  const render=(from,to,sales,invs,counts,lab)=>{
    const S$=sales.days.reduce((a,d)=>a+d.sales,0)/100,orders=sales.days.reduce((a,d)=>a+d.orders,0);
    const OX$=sales.days.reduce((a,d)=>a+(d.outside||0),0)/100,OXC$=sales.days.reduce((a,d)=>a+(d.outsideCatering||0),0)/100;
    const C$=sales.days.reduce((a,d)=>a+(d.catering||0),0)/100,G$=sales.days.reduce((a,d)=>a+(d.giftCards||0),0)/100,T$=sales.days.reduce((a,d)=>a+(d.tips||0),0)/100;
    const P$=invs.reduce((a,i)=>a+(Number(i.total)||0),0);
    // Theoretical cost: what sold × recipe cost
    const recBy={};recs.filter(r=>!isBatch(r)).forEach(r=>{if(r.squareName)recBy[r.squareName.toLowerCase()]=r;recBy[r.name.toLowerCase()]=recBy[r.name.toLowerCase()]||r;});
    let theo=0,covered=0;
    const itemRows=sales.items.map(it=>{const r=(it.size&&recBy[(it.name+' · '+it.size).toLowerCase()])||recBy[it.name.toLowerCase()];const each=r?recipeCost(r,prods,recs).each:null;if(r){theo+=each*it.qty;covered+=it.sales;}return {...it,each};});
    // Actual cost: opening count + purchases − closing count
    const open=counts.filter(c=>c.date<from)[0],close=counts.filter(c=>c.date<=to&&c.date>=from)[0];
    const actual=open&&close?open.value+invs.filter(i=>i.date>open.date&&i.date<=close.date).reduce((a,i)=>a+(Number(i.total)||0),0)-close.value:null;
    const byDay={};sales.days.forEach(d=>byDay[d.date]={date:d.date,sales:d.sales/100,orders:d.orders,purch:0});
    invs.forEach(i=>{(byDay[i.date]=byDay[i.date]||{date:i.date,sales:0,orders:0,purch:0}).purch+=Number(i.total)||0;});
    (lab.days||[]).forEach(l=>{const d=(byDay[l.date]=byDay[l.date]||{date:l.date,sales:0,orders:0,purch:0});d.labor=l.cents/100;d.hours=l.hours;});
    const L$=(lab.cents||0)/100,O$=(lab.ownerCents||0)/100;
    const foodCost=actual!=null?actual:(theo||P$);
    const prime=foodCost+L$,primeO=prime+O$;
    const days=Object.values(byDay).sort((a,b)=>b.date.localeCompare(a.date));
    $('#pl').innerHTML=`
    <div class="bo-kpis">
      <div class="bo-kpi"><span class="mut small">Net food sales</span><b>${money0(S$)}</b><span class="mut small">${orders} orders${C$?` · catering ${money0(C$)}`:''}</span></div>
      <div class="bo-kpi"><span class="mut small">Purchases</span><b>${money0(P$)}</b><span class="mut small ${S$?fcClass(pct(P$,S$)):''}">${S$?pctTxt(pct(P$,S$))+' of sales':''}</span></div>
      <div class="bo-kpi"><span class="mut small">Ideal food cost</span><b class="${S$?fcClass(pct(theo,S$)):''}">${S$&&theo?pctTxt(pct(theo,S$)):'—'}</b><span class="mut small">${theo?money0(theo)+' from recipes':'cost your menu items'}</span></div>
      <div class="bo-kpi"><span class="mut small">Staff labor</span><b class="${S$&&!lab.error?fcClass(pct(L$,S$)):''}">${lab.error?'—':money0(L$)}</b><span class="mut small">${lab.error?'Couldn\'t read the time clock':`${lab.hours} hrs${S$?' · '+pctTxt(pct(L$,S$)):''}<br>wages ${money0((lab.wages||0)/100)} + overtime ${money0((lab.overtime||0)/100)}${lab.otHours?` (${lab.otHours} hrs)`:''} + taxes ${money0((lab.taxes||0)/100)}${lab.missingRates?' · some pay rates missing':''}`}</span></div>
      <div class="bo-kpi"><span class="mut small">Owner salaries</span><b>${lab.error?'—':money0(O$)}</b><span class="mut small">${(lab.ownerPay||[]).length?lab.ownerPay.map(o=>`${esc(o.name)} ${money0((o.pay+o.taxes)/100)}`).join(' · ')+' incl. taxes':'set it in Pay settings'}</span></div>
      <div class="bo-kpi"><span class="mut small">Prime cost (food + all labor)</span><b class="${S$?(pct(primeO,S$)>=65?'bad':pct(primeO,S$)>=60?'warn':'good'):''}">${S$?pctTxt(pct(primeO,S$)):'—'}</b><span class="mut small">${money0(primeO)} · includes owner salaries · aim for under 60–65%${O$&&S$?` · hourly staff only ${pctTxt(pct(prime,S$))}`:''}</span></div>
      <div class="bo-kpi"><span class="mut small">Actual food cost</span><b class="${actual!=null&&S$?fcClass(pct(actual,S$)):''}">${actual!=null&&S$?pctTxt(pct(actual,S$)):'—'}</b><span class="mut small">${actual!=null?money0(actual)+' used':'needs counts before & during'}</span></div>
    </div>
    ${S$&&covered<S$*0.7&&recs.length?`<p class="mut small">Recipes cover ${pctTxt(pct(covered,S$))} of sales. Cost more menu items for a fuller ideal food cost.</p>`:''}
    ${T$?`<p class="mut small">Tips collected: ${money0(T$)}. They go to staff, so they're not sales and not a cost.</p>`:''}
    ${C$||G$||OX$?`<p class="mut small">Counter &amp; pop-ups ${money0(S$-C$-(OX$-OXC$))} + catering ${money0(C$)}${OX$-OXC$?` + other sales outside Square ${money0(OX$-OXC$)}`:''} = ${money0(S$)} food sales.${OX$?` Includes ${money0(OX$)} paid outside Square (Other sales).`:''}${G$?` Gift cards sold (${money0(G$)}) aren't counted: that food counts when the card is spent.`:''}</p>`:''}
    ${sales.partial?'<p class="warn small">Very busy range: only part of the sales loaded. Pick a shorter range.</p>':''}
    <div class="sec">Daily P&L</div>
    <div class="card"><table class="bo-t"><tr><th>Day</th><th class="r">Sales</th><th class="r">Purch.</th><th class="r">Labor</th><th class="r">Left</th></tr>
      ${days.length?days.map(d=>`<tr><td>${esc(dlabel(d.date))}<div class="mut small">${d.orders} orders</div></td><td class="r">${money0(d.sales)}</td><td class="r">${d.purch?money0(d.purch):'—'}</td><td class="r">${d.labor?money0(d.labor):'—'}</td><td class="r">${money0(d.sales-d.purch-(d.labor||0))}</td></tr>`).join(''):'<tr><td colspan="5" class="mut">No sales or invoices in this range.</td></tr>'}
    </table></div>
    <div class="sec">What sold</div>
    <div class="card"><table class="bo-t"><tr><th>Item</th><th class="r">Sold</th><th class="r">Sales</th><th class="r">Food cost</th></tr>
      ${itemRows.length?itemRows.slice(0,40).map(it=>{const fc=it.each!=null&&it.sales?pct(it.each*it.qty,it.sales/100):null;return `<tr><td>${esc(it.name)}${it.size?` <span class="mut small">${esc(it.size)}</span>`:''}</td><td class="r">${Math.round(it.qty*100)/100}</td><td class="r">${money0(it.sales/100)}</td><td class="r ${fc!=null?fcClass(fc):'mut'}">${fc!=null?pctTxt(fc):'—'}</td></tr>`;}).join(''):'<tr><td colspan="4" class="mut">No items sold in this range.</td></tr>'}
    </table></div>
    <p class="mut small">Ideal food cost = what sold × each item's recipe cost. Actual food cost = last count before the range + purchases − latest count in the range. Staff labor = app time clock pay + overtime + employer payroll taxes (owners shown separately). Prime cost uses actual food cost when you have counts, otherwise ideal or purchases. Left = sales − purchases − staff labor (owner pay, rent and other costs not included). See How numbers work for details.</p>`;
  };
  watchProducts(l=>{prods=l;});
  sub(onSnapshot(collection(db,'boRecipes'),s=>{recs=s.docs.map(dd).filter(live);}));
  document.querySelector('.bo-range').onclick=e=>{const b=e.target.closest('[data-r]');if(!b)return;key=b.dataset.r;document.querySelectorAll('.bo-range button').forEach(x=>x.classList.toggle('on',x===b));load();};
  setTimeout(load,300);
}

// ---------- Profit per pop-up ----------
// Sales and labor at the Pop Ups location that day (Square), food cost from Recipe Costing,
// plus any fee you enter (booth fee, gas, ice…). Ranked so you know which pop-ups to repeat.
export function showPopupProfit(){
  setView(STYLE+topbar('Pop-up Profit','bo')+`<p class="mut small">Last 90 days. Sales are before tax and tips. Pre-orders were placed before the day; walk-up includes the kiosk. Food cost uses Recipe Costing for items you've costed. Tap <b>Fees</b> to add a booth fee or other costs.</p><div id="pp"><p class="mut">Loading pop-ups…</p></div>`);
  let prods=[],recs=[],events=[],stats={},started=false;
  const recBy=()=>{const m={};recs.filter(r=>!isBatch(r)).forEach(r=>{if(r.squareName)m[r.squareName.toLowerCase()]=r;m[r.name.toLowerCase()]=m[r.name.toLowerCase()]||r;});return m;};
  const calc=(e,st)=>{
    const rb=recBy();let food=0,covered=0;
    st.items.forEach(it=>{const r=(it.size&&rb[(it.name+' · '+it.size).toLowerCase()])||rb[it.name.toLowerCase()];if(r){food+=recipeCost(r,prods,recs).each*it.qty;covered+=it.sales;}});
    const sales=st.sales/100,labor=st.labor?st.labor.cents/100:0,fees=Number(e.popupFee)||0;
    // Items without a recipe: assume the same food cost % as the costed ones.
    const foodEst=covered>0?food*(st.sales/covered):0;
    const profit=sales-foodEst-labor-fees;
    return {sales,food:foodEst,labor,fees,profit,margin:sales?profit/sales:0,costedShare:st.sales?covered/st.sales:0};
  };
  const draw=()=>{
    const rows=events.map(e=>({e,st:stats[e.id]})).filter(x=>x.st&&!x.st.error).map(x=>({...x,c:calc(x.e,x.st)}));
    const pending=events.filter(e=>!stats[e.id]).length;
    const ranked=rows.slice().sort((a,b)=>b.c.profit-a.c.profit);
    const tot=rows.reduce((a,r)=>({s:a.s+r.c.sales,p:a.p+r.c.profit}),{s:0,p:0});
    $('#pp').innerHTML=!events.length?'<p class="mut">No pop-ups in the last 90 days.</p>':
      (rows.length?`<div class="card"><div class="ih"><span>${rows.length} pop-up${rows.length>1?'s':''}</span><b>${money0(tot.s)} sales</b></div><div class="ih"><span>Average profit</span><b class="${tot.p>=0?'good':'bad'}">${money0(tot.p/rows.length)}</b></div></div>`:'')
      +(pending?`<p class="mut small">Loading ${pending} more from Square…</p>`:'')
      +ranked.map((r,i)=>{const c=r.c;return `<div class="card"><div class="ih"><b>${i===0&&rows.length>1?'🏆 ':''}${esc(r.e.title||'Pop-up')}</b><b class="${c.profit>=0?'good':'bad'}">${money0(c.profit)}</b></div>
        <div class="mut small">${esc(dlabel(r.e.date))}${r.e.location?' · '+esc(r.e.location):''} · ${r.st.orders} orders</div>
        <table class="bo-t" style="margin-top:6px">${r.st.how?[['pre','Pre-orders'],['online','Online & app that day'],['walkup','Walk-up']].map(([k,l])=>`<tr><td>${l} <span class="mut small">${r.st.how[k].orders} order${r.st.how[k].orders===1?'':'s'}</span></td><td class="r">${money0(r.st.how[k].sales/100)}</td></tr>`).join(''):''}<tr><td><b>Total sales</b></td><td class="r"><b>${money0(c.sales)}</b></td></tr><tr><td>Food cost${c.costedShare<=0?' <span class="warn small">(not costed yet: add items in Recipe Costing)</span>':c.costedShare<0.999?` <span class="mut small">(est., ${Math.round(c.costedShare*100)}% costed)</span>`:''}</td><td class="r">${c.costedShare<=0?'—':'−'+money0(c.food)}</td></tr>
        <tr><td>Labor${r.st.labor?` <span class="mut small">${r.st.labor.hours} hrs${r.st.labor.missingRates?' · some pay rates missing':''}</span>`:' <span class="mut small">(not available)</span>'}</td><td class="r">−${money0(c.labor)}</td></tr>
        <tr><td>Fees & other <button class="link" data-fee="${r.e.id}">Fees</button></td><td class="r">−${money0(c.fees)}</td></tr>
        <tr><td><b>Profit${c.costedShare<=0?' before food':''}</b> <span class="mut small">${Math.round(c.margin*100)}% margin</span></td><td class="r"><b>${money0(c.profit)}</b></td></tr></table>
        ${r.st.items.length?`<div class="mut small" style="margin-top:4px">Top: ${r.st.items.slice(0,3).map(it=>`${it.qty}× ${esc(it.name)}`).join(', ')}</div>`:''}</div>`;}).join('')
      +events.filter(e=>stats[e.id]&&stats[e.id].error).map(e=>`<p class="small bad">${esc(e.title)} (${esc(e.date)}): ${esc(stats[e.id].error)}</p>`).join('');
  };
  const loadAll=async()=>{if(started)return;started=true;for(const e of events){if(stats[e.id])continue;try{stats[e.id]=await boApi('popupStats',{date:e.date});}catch(x){stats[e.id]={error:x.message};}draw();}};
  $('#pp').onclick=async ev=>{const b=ev.target.closest('[data-fee]');if(!b)return;const e=events.find(x=>x.id===b.dataset.fee);const v=prompt(`Booth fee and other costs for ${e.title} ($)`,e.popupFee||'');if(v===null)return;const n=Math.max(0,Number(String(v).replace(/[$,]/g,''))||0);await updateDoc(doc(db,'events',e.id),{popupFee:n});e.popupFee=n;draw();};
  watchProducts(l=>{prods=l;draw();});
  sub(onSnapshot(collection(db,'boRecipes'),s=>{recs=s.docs.map(dd).filter(live);draw();}));
  const from=dstr(new Date(Date.now()-90*86400000));
  getDocs(query(collection(db,'events'),where('popup','==',true))).then(s=>{
    events=s.docs.map(dd).filter(e=>e.active!==false&&e.date&&e.date>=from&&e.date<=today()).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,20);
    draw();loadAll();
  }).catch(e=>{$('#pp').innerHTML=`<p class="bad">${esc(e.message)}</p>`;});
}


// ---------- Customer feedback ----------
export function showFeedback(){
  setView(STYLE+topbar('Customer Feedback','bo')+`<p class="mut small">From the "How was it?" faces in order-ready and catering thank-you emails. 4–5 go to Google reviews; 1–3 come here privately so you can make it right.</p>
    <button class="btn ghost full" id="vNew">🎁 Send a free sandwich to anyone</button>
    <details class="add"><summary>🎁 Redeem a free-sandwich code at the counter</summary><div><div class="two"><input id="vc" placeholder="BBL-XXXXXX" autocapitalize="characters" maxlength="12"><button class="btn" id="vcGo">Check & use</button></div><p id="vcMsg" class="small"></p></div></details>
    <div id="fb"><p class="mut">Loading…</p></div>`);
  $('#vNew').onclick=async()=>{
    const name=prompt('Their name:','');if(name===null)return;
    const email=prompt('Their email (leave blank to just get the code and text it):','');if(email===null)return;
    const note=prompt('Add a personal note? (optional)','')||'';
    try{const r=await growthApi('voucherCreate',{name,email:email.trim(),note});
      const sms=`Hi${name?' '+name.split(' ')[0]:''}, it's Joe from {{brand.name}}. Here's a free biscuit sandwich on us (no tax, no tip): ${r.code}. Order it here: ${r.link}`;
      $('#vcMsg').innerHTML=`<span class="good">🎁 Code <b>${esc(r.code)}</b> ${r.emailed?'emailed.':r.emailError?'created, but the email didn\'t send: '+esc(r.emailError):'created.'}</span> <a class="btn sm" href="sms:&body=${encodeURIComponent(sms)}">Text it</a> <a class="btn ghost sm" href="${esc(r.link)}" target="_blank" rel="noopener">Open redeem page</a>`;
      document.querySelector('details.add').open=true;}
    catch(x){alert(x.message);}
  };
  $('#vcGo').onclick=async()=>{const c=$('#vc').value.trim();if(!c)return;if(!confirm(`Mark ${c.toUpperCase()} as used? Ring the sandwich up in Square with a 100% comp.`))return;
    try{const r=await growthApi('voucherUse',{c});$('#vcMsg').innerHTML=`<span class="good">✓ ${esc(r.code)} is valid and now used${r.name?' ('+esc(r.name)+')':''}. Comp the sandwich in Square.</span>`;$('#vc').value='';}catch(e){$('#vcMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}};
  let list=[];
  sub(onSnapshot(collection(db,'feedback'),s=>{
    const l=s.docs.map(dd).sort((a,b)=>(b.noteAt||b.atMs||0)-(a.noteAt||a.atMs||0)).slice(0,60);
    const avg=l.length?l.reduce((a,f)=>a+(f.rating||0),0)/l.length:0;
    const faces=['','😞','😕','😐','🙂','😍'];
    $('#fb').innerHTML=l.length?`<div class="card"><div class="ih"><span>${l.length} rating${l.length>1?'s':''}</span><b>${avg.toFixed(1)} / 5</b></div><div class="ih"><span>Sent to Google (4–5)</span><b>${l.filter(f=>f.rating>=4).length}</b></div></div>`
      +l.map(f=>`<div class="card"><div class="ih"><b>${faces[f.rating]||''} ${f.rating||'?'}/5 <span class="mut small">${f.kind==='catering'?'Catering':'Order'} #${esc(String(f.orderId||'').slice(-4).toUpperCase())}</span></b><span class="mut small">${new Date(f.noteAt||f.atMs||Date.now()).toLocaleDateString()}</span></div>${f.note?`<div style="white-space:pre-wrap;margin-top:6px">${esc(f.note)}</div>`:f.rating<4?'<div class="mut small">No note left.</div>':''}${f.name||f.contact?`<div class="mut small" style="margin-top:4px">${esc(f.name||'')}${f.contact?' · '+esc(f.contact):''}</div>`:''}
      ${f.voucher?`<p class="small good" style="margin:8px 0 0">🎁 Free sandwich sent: <b>${esc(f.voucher)}</b></p>`:`<p style="margin:8px 0 0"><button class="btn ghost sm" data-gift="${esc(f.id)}">🎁 Send a free sandwich</button></p>`}</div>`).join('')
      :'<p class="mut">No feedback yet.</p>';
    list=l;
  }));
  $('#fb').onclick=async e=>{
    const g=e.target.closest('[data-gift]');if(!g)return;
    const f=list.find(x=>x.id===g.dataset.gift)||{};
    const guessEmail=/@/.test(f.contact||'')?f.contact.trim():'';
    const guessPhone=/\d{3}.*\d{4}/.test(f.contact||'')&&!guessEmail?f.contact.replace(/[^\d+]/g,''):'';
    const email=prompt('Email the free-sandwich code to (leave blank to text it yourself):',guessEmail);if(email===null)return;
    const note=prompt('Add a personal note? (optional)','')||'';
    g.disabled=true;g.textContent='Sending…';
    try{const r=await growthApi('voucherCreate',{feedbackId:f.id,name:f.name||'',email:email.trim(),note});
      const sms=`Hi${f.name?' '+f.name.split(' ')[0]:''}, it's Joe from {{brand.name}}. Sorry we missed the mark. Here's a free biscuit sandwich on us (no tax, no tip): ${r.code}. Order it here: ${r.link}`;
      g.outerHTML=`<span class="small good">🎁 Code <b>${esc(r.code)}</b> ${r.emailed?'emailed.':r.emailError?'created, but the email didn\'t send: '+esc(r.emailError):'created.'}</span> <a class="btn sm" href="sms:${esc(guessPhone)}&body=${encodeURIComponent(sms)}">Text it</a>`;}
    catch(x){alert(x.message);g.disabled=false;g.textContent='🎁 Send a free sandwich';}
  };
}

