// Device mode: one app for everything. Each device remembers what it is used for
// and opens straight into it next time.
import {setView,esc} from './core.js';
import {ic} from './mealprep.js';

export const MODE_KEY='bblMode';
const MODES=[
  ['team','users','Team app','Checklists, prep, chat and events.'],
  ['kds','monitor','Kitchen display','Live order tickets for one location. Staff menu: the Menu button, top right.'],
  ['kiosk','tablet','Customer kiosk','Self-order screen for customers. Staff menu: hold the logo on its start screen for 2 seconds.'],
  ['cashier','tablet','Cashier register','Ring up orders at an event or the counter. Each person signs in with their own 4-number cashier PIN; every order is tagged with who rang it. Card and phone pay.'],
  ['clock','clock','Time clock station','Shared iPad at the counter: staff tap their name and 4-number PIN to clock in, take breaks and clock out. To leave: hold "Time Clock" at the top for 2 seconds.'],
  ['board','monitor','Menu board (TV)','Live Square menu with your Instagram photos. Sold-out items update by themselves. Staff menu: tap the screen (or press OK on a remote), then Menu.']
];

const TEXT_KEY='bblText';
const SIZES=[['s','Regular',1],['m','Large',1.15],['l','Extra large',1.3]];

export function currentMode(){try{return localStorage.getItem(MODE_KEY)||'team';}catch(e){return 'team';}}

export function showMode(){
  const cur=currentMode();
  let txt='m';try{txt=localStorage.getItem(TEXT_KEY)||'m';}catch(e){}
  setView(`<div class="top"><button class="back" data-go="dash">← Menu</button><h2>Device Mode</h2></div>
  <div class="sec" style="margin-top:6px">Text size</div>
  <div style="display:flex;gap:8px;margin-bottom:18px">${SIZES.map(z=>`<button class="btn ${z[0]===txt?'':'ghost'}" data-text="${z[0]}" style="flex:1;padding:12px 6px">${z[1]}</button>`).join('')}</div>
  <div class="sec">This device is used for</div>
  <p class="mut" style="margin-top:0">It will open in this mode every time.</p>
  ${MODES.map(m=>`<button class="card modebtn" data-mode="${m[0]}" style="width:100%;text-align:left;color:var(--ink);${m[0]===cur?'outline:2px solid #f2c14e;':''}">
    <div class="ib" style="gap:10px"><b class="ib" style="gap:10px">${ic(m[1],24)} ${esc(m[2])}</b>${m[0]===cur?'<span class="small mut">· this device</span>':''}</div>
    <div class="mut small" style="margin-top:6px">${esc(m[3])}</div></button>`).join('')}`);
}

document.addEventListener('click',e=>{
  const t=e.target.closest('[data-text]');
  if(t){
    const z=SIZES.find(x=>x[0]===t.dataset.text);
    try{localStorage.setItem(TEXT_KEY,z[0]);}catch(x){}
    document.documentElement.style.setProperty('--tz',z[2]);
    showMode();
    return;
  }
  const b=e.target.closest('[data-mode]');
  if(!b)return;
  const m=b.dataset.mode;
  try{localStorage.setItem(MODE_KEY,m);}catch(x){}
  if(m==='kds')location.href='kds.html';
  else if(m==='kiosk')location.href='kiosk.html';
  else if(m==='cashier')location.href='kiosk.html?mode=cashier';
  else if(m==='board')location.href='board.html';
  else if(m==='clock')location.href='app.html?go=station';
  else showMode();
});
// END
