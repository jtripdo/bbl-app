// Pop-up load out: one shared template for every pop-up, plus extras per pop-up.
// Template items can be marked "Not needed" for a single pop-up without changing the template.
import {db,S,$,esc,sub,fmt,dd,setView,topbar,collection,doc,setDoc,addDoc,updateDoc,deleteDoc,onSnapshot,query,where,serverTimestamp,growthApi} from './core.js';

export const TEMPLATE='load_popup_template';
const label=i=>(i.amt?i.amt+' · ':'')+i.text;

export function showPopLoad(eventId,title){
  const own='load_'+eventId;               // extras just for this pop-up (and older lists)
  const checkKey=own+'|event';             // packed checks (same key the old sheet used)
  const skipKey='skipload|'+eventId;       // "not needed" marks for this pop-up
  setView(topbar('Load Out: '+(title||'Pop-up'),'events')+`<div id="plRoot"><div class="mut" id="prog"></div>
    <p class="mut small">Tap an item when it's packed. Tap "Not needed" for anything you won't bring to this pop-up.</p>
    <details class="add" id="fc"><summary>📊 How much to bring (forecast)</summary><div id="fcBody"><p class="mut small">Loading past pop-up sales…</p></div></details>
    <div id="convert"></div>
    <div class="sec">Pop-up template</div><div id="tItems"></div>
    <div class="sec">Just for this pop-up</div><div id="oItems"></div>
    <div class="addrow"><input id="nt" placeholder="Add something just for this pop-up" maxlength="200"><button class="btn" id="ab">Add</button></div>
    <p class="small"><button class="link" data-go="poptemplate">Edit the pop-up template</button> <span class="mut">(changes apply to every pop-up)</span></p></div>`);
  let tItems=[],oItems=[],checks={},skips={};
  $('#fc').addEventListener('toggle',async()=>{
    if(!$('#fc').open||$('#fc').dataset.done)return;$('#fc').dataset.done='1';
    try{const f=await growthApi('popupForecast');
      $('#fcBody').innerHTML=f.popups?`<p class="mut small">Based on your last ${f.popups} pop-up${f.popups>1?'s':''}: about ${f.avgOrders} orders and $${Math.round(f.avgSales/100).toLocaleString()} in sales each. "Bring" adds a 15% cushion.</p><table style="width:100%;border-collapse:collapse">${f.items.slice(0,25).map(i=>`<tr><td style="padding:6px 0;border-top:1px solid var(--line)">${esc(i.name)}</td><td class="mut small" style="text-align:right;border-top:1px solid var(--line)">avg ${i.avg} · most ${i.max}</td><td style="text-align:right;border-top:1px solid var(--line);font-weight:800;padding-left:10px">Bring ${i.bring}</td></tr>`).join('')}</table>`
        :'<p class="mut small">No past pop-up sales yet. After your first pop-up, this suggests how many of each item to bring.</p>';}
    catch(e){$('#fcBody').innerHTML=`<p class="small bad">${esc(e.message)}</p>`;delete $('#fc').dataset.done;}
  });
  const row=(i,isTemplate)=>{
    const c=checks[i.id],skip=isTemplate&&skips[i.id];
    return `<div class="row${c?' done':''}" data-t="${i.id}" style="${skip?'opacity:.4':''}">
      <div class="chk">${c?'✓':''}</div>
      <div class="txt">${skip?`<s>${esc(label(i))}</s> <span class="small mut">not needed</span>`:(i.amt?`<b>${esc(i.amt)}</b> · `:'')+esc(i.text)}${c?`<div class="who">${esc(c.by)} · ${fmt(c.at)}</div>`:''}</div>
      ${isTemplate?`<button class="link" data-skip="${i.id}" style="white-space:nowrap">${skip?'Need it':'Not needed'}</button>`:`<button class="x" data-rm="${i.id}" aria-label="Remove">✕</button>`}</div>`;
  };
  const draw=()=>{
    const live=[...tItems.filter(i=>!skips[i.id]),...oItems];
    const done=live.filter(i=>checks[i.id]).length;
    $('#prog').textContent=live.length?`${done} of ${live.length} packed`:'';
    $('#tItems').innerHTML=tItems.length?tItems.map(i=>row(i,true)).join(''):'<p class="mut small">The template is empty. Use "Edit the pop-up template" below to add items.</p>';
    $('#oItems').innerHTML=oItems.length?oItems.map(i=>row(i,false)).join(''):'<p class="mut small">Nothing extra.</p>';
    // One-time: turn an existing pop-up list into the shared template.
    $('#convert').innerHTML=(!tItems.length&&oItems.length&&(S.role==='owner'||S.role==='manager'))
      ?`<div class="card"><b>Use this list for every pop-up?</b><p class="mut small">Moves these ${oItems.length} items into the pop-up template so every pop-up gets them.</p><button class="btn" id="mkTpl">Make this the pop-up template</button></div>`:'';
    const mk=$('#mkTpl');
    if(mk)mk.onclick=async()=>{
      if(!confirm('Make these '+oItems.length+' items the load out for every pop-up?'))return;
      mk.disabled=true;
      for(const i of oItems){
        const ref=await addDoc(collection(db,'listItems'),{scope:TEMPLATE,text:i.text,by:S.me,at:serverTimestamp(),active:true});
        await updateDoc(doc(db,'listItems',i.id),{active:false});
        if(checks[i.id])await setDoc(doc(db,'checks',own+'__event__'+ref.id),{key:checkKey,itemId:ref.id,by:checks[i.id].by,at:serverTimestamp()});
      }
    };
  };
  const sortAt=(a,b)=>(a.at?.seconds||0)-(b.at?.seconds||0);
  sub(onSnapshot(query(collection(db,'listItems'),where('scope','==',TEMPLATE)),s=>{tItems=s.docs.map(dd).filter(i=>i.active!==false).sort(sortAt);draw();}));
  sub(onSnapshot(query(collection(db,'listItems'),where('scope','==',own)),s=>{oItems=s.docs.map(dd).filter(i=>i.active!==false).sort(sortAt);draw();}));
  sub(onSnapshot(query(collection(db,'checks'),where('key','==',checkKey)),s=>{checks={};s.docs.map(dd).forEach(c=>{checks[c.itemId]=c;});draw();}));
  sub(onSnapshot(query(collection(db,'checks'),where('key','==',skipKey)),s=>{skips={};s.docs.map(dd).forEach(c=>{skips[c.itemId]=c;});draw();}));

  $('#plRoot').onclick=e=>{
    const sk=e.target.closest('[data-skip]');
    if(sk){const id=sk.dataset.skip,ref=doc(db,'checks','skip__'+eventId+'__'+id);
      if(skips[id])deleteDoc(ref);else setDoc(ref,{key:skipKey,itemId:id,by:S.me,at:serverTimestamp()});
      return;}
    const rm=e.target.closest('[data-rm]');
    if(rm){if(confirm('Remove this item from this pop-up?'))updateDoc(doc(db,'listItems',rm.dataset.rm),{active:false});return;}
    const r=e.target.closest('[data-t]');if(!r||e.target.closest('button'))return;
    const id=r.dataset.t;
    if(skips[id])return; // not needed: nothing to pack
    const ref=doc(db,'checks',own+'__event__'+id);
    if(checks[id]){if(confirm('Undo this check?'))deleteDoc(ref);}
    else setDoc(ref,{key:checkKey,itemId:id,by:S.me,at:serverTimestamp()});
  };
  const add=()=>{const t=$('#nt').value.trim();if(!t)return;$('#nt').value='';
    addDoc(collection(db,'listItems'),{scope:own,text:t,by:S.me,at:serverTimestamp(),active:true});};
  $('#ab').onclick=add;
  $('#nt').onkeydown=e=>{if(e.key==='Enter')add();};
}
// Template editor: change any item's name or amount right in place. Saves as you go.
export function showPopTemplate(){
  setView(topbar('Pop-up Load Out Template','events')+`<p class="mut small">Every pop-up gets these items. Tap an amount or a name to change it. It saves by itself.</p>
    <div id="ptItems"><p class="mut small">Loading…</p></div>
    <div class="sec">Add an item</div>
    <div class="addrow"><input id="pa" placeholder="Amount" maxlength="30" style="flex:0 0 92px;min-width:0"><input id="pn" placeholder="Item (e.g. to-go boxes)" maxlength="200"><button class="btn" id="pb">Add</button></div>
    <p class="mut small">Amount can be anything: 2, 1 case, 3 sleeves. Leave it blank if it doesn't need one. To skip an item for one pop-up, mark it "Not needed" on that pop-up instead of removing it here.</p>`);
  let items=[];
  const inp='background:transparent;border:0;border-bottom:1px dashed var(--line);border-radius:0;color:inherit;font:inherit;margin:0;padding:6px 2px;min-width:0';
  const draw=()=>{
    const a=document.activeElement;
    if(a&&a.closest&&a.closest('#ptItems'))return; // don't redraw under the keyboard
    $('#ptItems').innerHTML=items.length?items.map(i=>`<div class="row" data-id="${i.id}" style="gap:8px">
      <input data-f="amt" value="${esc(i.amt||'')}" placeholder="Amt" maxlength="30" aria-label="Amount" style="${inp};flex:0 0 84px;font-weight:800">
      <input data-f="text" value="${esc(i.text||'')}" maxlength="200" aria-label="Item" style="${inp};flex:1">
      <button class="x" data-rm="${i.id}" aria-label="Remove">✕</button></div>`).join(''):'<p class="mut small">Nothing here yet. Add the first item below.</p>';
  };
  sub(onSnapshot(query(collection(db,'listItems'),where('scope','==',TEMPLATE)),s=>{items=s.docs.map(dd).filter(i=>i.active!==false).sort((a,b)=>(a.at?.seconds||0)-(b.at?.seconds||0));draw();}));
  const save=el=>{
    const row=el.closest('[data-id]');if(!row)return;
    const it=items.find(x=>x.id===row.dataset.id);if(!it)return;
    const f=el.dataset.f,v=el.value.trim();
    if(f==='text'&&!v){el.value=it.text||'';return;} // a name can't be blank
    if(v===(it[f]||''))return;
    it[f]=v;updateDoc(doc(db,'listItems',it.id),{[f]:v}).catch(e=>alert('Could not save: '+e.message));
  };
  $('#ptItems').addEventListener('focusout',e=>{if(e.target.dataset&&e.target.dataset.f){save(e.target);setTimeout(draw,0);}});
  $('#ptItems').onkeydown=e=>{if(e.key==='Enter'&&e.target.dataset.f)e.target.blur();};
  $('#ptItems').onclick=e=>{const rm=e.target.closest('[data-rm]');if(!rm)return;
    const it=items.find(x=>x.id===rm.dataset.rm);
    if(confirm(`Remove "${it?it.text:'this item'}" from every pop-up's load out?`))updateDoc(doc(db,'listItems',rm.dataset.rm),{active:false});};
  const add=()=>{const t=$('#pn').value.trim(),a=$('#pa').value.trim();if(!t){$('#pn').focus();return;}
    $('#pn').value='';$('#pa').value='';
    addDoc(collection(db,'listItems'),{scope:TEMPLATE,text:t,...(a?{amt:a}:{}),by:S.me,at:serverTimestamp(),active:true});$('#pa').focus();};
  $('#pb').onclick=add;
  $('#pn').onkeydown=e=>{if(e.key==='Enter')add();};
}
// END
