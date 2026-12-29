// Back Office → Shipping: the packing screen and shop settings.
import {$,setView,topbar,growthApi} from './core.js';
import {mountDesk} from './shipdesk.js';
export function showShipping(){
  setView(`<link rel="stylesheet" href="ship.css">`+topbar('Shipping','bo')+`<div class="dk" id="desk"><p>Loading…</p></div>`);
  mountDesk($('#desk'),growthApi);
}
