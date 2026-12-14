// AI Team (owners only): cards from the daily AI team run, approved one at a time.
import {overlay,db,S,$,esc,sub,dd,setView,topbar,collection,onSnapshot,doc,growthApi} from './core.js';

const PLAN='https://claude.ai/artifact/LwnuQvv3ARVa5AmsYtZnaj';
const TEAM=[
 ['Agent Manager','Checks every proposal before you see it'],
 ['General Manager','Operations, priorities, settling conflicts'],['Financial Director','Sales, food cost, labor, pricing, cash'],
 ['Growth Manager','More revenue, more visibility, BBL pushed out everywhere'],
 ['Marketing Director','Campaigns, promos, rewards, SEO, local'],['Social Media Manager','Content calendar, post drafts, trends'],
 ['Public Relations Manager','Press pitches, media list, story ideas, awards, press kit'],['Catering Sales Manager','Leads, quotes, follow-ups, offices'],
 ['Food & Beverage Director','Menu mix, new items, specials, suppliers'],['Executive Chef','Recipes, consistency, prep, food safety'],
 ['Front of House Manager','Ordering flow, kiosk, reviews, service'],['Purchasing & Inventory','Vendor prices, pars, waste'],
 ['People & Training','Schedules, overtime, training cards'],['Compliance & Risk','Permits, inspections, deadlines'],
 ['Franchise Development','The franchise roadmap'],
 ['Tech crew + QA','Carries out approved cards, checks results'],
];
const KIND={app:'Change in the app',code:'New code',public:'Public (post, email, pitch)',info:'Info / advice'};
const when=t=>t?new Date(t).toLocaleDateString([], {month:'short',day:'numeric'}):'';

export function showAiTeam(){
  let tab='approve',cards=[],asks=[],st={};
  setView(topbar('AI Team')+`<div id="aiPage"><p class="mut small">Ideas from your AI team. Nothing happens until you tap Approve.</p>
   <div id="aiStatus"></div>
   <div style="display:flex;gap:6px;flex-wrap:wrap;margin:10px 0" id="aiTabs"></div><div id="aiBody"></div></div>`);
  const draw=()=>{
    const n=s=>cards.filter(c=>s.includes(c.status)).length;
    $('#aiStatus').innerHTML=`<div class="card small" style="padding:10px 12px">${st.lastRun?`Last team run: <b>${when(st.lastRun)}</b>`:'The first team run happens tomorrow morning.'}${st.lastDigest?` · data sent ${when(st.lastDigest)}`:''}${st.lastSummary?`<div class="mut" style="margin-top:6px;white-space:pre-wrap">${esc(st.lastSummary)}</div>`:''}</div>`;
    $('#aiTabs').innerHTML=[['approve',`Needs you (${n(['waiting','final','live'])+cards.filter(c=>c.status==='approved'&&c.kind==='app').length})`],['progress',`Team working (${cards.filter(c=>c.status==='changes'||(c.status==='approved'&&c.kind!=='app')).length})`],['done','Done'],['ask','Ask the team'],['team','The team']].map(([k,l])=>`<button class="btn sm ${tab===k?'':'ghost'}" data-tab="${k}">${l}</button>`).join('');
    const pick=s=>cards.filter(c=>s.includes(c.status)).sort((a,b)=>(a.priority||3)-(b.priority||3)||(b.atMs||0)-(a.atMs||0));
    if(tab==='approve'){const l=pick(['waiting','final','live','approved']).filter(c=>c.status!=='approved'||c.kind==='app');$('#aiBody').innerHTML=l.length?l.map(card).join(''):'<p class="mut center">Nothing waiting. New cards arrive after each morning run.</p>';}
    else if(tab==='progress'){const l=pick(['approved','changes']).filter(c=>c.status!=='approved'||c.kind!=='app');$('#aiBody').innerHTML=l.length?l.map(card).join(''):'<p class="mut center">Nothing in progress.</p>';}
    else if(tab==='done'){const l=pick(['done','rejected']);$('#aiBody').innerHTML=l.length?l.map(card).join(''):'<p class="mut center">Nothing done yet.</p>';}
    else if(tab==='ask'){$('#aiBody').innerHTML=`<div class="card"><b>Ask the team anything</b><p class="small mut" style="margin:4px 0 8px">Answered at the next team run (every morning). For an instant answer, ask Claude in the Claude app.</p>
      <textarea id="aiQ" rows="5" maxlength="2000" placeholder="Type it however it comes out. e.g. Which catering package makes us the most money?"></textarea><button class="btn ghost full" id="aiQfix" style="margin-bottom:6px">✨ Help me write this clearly</button><button class="btn full" id="aiQgo">Send to the team</button><p class="small" id="aiQmsg"></p></div>
      ${asks.sort((a,b)=>b.atMs-a.atMs).map(a=>`<div class="card"><div class="small mut">${esc(a.by||'')} · ${when(a.atMs)}</div><b style="display:block;margin:4px 0">${esc(a.q)}</b>${a.answered?`<div class="small" style="white-space:pre-wrap;margin-top:6px;box-shadow:inset 3px 0 0 var(--acc,#F4B931);padding-left:10px">${esc(a.answer)}<div class="mut" style="margin-top:4px">— ${esc(a.answeredBy||'Agent Manager')}</div></div>`:'<div class="small mut">Waiting for the next team run.</div>'}</div>`).join('')}`;}
    else{$('#aiBody').innerHTML=`<div class="card">${TEAM.map(([r,d])=>`<div style="padding:8px 0;border-top:1px solid var(--line)"><b>${esc(r)}</b><div class="small mut">${esc(d)}</div></div>`).join('')}</div>
      <a class="btn ghost full" href="${PLAN}" target="_blank" rel="noopener">Full job descriptions ›</a>
      <button class="btn ghost full" id="aiDigest" style="margin-top:8px">Send today's data now</button><p class="small" id="aiDmsg"></p>`;}
  };
  // Simple card: what it is, what you do next, and the buttons. Everything else sits under "More details".
  const NEXT={waiting:'Tap Approve to let the team start, or skip it.',final:'Read the text below. If it looks right, tap Send.',live:'It\'s built. Tap Go live to put it on the site and app.',changes:'The team is redoing this with your note.',done:'Done.',rejected:'You skipped this.'};
  const next=c=>c.status==='approved'?(c.kind==='app'?'You do this one yourself (steps below), then tap Done.':'The team is on it. Nothing for you to do yet.'):(NEXT[c.status]||'');
  const card=c=>{
    const act=c.status==='waiting'||c.status==='final'||c.status==='live'||(c.status==='approved'&&c.kind==='app');
    const more=[
      c.why?`<p style="margin:6px 0"><b>Why:</b> ${esc(c.why)}</p>`:'',
      (c.evidence||[]).length?`<ul style="margin:4px 0 6px;padding-left:18px">${c.evidence.map(e=>`<li>${esc(e.text)}${e.link?` <a href="${esc(e.link)}" target="_blank" rel="noopener">source</a>`:''}</li>`).join('')}</ul>`:'',
      c.expected&&c.expected.metric?`<p style="margin:4px 0"><b>Expected:</b> ${esc(c.expected.metric)} ${esc(c.expected.change)}${c.expected.by?` by ${esc(c.expected.by)}`:''}</p>`:'',
      c.cost||c.effort||c.risk?`<p class="mut" style="margin:4px 0">${c.cost?`Cost: ${esc(c.cost)} · `:''}${c.effort?`Effort: ${esc(c.effort)} · `:''}${c.risk?`Risk: ${esc(c.risk)}`:''}</p>`:'',
      (c.changes||[]).length&&!c.preview?`<div style="margin:6px 0"><b>What changes:</b>${c.changes.map(x=>`<div style="margin-top:4px;padding:6px 8px;border-radius:8px;background:rgba(255,255,255,.05)">${esc(x.summary)}${x.before||x.after?`<div class="mut">${x.before?`Before: ${esc(x.before)}<br>`:''}${x.after?`After: ${esc(x.after)}`:''}</div>`:''}</div>`).join('')}</div>`:'',
      c.managerNote?`<p class="mut" style="margin:4px 0">Manager: ${esc(c.managerNote)}</p>`:'',
      c.prUrl?`<p><a href="${esc(c.prUrl)}" target="_blank" rel="noopener">See the code change ›</a></p>`:'',
      `<p class="mut" style="margin:4px 0">From: ${esc(c.role||'Team')}${c.kind&&KIND[c.kind]?` · ${esc(KIND[c.kind])}`:''}</p>`,
    ].join('');
    return `<div class="card" style="${act?'box-shadow:inset 4px 0 0 var(--acc,#F4B931),var(--shadow)':''}">
    <h3 style="margin:0 0 4px">${esc(c.title)}</h3>
    ${c.what&&c.status==='waiting'?`<p style="margin:4px 0">${esc(c.what)}</p>`:''}
    <p style="margin:8px 0 4px"><b>${act?'Your move: ':''}${esc(next(c))}</b></p>
    ${c.techNote?`<p style="margin:4px 0;white-space:pre-wrap">${esc(c.techNote)}</p>`:''}
    ${c.preview&&c.status!=='done'&&c.status!=='rejected'?`<div class="small" style="white-space:pre-wrap;margin:6px 0;padding:8px;border:1px dashed var(--line);border-radius:8px">${esc(c.preview)}</div>`:''}
    ${c.result?`<p class="small" style="margin:4px 0"><b>${c.result.status==='worked'?'✅ Worked':c.result.status==='didnt'?'❌ Didn\'t work':'⏳ Too early to tell'}</b> ${esc(c.result.note)}</p>`:''}
    ${c.note?`<p class="small mut" style="margin:4px 0">Your note: ${esc(c.note)}</p>`:''}
    ${c.status==='waiting'?`<div style="display:flex;gap:8px;margin-top:10px"><button class="btn" style="flex:1" data-d="approve" data-id="${c.id}">✓ Approve</button><button class="btn ghost" style="white-space:nowrap" data-d="changes" data-id="${c.id}">Change it</button><button class="btn ghost" data-d="reject" data-id="${c.id}">Skip</button></div>`:''}
    ${c.status==='live'&&!c.goLive?`<button class="btn full" data-d="golive" data-id="${c.id}" style="margin-top:10px">🚀 Go live</button>`:''}
    ${c.status==='final'?`<div style="display:flex;gap:8px;margin-top:10px"><button class="btn" style="flex:1" data-d="finalok" data-id="${c.id}">Send</button><button class="btn ghost" data-d="changes" data-id="${c.id}">Change it</button></div>`:''}
    ${c.status==='approved'&&c.kind==='app'?`<button class="btn full" data-d="done" data-id="${c.id}" style="margin-top:10px">Done, I did it</button>`:''}
    <details class="small" style="margin-top:8px"><summary class="mut">More details</summary>${more}</details>
  </div>`;};
  $('#aiPage').addEventListener('click',async e=>{
    const t=e.target.closest('[data-tab]');if(t){tab=t.dataset.tab;draw();return;}
    const d=e.target.closest('[data-d]');
    if(d){const decision=d.dataset.d;let note='';
      if(decision==='changes'){note=prompt('What should change? (or fill in any blanks here)');if(!note)return;}
      if(decision==='reject'){note=prompt('Skip this. Why not? (optional, helps the team)','');if(note===null)return;}
      if(decision==='finalok'&&!confirm('OK to send / publish this?'))return;
      if(decision==='golive'&&!confirm('Put this change on the live website and app?'))return;
      d.disabled=true;try{await growthApi('aiDecide',{id:d.dataset.id,decision,note});}catch(x){alert(x.message);d.disabled=false;}return;}
    if(e.target.id==='aiQfix'){const q=$('#aiQ').value.trim();if(!q){$('#aiQmsg').textContent='Type your idea first.';return;}e.target.disabled=true;$('#aiQmsg').textContent='Rewriting…';try{const r=await growthApi('aiPolish',{q});$('#aiQ').value=r.text;$('#aiQ').rows=12;$('#aiQmsg').innerHTML='<span class="good">Rewritten. Edit anything, then tap Send to the team.</span>';}catch(x){$('#aiQmsg').innerHTML=`<span class="bad">${esc(x.message)}</span>`;}e.target.disabled=false;return;}
    if(e.target.id==='aiQgo'){const q=$('#aiQ').value.trim();if(!q)return;try{await growthApi('aiAsk',{q});$('#aiQ').value='';$('#aiQ').rows=5;$('#aiQmsg').innerHTML='<span class="good">Sent. Answered at the next team run.</span>';}catch(x){$('#aiQmsg').innerHTML=`<span class="bad">${esc(x.message)}</span>`;}return;}
    if(e.target.id==='aiDigest'){e.target.disabled=true;$('#aiDmsg').textContent='Sending…';try{await growthApi('aiDigestNow');$('#aiDmsg').innerHTML='<span class="good">Sent to you ✓</span>';}catch(x){$('#aiDmsg').innerHTML=`<span class="bad">${esc(x.message)}</span>`;}e.target.disabled=false;}
  });
  sub(onSnapshot(collection(db,'aiCards'),s=>{cards=s.docs.map(dd);draw();},()=>{}));
  sub(onSnapshot(collection(db,'aiAsks'),s=>{asks=s.docs.map(dd);draw();},()=>{}));
  sub(onSnapshot(doc(db,'settings','aiTeam'),s=>{st=s.exists()?s.data():{};draw();},()=>{}));
}
