// Quick post: showPostMaker() with no event = any photo or video + a caption you write or the AI writes.
// Instagram posts for pop-ups: a ready-made 1080×1350 image (BBL card, your photo with the
// details, or just your photo) + caption. Post now, schedule it, or share it by hand.
import {overlay,db,S,esc,collection,query,where,getDocs,growthApi} from './core.js';

const dayLong=k=>new Date(k+'T12:00:00').toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'});
const t12=hm=>{const [h,m]=String(hm||'').split(':').map(Number);return isNaN(h)?'':`${((h+11)%12)+1}${m?':'+String(m).padStart(2,'0'):''}${h<12?'am':'pm'}`;};
const img=src=>new Promise((ok,bad)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=bad;i.src=src;});
const W=1080,H=1350,F='"BBL Lab","Arial Narrow",sans-serif';
const isMgr=()=>S.role==='owner'||S.role==='manager';
const KHAKI='#EDE3CC',INK='#1F1A14',BUTTER='#F4B931',CREAM='#FBF8F2';
export const DESIGN=3; // bump when the auto-post look changes, so scheduled auto-posts get the new image
// Real BBL sandwich photos from the site. Each pop-up always gets the same one (picked from its id/date).
const FOOD=['wholesale-bec.jpg','wholesale-sec.jpg','wholesale-sbec.jpg','wholesale-ec.jpg','wholesale-hero.jpg'];
const pickFood=e=>{const k=String(e.id||e.date||'');let h=0;for(const ch of k)h=(h*31+ch.charCodeAt(0))>>>0;return FOOD[h%FOOD.length];};
const dayShort=k=>new Date(k+'T12:00:00').toLocaleDateString('en-US',{weekday:'long',month:'short',day:'numeric'});
// Font size that fits one line in max width (from big down to small).
function fit(x,text,max,big,small,weight=800){let s=big;for(;s>small;s-=2){x.font=`${weight} ${s}px ${F}`;if(x.measureText(text).width<=max)break;}x.font=`${weight} ${s}px ${F}`;return s;}
function rrect(x,X,Y,w,h,r){x.beginPath();x.moveTo(X+r,Y);x.arcTo(X+w,Y,X+w,Y+h,r);x.arcTo(X+w,Y+h,X,Y+h,r);x.arcTo(X,Y+h,X,Y,r);x.arcTo(X,Y,X+w,Y,r);x.closePath();}

function wrap(ctx,text,max){const words=String(text).split(/\s+/);const lines=[];let cur='';for(const w of words){const t=cur?cur+' '+w:w;if(ctx.measureText(t).width>max&&cur){lines.push(cur);cur=w;}else cur=t;}if(cur)lines.push(cur);return lines;}
function cover(x,im,dx,dy,dw,dh){const s=Math.max(dw/im.width,dh/im.height),sw=dw/s,sh=dh/s;x.drawImage(im,(im.width-sw)/2,(im.height-sh)/2,sw,sh,dx,dy,dw,dh);}
// Plain hyphen: the BBL Lab font can't draw '·', en dashes or the pin emoji.
const hours=e=>e.time?`${t12(e.time)}${e.endTime?'-'+t12(e.endTime):''}`:'';
const ellip=(x,t,max)=>{if(x.measureText(t).width<=max)return t;while(t.length>1&&x.measureText(t+'...').width>max)t=t.slice(0,-1);return t.trim()+'...';};

// style: 'card' (BBL design: food photo on top, details on ink) | 'photo' (your photo + details) | 'plain' (just your photo)
// In 'card', your own photo replaces the site's sandwich photo when you pick one.
export async function drawPost(e,{style='card',photo=null}={}){
  try{await document.fonts.load('64px "BBL Lab"');}catch(_){}
  const c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d');x.textAlign='center';
  if(photo&&style==='plain'){cover(x,photo,0,0,W,H);return c;}
  if(photo&&style==='photo'){
    cover(x,photo,0,0,W,H-420);
    x.fillStyle=BUTTER;x.fillRect(0,0,W,110);x.fillStyle=INK;x.font=`800 54px ${F}`;x.fillText("WE'RE POPPING UP",W/2,75);
    x.fillStyle=KHAKI;x.fillRect(0,H-420,W,420);x.fillStyle=INK;
    fit(x,e.title||'BBL Pop-up',960,64,40);let y=H-330;x.fillText(ellip(x,e.title||'BBL Pop-up',960),W/2,y);
    const when=dayLong(e.date)+(hours(e)?' / '+hours(e):'');fit(x,when,980,44,30,700);x.fillText(when,W/2,y+66);
    if(e.location){x.font=`600 38px ${F}`;x.fillText(ellip(x,e.location,980),W/2,y+124);}
    x.fillStyle=INK;x.fillRect(0,H-150,W,150);x.fillStyle=BUTTER;x.font=`800 50px ${F}`;x.fillText('#{{brand.tagline}}',W/2,H-82);
    x.fillStyle=CREAM;x.font=`600 30px ${F}`;x.fillText(e.preorder!==false?'Pre-order at {{brand.site}}':'{{brand.site}}',W/2,H-36);
    return c;
  }
  // BBL design: real food photo fills the top two-thirds, details on an ink panel below.
  const PH=900;x.fillStyle=INK;x.fillRect(0,0,W,H);
  let food=photo;if(!food){try{food=await img(pickFood(e));}catch(_){try{food=await img('hero-bg.jpg');}catch(__){}}}
  if(food)cover(x,food,0,0,W,PH);else{x.fillStyle=KHAKI;x.fillRect(0,0,W,PH);}
  const g=x.createLinearGradient(0,PH-160,0,PH);g.addColorStop(0,'rgba(31,26,20,0)');g.addColorStop(1,'rgba(31,26,20,.85)');x.fillStyle=g;x.fillRect(0,PH-160,W,160);
  // Butter tag on the photo.
  x.textAlign='left';x.font=`800 50px ${F}`;const tag="WE'RE POPPING UP",tw=x.measureText(tag).width;
  x.fillStyle=BUTTER;rrect(x,48,48,tw+56,86,18);x.fill();x.fillStyle=INK;x.fillText(tag,76,110);
  // Small logo on a cream chip.
  try{const l=await img('logo-ink.png');const s=Math.min(150/l.width,110/l.height),lw=l.width*s,lh=l.height*s;
    x.fillStyle=CREAM;rrect(x,W-48-lw-36,48,lw+36,lh+28,18);x.fill();x.drawImage(l,W-48-lw-18,62,lw,lh);}catch(_){}
  x.textAlign='center';
  // Ink panel: date biggest in butter, then pop-up name in cream, then hours / place.
  const date=dayShort(e.date);x.fillStyle=BUTTER;fit(x,date,980,112,64);x.fillText(date,W/2,1020);
  const title=e.title||'BBL Pop-up';x.fillStyle=CREAM;fit(x,title,980,64,44);x.fillText(ellip(x,title,980),W/2,1105);
  const where=[hours(e),e.location].filter(Boolean).join(' / ');
  if(where){x.fillStyle='rgba(251,248,242,.78)';fit(x,where,980,40,30,600);x.fillText(ellip(x,where,980),W/2,1170);}
  x.fillStyle=BUTTER;x.fillRect(W/2-60,1225,120,4);
  x.fillStyle='rgba(251,248,242,.7)';x.font=`600 30px ${F}`;x.fillText(e.preorder!==false?'Pre-order at {{brand.site}}':'{{brand.site}}',W/2,1295);
  return c;
}
// "Sold out" graphic: a real food photo, blurred, with a sorry-you-missed-us note and the next pop-up.
export async function drawSoldOut(e,next){
  try{await document.fonts.load('64px "BBL Lab"');}catch(_){}
  const c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d');x.textAlign='center';
  let food=null;try{food=await img(pickFood(e));}catch(_){try{food=await img('hero-bg.jpg');}catch(__){}}
  if(food){ // blur that works on every iPhone: shrink a lot, then stretch back up smoothly
    const t=document.createElement('canvas');t.width=Math.round(W/22);t.height=Math.round(H/22);const tx=t.getContext('2d');tx.imageSmoothingEnabled=true;cover(tx,food,0,0,t.width,t.height);
    const m=document.createElement('canvas');m.width=Math.round(W/6);m.height=Math.round(H/6);const mx=m.getContext('2d');mx.imageSmoothingEnabled=true;mx.imageSmoothingQuality='high';mx.drawImage(t,0,0,m.width,m.height);
    x.imageSmoothingEnabled=true;x.imageSmoothingQuality='high';x.drawImage(m,0,0,W,H);
  }else{x.fillStyle=KHAKI;x.fillRect(0,0,W,H);}
  x.fillStyle='rgba(31,26,20,.48)';x.fillRect(0,0,W,H);
  try{const l=await img('logo-ink.png');const sc=Math.min(220/l.width,150/l.height),lw=l.width*sc,lh=l.height*sc;x.fillStyle=CREAM;rrect(x,W/2-lw/2-26,120,lw+52,lh+40,22);x.fill();x.drawImage(l,W/2-lw/2,140,lw,lh);}catch(_){}
  // Stamp
  x.save();x.translate(W/2,560);x.rotate(-0.06);x.fillStyle=BUTTER;rrect(x,-400,-120,800,240,30);x.fill();x.fillStyle=INK;x.font=`800 170px ${F}`;x.fillText('SOLD OUT',0,62);x.restore();
  x.fillStyle=CREAM;x.font=`800 66px ${F}`;x.fillText('SORRY YOU MISSED US!',W/2,800);
  x.fillStyle='rgba(251,248,242,.88)';x.font=`600 44px ${F}`;x.fillText('Thank you, Tampa.',W/2,880);x.fillText('We hope to see you next time.',W/2,940);
  if(next&&next.date){x.fillStyle=BUTTER;x.fillRect(W/2-60,1010,120,4);x.font=`700 40px ${F}`;x.fillStyle=CREAM;x.fillText('NEXT POP-UP',W/2,1080);
    const line=dayShort(next.date)+(next.location?' / '+next.location:next.title?' / '+next.title:'');x.fillStyle=BUTTER;fit(x,line,980,58,36);x.fillText(ellip(x,line,980),W/2,1150);}
  x.fillStyle=BUTTER;x.font=`800 50px ${F}`;x.fillText('#{{brand.tagline}}',W/2,H-70);
  return c;
}
export function soldOutCaption(e,next){
  const where=e.location||e.title||'the pop-up';
  return `SOLD OUT at ${where}! 🙌 Thank you, Tampa. Sorry if you missed us, we hope to see you next time.${next&&next.date?`\n\nNext pop-up: ${dayLong(next.date)}${next.time?' at '+t12(next.time):''}${next.location?', '+next.location:''}.`:''}\n\n#{{brand.tagline}} #tampa #tampafood #biscuits`;
}
// JPEG under Instagram's and our size limits.
export function toJpeg(c){let q=0.9,u=c.toDataURL('image/jpeg',q);while(u.length>900000&&q>0.5){q-=0.1;u=c.toDataURL('image/jpeg',q);}return u;}

export function caption(e){
  // Hook / 2-4 short lines / one ask / place / 3 hashtags. No prices.
  const wd=new Date(e.date+'T12:00:00').toLocaleDateString('en-US',{weekday:'long'});
  const hrs=e.time?` from ${t12(e.time)}${e.endTime?' to '+t12(e.endTime):''}`:'';
  const lines=[`Biscuit pop-up this ${wd}! 🧈`,'',
    `We're at ${e.title||'our pop-up'} on ${dayLong(e.date)}${hrs}.`,
    'Scratch buttermilk biscuits, built into breakfast sandwiches.',
    e.preorder!==false?'Skip the line: pre-order at the link in our bio.':'Come early, they go fast.',
    'BBL Rewards members earn double points at pop-ups.','',
    "Tag who you're bringing 👇",''];
  if(e.location)lines.push('📍 '+e.location,'');
  lines.push('#{{brand.tagline}} #tampaeats #tampafood');
  return lines.join('\n');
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
    try{const c=await drawPost(e);await growthApi('igSave',{id:'auto_'+e.id,auto:true,design:DESIGN,eventId:e.id,caption:caption(e),image:toJpeg(c),postAt:when});}catch(_){}
  }
}

// Quick post image: your photo as it is, trimmed only if it's taller or wider than Instagram allows (4:5 to 1.91:1).
function quickCanvas(photo){const r=Math.min(1.91,Math.max(0.8,photo.width/photo.height));const c=document.createElement('canvas');c.width=W;c.height=Math.round(W/r);cover(c.getContext('2d'),photo,0,0,c.width,c.height);return c;}

export async function showPostMaker(e){
  const quick=!e;e=e||{};
  const w=document.createElement('div');
  w.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:60;overflow:auto;padding:16px';
  w.innerHTML=`<div style="max-width:440px;margin:auto;background:var(--bg,#12110f);border-radius:20px;padding:16px"><h2 style="margin:0 0 8px">${quick?'Post to Instagram':'Instagram post'}</h2>
    <div class="tr-x" id="igStyle" style="display:flex;gap:6px;margin-bottom:8px"><button class="btn sm" data-st="card">BBL design</button><button class="btn ghost sm" data-st="photo">My photo + details</button><button class="btn ghost sm" data-st="plain">Just my photo</button></div>
    <div id="igImg"><p class="mut">Making the image…</p></div>
    <div style="display:flex;gap:8px;margin-top:8px"><label class="btn ghost sm" style="flex:1;text-align:center">📷 Choose a photo<input type="file" accept="image/*" id="igFile" style="display:none"></label><label class="btn ghost sm" style="flex:1;text-align:center">🎬 Choose a video<input type="file" accept="video/*" id="igVid" style="display:none"></label></div>
    ${isMgr()?`<details id="igFly" style="margin-top:8px"><summary class="btn ghost sm" style="display:block;text-align:center;list-style:none">✨ Make a flyer with AI</summary><div style="margin-top:6px"><textarea id="igFlyTxt" rows="3" style="width:100%" placeholder="What should it say? e.g. Closed Christmas weekend, back Dec 27. Or: New hot honey chicken biscuit, this Saturday only.">${quick?'':esc([e.title,e.date?dayLong(e.date):'',hours(e),e.location].filter(Boolean).join(', '))}</textarea><p class="small mut" style="margin:2px 0 6px">Uses the photo you chose (or one of our real sandwich photos) with BBL colors and logo. Check the words before you post: AI sometimes misspells.</p><button class="btn sm full" id="igFlyGo">Make it</button><p class="small" id="igFlyMsg" style="margin:4px 0 0"></p></div></details>`:''}
    <textarea id="igCap" rows="7" style="width:100%;margin-top:10px" placeholder="Write your caption here, or tap ✨ and the AI writes it from your photo or video.">${quick?'':esc(caption(e))}</textarea>
    <div style="display:flex;gap:6px;align-items:center;margin-top:6px"><button class="btn ghost sm" id="igAi" style="flex:1">✨ ${quick?'AI write it':'Write caption'}</button><select id="igTone" style="flex:1;margin:0"><option value="fun">Fun</option><option value="short">Short</option><option value="hype">Hype</option></select></div>
    <input id="igNote" placeholder="Anything to mention? (optional, e.g. new hot honey biscuit)" style="margin-top:6px;width:100%">
    <p class="small" id="igAiMsg" style="margin:4px 0 0"></p>
    <div id="igPost"></div>
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn ghost sm" id="igShare" style="flex:1">Share manually…</button><a class="btn ghost sm" id="igSave" style="flex:1;text-align:center" download="bbl-popup.jpg">Save image</a></div>
    <button class="link full" id="igX">Close</button></div>`;
  document.body.appendChild(w);overlay(w);
  const $w=s=>w.querySelector(s);
  $w('#igX').onclick=()=>w.remove();
  let style=quick?'plain':'card',photo=null,basePhoto=null,canvas=null,existing=null,video=null,videoUrl='',videoId='';
  const render=async()=>{
    $w('#igStyle').style.display=video||quick?'none':'flex';
    if(video){
      $w('#igImg').innerHTML=`<video src="${videoUrl}" controls playsinline muted style="width:100%;max-height:calc(70vh / var(--tz,1));border-radius:12px;display:block;background:#000"></video><p class="mut small" style="margin:6px 0 0">Posts as a Reel. <button class="link" id="igNoVid">Use a photo instead</button></p>`;
      $w('#igNoVid').onclick=()=>{video=null;videoId='';render();};
      const a=$w('#igSave');a.href=videoUrl;a.download=video.name||'bbl-popup.mp4';a.textContent='Save video';canvas=null;return;
    }
    $w('#igSave').textContent='Save image';$w('#igSave').download='bbl-popup.jpg';
    if(style!=='card'&&!photo){$w('#igImg').innerHTML='<p class="mut small" style="padding:30px 0;text-align:center">'+(quick?'Choose a photo or a video to get started.':'Choose a photo below.')+'</p>';canvas=null;return;}
    canvas=quick?quickCanvas(photo):await drawPost(e,{style,photo});canvas.style.cssText='width:100%;border-radius:12px;display:block';
    $w('#igImg').innerHTML='';$w('#igImg').appendChild(canvas);$w('#igSave').href=toJpeg(canvas);
    w.querySelectorAll('[data-st]').forEach(b=>b.className=`btn ${b.dataset.st===style?'':'ghost '}sm`);
  };
  const fg=$w('#igFlyGo');if(fg)fg.onclick=async()=>{
    const t=$w('#igFlyTxt').value.trim();if(!t){$w('#igFlyMsg').textContent='Type what the flyer should say.';return;}
    fg.disabled=true;$w('#igFlyMsg').textContent='Making your flyer… about 20 seconds.';
    try{let src='';const bp=basePhoto;if(bp){const c=document.createElement('canvas');const k=Math.min(1,1600/Math.max(bp.width,bp.height));c.width=Math.round(bp.width*k);c.height=Math.round(bp.height*k);c.getContext('2d').drawImage(bp,0,0,c.width,c.height);src=c.toDataURL('image/jpeg',0.85);}
      const r=await growthApi('aiFlyer',{text:t,photo:src});photo=await img(r.image);video=null;videoId='';style='plain';await render();$w('#igFlyMsg').innerHTML='<span class="good">Done. Check the words, then post or save it below. Tap Make it again for a different version.</span>';}
    catch(err){$w('#igFlyMsg').innerHTML=`<span class="bad">${esc(err.message)}</span>`;}
    fg.disabled=false;};
  $w('#igStyle').onclick=ev=>{const b=ev.target.closest('[data-st]');if(!b)return;style=b.dataset.st;render();};
  $w('#igFile').onchange=async ev=>{const f=ev.target.files[0];if(!f)return;const u=URL.createObjectURL(f);try{photo=await img(u);basePhoto=photo;video=null;videoId='';if(style==='card')style='photo';render();}catch(_){alert('That photo couldn\'t be opened.');}};
  $w('#igVid').onchange=ev=>{const f=ev.target.files[0];ev.target.value='';if(!f)return;
    if(f.size>60*1024*1024){alert('That video is over 60 MB. Trim it or pick a shorter one (Reels work best under 90 seconds).');return;}
    if(videoUrl)URL.revokeObjectURL(videoUrl);video=f;videoUrl=URL.createObjectURL(f);videoId='';render();};
  // Sends the video to the server in pieces (each under 1 MB). Returns its id.
  const uploadVideo=async msg=>{
    if(videoId)return videoId;
    const PART=570000,n=Math.ceil(video.size/PART);let id='';
    for(let i=0;i<n;i++){
      msg(`Uploading video… ${Math.round(i/n*100)}%`);
      const b64=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]||'');r.onerror=no;r.readAsDataURL(video.slice(i*PART,(i+1)*PART));});
      let tries=0;for(;;){try{const r=await growthApi('igVideoPart',{id,i,n,b64,type:video.type});id=r.id;break;}catch(x){if(++tries>=3)throw x;await new Promise(r=>setTimeout(r,1500));}}
    }
    videoId=id;return id;
  };
  const cap=()=>$w('#igCap').value;
  // AI caption (Gemini). Sends the event details and, if one is chosen, a small copy of the photo.
  const small=()=>{const v=video?$w('#igImg video'):null;const src=v&&v.readyState>=2?v:photo;if(!src)return '';const W=src.videoWidth||src.width||512,H=src.videoHeight||src.height||512;const k=Math.min(1,512/Math.max(W,H));const c=document.createElement('canvas');c.width=Math.round(W*k);c.height=Math.round(H*k);try{c.getContext('2d').drawImage(src,0,0,c.width,c.height);return c.toDataURL('image/jpeg',0.8);}catch(_){return '';}};
  $w('#igAi').onclick=async()=>{const b=$w('#igAi'),label=b.textContent,say=h=>{$w('#igAiMsg').innerHTML=h;};say('');
    if(quick&&!photo&&!video){say('<span class="bad">Choose a photo or video first, so the AI can see it.</span>');return;}
    b.disabled=true;b.textContent='✨ Writing…';
    try{
      // A video needs its first picture loaded before the AI can look at it.
      const v=video?$w('#igImg video'):null;
      if(v&&v.readyState<2){try{v.load();}catch(_){}await new Promise(r=>{v.addEventListener('loadeddata',r,{once:true});setTimeout(r,3000);});}
      // Look a moment into the video: the very first picture is often black.
      if(v&&v.paused&&v.currentTime<0.2&&v.duration>0.6){await new Promise(r=>{v.addEventListener('seeked',r,{once:true});setTimeout(r,2500);try{v.currentTime=Math.min(1.5,v.duration/3);}catch(_){r();}});}
      const pic=small(),note=$w('#igNote').value;
      if(quick&&!pic&&!note.trim())throw new Error("The AI couldn't see that video. Type what it shows in the box below, then tap again.");
      const r=await growthApi('aiCaption',{quick,video:!!video,tone:$w('#igTone').value,note,photo:pic,event:{name:e.name||'',day:e.date?dayLong(e.date):'',time:hours(e),location:e.location||'',preorder:!quick&&e.preorder!==false}});
      $w('#igCap').value=r.caption;say('<span class="mut">Check it over: you can edit it, or tap again for another version.</span>');}
    catch(err){say(`<span class="bad">${esc(err.message)}</span>`);}
    b.disabled=false;b.textContent=label;};
  $w('#igShare').onclick=async()=>{if(!canvas&&!video)return;try{await navigator.clipboard.writeText(cap());}catch(_){}
    const file=video?video:new File([await new Promise(r=>canvas.toBlob(r,'image/jpeg',0.9))],'bbl-popup.jpg',{type:'image/jpeg'});
    if(navigator.canShare&&navigator.canShare({files:[file]})){try{await navigator.share({files:[file],text:cap()});}catch(_){}}else alert(`Tap "${video?'Save video':'Save image'}", then post it from Instagram. The caption is copied.`);};
  // Direct posting (managers, once Instagram is connected).
  const drawPostBox=async()=>{
    const box=$w('#igPost');
    if(!isMgr()){box.innerHTML='';return;}
    const st=await igStatus(true);
    if(!st||!st.connected){box.innerHTML=`<p class="mut small">Connect Instagram in <b>Website → Instagram</b> to post straight from here.</p>`;return;}
    const q=quick?null:await getDocs(query(collection(db,'igPosts'),where('eventId','==',e.id))).catch(()=>null);
    const posts=q?q.docs.map(d=>({id:d.id,...d.data()})).filter(p=>p.status!=='canceled').sort((a,b)=>(b.atMs||0)-(a.atMs||0)):[];
    existing=posts.find(p=>p.status==='scheduled'||p.status==='failed'||p.status==='processing')||null;
    const posted=posts.filter(p=>p.status==='posted');
    const def=existing?existing.postAt:quick?Date.now()+3600000:Math.max(Date.now()+15*60000,autoTime(e,'eve'));
    box.innerHTML=`${posted.map(p=>`<p class="small good">✓ Posted ${new Date(p.postedAt).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}${p.permalink?` · <a href="${esc(p.permalink)}" target="_blank" rel="noopener">view</a>`:''}</p>`).join('')}
      ${existing?`<p class="small ${existing.status==='failed'?'bad':'warn'}">${existing.status==='failed'?'Last try failed: '+esc(existing.error):existing.status==='processing'?'Instagram is processing the video. It posts by itself within about 10 minutes.':`Scheduled for ${new Date(existing.postAt).toLocaleString([], {weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}${existing.auto?' (auto)':''}`}</p>`:''}
      <p class="mut small" style="margin:8px 0 4px">Posting to <b>@${esc(st.username)}</b>${existing?'. Saving replaces the scheduled post with this photo or video and caption.':''}</p>
      <button class="btn full" id="igNow">Post to Instagram now</button>
      <div class="two" style="margin-top:8px"><input type="datetime-local" id="igAt" value="${localInput(def)}"><button class="btn ghost" id="igSched">${existing&&existing.status==='scheduled'?'Update schedule':'Schedule'}</button></div>
      ${existing&&existing.status==='scheduled'?'<p class="center"><button class="link" id="igCancel">Cancel the scheduled post</button></p>':''}<p id="igMsg" class="small"></p>`;
    const go=async now=>{
      if(!canvas&&!video){$w('#igMsg').innerHTML='<span class="bad">Choose a photo or video first.</span>';return;}
      const at=new Date($w('#igAt').value).getTime();
      if(!now&&!(at>Date.now())){$w('#igMsg').innerHTML='<span class="bad">Pick a time in the future.</span>';return;}
      if(now&&!confirm(`Post this to @${st.username} now?`))return;
      const say=t=>{const m=$w('#igMsg');if(m)m.textContent=t;};
      try{const media=video?{videoId:await uploadVideo(say)}:{image:toJpeg(canvas)};
        say(now?(video?'Sending to Instagram… videos can take a minute.':'Posting… this can take up to 30 seconds.'):'Saving…');
        const r=await growthApi('igSave',{id:existing?existing.id:undefined,eventId:e.id||'',caption:cap(),...media,now,postAt:at});
        const msg=r.status==='processing'?'<span class="good">Sent! Instagram is processing the video. It posts by itself within about 10 minutes.</span>':now?`<span class="good">Posted! 🎉</span>${r.permalink?` <a href="${esc(r.permalink)}" target="_blank" rel="noopener">View it</a>`:''}`:'<span class="good">Scheduled.</span>';await drawPostBox();const m=$w('#igMsg');if(m)m.innerHTML=msg;}
      catch(x){$w('#igMsg').innerHTML=`<span class="bad">${esc(x.message)}</span>`;}
    };
    $w('#igNow').onclick=()=>go(true);$w('#igSched').onclick=()=>go(false);
    const cx=$w('#igCancel');if(cx)cx.onclick=async()=>{await growthApi('igCancel',{id:existing.id});drawPostBox();};
  };
  await render();drawPostBox();
}
