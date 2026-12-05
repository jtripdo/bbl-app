// Home screen "Today" card: what's happening today, at a glance, the moment the app opens.
import {db,S,esc,sub,today,dd,t12,collection,onSnapshot,query,where,doc} from './core.js';
import {icon} from './icons.js';

export function mountBrief(el,canSee){
  if(!el)return;
  const t=today();
  let events=[],quotes=[],cal=[],mail=0,closedToday=false;
  const day=new Date().getDay(),weekend=day===0||day===6;

  const nowHM=()=>{const n=new Date();return `${String(n.getHours()).padStart(2,'0')}:${String(n.getMinutes()).padStart(2,'0')}`;};
  const plus=(hm,h)=>{if(!hm)return '';const[a,b]=hm.split(':').map(Number);return a+h>=24?'23:59':`${String(a+h).padStart(2,'0')}:${String(b||0).padStart(2,'0')}`;};
  const live=(start,end,h)=>{const e=end||plus(start,h);return !e||(start&&e<start)||nowHM()<e;};
  const draw=()=>{
    if(!document.body.contains(el))return;
    const rows=[];
    if(weekend&&!closedToday&&nowHM()<'10:30')rows.push({ic:'sun',main:'Counter open 7–10:30 AM',sub:'Inside Pasta Packs',go:'today'});
    events.filter(e=>live(e.time,e.endTime,3)&&!(closedToday&&/pasta\s*packs/i.test(`${e.location||''} ${e.title||''}`))).forEach(e=>rows.push({ic:'calendar',time:e.time,main:e.title,sub:e.location||(e.popup?'Pop-up':''),go:'events'}));
    quotes.filter(q=>live(q.time,'',1)).forEach(q=>rows.push({ic:'chef',time:q.time,main:`Catering: ${q.company||q.name||'order'}`,
      sub:`${q.people?q.people+' people · ':''}${q.method==='delivery'?'Delivery':'Pickup'}${q.status==='paid'?'':' · not paid yet'}`,go:'boquote',warn:q.status!=='paid'}));
    cal.filter(c=>c.allDay||!c.start||(c.endDate&&c.endDate>t)||live(c.start,c.end,1)).forEach(c=>rows.push({ic:'users',time:c.allDay?'':c.start,main:`${(c.who||'').split(' ')[0]}: ${c.title}`,sub:c.allDay||!c.start?'All day':'',go:'ownercal'}));
    rows.sort((a,b)=>(a.time||'').localeCompare(b.time||''));
    const extra=mail?`<button class="link" data-go="inbox" style="display:block;margin-top:10px">${icon('mail',16)} ${mail} new email${mail>1?'s':''} to answer ›</button>`:'';
    el.innerHTML=`<div class="card" style="margin-bottom:14px">
      <div class="ih"><b style="font-size:1.15em">Happening today</b><button class="link small" data-go="today">Checklists ›</button></div>
      ${rows.length?rows.map(r=>`<button data-go="${r.go}" style="display:flex;gap:12px;align-items:center;width:100%;text-align:left;background:none;border:0;border-top:1px solid var(--line,rgba(127,127,127,.18));padding:10px 0;color:inherit;font:inherit;cursor:pointer">
        <span style="flex:none;opacity:.85">${icon(r.ic,20)}</span>
        <span style="flex:1;min-width:0"><span style="display:block">${esc(r.main)}</span>${r.sub?`<span class="small ${r.warn?'bad':'mut'}">${esc(r.sub)}</span>`:''}</span>
        ${r.time?`<span class="small mut" style="flex:none">${t12(r.time)}</span>`:''}</button>`).join('')
      :'<p class="mut small" style="margin:8px 0 0">Nothing on the schedule today.</p>'}${extra}</div>`;
  };
  draw();
  const tick=setInterval(()=>{if(!document.body.contains(el))return clearInterval(tick);draw();},60000);
  const skip=()=>{};
  sub(onSnapshot(doc(db,'site','closed'),d=>{closedToday=d.exists()&&(d.data().dates||[]).includes(t);draw();},skip));
  sub(onSnapshot(query(collection(db,'events'),where('date','==',t)),s=>{events=s.docs.map(dd).filter(e=>e.active!==false);draw();},skip));
  if(canSee('backoffice'))sub(onSnapshot(query(collection(db,'quotes'),where('date','==',t)),s=>{quotes=s.docs.map(dd).filter(q=>!q.archived&&q.status!=='paid'&&q.status!=='cancelled');draw();},skip));
  if(canSee('ownercal'))sub(onSnapshot(collection(db,'ownerCal'),s=>{cal=s.docs.map(dd).filter(c=>c.date&&c.date<=t&&(c.endDate||c.date)>=t);draw();},skip));
  if(canSee('inbox'))sub(onSnapshot(query(collection(db,'inbox'),where('status','==','new')),s=>{mail=s.size;draw();},skip));
}
