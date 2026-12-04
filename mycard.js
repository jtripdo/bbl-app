// Team app → My Card (owners): your digital business card. Someone scans the code to open it and save
// your contact, or you send it (text, AirDrop, email) with one tap.
import {S,esc,setView,topbar} from './core.js';

const SITE='https://{{brand.site}}';
const CARDS={joe:{name:'Joe D.',email:'joe@welovebbl.com'},noel:{name:'Noel C.',email:'noel@welovebbl.com'}};
const mine=()=>{const n=`${S.me||''} ${S.username||''}`;return /noel/i.test(n)?'noel':/joe/i.test(n)?'joe':null;};
const url=k=>`${SITE}/card.html?u=${k}`;

function loadQr(){
  if(window.qrcode)return Promise.resolve();
  return new Promise((ok,no)=>{const s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';s.onload=ok;s.onerror=no;document.head.appendChild(s);});
}

export async function showMyCard(){
  const k=mine();
  if(!k){
    setView(topbar('My Card')+`<p class="mut">Which card is yours?</p>
      <div style="display:flex;flex-direction:column;gap:10px">${Object.entries(CARDS).map(([id,c])=>`<button class="btn" data-pick="${id}">${esc(c.name)}</button>`).join('')}</div>`);
    document.querySelectorAll('[data-pick]').forEach(b=>b.onclick=()=>draw(b.dataset.pick));
    return;
  }
  draw(k);
}

function draw(k){
  const c=CARDS[k];
  setView(topbar('My Card')+`
    <div style="background:#1F1A14;color:#FBF8F2;border-radius:22px;padding:22px 18px;text-align:center">
      <img src="logo-dark.png" alt="" style="width:92px">
      <div style="font-family:var(--display,'BBL Lab');font-size:40px;line-height:1;margin-top:10px">${esc(c.name)}</div>
      <div style="color:#D8C9A6;font-size:15px;margin-top:6px">{{brand.name}} · ${esc(c.email)}</div>
      <div id="mcQr" style="background:#fff;border-radius:18px;padding:14px;width:min(240px,70vw);margin:18px auto 0;box-shadow:6px 6px 0 #F4B931"></div>
      <div style="color:#D8C9A6;font-size:15px;margin-top:14px">Have them point their phone camera here</div>
    </div>
    <button class="btn" id="mcSend" style="width:100%;margin-top:14px;font-size:18px">Send my card</button>
    <a class="btn ghost" href="${url(k)}" target="_blank" rel="noopener" style="display:block;text-align:center;margin-top:10px">Open my card</a>
    <p class="mut small" id="mcMsg" style="text-align:center;margin-top:10px">Send opens Messages, AirDrop or email with your contact card and link.</p>`);
  loadQr().then(()=>{const q=window.qrcode(0,'M');q.addData(url(k));q.make();document.getElementById('mcQr').innerHTML=q.createSvgTag({cellSize:6,margin:0,scalable:true});})
    .catch(()=>{document.getElementById('mcQr').innerHTML=`<a href="${url(k)}">${esc(url(k))}</a>`;});
  document.getElementById('mcSend').onclick=async()=>{
    const text=`${c.name} · {{brand.name}}`;
    try{
      // Best: the contact itself (adds straight to their contacts) plus the card link.
      const r=await fetch(`${k}.vcf`);const f=new File([await r.blob()],`${c.name.replace(/\W+/g,' ').trim()}.vcf`,{type:'text/vcard'});
      if(navigator.canShare&&navigator.canShare({files:[f]})){await navigator.share({files:[f],title:text,text:`${text}\n${url(k)}`});return;}
      if(navigator.share){await navigator.share({title:text,text,url:url(k)});return;}
      await navigator.clipboard.writeText(url(k));document.getElementById('mcMsg').textContent='Link copied. Paste it in a text or email.';
    }catch(e){if(e&&e.name!=='AbortError')document.getElementById('mcMsg').textContent='Couldn’t open sharing. Tap "Open my card" and share that page.';}
  };
}
