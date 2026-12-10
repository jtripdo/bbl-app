import {db,S,$,esc,sub,today,fmt,dd,setView,topbar,collection,doc,setDoc,addDoc,updateDoc,deleteDoc,onSnapshot,query,where,serverTimestamp,growthApi} from './core.js';
import {getDoc} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {sendReport} from './report.js';
import {takePhoto,viewPhoto} from './photo.js';

export function showList(scope,title,opt={}){
  const key=opt.key||today();
  const pre=scope+'__'+key+'__';
  const daily=!opt.key;
  setView(topbar(title,opt.back)+`<div class="mut" id="prog"></div><p class="mut small">Tap an item to mark it complete. Items with 📷 need a photo.</p><div id="rs" class="small mut"></div><button class="btn ghost sm" id="rb" style="display:none">Email report</button><div id="items"></div><div class="addrow"><input id="nt" placeholder="${esc(opt.ph||'Add an item')}" maxlength="200"><button class="btn" id="ab">Add</button></div>${opt.note?`<p class="mut small">${esc(opt.note)}</p>`:''}`);
  let items=[],checks={},touched=false,tried=false;
  const setRs=t=>{const e=$('#rs');if(e)e.textContent=t;};
  const emailIt=async()=>{
    setRs('Sending report...');
    try{await sendReport(title,key,items,checks);setRs('✓ Report emailed');}
    catch(e){setRs('Could not send report: '+(e.message||e));}
  };
  const tryReport=async()=>{
    tried=true;
    const ref=doc(db,'reports',scope+'__'+key);
    try{
      const ex=await getDoc(ref);
      if(ex.exists()){setRs('Report was already emailed today.');return;}
      await setDoc(ref,{scope,key,title,by:S.me,at:serverTimestamp(),count:items.length});
    }catch(e){setRs('Could not record the report. Use the Email report button when you have signal.');return;}
    await emailIt();
  };
  const draw=()=>{
    const done=items.filter(i=>checks[i.id]).length;
    const all=items.length>0&&done===items.length;
    $('#prog').textContent=items.length?`${done} of ${items.length} done`:'';
    $('#rb').style.display=(daily&&all)?'inline-block':'none';
    $('#items').innerHTML=items.length?items.map(i=>{
      const c=checks[i.id];
      const mgr=S.role==='owner'||S.role==='manager';
      return `<div class="row${c?' done':''}" data-t="${i.id}"><div class="chk">${c?'✓':i.photo?'📷':''}</div><div class="txt">${esc(i.text)}${i.photo&&!c?'<div class="who">Needs a photo</div>':''}${c?`<div class="who">${esc(c.by)} · ${fmt(c.at)}${c.hasPhoto?` · <a href="#" data-ph="${esc(pre+i.id)}">📷 View photo</a>`:''}</div>`:''}</div>${mgr?`<button class="x" data-cam="${i.id}" aria-label="Require a photo" title="Require a photo" style="opacity:${i.photo?1:.35}">📷</button>`:''}<button class="x" data-rm="${i.id}" aria-label="Remove">✕</button></div>`;
    }).join(''):'<p class="mut center">Nothing here yet. Add the first item below.</p>';
    if(daily&&all&&touched&&!tried)tryReport();
  };
  sub(onSnapshot(query(collection(db,'listItems'),where('scope','==',scope)),s=>{
    items=s.docs.map(dd).filter(i=>i.active!==false).sort((a,b)=>(a.at?.seconds||0)-(b.at?.seconds||0));
    draw();
  }));
  sub(onSnapshot(query(collection(db,'checks'),where('key','==',scope+'|'+key)),s=>{
    checks={};s.docs.map(dd).forEach(c=>{checks[c.itemId]=c;});
    draw();
  }));
  $('#items').onclick=async e=>{
    const ph=e.target.closest('[data-ph]');
    if(ph){e.preventDefault();const s=await getDoc(doc(db,'checkPhotos',ph.dataset.ph));if(s.exists())viewPhoto(s.data().img);else alert('Photo not found.');return;}
    const cam=e.target.closest('[data-cam]');
    if(cam){const it=items.find(x=>x.id===cam.dataset.cam);updateDoc(doc(db,'listItems',cam.dataset.cam),{photo:!(it&&it.photo)});return;}
    const rm=e.target.closest('[data-rm]');
    if(rm){if(confirm('Remove this item from the list?'))updateDoc(doc(db,'listItems',rm.dataset.rm),{active:false});return;}
    const row=e.target.closest('[data-t]');if(!row)return;
    const id=row.dataset.t,ref=doc(db,'checks',pre+id);
    const it0=items.find(x=>x.id===id);
    if(checks[id]){if(confirm('Undo this check?'+(it0&&it0.stockId?' What was made comes back off on hand.':''))){await deleteDoc(ref);if(it0&&it0.stockId)growthApi('stockMade',{listItemId:id,undo:true}).then(r=>{if(r&&r.kept)alert('Unchecked. On hand stays as last counted (the count already included it).');}).catch(e=>alert('Undone here, but on hand did not update: '+e.message));}}
    else{
      const it=it0;
      // Prep flow: a prep amount checked off adds what was made to on hand.
      let made=null;
      if(it&&it.stockId){const v=prompt(`How many ${it.unit||''} did you make?`.replace('  ',' '),it.qty);if(v===null)return;made=parseFloat(v);if(!isFinite(made)||made<0){alert('Type a number.');return;}}
      const addMade=()=>{if(made!=null)growthApi('stockMade',{listItemId:id,qty:made}).catch(e=>alert('Checked off, but on hand did not update: '+e.message));};
      if(it&&it.photo){
        let img;try{img=await takePhoto();}catch(err){alert(err.message);return;}
        if(!img)return; // canceled: stays unchecked
        await setDoc(doc(db,'checkPhotos',pre+id),{img,key:scope+'|'+key,itemId:id,by:S.me,at:serverTimestamp()});
        touched=true;await setDoc(ref,{key:scope+'|'+key,itemId:id,by:S.me,at:serverTimestamp(),hasPhoto:true});addMade();
        return;
      }
      touched=true;await setDoc(ref,{key:scope+'|'+key,itemId:id,by:S.me,at:serverTimestamp(),...(made!=null?{made}:{})});addMade();
    }
  };
  $('#rb').onclick=emailIt;
  const add=()=>{
    const t=$('#nt').value.trim();if(!t)return;$('#nt').value='';
    addDoc(collection(db,'listItems'),{scope,text:t,by:S.me,at:serverTimestamp(),active:true});
  };
  $('#ab').onclick=add;
  $('#nt').onkeydown=e=>{if(e.key==='Enter')add();};
}
// END
