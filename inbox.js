// Inbox: emails to {{brand.email}} land here (not in anyone's personal mailbox).
// Read them, reply from the business address, turn a catering inquiry into a quote, mark done.
import {overlay,db,S,$,esc,sub,dd,setView,topbar,collection,onSnapshot,growthApi,query,orderBy,limit,where} from './core.js';
const linkify=(t)=>esc(t).replace(/https?:\/\/[^\s<>"')]+/g,u=>`<a href="${u}" target="_blank" rel="noopener">${u}</a>`);

const when=t=>{const d=new Date(t),now=new Date();return d.toDateString()===now.toDateString()?d.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}):d.toLocaleDateString([], {month:'short',day:'numeric'});};
const CATER=/cater|event|party|wedding|shower|office|lunch|breakfast|brunch|guests|people|headcount|quote|order for/i;

export function showInbox(){
  let tab='new',list=[],sent=null,drafts=[];
  setView(topbar('Inbox')+`<div id="ibPage"><p class="mut small">Emails to <b>{{brand.email}}</b>. They come here instead of anyone's personal inbox. Reply right from here, and it sends from {{brand.email}}.</p>
  <div id="ibSetup"></div>
  <div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0" id="ibTabs"></div>
  <div id="ibList"><p class="mut small">Loading…</p></div></div>`);
  growthApi('inboxStatus').then(r=>{if(!r.on)$('#ibSetup').innerHTML=`<div class="card small" style="border:2px solid var(--acc,#F4B931)"><b>Almost ready.</b> New emails start showing up here once email setup finishes (Brevo is still verifying). You'll get a phone alert when it's on.</div>`;}).catch(()=>{});
  const draw=()=>{
    const n=k=>list.filter(e=>e.status===k).length;
    $('#ibTabs').innerHTML=[['new',`New (${n('new')})`],['done','Done'],['spam',`Spam${n('spam')?` (${n('spam')})`:''}`],['drafts',`Drafts${drafts.length?` (${drafts.length})`:''}`],['all','All'],['sent','Sent']].map(([k,l])=>`<button class="btn sm ${tab===k?'':'ghost'}" data-tab="${k}">${l}</button>`).join('');
    if(tab==='sent'){drawSent();return;}
    if(tab==='drafts'){drawDrafts();return;}
    const rows=list.filter(e=>tab==='all'||e.status===tab).sort((a,b)=>b.at-a.at).slice(0,150);
    $('#ibList').innerHTML=rows.length?rows.map(e=>`<button class="card" data-open="${e.id}" style="display:block;width:100%;text-align:left;cursor:pointer;color:inherit;font:inherit;${e.status==='new'?'box-shadow:inset 4px 0 0 var(--acc,#F4B931),var(--shadow)':''}">
      <div style="display:flex;justify-content:space-between;gap:8px"><b style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.name||e.from)}</b><span class="mut small" style="white-space:nowrap">${when(e.at)}</span></div>
      <div class="small" style="margin-top:2px;${e.status==='new'?'font-weight:700':''}">${esc(e.subject)}</div>
      <div class="mut small" style="margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(String(e.text||'').replace(/\s+/g,' ').slice(0,140))}</div>
      <div class="small" style="margin-top:4px">${e.files&&e.files.length?`<span class="tag" style="background:#555">📎 ${e.files.length}</span> `:''}${e.quoteId?'<span class="tag">Quote reply</span> ':''}${(e.replies||[]).length?'<span class="tag" style="background:#3c8d5a">Replied</span>':''}</div></button>`).join(''):`<p class="mut center">${tab==='new'?'All caught up. 🎉':'Nothing here.'}</p>`;
  };
  // Drafts: pitches the lead scan wrote. Review, edit, tap Send: it goes out from {{brand.email}}.
  const drawDrafts=()=>{
    const l=[...drafts].sort((a,b)=>b.at-a.at);
    $('#ibList').innerHTML=l.length?`<p class="mut small" style="margin:0 0 8px">Pitches the lead scan wrote. Tap one to read, edit and send. They go out from {{brand.email}}, and replies come back here.</p>`+l.map(d=>`<button class="card" data-draft="${d.id}" style="display:block;width:100%;text-align:left;cursor:pointer;color:inherit;font:inherit;box-shadow:inset 4px 0 0 var(--acc,#F4B931),var(--shadow)">
      <div style="display:flex;justify-content:space-between;gap:8px"><b style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(d.org||d.toName||d.to)}</b><span class="mut small" style="white-space:nowrap">${when(d.at)}</span></div>
      <div class="small" style="margin-top:2px">${esc(d.subject)}</div>
      <div class="small" style="margin-top:4px"><span class="tag">${esc(d.category==='wholesale'?'Wholesale':d.category||'Catering')}</span></div></button>`).join(''):'<p class="mut center">No drafts waiting.</p>';
  };
  const openDraft=d=>{
    const w=document.createElement('div');
    w.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:60;overflow:auto;padding:max(16px,env(safe-area-inset-top)) 16px 16px';
    w.innerHTML=`<div style="max-width:560px;margin:auto;background:var(--bg,#12110f);border-radius:20px;padding:16px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b class="small mut">Draft pitch</b><button data-x aria-label="Close" style="background:none;border:0;color:#B9AE9C;font-size:28px;line-height:1;width:44px;height:44px;margin:-8px -8px -8px 0;cursor:pointer">×</button></div>
      <h2 style="margin:8px 0 2px">${esc(d.org||d.toName||'')}</h2>
      <div class="small mut">To: ${esc([d.toName,d.to].filter(Boolean).join(' · '))}</div>
      ${d.why?`<div class="small" style="margin-top:6px">${esc(d.why)}</div>`:''}
      ${d.source?`<div class="small" style="margin-top:4px"><a href="${esc(d.source)}" target="_blank" rel="noopener">Where we found them ›</a></div>`:''}
      <label class="small mut" style="display:block;margin-top:12px">Subject</label><input id="dSub" value="${esc(d.subject)}" maxlength="200">
      <div id="dPrev" style="margin-top:10px"><iframe sandbox="" style="width:100%;height:420px;border:0;border-radius:12px;background:#fff" srcdoc="${esc('<base target=_blank><body style="font-family:-apple-system,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#1F1A14;margin:14px">'+(d.html||esc(d.text).replace(/\n/g,'<br>'))+'</body>')}"></iframe>
        <button class="link" id="dEdit" style="margin-top:6px">Edit the words</button></div>
      <div id="dEditBox" hidden><textarea id="dText" rows="14">${esc(d.text||'')}</textarea><p class="small mut">Edits send as simple paragraphs with the food photo, from {{brand.email}}. Keep the sign-off at the bottom.</p></div>
      <p class="small" id="dMsg"></p>
      <button class="btn full" id="dSend">Send from {{brand.email}}</button>
      <button class="link" id="dDel" style="display:block;margin:12px auto 0;color:#e07a6a">Delete this draft</button></div>`;
    w.addEventListener('click',async x=>{
      if(x.target===w||x.target.closest('[data-x]')){w.remove();return;}
      if(x.target.id==='dEdit'){w.querySelector('#dEditBox').hidden=false;x.target.hidden=true;return;}
      if(x.target.id==='dSend'){if(!confirm(`Send this to ${d.to}?`))return;x.target.disabled=true;w.querySelector('#dMsg').textContent='Sending…';
        const edBox=w.querySelector('#dEditBox');
        try{await growthApi('draftSend',{id:d.id,subject:w.querySelector('#dSub').value,...(edBox.hidden?{}:{text:w.querySelector('#dText').value})});w.remove();}
        catch(e){w.querySelector('#dMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;x.target.disabled=false;}return;}
      if(x.target.id==='dDel'){if(!confirm('Delete this draft? It won\'t be sent.'))return;try{await growthApi('draftDelete',{id:d.id});w.remove();}catch(e){w.querySelector('#dMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}}
    });
    document.body.appendChild(w);
  };
  sub(onSnapshot(query(collection(db,'drafts'),where('status','==','draft')),s=>{drafts=s.docs.map(dd);draw();},()=>{}));
  // Sent: every email the business sent (replies, quotes, order-ready, rewards, email blasts).
  const drawSent=()=>{
    if(!sent){$('#ibList').innerHTML='<p class="mut small">Loading…</p>';return;}
    $('#ibList').innerHTML=sent.length?`<p class="mut small" style="margin:0 0 8px">Emails sent from {{brand.email}} in the last 120 days.</p>`+sent.map(e=>`<button class="card" data-sent="${e.id}" style="display:block;width:100%;text-align:left;cursor:pointer;color:inherit;font:inherit">
      <div style="display:flex;justify-content:space-between;gap:8px"><b style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">To: ${esc(e.toName||(e.to||[]).join(', ')||'—')}</b><span class="mut small" style="white-space:nowrap">${when(e.at)}</span></div>
      <div class="small" style="margin-top:2px">${esc(e.subject)}</div>
      <div class="mut small" style="margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(String(e.text||'').replace(/\s+/g,' ').slice(0,140))}</div>
      ${e.kind==='broadcast'||(e.files||[]).length?`<div class="small" style="margin-top:4px">${e.kind==='broadcast'?`<span class="tag">Email blast · ${e.count}</span> `:''}${(e.files||[]).length?`<span class="tag" style="background:#555">📎 ${e.files.length}</span>`:''}</div>`:''}</button>`).join(''):'<p class="mut center">Nothing sent yet.</p>';
  };
  const openSent=e=>{
    const w=document.createElement('div');
    w.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:60;overflow:auto;padding:max(16px,env(safe-area-inset-top)) 16px 16px';
    w.innerHTML=`<div style="max-width:560px;margin:auto;background:var(--bg,#12110f);border-radius:20px;padding:16px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b class="small mut">${new Date(e.at).toLocaleString([], {weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</b><button data-x aria-label="Close" style="background:none;border:0;color:#B9AE9C;font-size:28px;line-height:1;width:44px;height:44px;margin:-8px -8px -8px 0;cursor:pointer">×</button></div>
      <h2 style="margin:8px 0 4px">${esc(e.subject)}</h2>
      <div class="small mut">To: ${esc(e.kind==='broadcast'?`${e.count} people (email blast)`:[e.toName,...(e.to||[])].filter(Boolean).join(' · '))}</div>
      ${(e.files||[]).length?`<div class="small" style="margin-top:6px">📎 ${e.files.map(esc).join(', ')}</div>`:''}
      <div class="card small" style="white-space:pre-wrap;margin-top:10px">${linkify(e.text||'')}</div></div>`;
    w.addEventListener('click',x=>{if(x.target===w||x.target.closest('[data-x]'))w.remove();});
    document.body.appendChild(w);
  };
  $('#ibPage').addEventListener('click',x=>{
    const t=x.target.closest('[data-tab]');if(t){tab=t.dataset.tab;
      if(tab==='sent'&&!sent)sub(onSnapshot(query(collection(db,'outbox'),orderBy('at','desc'),limit(150)),s=>{sent=s.docs.map(dd);if(tab==='sent')drawSent();},err=>{$('#ibList').innerHTML=`<p class="bad small">${esc(err.message)}</p>`;}));
      draw();return;}
    const dr=x.target.closest('[data-draft]');if(dr){const d=drafts.find(z=>z.id===dr.dataset.draft);if(d)openDraft(d);return;}
    const so=x.target.closest('[data-sent]');if(so){const e=(sent||[]).find(z=>z.id===so.dataset.sent);if(e)openSent(e);return;}
    const o=x.target.closest('[data-open]');if(o){const e=list.find(z=>z.id===o.dataset.open);if(e)openMail(e,list);}
  });
  sub(onSnapshot(collection(db,'inbox'),s=>{list=s.docs.map(dd);draw();},e=>{$('#ibList').innerHTML=`<p class="bad small">${esc(e.message)}</p>`;}));
}

function openMail(e,list){
  const w=document.createElement('div');
  w.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:60;overflow:auto;padding:max(16px,env(safe-area-inset-top)) 16px 16px';
  const earlier=list.filter(z=>z.from===e.from&&z.id!==e.id).sort((a,b)=>b.at-a.at).slice(0,5);
  const catering=!e.quoteId&&CATER.test(e.subject+' '+e.text);
  w.innerHTML=`<div style="max-width:560px;margin:auto;background:var(--bg,#12110f);border-radius:20px;padding:16px">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b class="small mut">${new Date(e.at).toLocaleString([], {weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</b><button data-x aria-label="Close" style="background:none;border:0;color:#B9AE9C;font-size:28px;line-height:1;width:44px;height:44px;margin:-8px -8px -8px 0;cursor:pointer">×</button></div>
    <h2 style="margin:8px 0 4px">${esc(e.subject)}</h2>
    <div class="small"><b>${esc(e.name||'')}</b> <span class="mut">&lt;${esc(e.from)}&gt;</span></div>
    ${e.status==='spam'?'<p class="small bad">Marked as possible spam. Be careful with links.</p>':''}
    <div class="card" style="white-space:pre-wrap;margin-top:10px;font-size:15px;line-height:1.45;overflow-wrap:anywhere">${linkify(e.text)}</div>
    ${e.files&&e.files.length?`<div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0">${e.files.map((f,i)=>`<button class="btn ghost sm" data-file="${i}">📎 ${esc(f.name)}</button>`).join('')}</div>`:''}
    ${(e.replies||[]).map(r=>`<div class="card small" style="box-shadow:inset 4px 0 0 #3c8d5a,var(--shadow)"><b>${esc(r.by||'We')} replied</b> <span class="mut">${when(r.at)}</span><div style="white-space:pre-wrap;margin-top:4px">${esc(r.text)}</div></div>`).join('')}
    ${e.quoteId?'<button class="btn ghost sm" data-go="boquote">Open catering quotes</button>':''}
    ${catering?`<button class="btn full" data-quote style="margin-top:8px">🧾 Make a catering quote from this</button>`:''}
    <label class="small mut" style="display:block;margin-top:12px">Reply to ${esc(e.name||e.from)}</label>
    <textarea id="ibR" rows="5" maxlength="6000" placeholder="Write your reply… (your name and {{brand.name}} are added at the bottom)"></textarea>
    <button class="btn full" data-send>Send reply from {{brand.email}}</button><p class="small" id="ibMsg"></p>
    <div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:6px">
      ${e.status!=='done'?'<button class="link" data-st="done">✓ Mark done</button>':'<button class="link" data-st="new">Mark as new</button>'}
      ${e.status!=='spam'?'<button class="link" data-st="spam">Spam</button>':'<button class="link" data-st="new">Not spam</button>'}
      ${!catering&&!e.quoteId?'<button class="link" data-quote>Make a quote from this</button>':''}
      <button class="link" data-del style="color:#e07a6a">Delete</button></div>
    ${earlier.length?`<h3 style="margin-top:16px">Earlier from ${esc(e.name||e.from)}</h3>${earlier.map(z=>`<div class="card small"><b>${esc(z.subject)}</b> <span class="mut">${when(z.at)}</span><div class="mut" style="white-space:pre-wrap;max-height:90px;overflow:hidden">${esc(z.text)}</div></div>`).join('')}`:''}
  </div>`;
  document.body.appendChild(w);overlay(w);
  const close=()=>w.remove(),msg=h=>{w.querySelector('#ibMsg').innerHTML=h;};
  w.addEventListener('click',async x=>{
    if(x.target===w||x.target.closest('[data-x]'))return close();
    if(x.target.closest('[data-go]'))return close();
    const q=x.target.closest('[data-quote]');if(q){close();const m=await import('./quotes.js');m.fromEmail(`From: ${e.name||''} <${e.from}>\nSubject: ${e.subject}\n\n${e.text}`);return;}
    const st=x.target.closest('[data-st]');if(st){try{await growthApi('inboxSet',{id:e.id,status:st.dataset.st});close();}catch(err){msg(`<span class="bad">${esc(err.message)}</span>`);}return;}
    if(x.target.closest('[data-del]')){if(!confirm('Delete this email from the Inbox? This can\'t be undone.'))return;try{await growthApi('inboxDelete',{id:e.id});close();}catch(err){msg(`<span class="bad">${esc(err.message)}</span>`);}return;}
    const f=x.target.closest('[data-file]');if(f){f.disabled=true;const was=f.textContent;f.textContent='Opening…';
      try{const r=await growthApi('inboxFile',{id:e.id,i:Number(f.dataset.file)});const bin=atob(r.data),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);
        const url=URL.createObjectURL(new Blob([u],{type:r.type}));const a=document.createElement('a');a.href=url;a.download=r.name;a.target='_blank';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
      catch(err){alert(err.message);}f.disabled=false;f.textContent=was;return;}
    const sd=x.target.closest('[data-send]');if(sd){const text=w.querySelector('#ibR').value.trim();if(!text){msg('<span class="bad">Write a reply first.</span>');return;}
      if(!confirm(`Send this reply to ${e.from}?`))return;
      sd.disabled=true;msg('Sending…');
      try{await growthApi('inboxReply',{id:e.id,text});msg('<span class="good">Sent ✓</span>');setTimeout(close,900);}catch(err){msg(`<span class="bad">${esc(err.message)}</span>`);sd.disabled=false;}}
  });
}
