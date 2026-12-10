// Past counts: history of every on hand count (this used to be the Par Sheet; counting now lives in prepcount.js).
import {$,esc,sub,fmt,dd,setView,topbar,collection,onSnapshot,query,orderBy,limit,db} from './core.js';

export function showParHist(){
  setView(topbar('Past Counts','prepcount')+'<p class="mut small" style="margin-top:0">Every on hand count (prep items and prepped food), newest first.</p><div id="h"></div>');
  sub(onSnapshot(query(collection(db,'parSheets'),orderBy('at','desc'),limit(20)),s=>{
    const rows=s.docs.map(dd);
    $('#h').innerHTML=rows.length?rows.map(r=>`<details class="card"><summary><b>${esc(r.by)}</b> · ${fmt(r.at)}</summary>${(r.entries||[]).map(e=>`<div class="hl">${esc(e.item)}: ${e.onHand===null?'not counted':e.par==null?`${e.onHand} ${esc(e.unit)} on hand`:`${e.onHand} / ${e.par} ${esc(e.unit)} → need <b>${e.need}</b>`}</div>`).join('')}</details>`).join(''):'<p class="mut center">No counts yet.</p>';
  }));
}
// END
