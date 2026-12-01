// Instagram posts for pop-ups: a ready-made 1080×1350 image (BBL card, your photo with the
// details, or just your photo) + caption. Post now, schedule it, or share it by hand.
import {db,S,esc,collection,query,where,getDocs,growthApi} from './core.js';

const dayLong=k=>new Date(k+'T12:00:00').toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'});
const t12=hm=>{const [h,m]=String(hm||'').split(':').map(Number);return isNaN(h)?'':`${((h+11)%12)+1}${m?':'+String(m).padStart(2,'0'):''}${h<12?'am':'pm'}`;};
const img=src=>new Promise((ok,bad)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=bad;i.src=src;});
const W=1080,H=1350,F='"BBL Lab","Arial Narrow",sans-serif';
const isMgr=()=>S.role==='owner'||S.role==='manager';

function wrap(ctx,text,max){const words=String(text).split(/\s+/);const lines=[];let cur='';for(const w of words){const t=cur?cur+' '+w:w;if(ctx.measureText(t).width>max&&cur){lines.push(cur);cur=w;}else cur=t;}if(cur)lines.push(cur);return lines;}
function cover(x,im,dx,dy,dw,dh){const s=Math.max(dw/im.width,dh/im.height),sw=dw/s,sh=dh/s;x.drawImage(im,(im.width-sw)/2,(im.height-sh)/2,sw,sh,dx,dy,dw,dh);}
const hours=e=>e.time?`${t12(e.time)}${e.endTime?' – '+t12(e.endTime):''}`:'';

// style: 'card' (BBL design) | 'photo' (your photo + details) | 'plain' (just your photo)
export async function drawPost(e,{style='card',photo=null}={}){
  try{await document.fonts.load('64px "BBL Lab"');}catch(_){}
  const c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d');x.textAlign='center';
  if(photo&&style==='plain'){cover(x,photo,0,0,W,H);return c;}
  if(photo&&style==='photo'){
    cover(x,photo,0,0,W,H-420);
    x.fillStyle='#F4B931';x.fillRect(0,0,W,110);x.fillStyle='#1F1A14';x.font=`800 54px ${F}`;x.fillText("WE'RE POPPING UP",W/2,75);
    x.fillStyle='#F5EDDC';x.fillRect(0,H-420,W,420);x.fillStyle='#1F1A14';
    x.font=`800 64px ${F}`;let y=H-330;for(const ln of wrap(x,e.title||'BBL Pop-up',960).slice(0,1)){x.fillText(ln,W/2,y);}
    x.font=`700 44px ${F}`;x.fillText(dayLong(e.date)+(hours(e)?' · '+hours(e):''),W/2,y+66);
    if(e.location){x.font=`600 38px ${F}`;x.fillText(wrap(x,'📍 '+e.location,980)[0],W/2,y+124);}
    x.fillStyle='#1F1A14';x.fillRect(0,H-150,W,150);x.fillStyle='#F4B931';x.font=`800 50px ${F}`;x.fillText('#{{brand.tagline}}',W/2,H-82);
    x.fillStyle='#FBF8F2';x.font=`600 30px ${F}`;x.fillText(e.preorder!==false?'Pre-order at {{brand.domain}}':'{{brand.domain}}',W/2,H-36);
    return c;
  }
  x.fillStyle='#F5EDDC';x.fillRect(0,0,W,H);x.fillStyle='#F4B931';x.fillRect(0,0,W,250);
  try{const l=await img('logo-ink.png');const s=Math.min(360/l.width,330/l.height);x.drawImage(l,(W-l.width*s)/2,280,l.width*s,l.height*s);}catch(_){}
  x.fillStyle='#1F1A14';x.font=`800 64px ${F}`;x.fillText("WE'RE POPPING UP",W/2,150);
  x.font=`800 78px ${F}`;let y=740;for(const ln of wrap(x,e.title||'BBL Pop-up',940).slice(0,2)){x.fillText(ln,W/2,y);y+=88;}
  x.font=`700 50px ${F}`;x.fillText(dayLong(e.date),W/2,y+20);
  if(hours(e)){x.font=`600 46px ${F}`;x.fillText(hours(e),W/2,y+86);}
  if(e.location){x.font=`600 40px ${F}`;let yy=y+160;for(const ln of wrap(x,'📍 '+e.location,960).slice(0,2)){x.fillText(ln,W/2,yy);yy+=52;}}
  x.fillStyle='#1F1A14';x.fillRect(0,H-170,W,170);x.fillStyle='#F4B931';x.font=`800 54px ${F}`;x.fillText('#{{brand.tagline}}',W/2,H-95);
  x.fillStyle='#FBF8F2';x.font=`600 32px ${F}`;x.fillText(e.preorder!==false?'Pre-order at {{brand.domain}}':'{{brand.domain}}',W/2,H-45);
  return c;
}
// JPEG under Instagram's and our size limits.
export function toJpeg(c){let q=0.9,u=c.toDataURL('image/jpeg',q);while(u.length>900000&&q>0.5){q-=0.1;u=c.toDataURL('image/jpeg',q);}return u;}

export function caption(e){
  const hrs=e.time?` from ${t12(e.time)}${e.endTime?' to '+t12(e.endTime):''}`:'';
  return `We're popping up! 🧈🍳\n\n📅 ${dayLong(e.date)}${hrs}\n${e.location?'📍 '+e.location+'\n':''}\n${e.preorder!==false?'Skip the line and pre-order at the link in our bio ({{brand.domain}}). ':''}BBL Rewards members earn double points at pop-ups.\n\n#{{brand.tagline}} #buttermilkbiscuitlab #tampa #tampafood #tampaeats #biscuits #popup #tampabay`;
}

// When an auto-post goes out, based on the owner's setting.
export function autoTime(e,when){
  const [y,m,d]=e.date.split('-').map(Number);
  const at=(dd,h)=>new Date(y,m-1,d+dd,h,0,0).getTime();
  return when==='morning'?at(0,7):when==='2days'?at(-2,12):when==='week'?at(-7,12):at(-1,19);
}
const localInput=ms=>{const d=new Date(ms);d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,16);};

let igCache=null;
export async function igStatus(force){if(!force&&igCache&&Date.now()-igCache.t<60000)return igCache.v;const v=await growthApi('igStatus').catch(()=>null);igCache={t:Date.now(),v};return v;}

// Auto-post: when the owner turned it on, every upcoming website pop-up gets one scheduled post.
export async function autoSchedule(events){
  if(!isMgr())return;
  const st=await igStatus();if(!st||!st.connected||!st.auto.on)return;
  const t=new Date().toLocaleDateString('en-CA');
  for(const e of events.filter(e=>e.popup&&e.active!==false&&e.date>=t)){
    const start=new Date(`${e.date}T${e.time||'09:00'}`).getTime();
    let when=autoTime(e,st.auto.when);
    if(when<Date.now()){if(start-Date.now()<2*3600000)continue;when=Date.now()+10*60000;}
    try{const c=await drawPost(e);await growthApi('igSave',{id:'auto_'+e.id,auto:true,eventId:e.id,caption:caption(e),image:toJpeg(c),postAt:when});}catch(_){}
  }
}

export async function showPostMaker(e){
  const w=document.createElement('div');
  w.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:60;overflow:auto;padding:16px';
  w.innerHTML=`<div style="max-width:440px;margin:auto;background:var(--bg,#12110f);border-radius:20px;padding:16px"><h2 style="margin:0 0 8px">Instagram post</h2>
    <div class="tr-x" id="igStyle" style="display:flex;gap:6px;margin-bottom:8px"><button class="btn sm" data-st="card">BBL design</button><button class="btn ghost sm" data-st="photo">My photo + details</button><button class="btn ghost sm" data-st="plain">Just my photo</button></div>
    <div id="igImg"><p class="mut">Making the image…</p></div>
    <label class="btn ghost sm" style="display:block;text-align:center;margin-top:8px">📷 Choose a photo<input type="file" accept="image/*" id="igFile" style="display:none"></label>
    <textarea id="igCap" rows="7" style="width:100%;margin-top:10px">${esc(caption(e))}</textarea>
    <div style="display:flex;gap:6px;align-items:center;margin-top:6px"><button class="btn ghost sm" id="igAi" style="flex:1">✨ Write caption</button><select id="igTone" style="flex:1;margin:0"><option value="fun">Fun</option><option value="short">Short</option><option value="hype">Hype</option></select></div>
    <input id="igNote" placeholder="Anything to mention? (optional, e.g. new hot honey biscuit)" style="margin-top:6px;width:100%">
    <p class="small" id="igAiMsg" style="margin:4px 0 0"></p>
    <div id="igPost"></div>
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn ghost sm" id="igShare" style="flex:1">Share manually…</button><a class="btn ghost sm" id="igSave" style="flex:1;text-align:center" download="bbl-popup.jpg">Save image</a></div>
    <button class="link full" id="igX">Close</button></div>`;
  document.body.appendChild(w);
  const $w=s=>w.querySelector(s);
  $w('#igX').onclick=()=>w.remove();
  let style='card',photo=null,canvas=null,existing=null;
  const render=async()=>{
    if(style!=='card'&&!photo){$w('#igImg').innerHTML='<p class="mut small" style="padding:30px 0;text-align:center">Choose a photo below.</p>';canvas=null;return;}
    canvas=await drawPost(e,{style,photo});canvas.style.cssText='width:100%;border-radius:12px;display:block';
    $w('#igImg').innerHTML='';$w('#igImg').appendChild(canvas);$w('#igSave').href=toJpeg(canvas);
    w.querySelectorAll('[data-st]').forEach(b=>b.className=`btn ${b.dataset.st===style?'':'ghost '}sm`);
  };
  $w('#igStyle').onclick=ev=>{const b=ev.target.closest('[data-st]');if(!b)return;style=b.dataset.st;render();};
  $w('#igFile').onchange=async ev=>{const f=ev.target.files[0];if(!f)return;const u=URL.createObjectURL(f);try{photo=await img(u);if(style==='card')style='photo';render();}catch(_){alert('That photo couldn\'t be opened.');}};
  const cap=()=>$w('#igCap').value;
  // AI caption (Gemini). Sends the event details and, if one is chosen, a small copy of the photo.
  const small=()=>{if(!photo)return '';const k=Math.min(1,512/Math.max(photo.width||512,photo.height||512));const c=document.createElement('canvas');c.width=Math.round((photo.width||512)*k);c.height=Math.round((photo.height||512)*k);c.getContext('2d').drawImage(photo,0,0,c.width,c.height);return c.toDataURL('image/jpeg',0.8);};
  $w('#igAi').onclick=async()=>{const b=$w('#igAi');b.disabled=true;b.textContent='✨ Writing…';$w('#igAiMsg').textContent='';
    try{const r=await growthApi('aiCaption',{tone:$w('#igTone').value,note:$w('#igNote').value,photo:small(),event:{name:e.name||'',day:e.date?dayLong(e.date):'',time:hours(e),location:e.location||'',preorder:e.preorder!==false}});
      $w('#igCap').value=r.caption;$w('#igAiMsg').innerHTML='<span class="mut">Check it over: you can edit it, or tap again for another version.</span>';}
    catch(err){$w('#igAiMsg').innerHTML=`<span class="bad">${esc(err.message)}</span>`;}
    b.disabled=false;b.textContent='✨ Write caption';};
  $w('#igShare').onclick=async()=>{if(!canvas)return;try{await navigator.clipboard.writeText(cap());}catch(_){}
    const blob=await new Promise(r=>canvas.toBlob(r,'image/jpeg',0.9));const file=new File([blob],'bbl-popup.jpg',{type:'image/jpeg'});
    if(navigator.canShare&&navigator.canShare({files:[file]})){try{await navigator.share({files:[file],text:cap()});}catch(_){}}else alert('Tap "Save image", then post it from Instagram. The caption is copied.');};
  // Direct posting (managers, once Instagram is connected).
  const drawPostBox=async()=>{
    const box=$w('#igPost');
    if(!isMgr()){box.innerHTML='';return;}
    const st=await igStatus(true);
    if(!st||!st.connected){box.innerHTML=`<p class="mut small">Connect Instagram in <b>Website → Instagram</b> to post straight from here.</p>`;return;}
    const q=await getDocs(query(collection(db,'igPosts'),where('eventId','==',e.id))).catch(()=>null);
    const posts=q?q.docs.map(d=>({id:d.id,...d.data()})).filter(p=>p.status!=='canceled').sort((a,b)=>(b.atMs||0)-(a.atMs||0)):[];
    existing=posts.find(p=>p.status==='scheduled'||p.status==='failed')||null;
    const posted=posts.filter(p=>p.status==='posted');
    const def=existing?existing.postAt:Math.max(Date.now()+15*60000,autoTime(e,'eve'));
    box.innerHTML=`${posted.map(p=>`<p class="small good">✓ Posted ${new Date(p.postedAt).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}${p.permalink?` · <a href="${esc(p.permalink)}" target="_blank" rel="noopener">view</a>`:''}</p>`).join('')}
      ${existing?`<p class="small ${existing.status==='failed'?'bad':'warn'}">${existing.status==='failed'?'Last try failed: '+esc(existing.error):`Scheduled for ${new Date(existing.postAt).toLocaleString([], {weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}${existing.auto?' (auto)':''}`}</p>`:''}
      <p class="mut small" style="margin:8px 0 4px">Posting to <b>@${esc(st.username)}</b>${existing?'. Saving replaces the scheduled post with this image and caption.':''}</p>
      <button class="btn full" id="igNow">Post to Instagram now</button>
      <div class="two" style="margin-top:8px"><input type="datetime-local" id="igAt" value="${localInput(def)}"><button class="btn ghost" id="igSched">${existing&&existing.status==='scheduled'?'Update schedule':'Schedule'}</button></div>
      ${existing&&existing.status==='scheduled'?'<p class="center"><button class="link" id="igCancel">Cancel the scheduled post</button></p>':''}<p id="igMsg" class="small"></p>`;
    const go=async now=>{
      if(!canvas){$w('#igMsg').innerHTML='<span class="bad">Choose a photo first.</span>';return;}
      const at=new Date($w('#igAt').value).getTime();
      if(!now&&!(at>Date.now())){$w('#igMsg').innerHTML='<span class="bad">Pick a time in the future.</span>';return;}
      if(now&&!confirm(`Post this to @${st.username} now?`))return;
      $w('#igMsg').textContent=now?'Posting… this can take up to 30 seconds.':'Saving…';
      try{const r=await growthApi('igSave',{id:existing?existing.id:undefined,eventId:e.id,caption:cap(),image:toJpeg(canvas),now,postAt:at});
        const msg=now?`<span class="good">Posted! 🎉</span>${r.permalink?` <a href="${esc(r.permalink)}" target="_blank" rel="noopener">View it</a>`:''}`:'<span class="good">Scheduled.</span>';await drawPostBox();const m=$w('#igMsg');if(m)m.innerHTML=msg;}
      catch(x){$w('#igMsg').innerHTML=`<span class="bad">${esc(x.message)}</span>`;}
    };
    $w('#igNow').onclick=()=>go(true);$w('#igSched').onclick=()=>go(false);
    const cx=$w('#igCancel');if(cx)cx.onclick=async()=>{await growthApi('igCancel',{id:existing.id});drawPostBox();};
  };
  await render();drawPostBox();
}
