// Franchise (owners only): everything to run BBL as a franchisor.
// Launch roadmap · Stores · Royalties · Ops manual · Brand standards & store visits · Opening checklists · Franchise sales.
// Built so each store can later get its own data inside this same app (see "frStores").
import {db,S,$,esc,setView,topbar,collection,doc,getDoc,getDocs,setDoc,addDoc,updateDoc,deleteDoc,onSnapshot,serverTimestamp,sub,dd,auth,query,where} from './core.js';

const FN='https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/backOffice';
async function boApi(action,body={}){const h={'Content-Type':'application/json'};if(auth.currentUser)h.Authorization='Bearer '+(await auth.currentUser.getIdToken());const r=await fetch(FN,{method:'POST',headers:h,body:JSON.stringify({action,...body})});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||'Something went wrong.');return d;}
const money=n=>(n<0?'−':'')+'$'+Math.abs(Number(n)||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const money0=n=>'$'+Math.round(Number(n)||0).toLocaleString('en-US');
const num=v=>{const n=parseFloat(String(v??'').replace(/[$,%\s]/g,''));return isFinite(n)?n:0;};
const todayS=()=>new Date().toLocaleDateString('en-CA');
const addDays=(d,n)=>{const x=new Date(d+'T12:00:00');x.setDate(x.getDate()+n);return x.toLocaleDateString('en-CA');};
const nice=d=>d?new Date(d+'T12:00:00').toLocaleDateString([], {month:'short',day:'numeric',year:'numeric'}):'';
const monthName=m=>new Date(m+'-15T12:00:00').toLocaleDateString([], {month:'long',year:'numeric'});
const lastDay=m=>{const [y,mo]=m.split('-').map(Number);return new Date(y,mo,0).toLocaleDateString('en-CA');};
const prevMonth=m=>{const [y,mo]=m.split('-').map(Number);const d=new Date(y,mo-2,15);return d.toLocaleDateString('en-CA').slice(0,7);};

const STYLE=`<style>.fr-bar{height:10px;border-radius:99px;background:var(--line);overflow:hidden;margin:8px 0}.fr-bar i{display:block;height:100%;background:var(--acc)}
.fr-step{display:flex;gap:12px;align-items:flex-start;padding:10px 0;border-top:1px solid var(--line)}.fr-step:first-child{border-top:0}
.fr-ck{flex:none;width:26px;height:26px;border-radius:8px;border:2px solid var(--acc);background:transparent;color:#1a1208;font-weight:900;padding:0}.fr-ck.on{background:var(--acc)}
.fr-t{width:100%;border-collapse:collapse;font-size:14px}.fr-t td,.fr-t th{padding:7px 4px;border-top:1px solid var(--line);text-align:left}.fr-t .r{text-align:right}
.fr-pill{display:inline-block;border-radius:99px;padding:2px 9px;font-size:12px;font-weight:800;background:var(--line)}.fr-pill.ok{background:#3c7a46;color:#fff}.fr-pill.wait{background:#F4B931;color:#1F1A14}.fr-pill.bad{background:#b5452c;color:#fff}
.fr-sc{display:flex;gap:6px}.fr-sc button{border:0;border-radius:99px;padding:6px 11px;font-weight:800;background:var(--card);color:var(--ink);box-shadow:var(--shadow)}.fr-sc button.on{background:var(--acc);color:#1a1208}
.fr-man{background:#fff;color:#1F1A14;border-radius:14px;padding:18px}.fr-man h2{color:#1F1A14;border-bottom:3px solid #F4B931;padding-bottom:4px;margin-top:26px}.fr-man h3{color:#1F1A14;margin:16px 0 4px}.fr-man li{margin:3px 0}
.fr-cover{background:#1F1A14;color:#EDE3CC;border-radius:14px;padding:28px 18px;text-align:center}.fr-cover h1{color:#fff;margin:8px 0}.fr-sw{display:inline-block;width:46px;height:46px;border-radius:10px;margin-right:8px;border:1px solid #0002;vertical-align:middle}
@media print{.top,.noprint,#appbar,nav{display:none!important}.fr-man{padding:0}.fr-man h2{break-before:page}body{background:#fff}}</style>`;

// ---------- Launch roadmap ----------
export const ROADMAP=[
  ['Prove it works',[
    ['p1','12 months of clean numbers','Monthly P&L, food cost and labor in Back Office for a full year. If you ever share earnings with buyers, it has to be in Item 19 of the FDD and backed by records like these.','bostmt'],
    ['p2','Know your unit economics','Average weekly sales, food cost %, labor %, rent and profit for one counter. These set your fees and the startup cost table (Item 7).','bostmt'],
    ['p3','Every recipe written down and costed','Batch recipes in Recipes & Costing; they become recipe cards automatically.','borec'],
    ['p4','Every routine written down','Opening, closing, cleaning lists and how-to cards in Recipes/Training.','training'],
    ['p5','Runs without the owners','The store hits its numbers on shifts when neither owner is on the line.'],
    ['p6','A second location (yours) is a strong proof','Many lenders and buyers want to see the concept work in more than one spot, e.g. a truck or second counter.']]],
  ['Protect the brand',[
    ['b1','Trademark search','An attorney searches "Buttermilk Biscuit Lab", "weloveBBL" and the logo before you spend more.'],
    ['b2','File federal trademarks (USPTO)','Name and logo for restaurant services. Registration status is disclosed in Item 13.'],
    ['b3','Own the recipes and content','Recipes, manual and app content are trade secrets/copyright (Item 14). Confidentiality agreements for anyone who sees them.'],
    ['b4','Form the franchisor company','A separate company (e.g. BBL Franchising LLC) signs franchise agreements and collects fees. It is "the franchisor" in Item 1.'],
    ['b5','Franchisor bank accounts and books','One account for franchise fees and royalties, and a separate one for the marketing fund.'],
    ['b6','Franchisor insurance','Ask your agent about franchisor E&O, D&O, employment practices (EPLI) and cyber. Franchisees will name BBL as an additional insured on their policies.']]],
  ['Decide the deal (with your attorney)',[
    ['d1','Fees','Franchise fee, royalty %, marketing fund %, tech fee, training, transfer and renewal fees. Every fee must be in the FDD; the FTC treats undisclosed fees, including ones added later through the manual, as unlawful.','frroy'],
    ['d2','Territory','Exclusive or not, how big, and what you keep the right to do inside it (catering, delivery apps, online) (Item 12).'],
    ['d3','Term, renewal, transfer, termination','Typical term is 10 years. What it takes to renew, sell to someone else, or be terminated, and what happens after (Item 17).'],
    ['d4','Non-compete and confidentiality','During and after the agreement. Don\'t use clauses that stop franchisees from talking to regulators; the FTC warned against that in 2024.'],
    ['d5','Required suppliers and products','Which items they must buy from you or approved suppliers, and any money BBL makes from those suppliers (Item 8).'],
    ['d6','Earnings claims: yes or no','Either put real numbers in Item 19 with backup, or make none. With none, nobody at BBL may share sales or profit figures with buyers in any form.'],
    ['d7','Does the owner have to work in the store?','Owner-operator, or a trained manager allowed (Item 15).']]],
  ['Legal documents',[
    ['l1','Hire a franchise attorney','The FDD and franchise agreement come from a licensed franchise attorney.'],
    ['l2','FDD (23 items) and franchise agreement','Plus any other contracts (Item 22) and the receipt page buyers sign (Item 23).'],
    ['l3','Franchisor financial statements','Item 21. First year selling, an unaudited opening balance sheet is the minimum; then audited statements phase in. Hire a CPA who knows franchising.'],
    ['l4','Florida franchise exemption filing','Annual notice with FDACS ($100) before offering franchises in Florida. Track renewal in Compliance calendar.','frcal'],
    ['l5','Registration states','Some states (e.g. CA, NY, IL, MD, MN, VA, WA, WI) require registration and review before you can offer franchises to their residents. Ask before selling outside Florida.','frcal'],
    ['l6','Brokers and sellers','If you use franchise brokers, their commission and who they work for are disclosed; some states need a form for every person who sells.']]],
  ['Build the system',[
    ['s1','Operations manual','Built from your recipes, routines and standards. Its table of contents goes in Item 11.','frman'],
    ['s2','Brand standards','What every store must look, taste and feel like.','frstd'],
    ['s3','Training program','Days, location, who teaches, and what the owner and crew must pass before opening (Item 11).'],
    ['s4','Approved suppliers and product specs','Flour, butter, buttermilk, packaging. Negotiate system pricing.'],
    ['s5','Opening checklists per store type','Counter, truck and storefront.','fropen'],
    ['s6','Startup cost table','What a franchisee will spend to open each type of store (Item 7): equipment, build-out, deposits, first 3 months of working capital.'],
    ['s7','Field support plan','How often you visit or call each store, and the opening support you send (e.g. you on site opening week).'],
    ['s8','Marketing fund rules','What it pays for, separate account, yearly report to franchisees. Grand-opening marketing plan.','frroy'],
    ['s9','Tech for each store','This app, a Square account and a Google profile per store; franchisees run their own staff, schedules and pay.']]],
  ['Sell franchises',[
    ['f1','Ideal franchisee profile','Cash to invest, food experience, markets you want next.'],
    ['f2','"Own a BBL" page','Collects leads once the FDD is ready. No earnings claims unless they\'re in Item 19.'],
    ['f3','Discovery day','What a serious candidate sees, tastes and learns when they visit.'],
    ['f4','Track every lead and FDD date','Franchise sales keeps the 14-day rule for you.','frleads'],
    ['f5','Sales rules for anyone who talks to buyers','No promises about earnings, no signing or money before day 15, every fee in the FDD.']]],
  ['Run the system (every year)',[
    ['r1','Compliance calendar set up','FDD update deadline, quarterly checks, Florida renewal, trademarks, store insurance.','frcal'],
    ['r2','Franchisee advisory council','Once you have a few franchisees: a small group that meets with you each quarter.'],
    ['r3','Annual marketing fund report','What came in and what it was spent on, shared with franchisees.','frroy']]]
];
const ROAD_IDS=ROADMAP.flatMap(p=>p[1].map(s=>s[0]));

// ---------- Opening checklists ----------
const OPEN_COMMON=[
  ['Signed','Franchise agreement signed (14+ days after FDD received)'],['Signed','Franchise fee paid'],['Signed','Company formed, EIN, bank account'],
  ['Site','Location approved by BBL'],['Permits','Florida DBPR food service license (or local equivalent)'],['Permits','Local business tax receipt'],['Permits','Sales tax registration'],
  ['Permits','Certified Food Protection Manager on staff'],['Permits','Insurance certificate naming BBL'],
  ['Setup','Square account set up with the BBL menu'],['Setup','Store added to the BBL app; staff invited'],['Setup','Google Business Profile, Instagram handle'],
  ['Setup','Approved suppliers accounts opened'],['Setup','Smallwares and equipment list complete'],
  ['Training','Owner/manager training passed'],['Training','Crew trained on every recipe card'],['Training','Practice bake: biscuits pass the standards check'],
  ['Launch','Soft open'],['Launch','Pre-opening store visit passed (Brand standards)'],['Launch','Grand opening']];
export const OPEN={
  counter:{name:'Counter inside a host business',extra:[['Site','Host agreement signed (space, hours, shared costs)'],['Site','Shared kitchen use and storage agreed'],['Setup','Counter signage and menu board installed']]},
  truck:{name:'Food truck / trailer',extra:[['Site','Truck or trailer bought and wrapped in BBL branding'],['Permits','Mobile food dispensing vehicle license'],['Permits','Commissary agreement'],['Site','Fire suppression and generator inspected'],['Setup','Event and pop-up calendar set up']]},
  storefront:{name:'Full storefront',extra:[['Site','Lease signed (attorney reviewed)'],['Site','Build-out plans approved by BBL'],['Permits','Building permits and inspections'],['Permits','Fire marshal and health inspection passed'],['Site','Equipment installed'],['Setup','Exterior sign and interior design to standards']]}
};
const openTasks=model=>[...OPEN_COMMON.slice(0,9),...(OPEN[model]||OPEN.counter).extra,...OPEN_COMMON.slice(9)].map((t,i)=>({id:model+'_'+i,sec:t[0],text:t[1]}));

// ---------- Brand standards (starting list; owners can edit) ----------
const STD_DEFAULT=[
  ['Food','Biscuits are tall, flaky layers, golden tops, baked fresh that shift'],['Food','Every item built to its recipe card (weights and portions)'],['Food','Hot food above 135°F, cold below 41°F; temp log filled in'],
  ['Food','Prep labeled and dated; nothing past its date'],['Guest','Greeted within 30 seconds'],['Guest','Orders out in the target time'],['Guest','Review card or QR offered'],
  ['Brand','Logo, colors and signage match the brand guide'],['Brand','Uniforms clean and on-brand'],['Brand','Menu matches the approved menu and prices'],
  ['Clean','Counter, line and floors clean'],['Clean','Handwash sink stocked and clear'],['Clean','Opening, closing and cleaning checklists done in the app'],
  ['Business','Sales reported and royalties paid on time'],['Business','Only approved suppliers used']];

const isOwner=()=>S.role==='owner';
const deny=()=>setView(topbar('Franchise')+'<p class="mut">Franchise tools are for owners.</p>');

// ---------- Hub ----------
export function showFranchise(){
  if(!isOwner())return deny();
  const T=[['frroad','Launch roadmap','The steps to become a franchisor'],['frstores','Stores','Your store, and each franchise as it comes'],['frroy','Royalties','Fees, monthly sales and what each store owes'],
    ['frman','Ops manual','Built from your recipes, routines and standards'],['frstd','Brand standards & visits','The checklist every store is scored on'],['fropen','Opening checklists','Counter, truck and storefront'],['frleads','Franchise sales','Leads, FDD dates and the 14-day rule'],['frcal','Compliance calendar','FDD update, Florida filing, trademarks, store insurance']];
  setView(STYLE+topbar('Franchise')+`<div class="card" id="frSum"><b>Getting ready to franchise</b><div class="fr-bar"><i style="width:0"></i></div><div class="mut small">Loading…</div></div>
    ${T.map(t=>`<button class="tile" data-go="${t[0]}" style="width:100%;min-height:74px;flex-direction:row;justify-content:flex-start;gap:14px;padding:0 18px;margin-bottom:10px;text-align:left"><div>${t[1]}<div class="mut small" style="font-weight:400">${t[2]}</div></div></button>`).join('')}
    <p class="small mut">Not legal advice. Your franchise attorney decides what the FDD and agreement say.</p>`);
  Promise.all([getDoc(doc(db,'frRoadmap','main')),getDocs(collection(db,'frLeads')),getDocs(collection(db,'frStores'))]).then(([r,l,s])=>{
    const done=r.exists()?r.data().steps||{}:{};const n=ROAD_IDS.filter(i=>done[i]&&done[i].done).length,pct=Math.round(n/ROAD_IDS.length*100);
    const leads=l.docs.map(dd).filter(x=>!['signed','lost'].includes(x.stage)),stores=s.docs.map(dd).filter(x=>x.status!=='closed');
    const el=$('#frSum');if(!el)return;
    el.innerHTML=`<b>Getting ready to franchise</b><div class="fr-bar"><i style="width:${pct}%"></i></div><div class="mut small">${n} of ${ROAD_IDS.length} roadmap steps done · ${stores.length} store${stores.length===1?'':'s'} · ${leads.length} open lead${leads.length===1?'':'s'}</div>`;
  }).catch(()=>{});
}

// ---------- Roadmap ----------
export function showRoadmap(){
  if(!isOwner())return deny();
  setView(STYLE+topbar('Launch roadmap','franchise')+`<p class="mut small">Tick a step when it's done. Tap a step to add notes (attorney's name, filing dates, costs).</p><div id="rm"></div>`);
  let steps={};
  sub(onSnapshot(doc(db,'frRoadmap','main'),s=>{steps=(s.exists()&&s.data().steps)||{};draw();}));
  const draw=()=>{const n=ROAD_IDS.filter(i=>steps[i]&&steps[i].done).length;
    $('#rm').innerHTML=`<div class="card"><b>${n} of ${ROAD_IDS.length} done</b><div class="fr-bar"><i style="width:${Math.round(n/ROAD_IDS.length*100)}%"></i></div></div>`+ROADMAP.map(([ph,list],pi)=>{
      const d=list.filter(x=>steps[x[0]]&&steps[x[0]].done).length;
      return `<div class="sec">${pi+1}. ${esc(ph)} · ${d}/${list.length}</div><div class="card">${list.map(([id,t,help,go])=>{const st=steps[id]||{};return `<div class="fr-step"><button class="fr-ck ${st.done?'on':''}" data-ck="${id}">${st.done?'✓':''}</button><div style="flex:1"><b>${esc(t)}</b><div class="small mut">${esc(help)}</div>
        ${st.done&&st.date?`<div class="small">Done ${nice(st.date)}</div>`:''}${st.note?`<div class="small" style="white-space:pre-wrap">📝 ${esc(st.note)}</div>`:''}
        <div class="small"><button class="link" data-note="${id}">${st.note?'Edit note':'Add note'}</button>${go?` · <button class="link" data-go="${go}">Open</button>`:''}</div></div></div>`;}).join('')}</div>`;}).join('');};
  $('#rm').onclick=async e=>{const c=e.target.closest('[data-ck]'),nt=e.target.closest('[data-note]');
    if(c){const id=c.dataset.ck,st=steps[id]||{};await setDoc(doc(db,'frRoadmap','main'),{steps:{[id]:{...st,done:!st.done,date:!st.done?todayS():'',by:S.me}}},{merge:true});}
    if(nt){const id=nt.dataset.note,st=steps[id]||{};const v=prompt('Note',st.note||'');if(v===null)return;await setDoc(doc(db,'frRoadmap','main'),{steps:{[id]:{...st,note:v.trim().slice(0,600)}}},{merge:true});}};
}

// ---------- Stores ----------
const STATUS={signed:'Signed',opening:'Opening',open:'Open',closed:'Closed'};
const MODEL_NAME=m=>(OPEN[m]||{}).name||'—';
export function showStores(){
  if(!isOwner())return deny();
  setView(STYLE+topbar('Stores','franchise')+`<p class="mut small">Your own store and each franchise. Each store's opening checklist, reported sales and store visits live on its page.</p>
    <details class="add"><summary>+ Add a store</summary><div>${storeForm()}<button class="btn" id="sAdd">Add store</button></div></details><div id="sl"><p class="mut">Loading…</p></div>`);
  wireStoreForm();
  sub(onSnapshot(collection(db,'frStores'),async s=>{
    let rows=s.docs.map(dd);
    if(!rows.length&&!window.__frSeed){window.__frSeed=1;await addDoc(collection(db,'frStores'),{name:'BBL at Pasta Packs',type:'company',model:'counter',owner:S.me,city:'Tampa, FL',status:'open',at:serverTimestamp()});return;}
    rows.sort((a,b)=>(a.type==='company'?-1:1)-(b.type==='company'?-1:1)||String(a.name).localeCompare(b.name));
    $('#sl').innerHTML=rows.map(r=>`<div class="card" data-go="frstore" data-arg="${r.id}"><div class="ih"><b>${esc(r.name)}</b><span class="fr-pill ${r.status==='open'?'ok':r.status==='closed'?'bad':'wait'}">${STATUS[r.status]||r.status}</span></div>
      <div class="mut small">${r.type==='company'?'Company-owned':'Franchise · '+esc(r.owner||'')} · ${esc(MODEL_NAME(r.model))}${r.city?' · '+esc(r.city):''}</div></div>`).join('');
  }));
  $('#sAdd').onclick=async()=>{const d=readStoreForm();if(!d.name){alert('Give the store a name.');return;}await addDoc(collection(db,'frStores'),{...d,at:serverTimestamp()});document.querySelector('details.add').open=false;document.querySelectorAll('details.add input').forEach(i=>i.value='');};
}
function storeForm(r={}){return `<input id="sfN" placeholder="Store name (e.g. BBL South Tampa)" maxlength="60" value="${esc(r.name||'')}">
  <div class="two"><select id="sfT"><option value="franchise" ${r.type!=='company'?'selected':''}>Franchise</option><option value="company" ${r.type==='company'?'selected':''}>Company-owned</option></select>
  <select id="sfM">${Object.keys(OPEN).map(k=>`<option value="${k}" ${r.model===k?'selected':''}>${OPEN[k].name}</option>`).join('')}</select></div>
  <input id="sfO" placeholder="Franchisee / owner name" maxlength="60" value="${esc(r.owner||'')}">
  <div class="two"><input id="sfE" type="email" placeholder="Email" maxlength="80" value="${esc(r.email||'')}"><input id="sfP" type="tel" placeholder="Phone" maxlength="20" value="${esc(r.phone||'')}"></div>
  <input id="sfC" placeholder="Address or city" maxlength="100" value="${esc(r.city||'')}">
  <div class="two"><select id="sfS">${Object.keys(STATUS).map(k=>`<option value="${k}" ${(r.status||'signed')===k?'selected':''}>${STATUS[k]}</option>`).join('')}</select><input id="sfD" type="date" title="Opening date" value="${esc(r.opened||'')}"></div>
  <label class="mut small">Agreement signed · term (years) · insurance expires</label>
  <div class="two"><input id="sfA" type="date" title="Agreement signed" value="${esc(r.signedOn||'')}"><input id="sfY" inputmode="numeric" placeholder="Term years (e.g. 10)" value="${r.termYears??''}"></div>
  <div class="two"><input id="sfI" type="date" title="Insurance expires" value="${esc(r.insExp||'')}"><label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="sfAI" ${r.addlInsured?'checked':''}> BBL named additional insured</label></div>
  <input id="sfTe" placeholder="Territory (e.g. 3-mile radius, or zip codes)" maxlength="160" value="${esc(r.territory||'')}">
  <label class="mut small">Royalty % and marketing fund % for this store (blank = your standard rates)</label>
  <div class="two"><input id="sfR" inputmode="decimal" placeholder="Royalty %" value="${r.royaltyPct??''}"><input id="sfK" inputmode="decimal" placeholder="Marketing %" value="${r.marketingPct??''}"></div>`;}
function wireStoreForm(){}
function readStoreForm(){const v=i=>$('#'+i).value.trim();const o=v('sfR'),k=v('sfK');return {name:v('sfN'),type:v('sfT'),model:v('sfM'),owner:v('sfO'),email:v('sfE'),phone:v('sfP'),city:v('sfC'),status:v('sfS'),opened:v('sfD'),signedOn:v('sfA'),termYears:num(v('sfY'))||null,insExp:v('sfI'),addlInsured:$('#sfAI').checked,territory:v('sfTe'),royaltyPct:o===''?null:num(o),marketingPct:k===''?null:num(k)};}

export function showStore(id){
  if(!isOwner())return deny();
  setView(STYLE+topbar('Store','frstores')+'<div id="sd"><p class="mut">Loading…</p></div>');
  let st=null,visits=[];
  const draw=()=>{if(!st)return;const tasks=openTasks(st.model),done=st.opening||{};const n=tasks.filter(t=>done[t.id]).length;const secs=[...new Set(tasks.map(t=>t.sec))];
    $('#sd').innerHTML=`<div class="card"><div class="ih"><h3 style="margin:0">${esc(st.name)}</h3><span class="fr-pill ${st.status==='open'?'ok':st.status==='closed'?'bad':'wait'}">${STATUS[st.status]||''}</span></div>
      <div class="mut small">${st.type==='company'?'Company-owned':'Franchise'} · ${esc(MODEL_NAME(st.model))}${st.opened?' · opened '+nice(st.opened):''}</div>
      ${st.owner?`<div>${esc(st.owner)}${st.email?` · <a href="mailto:${esc(st.email)}">${esc(st.email)}</a>`:''}${st.phone?` · <a href="tel:${esc(st.phone)}">${esc(st.phone)}</a>`:''}</div>`:''}${st.city?`<div class="small">${esc(st.city)}</div>`:''}${st.territory?`<div class="small">Territory: ${esc(st.territory)}</div>`:''}
      ${st.type!=='company'?`<div class="small">${st.signedOn?`Agreement ${nice(st.signedOn)}${st.termYears?' · ends '+nice(addDays(st.signedOn,Math.round(st.termYears*365.25))):''}`:'Agreement date not set'} · ${st.insExp?(st.insExp<todayS()?'<span class="fr-pill bad">Insurance expired</span>':'Insurance to '+nice(st.insExp)):'Insurance not on file'}${st.addlInsured?'':' · <span class="fr-pill wait">BBL not listed as additional insured</span>'}</div>`:''}
      <details><summary class="link">Edit store</summary><div style="margin-top:8px">${storeForm(st)}<button class="btn" id="sSave">Save</button> <button class="link" id="sDel">Remove store</button></div></details></div>
      <div class="sec">Opening checklist · ${n}/${tasks.length}</div><div class="card"><div class="fr-bar"><i style="width:${Math.round(n/tasks.length*100)}%"></i></div>
      ${secs.map(sc=>`<div class="small mut" style="margin-top:8px;font-weight:800">${esc(sc)}</div>`+tasks.filter(t=>t.sec===sc).map(t=>`<div class="fr-step"><button class="fr-ck ${done[t.id]?'on':''}" data-ot="${t.id}">${done[t.id]?'✓':''}</button><div style="flex:1">${esc(t.text)}${done[t.id]?`<div class="small mut">${nice(done[t.id])}</div>`:''}</div></div>`).join('')).join('')}</div>
      <div class="sec">Store visits</div><div class="card">${visits.length?visits.map(v=>`<div class="ih" data-go="frvisit" data-arg="${v.id}" style="padding:6px 0;border-top:1px solid var(--line)"><span>${nice(v.date)} · ${esc(v.by||'')}</span><b class="${v.score>=90?'':''}">${v.score}%</b></div>`).join(''):'<p class="mut small">No visits yet.</p>'}
      <button class="btn ghost sm" data-go="frvisit" data-arg="new:${id}">+ Start a store visit</button></div>
      <p class="small"><button class="link" data-go="frroy">Monthly sales and royalties →</button></p>`;
    $('#sSave').onclick=async()=>{const d=readStoreForm();if(!d.name)return;await updateDoc(doc(db,'frStores',id),d);};
    $('#sDel').onclick=async()=>{if(confirm('Remove this store? Its visits and sales stay saved.')){await deleteDoc(doc(db,'frStores',id));document.querySelector('[data-go=frstores]').click();}};};
  sub(onSnapshot(doc(db,'frStores',id),s=>{st=s.exists()?{id,...s.data()}:null;if(!st){$('#sd').innerHTML='<p class="mut">This store was removed.</p>';return;}draw();}));
  sub(onSnapshot(query(collection(db,'frVisits'),where('storeId','==',id)),s=>{visits=s.docs.map(dd).sort((a,b)=>String(b.date).localeCompare(a.date));draw();}));
  $('#sd').onclick=async e=>{const t=e.target.closest('[data-ot]');if(!t||!st)return;const k=t.dataset.ot,o={...(st.opening||{})};if(o[k])delete o[k];else o[k]=todayS();await updateDoc(doc(db,'frStores',id),{opening:o});};
}

// ---------- Royalties ----------
const FEE_DEF={franchiseFee:35000,royaltyPct:6,marketingPct:2,techFee:150};
export function showRoyalties(){
  if(!isOwner())return deny();
  const now=todayS().slice(0,7);let m=prevMonth(now);
  setView(STYLE+topbar('Royalties','franchise')+`<div class="card" id="fees"></div>
    <div class="card"><div class="ih"><button class="btn ghost sm" id="mp">‹</button><b id="ml"></b><button class="btn ghost sm" id="mn">›</button></div><div id="rt"><p class="mut">Loading…</p></div></div>
    <div class="card" id="fund"></div><p class="small mut">Company-owned stores show what a franchisee would owe on the same sales; they aren't billed. These numbers are for you only: don't show them to buyers unless they're in Item 19 of your FDD. Franchise stores report their monthly gross sales here until they're running in the app.</p>`);
  let fees={...FEE_DEF},stores=[],rep={},company={};
  const drawFees=()=>{$('#fees').innerHTML=`<b>Your standard fees</b><table class="fr-t"><tr><td>Franchise fee (one time)</td><td class="r">${money0(fees.franchiseFee)}</td></tr><tr><td>Royalty</td><td class="r">${fees.royaltyPct}% of gross sales</td></tr><tr><td>Marketing fund</td><td class="r">${fees.marketingPct}% of gross sales</td></tr><tr><td>Tech fee (app, per month)</td><td class="r">${money0(fees.techFee)}</td></tr></table>
    <button class="link" id="fe">Change fees</button><div class="small mut">Typical restaurant ranges: royalty 4–10%, marketing fund 1–5%. Your attorney puts the final numbers in the FDD.</div>`;
    $('#fe').onclick=async()=>{const f={};for(const [k,l] of [['franchiseFee','Franchise fee ($)'],['royaltyPct','Royalty %'],['marketingPct','Marketing fund %'],['techFee','Tech fee per month ($)']]){const v=prompt(l,fees[k]);if(v===null)return;f[k]=num(v);}await setDoc(doc(db,'frSettings','fees'),f,{merge:true});};};
  const rate=(st,k)=>st[k]===null||st[k]===undefined||st[k]===''?fees[k]:Number(st[k]);
  const draw=()=>{$('#ml').textContent=monthName(m);
    const rows=stores.filter(s=>s.status==='open'||s.status==='opening').map(s=>{const r=rep[s.id+'_'+m]||{};const sales=s.type==='company'?(company[m]??null):(r.sales??null);
      const roy=(sales||0)*rate(s,'royaltyPct')/100,mk=(sales||0)*rate(s,'marketingPct')/100,tech=s.type==='company'?0:fees.techFee;return {s,r,sales,roy,mk,tech,due:roy+mk+tech};});
    const bill=rows.filter(x=>x.s.type!=='company');const tot=bill.reduce((a,x)=>a+(x.sales!==null?x.due:0),0);
    $('#rt').innerHTML=rows.length?rows.map(x=>{const co=x.s.type==='company';return `<div style="border-top:1px solid var(--line);padding:10px 0"><div class="ih"><b>${esc(x.s.name)}</b>${co?'<span class="fr-pill">Company · not billed</span>':x.r.paid?'<span class="fr-pill ok">Paid '+nice(x.r.paid)+'</span>':x.sales!==null?'<span class="fr-pill wait">Unpaid</span>':'<span class="fr-pill bad">Sales not reported</span>'}</div>
      <table class="fr-t"><tr><td>Gross sales</td><td class="r">${x.sales===null?'—':money0(x.sales)}</td></tr><tr><td>Royalty ${rate(x.s,'royaltyPct')}%</td><td class="r">${money(x.roy)}</td></tr><tr><td>Marketing fund ${rate(x.s,'marketingPct')}%</td><td class="r">${money(x.mk)}</td></tr>${co?'':`<tr><td>Tech fee</td><td class="r">${money(x.tech)}</td></tr>`}
      <tr><td><b>${co?'Would owe':'Total due'}</b></td><td class="r"><b>${co?money(x.roy+x.mk):x.sales===null?'—':money(x.due)}</b></td></tr></table>
      ${co?'':`<div class="small"><button class="link" data-rep="${x.s.id}">${x.sales===null?'Enter sales':'Edit sales'}</button>${x.sales!==null?` · <button class="link" data-paid="${x.s.id}">${x.r.paid?'Mark unpaid':'Mark paid'}</button>`:''}</div>`}</div>`;}).join('')+
      `<div class="ih" style="border-top:2px solid var(--line);padding-top:8px"><b>Owed by franchises</b><b>${money(tot)}</b></div><button class="btn ghost sm" id="csv" style="margin-top:8px">Download CSV</button>`:'<p class="mut">No open stores. Add them in Stores.</p>';
    const c=$('#csv');if(c)c.onclick=()=>{const L=[['Store','Type','Month','Gross sales','Royalty %','Royalty','Marketing %','Marketing','Tech fee','Total due','Paid']].concat(rows.map(x=>[x.s.name,x.s.type,m,x.sales??'',rate(x.s,'royaltyPct'),x.roy.toFixed(2),rate(x.s,'marketingPct'),x.mk.toFixed(2),x.tech,x.s.type==='company'?0:x.due.toFixed(2),x.r.paid||'']));
      const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([L.map(r=>r.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n')],{type:'text/csv'}));a.download=`royalties-${m}.csv`;a.click();};};
  const loadCompany=()=>{if(company[m]!==undefined||!stores.some(s=>s.type==='company'))return;company[m]=null;const mm=m;
    const to=lastDay(mm)<todayS()?lastDay(mm):todayS();boApi('sales',{from:mm+'-01',to}).then(r=>{company[mm]=(r.days||[]).reduce((a,d)=>a+(d.sales||0),0)/100;draw();}).catch(()=>{});};
  sub(onSnapshot(doc(db,'frSettings','fees'),s=>{fees={...FEE_DEF,...(s.exists()?s.data():{})};drawFees();draw();}));
  sub(onSnapshot(collection(db,'frStores'),s=>{stores=s.docs.map(dd);loadCompany();draw();}));
  sub(onSnapshot(collection(db,'frSales'),s=>{rep={};s.docs.forEach(d=>rep[d.id]=d.data());draw();if(typeof drawFund==='function')drawFund();}));
  $('#mp').onclick=()=>{m=prevMonth(m);loadCompany();draw();drawFund();};
  $('#mn').onclick=()=>{const [y,mo]=m.split('-').map(Number);const n=new Date(y,mo,15).toLocaleDateString('en-CA').slice(0,7);if(n>now)return;m=n;loadCompany();draw();drawFund();};
  $('#rt').onclick=async e=>{const a=e.target.closest('[data-rep]'),p=e.target.closest('[data-paid]');
    if(a){const k=a.dataset.rep+'_'+m,cur=rep[k]||{};const v=prompt(`Gross sales for ${monthName(m)} (from their Square report)`,cur.sales??'');if(v===null)return;await setDoc(doc(db,'frSales',k),{storeId:a.dataset.rep,month:m,sales:num(v),by:S.me,at:serverTimestamp()},{merge:true});}
    if(p){const k=p.dataset.paid+'_'+m,cur=rep[k]||{},st=stores.find(x=>x.id===p.dataset.paid)||{},sales=Number(cur.sales)||0;
      await setDoc(doc(db,'frSales',k),cur.paid?{paid:'',paidRoy:0,paidMk:0,paidTech:0}:{paid:todayS(),paidRoy:+(sales*rate(st,'royaltyPct')/100).toFixed(2),paidMk:+(sales*rate(st,'marketingPct')/100).toFixed(2),paidTech:fees.techFee},{merge:true});}};
  // Marketing fund: money in (paid marketing fees) and money out (what it was spent on), by calendar year.
  let spend=[];const yr=()=>m.slice(0,4);
  const drawFund=()=>{const Y=yr(),inn=Object.values(rep).filter(r=>r.paid&&String(r.month||'').startsWith(Y)).reduce((a,r)=>a+(Number(r.paidMk)||0),0),out=spend.filter(x=>String(x.date).startsWith(Y));const outT=out.reduce((a,x)=>a+(Number(x.amount)||0),0);
    $('#fund').innerHTML=`<b>Marketing fund · ${Y}</b><table class="fr-t"><tr><td>Collected (paid)</td><td class="r">${money(inn)}</td></tr><tr><td>Spent</td><td class="r">${money(outT)}</td></tr><tr><td><b>Balance</b></td><td class="r"><b>${money(inn-outT)}</b></td></tr></table>
      ${out.length?`<div class="small" style="margin-top:6px">${out.sort((a,b)=>String(b.date).localeCompare(a.date)).map(x=>`<div class="ih" style="border-top:1px solid var(--line);padding:4px 0"><span>${nice(x.date)} · ${esc(x.what)}</span><span>${money(x.amount)} <button class="x" data-fx="${x.id}">✕</button></span></div>`).join('')}</div>`:''}
      <div class="two" style="margin-top:8px"><input id="fW" placeholder="What it paid for" maxlength="100"><input id="fA" inputmode="decimal" placeholder="Amount"></div><button class="btn ghost sm" id="fAdd">+ Add spending</button>
      <div class="small mut">Keep the fund in its own bank account and spend it only on marketing that helps the whole brand. Share a yearly summary with franchisees.</div>`;};
  sub(onSnapshot(collection(db,'frFund'),s=>{spend=s.docs.map(dd);drawFund();}));
  $('#fund').onclick=async e=>{if(e.target.id==='fAdd'){const w=$('#fW').value.trim(),a=num($('#fA').value);if(!w||!a)return;await addDoc(collection(db,'frFund'),{what:w,amount:a,date:todayS(),by:S.me,at:serverTimestamp()});}
    const x=e.target.closest('[data-fx]');if(x&&confirm('Remove this spending line?'))await deleteDoc(doc(db,'frFund',x.dataset.fx));};
}

// ---------- Brand standards & store visits ----------
export function showStandards(){
  if(!isOwner())return deny();
  setView(STYLE+topbar('Brand standards','franchise')+`<p class="mut small">Every store is scored on this list at each store visit. Edit it to match how BBL should look, taste and feel.</p>
    <div id="vl"></div><div id="stl"><p class="mut">Loading…</p></div>
    <details class="add"><summary>+ Add a standard</summary><div><input id="nsS" placeholder="Section (Food, Guest, Brand, Clean, Business)" maxlength="30"><input id="nsT" placeholder="What good looks like" maxlength="160"><button class="btn" id="nsA">Add</button></div></details>`);
  sub(onSnapshot(collection(db,'frStandards'),async s=>{let rows=s.docs.map(dd);
    if(!rows.length&&!window.__frStd){window.__frStd=1;for(const [i,x] of STD_DEFAULT.entries())await addDoc(collection(db,'frStandards'),{sec:x[0],text:x[1],order:i});return;}
    rows.sort((a,b)=>(a.order??99)-(b.order??99));const secs=[...new Set(rows.map(r=>r.sec))];
    $('#stl').innerHTML=secs.map(sc=>`<div class="sec">${esc(sc)}</div><div class="card">${rows.filter(r=>r.sec===sc).map(r=>`<div class="ih" style="padding:6px 0;border-top:1px solid var(--line)"><span>${esc(r.text)}</span><button class="x" data-rs="${r.id}">✕</button></div>`).join('')}</div>`).join('');}));
  sub(onSnapshot(collection(db,'frVisits'),s=>{const v=s.docs.map(dd).sort((a,b)=>String(b.date).localeCompare(a.date)).slice(0,5);
    $('#vl').innerHTML=`<div class="card"><b>Recent store visits</b>${v.length?v.map(x=>`<div class="ih" data-go="frvisit" data-arg="${x.id}" style="padding:6px 0;border-top:1px solid var(--line)"><span>${esc(x.storeName||'')} · ${nice(x.date)}</span><b>${x.score}%</b></div>`).join(''):'<p class="mut small">No visits yet. Start one from a store\'s page.</p>'}<button class="btn ghost sm" data-go="frstores">Pick a store to visit</button></div>`;}));
  $('#stl').onclick=async e=>{const b=e.target.closest('[data-rs]');if(b&&confirm('Remove this standard? Past visits keep their scores.'))await deleteDoc(doc(db,'frStandards',b.dataset.rs));};
  $('#nsA').onclick=async()=>{const sec=$('#nsS').value.trim()||'Other',text=$('#nsT').value.trim();if(!text)return;await addDoc(collection(db,'frStandards'),{sec,text,order:99});$('#nsT').value='';};
}
export function showVisit(arg){
  if(!isOwner())return deny();
  const isNew=String(arg||'').startsWith('new:'),storeId=isNew?arg.slice(4):null;
  setView(STYLE+topbar('Store visit',isNew?'frstore':'frstd')+'<div id="vv"><p class="mut">Loading…</p></div>');
  (async()=>{
    let v;if(isNew){const st=await getDoc(doc(db,'frStores',storeId));let std=(await getDocs(collection(db,'frStandards'))).docs.map(dd).sort((a,b)=>(a.order??99)-(b.order??99));
      if(!std.length){std=STD_DEFAULT.map((x,i)=>({sec:x[0],text:x[1],order:i}));for(const x of std)await addDoc(collection(db,'frStandards'),x);}
      v={storeId,storeName:st.exists()?st.data().name:'',date:todayS(),by:S.me,items:std.map(x=>({sec:x.sec,text:x.text,r:'',note:''})),notes:''};}
    else{const s=await getDoc(doc(db,'frVisits',arg));if(!s.exists()){$('#vv').innerHTML='<p class="mut">Visit not found.</p>';return;}v=s.data();}
    const score=()=>{const g=v.items.filter(i=>i.r==='pass').length,b=v.items.filter(i=>i.r==='fail').length;return g+b?Math.round(g/(g+b)*100):0;};
    const draw=()=>{const secs=[...new Set(v.items.map(i=>i.sec))];
      $('#vv').innerHTML=`<div class="card"><b>${esc(v.storeName)}</b> · ${nice(v.date)} · ${esc(v.by||'')}<div style="font-size:30px;font-weight:900" id="vs">${score()}%</div><div class="small mut">Pass ÷ (pass + fix). N/A doesn't count.</div></div>
        ${secs.map(sc=>`<div class="sec">${esc(sc)}</div><div class="card">${v.items.map((i,ix)=>i.sec!==sc?'':`<div style="padding:8px 0;border-top:1px solid var(--line)"><div>${esc(i.text)}</div>
          <div class="fr-sc" style="margin-top:6px">${[['pass','✓ Pass'],['fail','✗ Fix'],['na','N/A']].map(([k,l])=>`<button data-ix="${ix}" data-r="${k}" class="${i.r===k?'on':''}">${l}</button>`).join('')}</div>
          ${i.r==='fail'?`<input data-nt="${ix}" placeholder="What needs fixing, and by when" maxlength="200" value="${esc(i.note)}" style="margin-top:6px">`:''}</div>`).join('')}</div>`).join('')}
        <div class="sec">Notes</div><textarea id="vn" rows="3" style="width:100%" maxlength="1000">${esc(v.notes||'')}</textarea>
        <button class="btn full" id="vsave">Save visit</button>${!isNew?'<button class="link" id="vdel">Delete visit</button>':''}`;};
    draw();
    $('#vv').onclick=async e=>{const b=e.target.closest('[data-r]');if(b){v.items[b.dataset.ix].r=b.dataset.r;v.notes=$('#vn').value;draw();return;}
      if(e.target.id==='vsave'){v.notes=$('#vn').value.trim();v.score=score();if(isNew)await addDoc(collection(db,'frVisits'),{...v,at:serverTimestamp()});else await setDoc(doc(db,'frVisits',arg),v);
        document.querySelector(isNew?'[data-go=frstore]':'[data-go=frstd]').dataset.arg=v.storeId;document.querySelector('.top .back').click();}
      if(e.target.id==='vdel'&&confirm('Delete this visit?')){await deleteDoc(doc(db,'frVisits',arg));document.querySelector('.top .back').click();}};
    $('#vv').oninput=e=>{const n=e.target.dataset.nt;if(n!==undefined)v.items[n].note=e.target.value;};
  })();
}

// ---------- Opening checklists (templates) ----------
export function showOpening(){
  if(!isOwner())return deny();
  let model='counter';
  setView(STYLE+topbar('Opening checklists','franchise')+`<p class="mut small">The steps every new store follows from signing to grand opening. Each store tracks its own progress on its page in Stores.</p>
    <div class="fr-sc" id="om" style="flex-wrap:wrap;margin-bottom:10px">${Object.keys(OPEN).map(k=>`<button data-m="${k}" class="${k===model?'on':''}">${OPEN[k].name.replace(' inside a host business','')}</button>`).join('')}</div><div id="ol"></div>`);
  const draw=()=>{const t=openTasks(model),secs=[...new Set(t.map(x=>x.sec))];
    $('#ol').innerHTML=`<div class="card"><b>${esc(OPEN[model].name)}</b> · ${t.length} steps${secs.map(sc=>`<div class="small mut" style="margin-top:10px;font-weight:800">${esc(sc)}</div><ol style="margin:4px 0 0;padding-left:20px">${t.filter(x=>x.sec===sc).map(x=>`<li>${esc(x.text)}</li>`).join('')}</ol>`).join('')}</div>`;
    document.querySelectorAll('#om button').forEach(b=>b.classList.toggle('on',b.dataset.m===model));};
  $('#om').onclick=e=>{const b=e.target.closest('[data-m]');if(b){model=b.dataset.m;draw();}};draw();
}

// ---------- Franchise sales pipeline ----------
const STAGES=[['new','New lead'],['qualified','Qualified'],['fdd','FDD sent'],['discovery','Discovery day'],['ready','Ready to sign'],['signed','Signed'],['lost','Not a fit']];
const stageName=k=>(STAGES.find(s=>s[0]===k)||[,k])[1];
const canSignOn=l=>l.fddReceived?addDays(l.fddReceived,14):null;
export function showLeads(){
  if(!isOwner())return deny();
  setView(STYLE+topbar('Franchise sales','franchise')+`<div class="card small"><b>The 14-day rule</b><div class="mut">A buyer must have the FDD at least 14 calendar days before signing anything or paying you anything, deposits included. Log the date their signed FDD receipt (Item 23) says they got it; this page shows the first day they can sign.</div><div style="margin-top:6px"><b>No earnings talk.</b> <span class="mut">Unless your FDD has an Item 19 earnings section, don't share sales, profit or "what you could make" numbers with buyers, in person, by text or on the website.</span></div></div>
    <details class="add"><summary>+ Add a lead</summary><div><input id="lN" placeholder="Name" maxlength="60"><div class="two"><input id="lE" type="email" placeholder="Email" maxlength="80"><input id="lP" type="tel" placeholder="Phone" maxlength="20"></div>
    <input id="lM" placeholder="Market they want (e.g. St. Pete, Orlando)" maxlength="60"><div class="two"><select id="lK">${Object.keys(OPEN).map(k=>`<option value="${k}">${OPEN[k].name}</option>`).join('')}</select><input id="lC" inputmode="decimal" placeholder="Cash to invest ($)"></div>
    <div class="two"><input id="lS" placeholder="How they found BBL" maxlength="60"><input id="lB" placeholder="Broker (if any)" maxlength="60"></div><button class="btn" id="lA">Add lead</button></div></details><div id="ll"><p class="mut">Loading…</p></div>`);
  sub(onSnapshot(collection(db,'frLeads'),s=>{const rows=s.docs.map(dd);const t=todayS();
    $('#ll').innerHTML=STAGES.map(([k,n])=>{const L=rows.filter(r=>(r.stage||'new')===k);if(!L.length)return '';return `<div class="sec">${n} · ${L.length}</div>`+L.map(l=>{const sd=canSignOn(l);
      return `<div class="card" data-go="frlead" data-arg="${l.id}"><div class="ih"><b>${esc(l.name)}</b><span class="small mut">${esc(l.market||'')}</span></div>
        ${sd&&!['signed','lost'].includes(k)?`<div class="small">${sd<=t?'<span class="fr-pill ok">Can sign</span> since '+nice(sd):'<span class="fr-pill wait">Wait</span> can sign '+nice(sd)}</div>`:''}</div>`;}).join('');}).join('')||'<p class="mut">No leads yet.</p>';}));
  $('#lA').onclick=async()=>{const v=i=>$('#'+i).value.trim();if(!v('lN'))return;await addDoc(collection(db,'frLeads'),{name:v('lN'),email:v('lE'),phone:v('lP'),market:v('lM'),model:v('lK'),cash:num(v('lC')),source:v('lS'),broker:v('lB'),seller:S.me,stage:'new',created:todayS(),at:serverTimestamp(),log:[]});
    document.querySelector('details.add').open=false;document.querySelectorAll('details.add input').forEach(i=>i.value='');};
}
export function showLead(id){
  if(!isOwner())return deny();
  setView(STYLE+topbar('Lead','frleads')+'<div id="ld"><p class="mut">Loading…</p></div>');
  let l=null;
  sub(onSnapshot(doc(db,'frLeads',id),s=>{if(!s.exists()){$('#ld').innerHTML='<p class="mut">Lead removed.</p>';return;}l=s.data();draw();}));
  const draw=()=>{const sd=canSignOn(l),t=todayS();
    $('#ld').innerHTML=`<div class="card"><h3 style="margin:0">${esc(l.name)}</h3><div class="mut small">${esc(l.market||'')} · ${esc(MODEL_NAME(l.model))}${l.cash?' · '+money0(l.cash)+' to invest':''}${l.source?' · via '+esc(l.source):''}${l.broker?' · broker '+esc(l.broker):''}</div>
      ${l.email?`<a href="mailto:${esc(l.email)}">${esc(l.email)}</a> `:''}${l.phone?`<a href="tel:${esc(l.phone)}">${esc(l.phone)}</a>`:''}</div>
      <div class="sec">Stage</div><div class="fr-sc" style="flex-wrap:wrap">${STAGES.map(([k,n])=>`<button data-st="${k}" class="${(l.stage||'new')===k?'on':''}">${n}</button>`).join('')}</div>
      <div class="sec">FDD</div><div class="card"><label class="small mut">Date they received the FDD (from their signed receipt)</label><input type="date" id="fr" value="${esc(l.fddReceived||'')}">
        ${sd?`<div style="margin-top:8px">${sd<=t?`<span class="fr-pill ok">Can sign and pay</span> on or after ${nice(sd)}`:`<span class="fr-pill wait">Not yet</span> No signing or payments before <b>${nice(sd)}</b> (${Math.ceil((new Date(sd)-new Date(t))/864e5)} days)`}</div>`:'<div class="small mut" style="margin-top:6px">Not sent yet.</div>'}
        <label class="small mut" style="display:block;margin-top:10px">FDD version / issue date sent</label><input id="fv" placeholder="e.g. 2027 FDD, issued Mar 1" maxlength="60" value="${esc(l.fddVersion||'')}">
        <div class="small mut" style="margin-top:6px">If you change the franchise agreement's terms yourself after sending it, they need the final version at least 7 days before signing. Ask your attorney.</div></div>
      <div class="sec">Notes & follow-ups</div><div class="card"><textarea id="ln" rows="2" style="width:100%" placeholder="Call notes, next step…" maxlength="500"></textarea><button class="btn ghost sm" id="lAdd">Add note</button>
        ${(l.log||[]).slice().reverse().map(x=>`<div style="border-top:1px solid var(--line);padding:6px 0"><div class="small mut">${nice(x.d)} · ${esc(x.by||'')}</div>${esc(x.t)}</div>`).join('')}</div>
      <button class="link" id="ldel">Delete lead</button>`;};
  $('#ld').onclick=async e=>{const b=e.target.closest('[data-st]');
    if(b){const k=b.dataset.st,sd=canSignOn(l);
      if(['ready','signed'].includes(k)&&(!sd||sd>todayS())){alert(sd?`Not yet. They can sign or pay on or after ${nice(sd)} (14 days after receiving the FDD).`:'Log the date they received the FDD first. They need it 14 days before signing or paying.');return;}
      await updateDoc(doc(db,'frLeads',id),{stage:k,log:[...(l.log||[]),{d:todayS(),by:S.me,t:'Moved to '+stageName(k)}]});
      if(k==='signed'&&confirm('Add them to Stores now?')){const r=await addDoc(collection(db,'frStores'),{name:'BBL '+(l.market||l.name),type:'franchise',model:l.model||'counter',owner:l.name,email:l.email||'',phone:l.phone||'',city:l.market||'',status:'signed',at:serverTimestamp()});
        const g=document.createElement('button');g.dataset.go='frstore';g.dataset.arg=r.id;g.hidden=true;document.body.appendChild(g);g.click();g.remove();}
      return;}
    if(e.target.id==='lAdd'){const t=$('#ln').value.trim();if(!t)return;await updateDoc(doc(db,'frLeads',id),{log:[...(l.log||[]),{d:todayS(),by:S.me,t}]});}
    if(e.target.id==='ldel'&&confirm('Delete this lead?')){await deleteDoc(doc(db,'frLeads',id));document.querySelector('.top .back').click();}};
  $('#ld').onchange=async e=>{if(e.target.id==='fr'){const d=e.target.value;await updateDoc(doc(db,'frLeads',id),{fddReceived:d,...(d&&['new','qualified'].includes(l.stage||'new')?{stage:'fdd'}:{}),log:[...(l.log||[]),{d:todayS(),by:S.me,t:d?'FDD received '+nice(d):'FDD date cleared'}]});}
    if(e.target.id==='fv')await updateDoc(doc(db,'frLeads',id),{fddVersion:e.target.value.trim()});};
}

// ---------- Ops manual (compiled live from the app) ----------
export function showManual(){
  if(!isOwner())return deny();
  setView(STYLE+topbar('Ops manual','franchise')+`<p class="mut small noprint">Put together from your recipe cards, how-to cards, checklists and brand standards, so it stays current as you update them. No costs or prices are included. Print or save as PDF to hand to a franchisee.</p>
    <button class="btn full noprint" id="pr">Print / save as PDF</button><div id="man" style="margin-top:12px"><p class="mut">Building…</p></div>`);
  $('#pr').onclick=()=>window.print();
  (async()=>{
    const [tr,li,sd]=await Promise.all([getDocs(collection(db,'training')),getDocs(collection(db,'listItems')),getDocs(collection(db,'frStandards'))]);
    const cards=tr.docs.map(dd).filter(c=>c.active!==false),recipes=cards.filter(c=>c.type==='recipe').sort((a,b)=>String(a.title).localeCompare(b.title)),sops=cards.filter(c=>c.type!=='recipe').sort((a,b)=>String(a.title).localeCompare(b.title));
    const items=li.docs.map(dd).filter(i=>i.active!==false),list=sc=>items.filter(i=>i.scope===sc).sort((a,b)=>(a.at?.seconds||0)-(b.at?.seconds||0));
    let std=sd.docs.map(dd).sort((a,b)=>(a.order??99)-(b.order??99));if(!std.length)std=STD_DEFAULT.map(x=>({sec:x[0],text:x[1]}));
    const lines=t=>String(t||'').split('\n').filter(x=>x.trim());
    const ch=[['Welcome & the brand',`<p>Welcome to <b>{{brand.name}}</b>. Our tagline is <b>#{{brand.tagline}}</b>. This manual is how every BBL runs, so a guest gets the same biscuit at every store.</p>
        <h3>Colors</h3><p><span class="fr-sw" style="background:{{brand.colors.ink}}"></span>Ink {{brand.colors.ink}}</p><p><span class="fr-sw" style="background:{{brand.colors.butter}}"></span>Butter {{brand.colors.butter}}</p><p><span class="fr-sw" style="background:{{brand.colors.page}}"></span>Page {{brand.colors.page}}</p>
        <h3>Using the name and logo</h3><ul><li>Use only the approved logo files, unchanged.</li><li>Social handles, signs and menus follow the brand guide and are approved by BBL before use.</li></ul>`],
      ['Brand standards',std.length?[...new Set(std.map(s=>s.sec))].map(sc=>`<h3>${esc(sc)}</h3><ul>${std.filter(s=>s.sec===sc).map(s=>`<li>${esc(s.text)}</li>`).join('')}</ul>`).join(''):'<p>Set these in Brand standards.</p>'],
      ['Daily routines',[['opening','Opening'],['closing','Closing'],['cleaning','Cleaning']].map(([k,n])=>`<h3>${n}</h3>${list(k).length?`<ol>${list(k).map(i=>`<li>${esc(i.text)}</li>`).join('')}</ol>`:'<p><i>Not written yet.</i></p>'}`).join('')],
      ['How-to procedures',sops.length?sops.map(c=>`<h3>${esc(c.title)}</h3>${lines(c.steps).length?`<ol>${lines(c.steps).map(x=>`<li>${esc(x.replace(/^\s*\d+[.)]\s*/,''))}</li>`).join('')}</ol>`:''}${c.notes?`<p>${esc(c.notes)}</p>`:''}`).join(''):'<p><i>Add how-to cards in Recipes/Training.</i></p>'],
      ['Recipes',recipes.length?recipes.map(c=>`<h3>${esc(c.title)}</h3>${c.yield?`<p><b>Makes:</b> ${esc(c.yield)}</p>`:''}${lines(c.ingredients).length?`<ul>${lines(c.ingredients).map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:''}${lines(c.steps).length?`<ol>${lines(c.steps).map(x=>`<li>${esc(x.replace(/^\s*\d+[.)]\s*/,''))}</li>`).join('')}</ol>`:''}${c.notes?`<p><i>${esc(c.notes)}</i></p>`:''}`).join(''):'<p><i>Add recipes in Recipes/Training.</i></p>'],
      ['Food safety',`<ul><li>Hot holding at 135°F or above; cold holding at 41°F or below.</li><li>Log temperatures in the app's Temp Log every shift.</li><li>Label and date all prep (Labels in the app); first in, first out.</li><li>A Certified Food Protection Manager is on staff; all food handlers are trained.</li><li>Follow your state and county health code. Where it's stricter than this manual, the code wins.</li></ul>`],
      ['Opening a new store',Object.keys(OPEN).map(k=>`<h3>${esc(OPEN[k].name)}</h3><ol>${openTasks(k).map(t=>`<li>${esc(t.text)}</li>`).join('')}</ol>`).join('')]];
    $('#man').innerHTML=`<div class="fr-man"><div class="fr-cover"><div style="letter-spacing:2px;font-size:13px">{{brand.name}}</div><h1>Operations Manual</h1><div>Confidential · for licensed franchisees only</div><div class="small" style="opacity:.7;margin-top:8px">Version ${new Date().toLocaleDateString([], {month:'long',day:'numeric',year:'numeric'})}</div></div>
      <h2>Contents</h2><ol>${ch.map(c=>`<li>${c[0]}</li>`).join('')}</ol>${ch.map((c,i)=>`<h2>${i+1}. ${c[0]}</h2>${c[1]}`).join('')}</div>`;
  })().catch(e=>{$('#man').innerHTML=`<p class="mut">Couldn't build the manual: ${esc(e.message)}</p>`;});
}

// ---------- Compliance calendar ----------
const anniv=(d,years)=>{if(!d)return null;const [y,mo,da]=d.split('-').map(Number);return new Date(y+years,mo-1,da).toLocaleDateString('en-CA');};
const nextAnniv=(d,t)=>{if(!d)return null;let n=1,x=anniv(d,1);while(x<t){n++;x=anniv(d,n);}return x;};
export function showCompliance(){
  if(!isOwner())return deny();
  setView(STYLE+topbar('Compliance calendar','franchise')+`<p class="mut small">Dates the franchise company can't miss. Fill in the dates you know; the calendar works out what's due. Check every date with your attorney.</p>
    <div class="card" id="cset"></div><div id="cl"><p class="mut">Loading…</p></div>`);
  let c={fye:'12-31',states:[]},stores=[],visits=[];
  const events=()=>{const t=todayS(),E=[],Y=Number(t.slice(0,4));
    const fyeOf=y=>`${y}-${c.fye||'12-31'}`;let fy=fyeOf(Y-1);if(addDays(fy,120)<t)fy=fyeOf(Y);
    if(!c.fddIssued)E.push({d:t,t:'FDD not issued yet',w:'Once your attorney issues the FDD, enter the date below. The yearly update, quarterly checks and audit dates then show up here.',todo:1});
    if(c.fddIssued){
    E.push({d:addDays(fy,1),t:'Start year-end close and audit with your CPA',w:'FDD Item 21 needs the new financial statements.'});
    E.push({d:addDays(fy,120),t:'Annual FDD update must be done',w:'Within 120 days after fiscal year end. After that date, only the new FDD may be used.'});
    E.push({d:addDays(fy,90),t:'Marketing fund yearly summary to franchisees',w:'Your target date: what came in and what it paid for.'});
    // quarterly material change reviews (fiscal quarters)
    for(let q=1;q<=4;q++){const [mm,dd2]=(c.fye||'12-31').split('-').map(Number);const d=new Date(Number(fy.slice(0,4)),mm+q*3,1);d.setDate(0);const qe=d.toLocaleDateString('en-CA');
      E.push({d:addDays(qe,30),t:`Quarterly check for material changes (quarter ending ${nice(qe)})`,w:'New lawsuit, management change, fee change, etc. Ask your attorney whether the FDD needs an amendment.'});}
    }
    if(c.flFiled)E.push({d:nextAnniv(c.flFiled,t),t:'Renew Florida franchise exemption (FDACS, $100)',w:'Good for 1 year from filing. Renew before it lapses.'});
    else E.push({d:t,t:'Florida franchise exemption not filed yet',w:'File before offering franchises in Florida. Enter the filing date below once done.',todo:1});
    (c.states||[]).forEach(s=>s.renew&&E.push({d:s.renew,t:`${s.st} franchise registration renewal`,w:'Registration states renew yearly.'}));
    if(c.tmReg){const s8=anniv(c.tmReg,5);if(s8>=t||anniv(c.tmReg,6)>=t)E.push({d:s8,t:'Trademark: Section 8 declaration window opens',w:`Must be filed between the 5th and 6th anniversary of registration (by ${nice(anniv(c.tmReg,6))}).`});
      let k=1;while(anniv(c.tmReg,10*k)<t)k++;E.push({d:anniv(c.tmReg,10*k-1),t:'Trademark renewal window opens',w:`Renew every 10 years; due by ${nice(anniv(c.tmReg,10*k))}.`});}
    else E.push({d:t,t:'Trademark registration date not entered',w:'Add it below once the USPTO registers your mark.',todo:1});
    stores.filter(s=>s.type!=='company'&&s.status!=='closed').forEach(s=>{
      if(s.insExp)E.push({d:s.insExp,t:`${s.name}: insurance expires`,w:'Ask for the renewed certificate naming BBL as additional insured.'});
      if(s.signedOn&&s.termYears){const end=addDays(s.signedOn,Math.round(s.termYears*365.25));E.push({d:addDays(end,-180),t:`${s.name}: agreement ends ${nice(end)}`,w:'Start the renewal conversation (check the notice period in the agreement).'});}});
    stores.filter(s=>s.status==='open').forEach(s=>{const last=visits.filter(v=>v.storeId===s.id).map(v=>v.date).sort().pop();E.push({d:last?addDays(last,90):t,t:`${s.name}: store visit due`,w:last?`Last visit ${nice(last)} (aim for every 3 months)`:'No visit yet.',go:'frstore',arg:s.id});});
    return E.sort((a,b)=>a.d.localeCompare(b.d));};
  const draw=()=>{const t=todayS(),E=events(),soon=addDays(t,60);
    $('#cset').innerHTML=`<b>Your dates</b><div class="two" style="margin-top:6px"><label class="small">Fiscal year ends (MM-DD)<input id="cF" value="${esc(c.fye||'12-31')}" maxlength="5"></label><label class="small">Florida exemption filed<input id="cFl" type="date" value="${esc(c.flFiled||'')}"></label></div>
      <div class="two"><label class="small">Trademark registered (USPTO)<input id="cT" type="date" value="${esc(c.tmReg||'')}"></label><label class="small">FDD first issued<input id="cI" type="date" value="${esc(c.fddIssued||'')}"></label></div>
      <div class="small" style="margin-top:6px"><b>Registration states</b> ${(c.states||[]).map((s,i)=>`<span class="fr-pill">${esc(s.st)} · renews ${nice(s.renew)} <button class="x" data-xs="${i}">✕</button></span>`).join(' ')||'<span class="mut">None (Florida only)</span>'}</div>
      <div class="two"><input id="cS" placeholder="State (e.g. CA)" maxlength="2"><input id="cR" type="date" title="Renewal date"></div><button class="btn ghost sm" id="cAdd">+ Add state</button> <button class="btn sm" id="cSave">Save dates</button>`;
    $('#cl').innerHTML=`<div class="sec">Coming up</div>`+E.map(e=>{const cls=e.todo?'wait':e.d<t?'bad':e.d<=soon?'wait':'';return `<div class="card" ${e.go?`data-go="${e.go}" data-arg="${e.arg}"`:''}><div class="ih"><b>${esc(e.t)}</b><span class="fr-pill ${cls}">${e.todo?'To do':e.d<t?'Overdue':nice(e.d)}</span></div><div class="small mut">${esc(e.w)}</div></div>`;}).join('');};
  sub(onSnapshot(doc(db,'frSettings','compliance'),s=>{c={fye:'12-31',states:[],...(s.exists()?s.data():{})};draw();}));
  sub(onSnapshot(collection(db,'frStores'),s=>{stores=s.docs.map(dd);draw();}));
  sub(onSnapshot(collection(db,'frVisits'),s=>{visits=s.docs.map(dd);draw();}));
  $('#cset').onclick=async e=>{
    if(e.target.id==='cSave'){const f=$('#cF').value.trim();if(!/^\d{2}-\d{2}$/.test(f)){alert('Fiscal year end as MM-DD, e.g. 12-31');return;}await setDoc(doc(db,'frSettings','compliance'),{fye:f,flFiled:$('#cFl').value,tmReg:$('#cT').value,fddIssued:$('#cI').value},{merge:true});}
    if(e.target.id==='cAdd'){const st=$('#cS').value.trim().toUpperCase(),r=$('#cR').value;if(!st||!r)return;await setDoc(doc(db,'frSettings','compliance'),{states:[...(c.states||[]),{st,renew:r}]},{merge:true});}
    const x=e.target.closest('[data-xs]');if(x){const a=[...(c.states||[])];a.splice(Number(x.dataset.xs),1);await setDoc(doc(db,'frSettings','compliance'),{states:a},{merge:true});}};
}
