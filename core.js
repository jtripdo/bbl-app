import {initializeApp} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {initializeFirestore,getFirestore,persistentLocalCache,persistentMultipleTabManager,collection,doc,getDoc,setDoc,addDoc,updateDoc,deleteDoc,onSnapshot,getDocs,query,where,orderBy,limit,serverTimestamp,arrayUnion} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {getAuth} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
export {collection,doc,getDoc,setDoc,addDoc,updateDoc,deleteDoc,onSnapshot,getDocs,query,where,orderBy,limit,serverTimestamp,arrayUnion};

const firebaseConfig={
  apiKey:"{{brand.firebase.apiKey}}",
  authDomain:"{{brand.firebase.projectId}}.firebaseapp.com",
  projectId:"{{brand.firebase.projectId}}",
  storageBucket:"{{brand.firebase.projectId}}.firebasestorage.app",
  messagingSenderId:"{{brand.firebase.senderId}}",
  appId:"{{brand.firebase.appId}}"
};
const app=initializeApp(firebaseConfig);
let _db;
try{_db=initializeFirestore(app,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})});}
catch(e){_db=getFirestore(app);}
export const db=_db;
export const auth=getAuth(app);

// Calls the team account server (invites, sign-up, resets). Sends the sign-in token when signed in.
const FN='https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/teamAccount';
// Growth server: phone alerts, Google page, weekly summary test.
const GFN='https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/growth';
export async function growthApi(action,body={}){
  const h={'Content-Type':'application/json'};
  if(auth.currentUser)h.Authorization='Bearer '+(await auth.currentUser.getIdToken());
  const r=await fetch(GFN,{method:'POST',headers:h,body:JSON.stringify({action,...body})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(d.error||'Something went wrong. Please try again.');
  return d;
}
export async function teamApi(action,body={}){
  const h={'Content-Type':'application/json'};
  if(auth.currentUser)h.Authorization='Bearer '+(await auth.currentUser.getIdToken());
  const r=await fetch(FN,{method:'POST',headers:h,body:JSON.stringify({action,...body})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(d.error||'Something went wrong. Please try again.');
  return d;
}

export const DEFAULT_TEAM=[];

// me = signed-in person's name (stamped on everything they do), role = owner | manager | staff
export const S={me:null,uid:null,role:null,username:null,subs:[],team:[]};

export const $=s=>document.querySelector(s);
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const slug=n=>String(n).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
export const sub=u=>S.subs.push(u);
export const clearSubs=()=>{S.subs.forEach(u=>u());S.subs=[];};
export const dstr=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
export const today=()=>dstr(new Date());
export const fmt=ts=>{const d=ts&&ts.toDate?ts.toDate():new Date();return d.toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});};
export const dd=d=>({id:d.id,...d.data({serverTimestamps:'estimate'})});
export const dlabel=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d).toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'});};
export const t12=t=>{if(!t)return '';const [h,m]=t.split(':').map(Number);return (h%12||12)+':'+String(m).padStart(2,'0')+' '+(h>=12?'PM':'AM');};
export const setView=h=>{$('#view').innerHTML=h;window.scrollTo(0,0);};
// Full-screen pop-up window (event details, quotes, emails…): stays below the phone's top bar, the page behind
// doesn't scroll, and a big ✕ is always on screen.
let ovlStyled=false;
export function overlay(w){
  if(!ovlStyled){ovlStyled=true;const s=document.createElement('style');s.textContent=`.ovl{position:fixed;inset:0;background:rgba(0,0,0,.8);z-index:60;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:calc(env(safe-area-inset-top,0px) + 64px) 12px calc(env(safe-area-inset-bottom,0px) + 28px)}
.ovl-x{position:fixed;top:calc(env(safe-area-inset-top,0px) + 10px);right:14px;z-index:62;width:46px;height:46px;border-radius:50%;border:0;background:#F4B931;color:#1F1A14;font-size:22px;font-weight:800;line-height:46px;text-align:center;box-shadow:0 4px 14px rgba(0,0,0,.4);cursor:pointer}
body.ovl-open{overflow:hidden}`;document.head.appendChild(s);}
  w.removeAttribute('style');w.className='ovl';
  const x=document.createElement('button');x.type='button';x.className='ovl-x';x.setAttribute('aria-label','Close');x.textContent='✕';x.onclick=()=>w.remove();
  w.appendChild(x);
  document.body.classList.add('ovl-open');
  const mo=new MutationObserver(()=>{if(!document.body.contains(w)){if(!document.querySelector('.ovl'))document.body.classList.remove('ovl-open');mo.disconnect();}});
  mo.observe(document.body,{childList:true});
  return w;
}
export const topbar=(t,back)=>`<div class="top"><button class="back" data-go="${back||S.home||'dash'}">← Back</button><h2>${esc(t)}</h2></div>`;
// END
