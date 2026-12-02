// Live order tracker for customers: Received → In the kitchen → Ready.
// Reads the kitchen ticket (kdsOrders/<Square order id>), which updates the moment the kitchen bumps it.
import {initializeApp,getApps} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {getFirestore,doc,onSnapshot} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const CFG={apiKey:"{{brand.firebase.apiKey}}",authDomain:"{{brand.firebase.projectId}}.firebaseapp.com",projectId:"{{brand.firebase.projectId}}",storageBucket:"{{brand.firebase.projectId}}.firebasestorage.app",messagingSenderId:"{{brand.firebase.senderId}}",appId:"{{brand.firebase.appId}}"};
const COOK_MIN=25; // a scheduled order counts as "in the kitchen" this long before pickup
const CSS=`<style>.trk{margin:18px auto;max-width:420px;text-align:left}.trk-s{display:flex;gap:12px;align-items:center;padding:10px 0;opacity:.45}.trk-s.on{opacity:1}
.trk-d{width:30px;height:30px;border-radius:50%;border:2px solid #1F1A14;display:flex;align-items:center;justify-content:center;font-weight:800;flex:none;background:#fff}
.trk-s.on .trk-d{background:#F4B931}.trk-s.now .trk-d{animation:trkp 1.4s infinite}.trk-l{font-weight:700}.trk-sub{font-size:14px;opacity:.75}
.trk-bar{width:2px;height:14px;background:#1F1A14;opacity:.3;margin-left:14px}@keyframes trkp{50%{box-shadow:0 0 0 7px rgba(244,185,49,.35)}}@media(prefers-reduced-motion:reduce){.trk-s.now .trk-d{animation:none}}.trk-rev{display:block;margin:14px auto 0;max-width:420px;text-align:center;padding:12px 16px;border-radius:999px;background:#1F1A14;color:#fff;font-weight:700;text-decoration:none}</style>`;

export function mountTracker(el,orderId){
  if(!el||!/^[A-Za-z0-9_-]{1,64}$/.test(orderId||''))return;
  const app=getApps().find(a=>a.name==='track')||initializeApp(CFG,'track');
  const db=getFirestore(app);
  let t=null,timer=null;
  const draw=()=>{
    const due=t&&t.dueAt?Date.parse(t.dueAt):0;
    const done=t&&t.status==='done';
    const cooking=t&&t.status==='open'&&(!due||Date.now()>=due-COOK_MIN*60000);
    const step=done?3:cooking?2:t?1:0;
    const when=due?new Date(due).toLocaleString([], {weekday:'short',hour:'numeric',minute:'2-digit'}):'';
    const S=[['Order received',t?(due&&!cooking&&!done?`Scheduled for ${when}. We start it about ${COOK_MIN} min before.`:'The kitchen has your ticket.'):'Sending it to the kitchen…'],
      ['In the kitchen','Fresh biscuits, coming right up.'],
      ['Ready for pickup!',done?'Come grab it while it\'s hot.':'We\'ll update this the moment it\'s ready.']];
    el.innerHTML=CSS+`<div class="trk" aria-live="polite">${S.map((s,i)=>`${i?'<div class="trk-bar"></div>':''}<div class="trk-s ${step>i?'on':''} ${step===i+1&&!done?'now':''}"><div class="trk-d">${step>i?'✓':i+1}</div><div><div class="trk-l">${s[0]}</div><div class="trk-sub">${s[1]}</div></div></div>`).join('')}</div>${done?`<a class="trk-rev" href="https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/growth?action=reviewGo&from=track" target="_blank" rel="noopener">⭐ Loved it? Leave us a Google review</a>`:''}`;
  };
  draw();
  onSnapshot(doc(db,'kdsOrders',orderId),s=>{t=s.exists()?s.data():null;draw();},()=>{});
  timer=setInterval(()=>{if(!document.body.contains(el))return clearInterval(timer);draw();},30000);
}
