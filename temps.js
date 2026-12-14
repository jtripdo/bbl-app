// Temperature logs: coolers/freezers/hot holding checks with corrective actions,
// plus a cooling log (135°F → 70°F within 2 hours, → 41°F within 6 hours total).
// Temps are typed on a big on-screen keypad (with a minus key for freezers).
import {db,S,$,esc,sub,today,dd,setView,topbar,collection,doc,addDoc,updateDoc,onSnapshot,query,where,serverTimestamp,growthApi} from './core.js';

const DUE_HOURS=4;
const ACTIONS=['Adjusted the thermostat','Moved food to another unit','Discarded the food','Reheated to 165°F','Closed the door / checked the seal','Called for repair'];
// Unit types and their safe ranges.
const TYPES={cooler:{label:'Cooler',max:41},freezer:{label:'Freezer',max:0},hot:{label:'Hot holding',min:135}};
const isMgr=()=>S.role==='owner'||S.role==='manager';
const ok=(u,t)=>(u.min==null||t>=u.min)&&(u.max==null||t<=u.max);
const rangeTxt=u=>u.min!=null&&u.max!=null?`${u.min}–${u.max}°F`:u.max!=null?`${u.max}°F or below`:u.min!=null?`${u.min}°F or above`:'';
const hm=ms=>new Date(ms).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
const ago=ms=>{const m=Math.round((Date.now()-ms)/60000);return m<60?`${m} min ago`:`${Math.floor(m/60)} hr ${m%60} min ago`;};
const show=(el,on)=>{if(el)el.style.display=on?'':'none';};
const STYLE=`<style>
.tp-u{display:flex;align-items:center;gap:12px;background:var(--card);border-radius:16px;padding:14px;margin-bottom:8px;box-shadow:var(--shadow)}
.tp-u .t{flex:1}.tp-u .v{font-size:26px;font-weight:800}
.tp-u.bad{box-shadow:inset 4px 0 0 #ef8a6f,var(--shadow)}.tp-u.due{box-shadow:inset 4px 0 0 var(--acc),var(--shadow)}
.bad{color:#ef8a6f}.warn{color:var(--acc)}.good{color:var(--ok)}
.tp-sheet{position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;justify-content:center;z-index:50}
.tp-sheet>div{background:var(--bg);width:min(520px,calc(100vw / var(--tz,1)));border-radius:22px 22px 0 0;padding:18px 18px calc(16px + env(safe-area-inset-bottom));max-height:calc(94vh / var(--tz,1));overflow:auto}
.tp-big{font-size:46px;text-align:center;font-weight:800;background:var(--card);border-radius:16px;padding:10px;margin:8px 0;min-height:72px}
.tp-big.bad{color:#ef8a6f;box-shadow:inset 0 0 0 2px #ef8a6f}.tp-big.good{color:var(--ok)}
.tp-pad{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:8px 0}
.tp-pad button{font-size:26px;font-weight:700;padding:14px 0;border:0;border-radius:14px;background:var(--card2);color:var(--ink)}
.tp-pad button:active{transform:scale(.96)}
.tp-h td{padding:7px 4px;border-top:1px solid var(--line);font-size:14px;vertical-align:top}
.tp-add{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}
.tp-row{display:grid;grid-template-columns:1fr 70px 70px 34px;gap:6px;align-items:center;margin-bottom:6px}
.tp-row input{margin:0;padding:10px 8px}
</style>`;

export function lastByUnit(logs){const m={};logs.forEach(l=>{if(!m[l.unitId]||l.at>m[l.unitId].at)m[l.unitId]=l;});return m;}
export function unitStatus(u,last){if(!last)return 'due';if(!last.ok)return 'bad';if(Date.now()-last.at>DUE_HOURS*3600000)return 'due';return 'ok';}

// Next free name like "Cooler 3".
function nextName(units,type){
  const base=TYPES[type].label;let n=1;
  while(units.some(u=>u.name.toLowerCase()===`${base} ${n}`.toLowerCase()))n++;
  return `${base} ${n}`;
}
async function addUnit(units,type){
  const t=TYPES[type];
  await addDoc(collection(db,'tempUnits'),{name:nextName(units,type),type,min:t.min??null,max:t.max??null,active:true,by:S.me,at:serverTimestamp()});
}

export function showTemps(){
  setView(STYLE+topbar('Temperature Log')+`<p class="mut small">Check each unit at least every ${DUE_HOURS} hours. Coolers 41°F or below, freezers 0°F or below, hot holding 135°F or above. Tap a unit to log it.</p>
    <div id="units"><p class="mut">Loading…</p></div>
    <div class="sec">Cooling log</div><div id="cool"></div>
    <button class="btn ghost full" id="coolNew">+ Start cooling something</button>
    <div class="sec">Readings</div><input type="date" id="day" value="${today()}" style="width:100%;max-width:100%;box-sizing:border-box;display:block"><div id="hist"></div>
    ${isMgr()?`<details class="add" id="edit"><summary>Set up units (managers)</summary><div id="editBody"></div></details>`:''}`);
  let units=[],logs=[],cools=[];
  const day=()=>$('#day').value||today();
  const addButtons=()=>`<div class="tp-add">${Object.entries(TYPES).map(([k,t])=>`<button class="btn ${k==='cooler'?'':'ghost'} sm" data-add="${k}">+ ${t.label}</button>`).join('')}</div>`;
  const draw=()=>{
    if(!$('#units'))return;
    const last=lastByUnit(logs);
    const due=units.filter(u=>unitStatus(u,last[u.id])!=='ok').length;
    $('#units').innerHTML=units.length?(units.length>1?`<button class="btn full" id="all" style="margin-bottom:10px">Check all ${units.length} units${due?` · ${due} due`:''}</button>`:'')+units.map(u=>{const l=last[u.id],st=unitStatus(u,l);return `<div class="tp-u ${st==='ok'?'':st}" data-u="${u.id}"><div class="t"><b>${esc(u.name)}</b><div class="small ${st==='bad'?'bad':st==='due'?'warn':'mut'}">${rangeTxt(u)} · ${l?`${st==='bad'?'OUT OF RANGE · ':''}${ago(l.at)} by ${esc(l.by)}`:'No reading yet'}${st==='due'&&l?' · check due':''}</div></div><div class="v ${st==='bad'?'bad':''}">${l?l.temp+'°':'—'}</div></div>`;}).join('')+(isMgr()?`<p class="mut small" style="margin:14px 4px 0">Add another unit (rename, change ranges or remove them under <b>Set up units</b> at the bottom):</p>${addButtons()}`:'')
      :(isMgr()?`<div class="card"><b>Add your coolers, freezers and hot holding</b><p class="mut small">Tap once for each unit you have (e.g. tap Cooler three times for three coolers). You can rename them after.</p>${addButtons()}</div>`:'<p class="mut">No units yet. Ask a manager to set them up.</p>');
    const dl=logs.filter(l=>l.day===day()).sort((a,b)=>b.at-a.at);
    $('#hist').innerHTML=dl.length?`<div class="card"><table style="width:100%;border-collapse:collapse" class="tp-h">${dl.map(l=>`<tr><td>${hm(l.at)}</td><td>${esc(l.unitName)}${l.action?`<div class="small warn">${esc(l.action)}</div>`:''}</td><td class="${l.ok?'':'bad'}" style="text-align:right;font-weight:700">${l.temp}°F</td><td class="mut small" style="text-align:right">${esc(l.by)}</td></tr>`).join('')}</table></div>`:'<p class="mut small">No readings this day.</p>';
    const open=cools.filter(c=>c.status==='open');
    $('#cool').innerHTML=open.length?open.map(c=>{
      const at2=c.startAt+2*3600000,at6=c.startAt+6*3600000;
      const step=!c.check2?['2-hour check: must be 70°F or below',at2,'check2']:['Final check: must be 41°F or below',at6,'check6'];
      const late=Date.now()>step[1];
      return `<div class="tp-u ${late?'bad':''}"><div class="t"><b>${esc(c.item)}</b><div class="small mut">Started ${hm(c.startAt)} at ${c.startTemp}°F by ${esc(c.by)}${c.check2?` · 2 hr: ${c.check2.temp}°F`:''}</div><div class="small ${late?'bad':'warn'}">${step[0]} by ${hm(step[1])}${late?' · LATE':''}</div></div><button class="btn sm" data-ck="${c.id}" data-step="${step[2]}">Log</button></div>`;}).join(''):'<p class="mut small">Nothing cooling right now.</p>';
    if(isMgr()&&$('#editBody')&&!$('#editBody').contains(document.activeElement)){
      $('#editBody').innerHTML=(units.length?`<p class="mut small">Name · lowest °F · highest °F. Leave a box empty for no limit.</p>`+units.map(u=>`<div class="tp-row"><input data-en="${u.id}" value="${esc(u.name)}" maxlength="30"><input data-emin="${u.id}" inputmode="text" placeholder="min" value="${u.min??''}"><input data-emax="${u.id}" inputmode="text" placeholder="max" value="${u.max??''}"><button class="x" data-rm="${u.id}" aria-label="Remove">✕</button></div>`).join('')+`<button class="btn sm" id="esave">Save changes</button>`:'')
        +`<p class="small" style="margin-top:12px"><b>Add a unit</b></p>${addButtons()}`;
    }
  };
  // Add / rename / remove units.
  const manage=async e=>{
    const a=e.target.closest('[data-add]');
    if(a){a.disabled=true;await addUnit(units,a.dataset.add);a.disabled=false;return;}
    const rm=e.target.closest('[data-rm]');
    if(rm){const u=units.find(x=>x.id===rm.dataset.rm);if(u&&confirm(`Remove ${u.name}? Its past readings are kept.`))await updateDoc(doc(db,'tempUnits',u.id),{active:false});return;}
    if(e.target.id==='esave'){
      const num=v=>{v=String(v).trim().replace(/[−–]/g,'-');return v===''?null:Number(v);};
      for(const u of units){
        const n=document.querySelector(`[data-en="${u.id}"]`).value.trim(),mn=num(document.querySelector(`[data-emin="${u.id}"]`).value),mx=num(document.querySelector(`[data-emax="${u.id}"]`).value);
        if((mn!=null&&!isFinite(mn))||(mx!=null&&!isFinite(mx))){alert(`Check the numbers for ${u.name}.`);return;}
        await updateDoc(doc(db,'tempUnits',u.id),{name:n||u.name,min:mn,max:mx});
      }
      document.activeElement&&document.activeElement.blur();draw();alert('Saved.');
    }
  };
  if($('#editBody'))$('#editBody').onclick=manage;
  sub(onSnapshot(collection(db,'tempUnits'),s=>{units=s.docs.map(dd).filter(u=>u.active!==false).sort((a,b)=>(a.at?.seconds||0)-(b.at?.seconds||0));draw();}));
  const since=Date.now()-14*86400000;
  sub(onSnapshot(query(collection(db,'tempLogs'),where('at','>=',since)),s=>{logs=s.docs.map(dd);draw();}));
  sub(onSnapshot(query(collection(db,'coolLogs'),where('status','==','open')),s=>{cools=s.docs.map(dd);draw();}));
  $('#day').onchange=draw;
  const tick=setInterval(()=>{if(!document.getElementById('units'))return clearInterval(tick);draw();},60000);
  $('#units').onclick=e=>{
    if(e.target.closest('[data-add]')){manage(e);return;}
    if(e.target.id==='all'){checkAll(units.slice());return;}
    const r=e.target.closest('[data-u]');if(r)logReading(units.find(u=>u.id===r.dataset.u));
  };
  $('#coolNew').onclick=()=>sheet(`<h2 style="margin:0 0 8px">Start cooling</h2><input id="ci" placeholder="What is it? (e.g. Sausage gravy, 2 hotel pans)" maxlength="60"><p class="mut small" style="margin:6px 0 0">Starting temp (135°F or above)</p>${pad()}<button class="btn full" id="cgo">Start the clock</button>`,w=>{
    const k=keypad(w);
    w.querySelector('#cgo').onclick=async()=>{const item=w.querySelector('#ci').value.trim(),t=k.value();if(!item||t==null){alert('Enter the item and its starting temperature.');return;}
      await addDoc(collection(db,'coolLogs'),{item,startTemp:t,startAt:Date.now(),by:S.me,status:'open',day:today()});w.remove();};
  },false);
  $('#cool').onclick=e=>{const b=e.target.closest('[data-ck]');if(!b)return;const c=cools.find(x=>x.id===b.dataset.ck),step=b.dataset.step,limit=step==='check2'?70:41;
    sheet(`<h2 style="margin:0 0 4px">${esc(c.item)}</h2><p class="mut small">${step==='check2'?'Must be 70°F or below within 2 hours.':'Must be 41°F or below within 6 hours of the start.'}</p>${pad()}<button class="btn full" id="kgo">Save</button>`,w=>{
      const k=keypad(w);
      w.querySelector('#kgo').onclick=async()=>{const t=k.value();if(t==null){alert('Enter the temperature.');return;}const passed=t<=limit;
        const late=Date.now()>c.startAt+(step==='check2'?2:6)*3600000;
        let action='';
        if(!passed||late){action=prompt(`${!passed?`${t}°F is above ${limit}°F`:'This check is late'}. What did you do? (e.g. Reheated to 165°F and restarted, Discarded)`)||'';if(!action){alert('Please note what you did.');return;}}
        const upd={[step]:{temp:t,at:Date.now(),by:S.me,ok:passed&&!late,action}};
        if(step==='check6'||!passed||late)upd.status=passed&&!late?'done':'failed';
        await updateDoc(doc(db,'coolLogs',c.id),upd);w.remove();};
    });
  };
}

function sheet(html,bind,focus=false){
  const w=document.createElement('div');w.className='tp-sheet';
  w.innerHTML=`<div>${html}<button class="link full" data-x>Cancel</button></div>`;
  w.onclick=e=>{if(e.target===w||e.target.closest('[data-x]'))w.remove();};
  document.body.appendChild(w);bind(w);
  return w;
}

// On-screen keypad: works the same on every phone and has a minus key for freezers.
const pad=()=>`<div class="tp-big" id="kd">— °F</div><div class="tp-pad">${['1','2','3','4','5','6','7','8','9','−','0','⌫'].map(k=>`<button type="button" data-k="${k}">${k}</button>`).join('')}<button type="button" data-k="." style="grid-column:1/-1;font-size:18px;padding:10px 0">. (decimal)</button></div>`;
function keypad(w,onChange){
  let s='';
  const d=w.querySelector('#kd');
  const val=()=>{if(s===''||s==='-'||s==='.'||s==='-.')return null;const n=Number(s);return isFinite(n)?Math.round(n*10)/10:null;};
  const render=(first)=>{d.textContent=(s===''?'—':s.replace('-','−'))+' °F';if(!first&&onChange)onChange(val());};
  w.querySelector('.tp-pad').onclick=e=>{
    const b=e.target.closest('[data-k]');if(!b)return;const k=b.dataset.k;
    if(k==='⌫')s=s.slice(0,-1);
    else if(k==='−')s=s.startsWith('-')?s.slice(1):'-'+s;
    else if(k==='.'){if(!s.includes('.'))s+=(s===''||s==='-'?'0':'')+'.';}
    else if(s.replace(/[-.]/g,'').length<4&&!(s.includes('.')&&s.split('.')[1].length>=1))s+=k;
    render();
  };
  render(true);
  return {value:val,el:d};
}

// One reading. `next` (optional) is called after saving, for "Check all".
function logReading(u,next,pos){
  if(!u)return;
  sheet(`${pos?`<p class="mut small" style="margin:0">${pos}</p>`:''}<h2 style="margin:0 0 2px">${esc(u.name)}</h2><p class="mut small" style="margin:0">Safe: ${rangeTxt(u)}</p>
    ${pad()}
    <div id="act" style="display:none"><p class="bad small"><b>Out of range.</b> What did you do about it?</p>
      <select id="as"><option value="">Choose one…</option>${ACTIONS.map(a=>`<option>${esc(a)}</option>`).join('')}<option value="other">Something else…</option></select>
      <input id="ao" style="display:none" placeholder="What you did" maxlength="120"></div>
    <button class="btn full" id="tgo">${next?'Save & next':'Save reading'}</button>${next?'<button class="link" id="skip" style="display:block;margin:10px auto 0">Skip this one</button>':''}`,w=>{
    const act=w.querySelector('#act'),as=w.querySelector('#as'),ao=w.querySelector('#ao');
    const k=keypad(w,t=>{const bad=t!=null&&!ok(u,t);show(act,bad);k&&k.el.classList.toggle('bad',bad);k&&k.el.classList.toggle('good',t!=null&&!bad);});
    as.onchange=()=>show(ao,as.value==='other');
    const sk=w.querySelector('#skip');if(sk)sk.onclick=()=>{w.remove();next();};
    w.querySelector('#tgo').onclick=async()=>{
      const t=k.value();
      if(t==null){alert('Enter the temperature.');return;}
      const good=ok(u,t);
      const action=good?'':(as.value==='other'?ao.value.trim():as.value);
      if(!good&&!action){alert('Out of range: please choose what you did about it.');return;}
      w.querySelector('#tgo').disabled=true;
      const ref=await addDoc(collection(db,'tempLogs'),{unitId:u.id,unitName:u.name,temp:t,ok:good,action,min:u.min??null,max:u.max??null,by:S.me,at:Date.now(),day:today()});
      if(!good)growthApi('alert',{kind:'temps',id:ref.id}).catch(()=>{}); // phone alert to the team
      w.remove();
      if(next)next();
    };
  });
}

// Walk through every unit, one after another.
function checkAll(list){
  let i=0;
  const step=()=>{if(i>=list.length)return;const u=list[i];i++;logReading(u,i<list.length?step:null,`Unit ${i} of ${list.length}`);};
  step();
}
// END
