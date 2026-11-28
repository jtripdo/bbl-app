// Instagram post maker: a ready-to-post image (1080×1350) and caption for a pop-up.
// Share sends it straight to Instagram on iPhone (or save the image and copy the caption).
import {esc} from './core.js';

const dayLong=k=>new Date(k+'T12:00:00').toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'});
const t12=hm=>{const [h,m]=String(hm||'').split(':').map(Number);return isNaN(h)?'':`${((h+11)%12)+1}${m?':'+String(m).padStart(2,'0'):''}${h<12?'am':'pm'}`;};
const img=src=>new Promise((ok,bad)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=bad;i.src=src;});

function wrap(ctx,text,max){const words=String(text).split(/\s+/);const lines=[];let cur='';for(const w of words){const t=cur?cur+' '+w:w;if(ctx.measureText(t).width>max&&cur){lines.push(cur);cur=w;}else cur=t;}if(cur)lines.push(cur);return lines;}

export async function drawPost(e){
  const W=1080,H=1350,c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d');
  x.fillStyle='#F5EDDC';x.fillRect(0,0,W,H);
  x.fillStyle='#F4B931';x.fillRect(0,0,W,250);
  try{const l=await img('logo-ink.png');const s=Math.min(360/l.width,330/l.height);x.drawImage(l,(W-l.width*s)/2,280,l.width*s,l.height*s);}catch(_){}
  x.fillStyle='#1F1A14';x.textAlign='center';
  x.font='800 64px -apple-system,Helvetica,Arial,sans-serif';x.fillText("WE'RE POPPING UP",W/2,150);
  x.font='800 78px -apple-system,Helvetica,Arial,sans-serif';
  let y=740;for(const ln of wrap(x,(e.title||'BBL Pop-up'),940).slice(0,2)){x.fillText(ln,W/2,y);y+=88;}
  x.font='700 50px -apple-system,Helvetica,Arial,sans-serif';x.fillText(dayLong(e.date),W/2,y+20);
  const hrs=e.time?`${t12(e.time)}${e.endTime?' – '+t12(e.endTime):''}`:'';
  if(hrs){x.font='600 46px -apple-system,Helvetica,Arial,sans-serif';x.fillText(hrs,W/2,y+86);}
  if(e.location){x.font='600 40px -apple-system,Helvetica,Arial,sans-serif';let yy=y+160;for(const ln of wrap(x,'📍 '+e.location,960).slice(0,2)){x.fillText(ln,W/2,yy);yy+=52;}}
  x.fillStyle='#1F1A14';x.fillRect(0,H-170,W,170);
  x.fillStyle='#F4B931';x.font='800 54px -apple-system,Helvetica,Arial,sans-serif';x.fillText('#weloveBBL',W/2,H-95);
  x.fillStyle='#FBF8F2';x.font='600 32px -apple-system,Helvetica,Arial,sans-serif';x.fillText(e.preorder!==false?'Pre-order at buttermilkbiscuitlab.com':'buttermilkbiscuitlab.com',W/2,H-45);
  return c;
}
export function caption(e){
  const hrs=e.time?` from ${t12(e.time)}${e.endTime?' to '+t12(e.endTime):''}`:'';
  return `We're popping up! 🧈🍳\n\n📅 ${dayLong(e.date)}${hrs}\n${e.location?'📍 '+e.location+'\n':''}\n${e.preorder!==false?'Skip the line and pre-order at the link in our bio (buttermilkbiscuitlab.com). ':''}BBL Rewards members earn double points at pop-ups.\n\n#weloveBBL #buttermilkbiscuitlab #tampa #tampafood #tampaeats #biscuits #popup #tampabay`;
}

export async function showPostMaker(e){
  const w=document.createElement('div');
  w.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:60;overflow:auto;padding:16px';
  w.innerHTML=`<div style="max-width:440px;margin:auto;background:var(--bg,#12110f);border-radius:20px;padding:16px"><h2 style="margin:0 0 8px">Instagram post</h2><div id="igImg"><p class="mut">Making the image…</p></div>
    <textarea id="igCap" rows="8" style="width:100%;margin-top:10px">${esc(caption(e))}</textarea>
    <button class="btn full" id="igShare">Share to Instagram…</button>
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn ghost sm" id="igCopy" style="flex:1">Copy caption</button><a class="btn ghost sm" id="igSave" style="flex:1;text-align:center" download="bbl-popup.png">Save image</a></div>
    <p class="mut small">On iPhone: tap Share, pick Instagram, then paste the caption (it's copied for you).</p><button class="link full" id="igX">Close</button></div>`;
  document.body.appendChild(w);
  w.querySelector('#igX').onclick=()=>w.remove();
  const c=await drawPost(e);c.style.cssText='width:100%;border-radius:12px;display:block';
  w.querySelector('#igImg').innerHTML='';w.querySelector('#igImg').appendChild(c);
  const blob=await new Promise(r=>c.toBlob(r,'image/png'));
  const url=URL.createObjectURL(blob);w.querySelector('#igSave').href=url;
  const cap=()=>w.querySelector('#igCap').value;
  w.querySelector('#igCopy').onclick=async ev=>{try{await navigator.clipboard.writeText(cap());ev.target.textContent='Copied!';}catch(_){}};
  w.querySelector('#igShare').onclick=async()=>{
    try{await navigator.clipboard.writeText(cap());}catch(_){}
    const file=new File([blob],'bbl-popup.png',{type:'image/png'});
    if(navigator.canShare&&navigator.canShare({files:[file]})){try{await navigator.share({files:[file],text:cap()});}catch(_){}}
    else alert('Sharing isn\'t available here. Tap "Save image", then post it from Instagram. The caption is copied.');
  };
}
