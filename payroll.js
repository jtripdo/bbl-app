// Back Office → Payroll. Step 1: the pay-period hours report for the bookkeeper (email or download).
// Step 2: when the bookkeeper sends the finished payroll back, upload it (photos or PDF), check what was
// read, and save. Saved payroll is what the P&L uses for wages, owner pay, tips and employer taxes.
import {$,esc,setView,topbar,growthApi,S} from './core.js';

const money=n=>'$'+(Number(n)||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const lbl=s=>s?new Date(s+'T12:00:00').toLocaleDateString([], {month:'short',day:'numeric'}):'';
const owner=()=>S.role==='owner';
const add=(k,n)=>new Date(Date.parse(k+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
let R=null;

export async function showPayroll(){
  setView(topbar('Payroll','bo')+`<p class="mut small">Hours come from the Time Clock. Send them to your bookkeeper, then record the finished payroll they send back so the P&amp;L has the real numbers.</p>
    <div class="sec">1 · Hours for the bookkeeper</div><div id="prRep"><p class="mut">Loading…</p></div>
    ${owner()?`<div class="sec">2 · Record the finished payroll</div><div class="card"><p class="small mut" style="margin-top:0">Upload the payroll register or summary your bookkeeper sends back (photos or a PDF). You'll check every number before it's saved.</p>
      <label class="btn full" style="cursor:pointer">📄 Upload finished payroll<input type="file" id="prFile" accept="image/*,application/pdf" multiple hidden></label><div id="prMsg" class="small mut" style="margin-top:6px"></div></div>
      <div id="prReview"></div><div class="sec">Recorded payrolls</div><div id="prRuns"><p class="mut small">Loading…</p></div>`:''}`);
  loadReport();
  if(owner()){$('#prFile').onchange=upload;loadRuns();}
}

async function loadReport(from,to){
  try{R=await growthApi('payReport',from?{from,to}:{});}catch(e){$('#prRep').innerHTML=`<p class="bad">${esc(e.message)}</p>`;return;}
  $('#prRep').innerHTML=`<div class="card"><div style="display:flex;justify-content:space-between;align-items:center"><b>${lbl(R.from)} – ${lbl(R.to)}</b><span><button class="link" id="prPrev">‹ Prev</button> <button class="link" id="prNext">Next ›</button></span></div>
    ${R.sent?`<div class="small good">✓ Sent to ${esc(R.sent.to)} ${new Date(R.sent.at).toLocaleDateString()} by ${esc(R.sent.by)}</div>`:''}
    ${R.open?`<div class="small warn">${R.open} shift${R.open>1?'s are':' is'} still clocked in. Fix in Time Clock before sending.</div>`:''}
    ${(R.long||[]).map(x=>`<div class="small warn">⚠︎ ${esc(x.name)}'s shift on ${lbl(x.day)} shows ${x.hours} hours. That's a missed clock-out, so it's left out of these numbers. Fix it in Time Clock (tap Fix on that shift), then come back.</div>`).join('')}
    ${R.missingRate.length?`<div class="small warn">No pay rate for: ${R.missingRate.map(esc).join(', ')} (Time Clock → Pay rates).</div>`:''}
    <table class="bo-t" style="margin-top:8px"><tr><th>Name</th><th class="r">Reg</th><th class="r">OT</th><th class="r">Gross</th><th class="r">Tips</th></tr>
    ${R.staff.map(p=>`<tr><td>${esc(p.name)}<div class="small mut">${money(p.rate)}/hr${p.fixed?` · ${p.fixed} fixed shift${p.fixed>1?'s':''}`:''}</div>${p.minWage?`<div class="small warn">⚠︎ ${esc(p.minWage)}</div>`:''}</td><td class="r">${p.regHours}</td><td class="r">${p.otHours||''}</td><td class="r">${money(p.gross)}</td><td class="r">${money(p.tips)}</td></tr>`).join('')||'<tr><td colspan="5" class="small mut">No shifts in this period.</td></tr>'}
    <tr><td><b>Total</b></td><td class="r"><b>${R.totals.regHours}</b></td><td class="r"><b>${R.totals.otHours||''}</b></td><td class="r"><b>${money(R.totals.gross)}</b></td><td class="r"><b>${R.totals.tips==null?'—':money(R.totals.tips)}</b></td></tr></table>
    ${R.owners.length?`<div class="small mut">Owners (salary, hours for reference): ${R.owners.map(o=>`${esc(o.name)} ${o.hours} hrs`).join(', ')}</div>`:''}
    <div class="small mut" style="margin-top:4px">Overtime is time-and-a-half past 40 hours in a workweek. ${R.tipMethod==='hours'?'Card tips are split by hours among staff marked for tips.':'Tips aren\'t split in the app.'}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button class="btn ghost sm" id="prCsv">⬇︎ Spreadsheet</button>${owner()?`<button class="btn sm" id="prSend">✉︎ Email to bookkeeper</button>`:''}</div>
    ${owner()?`<input id="prNote" placeholder="Note to the bookkeeper (optional)" maxlength="500" style="margin-top:8px">`:''}<div id="prSMsg" class="small"></div></div>`;
  $('#prPrev').onclick=()=>loadReport(add(R.from,-14),add(R.from,-1));
  $('#prNext').onclick=()=>loadReport(add(R.to,1),add(R.to,14));
  $('#prCsv').onclick=()=>{const q=v=>`"${String(v??'').replace(/"/g,'""')}"`;if((R.long||[]).length&&!confirm('A shift with a missed clock-out is left out of these numbers. Download anyway?'))return;const m=n=>(Number(n)||0).toFixed(2);const rows=[['Employee','Pay rate','Regular hours','Overtime hours','Regular pay','Overtime pay (1.5x)','Gross pay','Card tips'],...R.staff.map(p=>[p.name,m(p.rate),p.regHours,p.otHours,m(p.regPay),m(p.otPay),m(p.gross),m(p.tips)]),['TOTAL','',R.totals.regHours,R.totals.otHours,'','',m(R.totals.gross),R.totals.tips==null?'':m(R.totals.tips)]];
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([rows.map(r=>r.map(q).join(',')).join('\r\n')],{type:'text/csv'}));a.download=`BBL-payroll-${R.from}-to-${R.to}.csv`;a.click();};
  if($('#prSend'))$('#prSend').onclick=async e=>{
    if(!R.accountantEmail){$('#prSMsg').innerHTML='<span class="warn">Add your bookkeeper\'s email in Time Clock → Pay rates &amp; settings.</span>';return;}
    if(!confirm(`Email these hours to ${R.accountantEmail}?`))return;
    e.target.disabled=true;$('#prSMsg').textContent='Sending…';
    try{R=await growthApi('paySend',{from:R.from,to:R.to,note:$('#prNote').value});loadReport(R.from,R.to);}catch(err){$('#prSMsg').innerHTML=`<span class="bad">${esc(err.message)}</span>`;e.target.disabled=false;}};
}

// ---------- recording the finished payroll ----------
function fileData(f){return new Promise((ok,bad)=>{
  if(f.type==='application/pdf'){if(f.size>9e6)return bad(new Error('That PDF is over 9 MB. Send the summary pages only.'));const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=()=>bad(new Error('Couldn\'t open that PDF.'));r.readAsDataURL(f);return;}
  const u=URL.createObjectURL(f),i=new Image();i.onload=()=>{const k=Math.min(1,2000/Math.max(i.width,i.height));const c=document.createElement('canvas');c.width=Math.round(i.width*k);c.height=Math.round(i.height*k);c.getContext('2d').drawImage(i,0,0,c.width,c.height);URL.revokeObjectURL(u);ok(c.toDataURL('image/jpeg',0.85));};i.onerror=()=>bad(new Error('Couldn\'t open that photo.'));i.src=u;});}

async function upload(e){
  const files=[...e.target.files].slice(0,6);e.target.value='';if(!files.length)return;
  $('#prMsg').innerHTML='<b>Reading the payroll…</b> about 20–40 seconds.';
  try{const data=await Promise.all(files.map(fileData));const run=await growthApi('payRead',{files:data.map(d=>({data:d}))});$('#prMsg').textContent='';review(run);}
  catch(err){$('#prMsg').innerHTML=`<span class="bad">${esc(err.message)}</span>`;}
}

const F=[['regularPay','Regular'],['overtimePay','Overtime'],['otherPay','Other'],['tips','Tips'],['grossPay','Gross'],['employeeTaxes','Taxes withheld'],['netPay','Net']];
function review(run){
  const inp=(k,v)=>`<input data-k="${k}" inputmode="decimal" value="${v||0}" style="width:100%;margin-top:2px">`;
  $('#prReview').innerHTML=`<div class="card" style="margin-top:10px;border:2px solid #F4B931"><b>Check before saving</b>
    ${run.checks.length?`<div class="warn small" style="margin:6px 0">${run.checks.map(c=>'⚠︎ '+esc(c)).join('<br>')}</div>`:'<div class="good small">✓ Totals add up.</div>'}
    <label class="small mut" style="display:block;margin-top:6px">Pay period from<input type="date" id="rvFrom" value="${run.periodFrom}" style="width:100%"></label><label class="small mut" style="display:block">to<input type="date" id="rvTo" value="${run.periodTo}" style="width:100%"></label>
    <label class="small mut" style="display:block">Pay date<input type="date" id="rvPay" value="${run.payDate}" style="width:100%"></label>
    ${run.people.map((p,i)=>`<div class="card" data-pp="${i}" style="margin-top:8px;background:transparent"><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><input data-k="name" value="${esc(p.name)}" placeholder="Name" style="flex:1;min-width:120px">
        <select data-k="uid"><option value="">Who is this?</option>${run.team.map(t=>`<option value="${t.uid}" ${t.uid===p.uid?'selected':''}>${esc(t.name)}</option>`).join('')}</select>
        <select data-k="kind"><option value="staff" ${p.kind==='staff'?'selected':''}>Staff pay</option><option value="owner" ${p.kind==='owner'?'selected':''}>Owner pay</option></select></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:6px;margin-top:6px"><label class="small mut" style="display:block">Hours${inp('hours',p.hours)}</label>${F.map(([k,l])=>`<label class="small mut" style="display:block">${l}${inp(k,p[k])}</label>`).join('')}</div><button class="link small" data-rmp="${i}">Remove</button></div>`).join('')}
    <button class="btn ghost sm full" id="rvAdd" style="margin-top:8px">+ Add a person</button>${run.people.length?'':'<p class="small mut">The report was read, but no people came through. Tap Add a person for each one, or try uploading a clearer PDF or every page.</p>'}
    <div class="sec">Employer taxes (the business's share)</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:6px">${[['socialSecurity','Social Security'],['medicare','Medicare'],['futa','FUTA'],['suta','FL reemployment'],['other','Other']].map(([k,l])=>`<label class="small mut" style="display:block">${l}<input data-et="${k}" inputmode="decimal" value="${run.employerTaxes[k]||0}" style="width:100%;margin-top:2px"></label>`).join('')}</div>
    <div class="two" style="margin-top:6px"><label class="small mut" style="display:block">Benefits paid by business<input id="rvBen" inputmode="decimal" value="${run.benefits||0}" style="width:100%"></label><label class="small mut" style="display:block">Payroll service fees<input id="rvFee" inputmode="decimal" value="${run.fees||0}" style="width:100%"></label></div>
    <button class="btn full" id="rvSave" style="margin-top:10px">Save payroll</button> <button class="link" id="rvX">Cancel</button> <span id="rvMsg" class="small"></span></div>`;
  $('#prReview').scrollIntoView({behavior:'smooth'});
  $('#rvX').onclick=()=>{$('#prReview').innerHTML='';};
  const grab=()=>run.people.map((p,i)=>{const box=document.querySelector(`[data-pp="${i}"]`);const uid=box.querySelector('[data-k=uid]').value;const t=run.team.find(x=>x.uid===uid);const o={name:box.querySelector('[data-k=name]').value.trim()||(t?t.name:''),uid,kind:box.querySelector('[data-k=kind]').value,hours:Number(box.querySelector('[data-k=hours]').value)||0};F.forEach(([k])=>o[k]=Number(box.querySelector(`[data-k=${k}]`).value)||0);return o;});
  const keep=()=>{run.people=grab();run.periodFrom=$('#rvFrom').value;run.periodTo=$('#rvTo').value;run.payDate=$('#rvPay').value;document.querySelectorAll('[data-et]').forEach(x=>run.employerTaxes[x.dataset.et]=Number(x.value)||0);run.benefits=Number($('#rvBen').value)||0;run.fees=Number($('#rvFee').value)||0;run.checks=run.checks.filter(c=>!/^People add up/.test(c));};
  $('#rvAdd').onclick=()=>{keep();run.people.push({name:'',uid:'',kind:'staff',hours:0});review(run);};
  document.querySelectorAll('[data-rmp]').forEach(b=>b.onclick=()=>{keep();run.people.splice(+b.dataset.rmp,1);review(run);});
  $('#rvSave').onclick=async()=>{
    const people=grab().filter(p=>p.name||p.uid);
    const sum=people.reduce((a,p)=>a+p.grossPay,0);
    if(run.totalGross&&Math.abs(sum-run.totalGross)>1&&!confirm(`People add up to $${sum.toFixed(2)} but the report says $${Number(run.totalGross).toFixed(2)}. Save anyway?`))return;
    const unmatched=people.filter(p=>!p.uid&&p.kind==='staff'&&!/^All staff/.test(p.name)).map(p=>p.name);
    if(unmatched.length&&!confirm(`Not matched to your team: ${unmatched.join(', ')}. Save anyway?`))return;
    const employerTaxes={};document.querySelectorAll('[data-et]').forEach(x=>employerTaxes[x.dataset.et]=Number(x.value)||0);
    $('#rvMsg').textContent='Saving…';
    try{await growthApi('paySave',{run:{periodFrom:$('#rvFrom').value,periodTo:$('#rvTo').value,payDate:$('#rvPay').value,people,employerTaxes,benefits:Number($('#rvBen').value)||0,fees:Number($('#rvFee').value)||0}});$('#prReview').innerHTML='';loadRuns();}
    catch(err){$('#rvMsg').innerHTML=`<span class="bad">${esc(err.message)}</span>`;}};
}

async function loadRuns(){
  let list;try{list=await growthApi('payRuns');}catch(e){$('#prRuns').innerHTML=`<p class="bad small">${esc(e.message)}</p>`;return;}
  $('#prRuns').innerHTML=list.length?list.map(r=>{const t=r.totals;return `<details class="card" style="margin-bottom:8px"><summary style="display:flex;justify-content:space-between"><span><b>Paid ${lbl(r.payDate)}</b> <span class="small mut">${lbl(r.periodFrom)}–${lbl(r.periodTo)}</span></span><b>${money(t.gross+t.employerTaxes+t.benefits+t.fees)}</b></summary>
    <table class="bo-t">${[['Staff wages',t.staffWages],['Overtime',t.staffOvertime],['Tips paid out',t.tipsPaid],['Owner pay',t.ownerPay],['Employer payroll taxes',t.employerTaxes],['Benefits',t.benefits],['Payroll fees',t.fees]].filter(x=>x[1]).map(([a,b])=>`<tr><td>${a}</td><td class="r">${money(b)}</td></tr>`).join('')}</table>
    <div class="small mut">${r.people.length} people · saved by ${esc(r.savedBy)}</div><button class="link" data-rmrun="${r.id}">Delete this payroll</button></details>`;}).join(''):'<p class="mut small">None recorded yet.</p>';
  document.querySelectorAll('[data-rmrun]').forEach(b=>b.onclick=async()=>{if(!confirm('Delete this recorded payroll? The P&L goes back to estimates for that period.'))return;try{await growthApi('payRemove',{id:b.dataset.rmrun});loadRuns();}catch(e){alert(e.message);}});
}
