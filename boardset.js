// Team app → Website → Menu board: hero item, tags, upsell cards, morning/lunch menus, QR code and live extras.
import {db,$,esc,setView,topbar,doc,getDoc,setDoc} from './core.js';
import {takePhoto} from './photo.js';

const FN='https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net';
const TAGS=[['new','New'],['fav','Lab favorite'],['spicy','Spicy'],['popup','Pop-ups only']];
const DEF={hero:{itemId:'',label:'Lab favorite'},tags:{},upsells:[],dayparts:{on:false,switch:'11:00',cats:{}},qr:'order',low:{on:true,at:5},popular:{on:true,min:5},reels:true};

export async function showBoardSettings(){
  setView(topbar('Menu board','website')+`<p class="mut small">What the TV menu board shows. Changes reach the screens within a minute.</p>
  <div id="bs"><p class="mut small">Loading the menu…</p></div>`);
  let menu={categories:[],items:[]},locs=[];
  const [cfgSnap,heroSnap]=await Promise.all([getDoc(doc(db,'site','board')),getDoc(doc(db,'site','boardHero'))]);
  const c=Object.assign(structuredClone(DEF),cfgSnap.exists()?cfgSnap.data():{});
  c.hero=Object.assign({},DEF.hero,c.hero);c.dayparts=Object.assign({},DEF.dayparts,c.dayparts);c.low=Object.assign({},DEF.low,c.low);c.popular=Object.assign({},DEF.popular,c.popular);
  let heroImg=heroSnap.exists()?heroSnap.data().img||'':'';
  try{
    locs=(await(await fetch(FN+'/kdsLocations')).json()).locations||[];
    const r=await(await fetch(FN+'/kioskMenu?loc='+encodeURIComponent((locs[0]||{}).id||''))).json();
    if(!r.error)menu=r;
  }catch(e){}
  const items=menu.items.filter(i=>!/cater/i.test((i.categoryNames||[]).join(' ')));
  const catName=id=>(menu.categories.find(x=>x.id===id)||{}).name||'';

  const draw=()=>{
    $('#bs').innerHTML=`
    <div class="sec">Hero item</div>
    <div class="card"><p class="mut small">A featured item that rotates in on the photo side, full-size with its name and price. Use a close-up photo: it's what sells it.</p>
      <select id="hi"><option value="">No hero item</option>${items.map(i=>`<option value="${esc(i.id)}" ${i.id===c.hero.itemId?'selected':''}>${esc(i.name)}</option>`).join('')}</select>
      <input id="hl" maxlength="24" placeholder="Tag (e.g. Lab favorite)" value="${esc(c.hero.label)}">
      <div style="display:flex;gap:10px;align-items:center;margin:8px 0">${heroImg?`<img src="${heroImg}" style="width:72px;height:72px;object-fit:cover;border-radius:12px">`:''}
        <button class="btn ghost sm" id="hp">${heroImg?'Change photo':'Add photo'}</button>${heroImg?'<button class="btn ghost sm" id="hx">Remove photo</button>':''}</div>
      <p class="mut small">No photo? It uses the item's photo from Square, or a big yellow text card.</p></div>

    <div class="sec">Item tags</div>
    <div class="card"><p class="mut small">Tap to add a tag. It shows as a small yellow line under the item.</p>
      ${items.length?items.map(i=>`<div style="padding:10px 0;border-top:1px solid var(--line,#eee)"><b>${esc(i.name)}</b> <span class="mut small">${esc(catName(i.categoryId))}</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${TAGS.map(([k,l])=>{const on=(c.tags[i.id]||[]).includes(k);return `<button class="btn sm ${on?'':'ghost'}" data-tag="${k}" data-it="${esc(i.id)}">${on?'✓ ':''}${l}</button>`;}).join('')}</div></div>`).join(''):'<p class="mut small">Couldn\'t load the menu from Square.</p>'}
    </div>

    <div class="sec">Upsell cards</div>
    <div class="card"><p class="mut small">Cards that rotate in with the photos (up to 6). For example: "Make it a combo", "Add hot honey +$1", "Grab a dozen for the office".</p>
      ${c.upsells.map((u,k)=>`<div style="padding:8px 0;border-top:1px solid var(--line,#eee)"><input data-u="${k}" data-f="title" maxlength="40" placeholder="Headline" value="${esc(u.title)}"><input data-u="${k}" data-f="text" maxlength="90" placeholder="One short line" value="${esc(u.text)}"><div class="two"><input data-u="${k}" data-f="price" maxlength="16" placeholder="Price (optional)" value="${esc(u.price||'')}"><button class="btn ghost sm" data-del="${k}">Remove</button></div></div>`).join('')}
      ${c.upsells.length<6?'<button class="btn ghost sm" id="ua">+ Add a card</button>':''}</div>

    <div class="sec">Morning and lunch menus</div>
    <div class="card"><label class="ib" style="gap:8px"><input type="checkbox" id="dp" style="width:auto" ${c.dayparts.on?'checked':''}> Switch menus at a set time</label>
      <div ${c.dayparts.on?'':'style="display:none"'} id="dpx"><label class="small">Lunch starts at <input type="time" id="dps" value="${esc(c.dayparts.switch)}" style="width:auto;display:inline-block"></label>
      ${menu.categories.filter(x=>items.some(i=>i.categoryId===x.id)).map(x=>`<div style="display:flex;align-items:center;gap:8px;margin-top:6px"><span style="flex:1">${esc(x.name)}</span><select data-dp="${esc(x.id)}" style="width:auto;margin:0">${[['all','All day'],['am','Morning only'],['pm','Lunch only']].map(([v,l])=>`<option value="${v}" ${(c.dayparts.cats[x.id]||'all')===v?'selected':''}>${l}</option>`).join('')}</select></div>`).join('')}</div></div>

    <div class="sec">QR code</div>
    <div class="card"><p class="mut small">A card in the photo rotation with a code people in line can scan.</p>
      <select id="qr">${[['order','Order ahead online'],['rewards','Join BBL Rewards'],['off','No QR code']].map(([v,l])=>`<option value="${v}" ${c.qr===v?'selected':''}>${l}</option>`).join('')}</select>
      <label class="ib" style="gap:8px;margin-top:10px"><input type="checkbox" id="ac" style="width:auto" ${c.appCard!==false?'checked':''}> Also show the "Get the BBL app · 50% off first order" QR card</label></div>

    <div class="sec">Live extras</div>
    <div class="card">
      <label class="ib" style="gap:8px"><input type="checkbox" id="lo" style="width:auto" ${c.low.on?'checked':''}> Show "only a few left" when stock is at or below <input type="number" id="loa" min="1" max="20" value="${c.low.at}" style="width:64px;display:inline-block;margin:0"></label>
      <p class="mut small">Works for items you count in Square (Items → stock tracking).</p>
      <label class="ib" style="gap:8px"><input type="checkbox" id="po" style="width:auto" ${c.popular.on?'checked':''}> Show "popular right now" once an item sells <input type="number" id="pom" min="1" max="50" value="${c.popular.min}" style="width:64px;display:inline-block;margin:0"> today</label>
      <label class="ib" style="gap:8px"><input type="checkbox" id="rl" style="width:auto" ${c.reels?'checked':''}> Play Instagram Reels (silent) in the photo wall</label>
    </div>
    <button class="btn full" id="bsv">Save menu board</button><p id="bsm" class="small"></p>`;
    wire();
  };
  const read=()=>{
    c.hero.itemId=$('#hi').value;c.hero.label=$('#hl').value.trim()||'Lab favorite';
    document.querySelectorAll('[data-u]').forEach(el=>{c.upsells[+el.dataset.u][el.dataset.f]=el.value.trim();});
    c.dayparts.on=$('#dp').checked;c.dayparts.switch=$('#dps').value||'11:00';
    document.querySelectorAll('[data-dp]').forEach(el=>{c.dayparts.cats[el.dataset.dp]=el.value;});
    c.qr=$('#qr').value;c.appCard=$('#ac').checked;
    c.low={on:$('#lo').checked,at:Math.max(1,Math.min(20,+$('#loa').value||5))};
    c.popular={on:$('#po').checked,min:Math.max(1,Math.min(50,+$('#pom').value||5))};
    c.reels=$('#rl').checked;
  };
  const wire=()=>{
    document.querySelectorAll('[data-tag]').forEach(b=>b.onclick=()=>{read();const t=c.tags[b.dataset.it]=c.tags[b.dataset.it]||[];const k=b.dataset.tag;
      if(t.includes(k))t.splice(t.indexOf(k),1);else t.push(k);if(!t.length)delete c.tags[b.dataset.it];draw();});
    document.querySelectorAll('[data-del]').forEach(b=>b.onclick=()=>{read();c.upsells.splice(+b.dataset.del,1);draw();});
    const ua=$('#ua');if(ua)ua.onclick=()=>{read();c.upsells.push({title:'',text:'',price:''});draw();};
    $('#dp').onchange=()=>{$('#dpx').style.display=$('#dp').checked?'':'none';};
    $('#hp').onclick=async()=>{try{const p=await takePhoto();if(p){read();heroImg=p;await setDoc(doc(db,'site','boardHero'),{img:p});draw();}}catch(e){alert(e.message);}};
    const hx=$('#hx');if(hx)hx.onclick=async()=>{read();heroImg='';await setDoc(doc(db,'site','boardHero'),{img:''});draw();};
    $('#bsv').onclick=async()=>{read();c.upsells=c.upsells.filter(u=>u.title);
      try{await setDoc(doc(db,'site','board'),c);$('#bsm').innerHTML='<span class="good">Saved. The screens update within a minute.</span>';}
      catch(e){$('#bsm').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}};
  };
  draw();
}
