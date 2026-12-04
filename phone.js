// Phone alerts: turn on push notifications for this phone (temps, handoffs, catering).
import {S,$,esc,setView,topbar,growthApi} from './core.js';

const V='10.12.2';
const standalone=()=>window.matchMedia('(display-mode: standalone)').matches||window.navigator.standalone===true;
const isiOS=()=>/iPhone|iPad|iPod/.test(navigator.userAgent);
const supported=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;

let fcm=null;
async function messaging(){
  if(fcm)return fcm;
  const [{getApps,getApp},m]=await Promise.all([import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`),import(`https://www.gstatic.com/firebasejs/${V}/firebase-messaging.js`)]);
  if(!(await m.isSupported()))throw new Error('This phone or browser can\'t get alerts.');
  const reg=await navigator.serviceWorker.register('firebase-messaging-sw.js');
  fcm={m,msg:m.getMessaging(getApps().length?getApp():undefined),reg};
  return fcm;
}
async function token(ask){
  if(Notification.permission!=='granted'){
    if(!ask)return null;
    const p=await Notification.requestPermission();
    if(p!=='granted')throw new Error('Alerts were blocked. To allow them: iPhone Settings → Notifications → BBL.');
  }
  const f=await messaging();
  return f.m.getToken(f.msg,{serviceWorkerRegistration:f.reg});
}

// While the app is open, Firebase hands alerts to the page instead of showing them,
// so show them ourselves (same look as when the app is closed).
let listening=false;
export async function listenForeground(){
  if(listening||!supported()||Notification.permission!=='granted')return;
  listening=true;
  try{
    const f=await messaging();
    f.m.onMessage(f.msg,p=>{const n=p.notification||{};f.reg.showNotification(n.title||'BBL',{body:n.body||'',icon:'logo.png',data:{link:(p.fcmOptions&&p.fcmOptions.link)||'app.html'}});});
  }catch(e){listening=false;}
}

export function showPhoneAlerts(){
  setView(topbar('Phone Alerts','dash')+`<p class="mut small">Get a notification on this phone when something needs attention, even when the app is closed.</p><div id="pa"><p class="mut">Checking this phone…</p></div>`);
  const box=$('#pa');
  if(isiOS()&&!standalone()){
    box.innerHTML=`<div class="card"><b>First, add the app to your Home Screen</b><p class="small">iPhones only send alerts to apps on the Home Screen:</p><ol class="small" style="padding-left:18px;margin:6px 0"><li>Open {{brand.site}}/app.html in Safari</li><li>Tap the Share button (square with an arrow)</li><li>Tap <b>Add to Home Screen</b></li><li>Open BBL from the new icon and come back here</li></ol></div>`;
    return;
  }
  if(!supported()){box.innerHTML='<p class="mut">This browser can\'t get alerts. On iPhone, update to the latest iOS and use the Home Screen app.</p>';return;}
  listenForeground();
  (async()=>{
    let tok=null;
    try{tok=await token(false);}catch(e){}
    const st=await growthApi('pushStatus',{token:tok||''}).catch(()=>({on:false,options:[]}));
    const draw=(s)=>{
      const k=s.kinds||{temps:true,handoff:true,catering:true};
      box.innerHTML=`<div class="card"><div class="ih"><b>Alerts on this phone</b><b class="${s.on?'good':'mut'}">${s.on?'ON':'OFF'}</b></div>
        ${(s.options||[]).map(o=>`<label class="ib" style="gap:10px;margin:10px 0"><input type="checkbox" data-k="${o.kind}" style="width:auto" ${o.always||(s.on?k[o.kind]:true)?'checked':''} ${o.always?'disabled':''}> ${esc(o.label)}${o.always?' <span class="mut small">(always on for owners)</span>':''}</label>`).join('')}
        <button class="btn full" id="paOn">${s.on?'Save':'Turn on alerts'}</button>
        ${s.on?'<p class="center"><button class="link" id="paTest">Send a test</button> · <button class="link" id="paOff">Turn off</button></p>':''}
        <p id="paMsg" class="small"></p></div>`;
      $('#paOn').onclick=async()=>{
        const kinds={};box.querySelectorAll('[data-k]').forEach(c=>{kinds[c.dataset.k]=c.checked;});
        $('#paMsg').textContent='Turning on…';
        try{tok=await token(true);listenForeground();const r=await growthApi('pushOn',{token:tok,kinds});draw({...s,on:true,kinds:r.kinds});$('#paMsg').innerHTML='<span class="good">Alerts are on for this phone.</span>';}
        catch(e){$('#paMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}
      };
      const t=$('#paTest');if(t)t.onclick=async()=>{try{await growthApi('pushTest',{token:tok});$('#paMsg').innerHTML='<span class="good">Sent. It should pop up in a few seconds.</span>';}catch(e){$('#paMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}};
      const o=$('#paOff');if(o)o.onclick=async()=>{await growthApi('pushOff',{token:tok}).catch(()=>{});draw({...s,on:false});};
    };
    draw(st);
  })();
}
// END
