import {db,auth,S,$,esc,clearSubs,today,dstr,setView,teamApi,topbar} from './core.js';
import {onAuthStateChanged} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {showLogin,showRedeem,signOut,inviteCode} from './auth.js';
import {showList} from './list.js';
import {showParHist} from './par.js?v=20261210a';
import {showChat,showNeeds} from './team.js';
import {showEvents} from './events.js?v=20261202e';
import {showToday} from './today.js?v=20261125m';
import {showPeople} from './people.js';
import {showMealPrep,showMenu,ic} from './mealprep.js';
import {showRecipes} from './recipes.js';
import {showMpPar,showMpParHist} from './mppar.js';
import {showMode} from './mode.js';
import {showPopLoad,TEMPLATE} from './popload.js?v=20261125m';
import {showLabels,showPrepItems,showForecast} from './labels.js';
import {showLoyalty} from './loyalty.js';
import {showEightySix} from './eightysix.js';
import {showTemps} from './temps.js';
import {showHandoff} from './handoff.js';
import {showWebsite} from './website.js';
import {showBoardSettings} from './boardset.js';
import {showTraining} from './training.js';
import {showPhoneAlerts,listenForeground} from './phone.js';
import {showQuotes} from './quotes.js';
import {showGifts} from './gifts.js';
import {showAppSpecials} from './appspecials.js';
import {showTimeClock,showStation} from './timeclock.js?v=20261202d';
import {showPayroll} from './payroll.js?v=20261202a';
import {showBills,showStatement,showOtherSales} from './books.js?v=20261202c';
import {showMarketing} from './marketing.js?v=20261202a';
import {showInbox} from './inbox.js';
import {showAiTeam} from './aiteam.js';
import {showOwnerCal} from './ownercal.js';
import {showMyCard} from './mycard.js';
import {mountBrief} from './brief.js';
import {showFranchise,showRoadmap,showStores,showStore,showRoyalties,showStandards,showVisit,showOpening,showLeads,showLead,showManual,showCompliance} from './franchise.js';
import {mountOrderSwitch} from './orderswitch.js';
import {mountRegCard} from './regcard.js';
import {showShift} from './shift.js';
import {showOwner} from './owner.js';
import {showPostMaker} from './igpost.js';
import {showPrepPlan} from './prepplan.js?v=20261210a';
import {showPrepCount} from './prepcount.js?v=20261210a';
import {mountQuickBar,hideQuickBar} from './quickbar.js';
import {watchAlerts} from './alerts.js';
import {showOrderGuide,showCateringCustomers,showPopupProfit,showFeedback,showBO,showInvoices,showInvoiceForm,showProducts,showRecipeCosts,showWholesale,showWsAccounts,showRecipeForm,showCount,showPL,showNumbersHelp} from './backoffice.js?v=20261210a';

const cur={v:'who'};

function renderBar(){
  $('#bar').innerHTML=S.me?`<span>Signed in as <b>${esc(S.me)}</b></span><button class="link" id="signOut">Sign out</button>`:'';
}

// Page access by role (set by owners on the Team screen). Owners see everything.
const PAGE_OF={frroad:'franchise',frstores:'franchise',frstore:'franchise',frroy:'franchise',frstd:'franchise',frvisit:'franchise',fropen:'franchise',frleads:'franchise',frlead:'franchise',frman:'franchise',frcal:'franchise',station:'clock',parhist:'par',mpmenu:'mealprep',mprecipes:'mealprep',mppar:'mealprep',mpparhist:'mealprep',load:'events',popload:'events',poptemplate:'events',bo:'backoffice',boinv:'backoffice',boinvnew:'backoffice',boprod:'backoffice',bodefs:'backoffice',bopay:'backoffice',bobills:'backoffice',bosales:'backoffice',bostmt:'backoffice',borec:'backoffice',borecedit:'backoffice',bocount:'backoffice',bopl:'backoffice',boforecast:'backoffice',boorder:'backoffice',bocater:'backoffice',boquote:'backoffice',bopop:'backoffice',bowhole:'backoffice',bowsacct:'backoffice',bofb:'backoffice',boardset:'website',prepitems:'labels',prepcount:'prep',par:'prep',parhist:'prep'};
const MANAGER_ONLY=['prepplan','people','backoffice','website','appspecials','marketing','inbox'];
const OWNER_ONLY=['franchise','ownercal','aiteam','mycard'];
export const canSee=p=>S.role==='owner'||!OWNER_ONLY.includes(p)&&((S.access&&S.access[p])||(MANAGER_ONLY.includes(p)?['manager']:['manager','staff'])).includes(S.role);

// Home screen: grouped into Every shift / Team / Manager. Hubs group pages that belong together.
const HUBS={
  checklists:{title:'Checklists',pages:[['opening','sun','Opening','Resets every day'],['closing','moon','Closing','Resets every day'],['cleaning','sparkles','Cleaning','Resets every day']]},
  // Prep works in order: count what we have → the prep sheet shows only what's needed → the order guide shows what to buy.
  // The numbers behind it (products, pars, recipes, counts) live in Back Office → Food & Inventory.
  prephub:{title:'Prep',intro:'On hand keeps itself current: prep adds, sales and tossed food take away. Count only to start or to fix a number.',pages:[['prepcount','box','1. Inventory','Prepped and ingredients, on hand now'],['prep','chef','2. Prep Sheet',"Only what's needed today"],['boorder','cart','3. Order Guide','What to buy, by vendor'],['prepplan','chart','Prep Plan',"This week's forecast behind the numbers"],['labels','tag','Labels','Print prep labels'],['mealprep','utensils','Meal Prep','Our meal prep client: menu, recipes and par']]},
  mkthub:{title:'Marketing',pages:[['marketing','megaphone','Marketing','Posts, approvals, reviews and reports'],['loyalty','star','Rewards','Points and members'],['gifts','gift','Gift Cards','Sell and look up gift cards'],['appspecials','phone','App Specials','Deals shown in the ordering app'],['website','globe','Website','{{brand.site}} and the menu board']]}
};
const HUB_OF={};Object.keys(HUBS).forEach(h=>HUBS[h].pages.forEach(p=>{HUB_OF[p[0]]=h;}));
const SECTIONS=[
  ['Every shift',[['clock','clock','Time Clock'],['checklists','check','Checklists'],['prephub','chef','Prep'],['temps','thermo','Temp Log'],['eightysix','ban','86 Board'],['handoff','note','Shift Handoff']]],
  ['Team',[['chat','chat','Team Chat'],['needs','cart','Needs & Wants'],['events','calendar','Events'],['ownercal','calendar','Our Calendars'],['training','book','Recipes/Training']]],
  ['Business',[['aiteam','users','AI Team'],['inbox','mail','Inbox'],['mkthub','megaphone','Marketing'],['backoffice','chart','Back Office'],['people','users','Team'],['franchise','store','Franchise']]],
  ['Setup',[['alerts','bell','Phone Alerts'],['mode','tablet','Device Mode']]]
];
const seePage=id=>canSee(PAGE_OF[id]||id);
const seeTile=id=>HUBS[id]?HUBS[id].pages.some(p=>seePage(p[0])):seePage(id);

function showDash(){
  const secs=SECTIONS.map(([name,tiles])=>{const t=tiles.filter(x=>seeTile(x[0]));return t.length?`<div class="sec">${name.toUpperCase()}</div><div class="grid">${t.map(x=>`<button class="tile" data-go="${x[0]}"><span>${ic(x[1],26)}</span>${x[2]}</button>`).join('')}</div>`:'';}).join('');
  const post=canSee('marketing')?`<button class="tile wide" data-igquick style="width:100%;min-height:64px;flex-direction:row;gap:12px;margin-bottom:12px"><span>${ic('camera',24)}</span>Post to Instagram</button>`:'';
  const card=canSee('mycard')?`<button class="tile wide" data-go="mycard" style="width:100%;min-height:64px;flex-direction:row;gap:12px;margin-bottom:12px"><span>${ic('idcard',24)}</span>My Card</button>`:'';
  setView(`${card}${post}<p class="center mut">${new Date().toLocaleDateString([], {weekday:'long',month:'long',day:'numeric'})}</p><div id="dashAlert"></div><div id="brief"></div><div id="orderSwitch"></div><div id="regCard"></div>${secs}`);
  mountBrief(document.getElementById('brief'),canSee);
  if(S.role==='owner'||S.role==='manager')mountOrderSwitch(document.getElementById('orderSwitch'));
  mountRegCard(document.getElementById('regCard'));
  if(canSee('today'))watchAlerts(list=>{const el=document.getElementById('dashAlert');if(!el)return;const bad=list.some(a=>a.level==='bad');
    el.innerHTML=list.length?`<button class="card" data-go="today" style="width:100%;text-align:left;border:0;color:inherit;box-shadow:inset 4px 0 0 ${bad?'#ef8a6f':'var(--acc)'},var(--shadow);margin-bottom:12px"><b>${bad?'⚠️':'👀'} ${list.length} thing${list.length>1?'s':''} need${list.length>1?'':'s'} attention</b><div class="mut small">${list.slice(0,2).map(a=>a.text).join(' · ')}</div></button>`:'';});
}

function showHub(id){
  const h=HUBS[id];
  setView(topbar(h.title,'dash')+(h.intro?`<p class="mut small" style="margin-top:0">${esc(h.intro)}</p>`:'')+h.pages.filter(p=>seePage(p[0])).map(p=>`<button class="tile" data-go="${p[0]}" style="width:100%;min-height:84px;flex-direction:row;justify-content:flex-start;gap:16px;padding:0 20px;margin-bottom:12px;text-align:left"><span>${ic(p[1],24)}</span><div>${p[2]}<div class="mut small" style="font-weight:400">${p[3]}</div></div></button>`).join(''));
}

function go(v,arg,title){
  clearSubs();
  const from=cur.v;
  cur.v=v;
  renderBar();
  if(!S.me){hideQuickBar(true);showLogin();return;}
  if(HUBS[v]){S.home='dash';if(seeTile(v))showHub(v);else showDash();return;}
  if(v!=='dash'&&!canSee(PAGE_OF[v]||v)){showDash();return;}
  // Back goes to Back Office when a page was opened from there, else to its section (hub).
  // Back returns to where a page was opened from: My Shift / Owner home / Back Office first, else the page's section (hub).
  S.home=v==='dash'?'dash':(from==='bo'||from==='backoffice')?'bo':(from==='shift'||from==='owner')?from:HUB_OF[v]||'dash';
  hideQuickBar(v==='station');
  const views={
    dash:showDash,shift:()=>showShift(canSee),owner:()=>showOwner(canSee),today:showToday,people:showPeople,par:()=>showPrepCount(seePage),parhist:showParHist,
    mealprep:showMealPrep,mpmenu:showMenu,mprecipes:showRecipes,mppar:showMpPar,mpparhist:showMpParHist,
    opening:()=>showList('opening','Opening Checklist',{note:'This list resets every day.'}),
    closing:()=>showList('closing','Closing Checklist',{note:'This list resets every day.'}),
    cleaning:()=>showList('cleaning','Cleaning List',{note:'This list resets every day.'}),
    prep:()=>{
      // The prep sheet only lists what's needed: the prep plan's amounts minus what's counted, plus prep items under par.
      const tmr=arg==='tomorrow',d=tmr?dstr(new Date(Date.now()+86400000)):today();
      showList('prep_'+d,tmr?'Prep Sheet: Tomorrow':'Prep Sheet',tmr?{key:d,ph:'Add a prep task for tomorrow'}:{ph:'Add a prep task (e.g. 4 lb butter, cubed)',note:'This list is just for today. Tomorrow starts fresh.'});
      const top=document.querySelector('#view .top');
      if(top)top.insertAdjacentHTML('afterend',`<div class="two" style="margin:4px 0 8px"><button class="btn ${tmr?'ghost ':''}sm" data-go="prep">Today</button><button class="btn ${tmr?'':'ghost '}sm" data-go="prep" data-arg="tomorrow">Tomorrow</button></div>
        <p class="mut small" style="margin:0 0 8px">Only what's needed: each item's par for the day minus what's on hand. Sales take off on hand as they happen, and checking a line off adds what you made, so this list keeps up by itself.</p>
        <div style="display:flex;gap:8px;margin:0 0 10px"><button class="btn ghost sm" data-go="prepcount" style="flex:1">1. Count on hand</button>${seePage('boorder')?'<button class="btn ghost sm" data-go="boorder" style="flex:1">3. Order guide</button>':''}${canSee('prepplan')?'<button class="btn ghost sm" data-go="prepplan" style="flex:1">Prep plan</button>':''}</div>`);
    },
    prepplan:showPrepPlan,prepcount:()=>showPrepCount(seePage,arg),inventory:()=>showPrepCount(seePage,arg),
    chat:showChat,needs:showNeeds,events:showEvents,mode:showMode,
    backoffice:showBO,bo:showBO,boinv:showInvoices,boinvnew:()=>showInvoiceForm(arg),boprod:showProducts,borec:showRecipeCosts,bowhole:showWholesale,bowsacct:showWsAccounts,bopay:showPayroll,bobills:showBills,bosales:showOtherSales,bostmt:showStatement,bodefs:showNumbersHelp,borecedit:()=>showRecipeForm(arg),bocount:()=>showPrepCount(seePage,'ingredients'),bopl:showPL,boorder:showOrderGuide,bocater:showCateringCustomers,boquote:showQuotes,bopop:showPopupProfit,bofb:showFeedback,boforecast:showForecast,labels:showLabels,prepitems:showPrepItems,loyalty:showLoyalty,eightysix:showEightySix,temps:showTemps,handoff:showHandoff,website:showWebsite,boardset:showBoardSettings,gifts:showGifts,training:showTraining,alerts:showPhoneAlerts,
    load:()=>showList('load_'+arg,'Load Out: '+(title||'Event'),{key:'event',back:'events',ph:'Add something to load (e.g. 2 hotel pans)'}),
    popload:()=>showPopLoad(arg,title),
    poptemplate:()=>showList(TEMPLATE,'Pop-up Load Out Template',{key:'template',back:'events',ph:'Add an item every pop-up needs',note:'Every pop-up gets these items on its Load Out Sheet. Mark items "Not needed" on a single pop-up instead of removing them here.'})
  ,inbox:showInbox,aiteam:showAiTeam,ownercal:()=>showOwnerCal(arg),mycard:showMyCard,franchise:showFranchise,frroad:showRoadmap,frstores:showStores,frstore:()=>showStore(arg),frroy:showRoyalties,frstd:showStandards,frvisit:()=>showVisit(arg),fropen:showOpening,frleads:showLeads,frlead:()=>showLead(arg),frman:showManual,frcal:showCompliance,appspecials:showAppSpecials,marketing:showMarketing,clock:showTimeClock,station:showStation};
  (views[v]||showDash)();
}

document.addEventListener('click',e=>{
  if(e.target.closest('#signOut')){if(confirm('Sign out of BBL on this device?'))signOut();return;}
  if(e.target.closest('[data-igquick]')){showPostMaker();return;}
  const t=e.target.closest('[data-go]');
  if(t)go(t.dataset.go,t.dataset.arg,t.dataset.title);
});

// Sign-in state: everything someone does is stamped with their own name.
onAuthStateChanged(auth,async user=>{
  clearSubs();
  if(!user){
    S.me=S.uid=S.role=S.username=null;renderBar();
    const code=inviteCode();
    if(code)showRedeem(code);else showLogin();
    return;
  }
  setView('<p class="center mut">Loading…</p>');
  let prof=null,why='This account is not active. Ask a manager.';
  for(let i=0;i<2&&!prof;i++){
    try{prof=await teamApi('me');}
    catch(e){why=e.message;if(/internet|fetch|network/i.test(why)){why='No internet connection. Try again.';break;}}
  }
  if(!prof){await signOut();showLogin(why);return;}
  S.me=prof.name;S.uid=user.uid;S.role=prof.role||'staff';S.username=prof.username;S.access=prof.access||null;
  if(inviteCode()){try{history.replaceState(null,'',location.pathname);}catch(e){}}
  listenForeground();
  const qs=new URLSearchParams(location.search),jump=qs.get('go');
  // This iPad is the shared time clock: open straight into it.
  let mode='team';try{mode=localStorage.getItem('bblMode')||'team';}catch(e){}
  if(jump==='station'||mode==='clock'){try{localStorage.setItem('bblMode','clock');history.replaceState(null,'',location.pathname);}catch(e){}go('station');return;}
  if(jump==='marketing'&&canSee('marketing')){try{history.replaceState(null,'',location.pathname);}catch(e){}go('marketing');return;}
  mountQuickBar(seePage,go);
  // The "BBL Post" home screen icon (post.html) opens straight into a new Instagram post.
  if(jump==='post'){try{history.replaceState(null,'',location.pathname);}catch(e){}go(S.role==='owner'?'owner':'shift');if(canSee('marketing'))showPostMaker();return;}
  const home=S.role==='owner'?'owner':'shift';
  // Phone alert links (?go=<page>&arg=<id>): open that page if this person can see it; Back goes to their home.
  if(jump&&/^[a-z0-9]{2,24}$/.test(jump)&&jump!==home&&seePage(jump)){try{history.replaceState(null,'',location.pathname);}catch(e){}go(home);go(jump,qs.get('arg')||undefined);return;}
  go((qs.get('gbp')||qs.get('ig'))?'website':home);
});
// END
