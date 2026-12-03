// Team app → Website (managers): weekly special and Instagram posts shown on the website.
import {db,S,$,esc,sub,dd,setView,topbar,collection,doc,getDoc,setDoc,updateDoc,deleteDoc,onSnapshot,serverTimestamp,growthApi} from './core.js';
import {takePhoto} from './photo.js';

const sunday=()=>{const d=new Date();d.setDate(d.getDate()+((7-d.getDay())%7));return d.toLocaleDateString('en-CA');};

export async function showWebsite(){
  setView(topbar('Website')+`<p class="mut small">What shows on {{brand.site}}, the kiosk and online ordering. Changes go live right away.</p>
  <div class="card" style="display:flex;align-items:center;gap:12px"><div style="flex:1"><b>Menu board</b><div class="mut small">Hero item, tags, upsell cards, morning and lunch menus, QR code.</div></div><button class="btn sm" data-go="boardset">Open</button></div>
  <div class="sec">Instagram</div><div class="card" id="igc"><p class="mut small">Checking…</p></div>
  <div class="sec">Google page</div><div class="card" id="gbp"><p class="mut small">Checking…</p></div>
  ${S.role==='owner'?'<div class="sec">Email address</div><div class="card" id="mailc"><p class="mut small">Checking…</p></div>':''}
  <div class="sec">Weekly special</div>
  <div class="card" style="display:flex;align-items:center;gap:12px"><div style="flex:1"><b id="stT">…</b><div class="mut small" id="stS"></div></div><button class="btn" id="tog">…</button></div>
  <div class="card">
    <input type="checkbox" id="on" style="display:none">
    <input id="ti" placeholder="Name (e.g. The Hot Honey Hog)" maxlength="50">
    <textarea id="de" rows="3" maxlength="240" placeholder="One or two mouth-watering lines"></textarea>
    <div class="two"><input id="pr" placeholder="Price (e.g. $14)" maxlength="20"><input id="en" type="date"></div>
    <select id="wh"><option value="order">Button: Order online</option><option value="popups">Button: See the pop-up calendar</option><option value="none">No button</option></select>
    <div style="display:flex;gap:10px;align-items:center;margin:8px 0"><img id="pv" style="width:72px;height:72px;object-fit:cover;border-radius:12px;display:none"><button class="btn ghost sm" id="ph">📷 Add a photo</button><button class="link" id="phx" style="display:none">Remove photo</button></div>
    <label class="ib" style="gap:8px"><input type="checkbox" id="cd" style="width:auto" checked> Show a countdown to the end date</label>
    <button class="btn full" id="sv">Save special</button><p id="msg" class="small"></p>
  </div>
  <div class="sec">Saved specials</div><div id="lib"><p class="mut small">Specials you save show up here so you can run them again.</p></div>
  <div class="sec">Instagram on the home page (backup)</div>
  <div class="card"><p class="mut small"><b>Only used if Instagram isn't connected</b>, since your latest posts now show automatically. Paste links to up to 6 Instagram posts or reels from @{{brand.instagram}} (Share → Copy link). They show as a row on the home page.</p>
    <textarea id="ig" rows="6" placeholder="https://www.instagram.com/p/…"></textarea>
    <button class="btn full" id="igs">Save posts</button><p id="igm" class="small"></p></div>`);
  googleCard();instaCard();emailCard();
  let img='';
  const [sp,ig]=await Promise.all([getDoc(doc(db,'site','special')),getDoc(doc(db,'site','instagram'))]);
  const s=sp.exists()?sp.data():{};
  $('#on').checked=!!s.on;$('#ti').value=s.title||'';$('#de').value=s.desc||'';$('#pr').value=s.price||'';$('#en').value=s.ends||sunday();$('#wh').value=s.cta||'order';$('#cd').checked=s.countdown!==false;
  img=s.img||'';const showImg=()=>{$('#pv').style.display=img?'block':'none';$('#pv').src=img||'';$('#phx').style.display=img?'inline':'none';};showImg();
  $('#ph').onclick=async()=>{try{const p=await takePhoto();if(p){img=p;showImg();}}catch(e){alert(e.message);}};
  $('#phx').onclick=()=>{img='';showImg();};
  // One-tap on/off
  const status=()=>{
    const on=$('#on').checked,title=$('#ti').value.trim(),end=$('#en').value;
    const ended=end&&new Date(end+'T23:59:59').getTime()<Date.now();
    $('#stT').innerHTML=on&&!ended?`<span style="color:var(--ok)">● LIVE</span> ${esc(title)}`:`<span class="mut">● OFF</span>${title?' '+esc(title):''}`;
    $('#stS').textContent=on&&ended?'The end date has passed, so it isn\'t showing. Pick a new end date.':on?`Showing on the website, order page and kiosk${end?' until '+new Date(end+'T12:00').toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'}):''}.`:'Not showing anywhere.';
    $('#tog').textContent=on?'Turn off':'Turn on';
  };
  status();
  $('#tog').onclick=async()=>{
    const want=!$('#on').checked;
    if(want&&!$('#ti').value.trim()){alert('Fill in the special below first.');return;}
    if(want&&$('#en').value&&new Date($('#en').value+'T23:59:59').getTime()<Date.now())$('#en').value=sunday();
    $('#on').checked=want;
    await save(false);status();$('#msg').textContent='';
  };
  const save=async(toLib)=>{
    const d={on:$('#on').checked,title:$('#ti').value.trim(),desc:$('#de').value.trim(),price:$('#pr').value.trim(),ends:$('#en').value,cta:$('#wh').value,countdown:$('#cd').checked,img};
    await setDoc(doc(db,'site','special'),{...d,by:S.me,at:serverTimestamp()});
    if(toLib&&d.title){const id=d.title.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,60);await setDoc(doc(db,'specials',id),{title:d.title,desc:d.desc,price:d.price,cta:d.cta,img:d.img,countdown:d.countdown,lastRun:Date.now(),by:S.me});}
  };
  $('#sv').onclick=async()=>{
    if(!$('#ti').value.trim()){alert('Give the special a name.');return;}
    await save(true);status();
    $('#msg').innerHTML=`<span style="color:var(--ok)">Saved${$('#on').checked?'. It\'s live.':'. Tap "Turn on" above when you\'re ready.'}</span>`;
  };
  // Saved specials library
  let lib=[];
  sub(onSnapshot(collection(db,'specials'),sn=>{lib=sn.docs.map(dd).sort((a,b)=>(b.lastRun||0)-(a.lastRun||0));
    $('#lib').innerHTML=lib.length?lib.map(x=>`<div class="card" style="display:flex;gap:10px;align-items:center">${x.img?`<img src="${x.img}" style="width:48px;height:48px;object-fit:cover;border-radius:10px">`:''}<div style="flex:1"><b>${esc(x.title)}</b><div class="mut small">${esc(x.price||'')}${x.lastRun?' · last run '+new Date(x.lastRun).toLocaleDateString():''}</div></div><button class="btn sm" data-use="${x.id}">Use</button><button class="x" data-del="${x.id}">✕</button></div>`).join(''):'<p class="mut small">Specials you save show up here so you can run them again.</p>';}));
  $('#lib').onclick=async e=>{
    const u=e.target.closest('[data-use]'),dl=e.target.closest('[data-del]');
    if(dl){if(confirm('Remove this saved special?'))await deleteDoc(doc(db,'specials',dl.dataset.del));return;}
    if(!u)return;const x=lib.find(y=>y.id===u.dataset.use);if(!x)return;
    $('#ti').value=x.title||'';$('#de').value=x.desc||'';$('#pr').value=x.price||'';$('#wh').value=x.cta||'order';$('#cd').checked=x.countdown!==false;img=x.img||'';showImg();$('#en').value=sunday();
    status();window.scrollTo(0,0);$('#msg').textContent='Loaded. Check the end date, then Save or Turn on.';
  };
  $('#ig').value=((ig.exists()&&ig.data().posts)||[]).join('\n');
  $('#igs').onclick=async()=>{
    const posts=[...new Set($('#ig').value.split(/\s+/).map(u=>u.trim()).filter(u=>/^https:\/\/(www\.)?instagram\.com\/(p|reel|tv)\/[A-Za-z0-9_-]+/.test(u)).map(u=>u.split('?')[0].replace(/\/?$/,'/')))].slice(0,6);
    await setDoc(doc(db,'site','instagram'),{posts,by:S.me,at:serverTimestamp()});
    $('#ig').value=posts.join('\n');$('#igm').innerHTML=`<span style="color:var(--ok)">Saved ${posts.length} post${posts.length===1?'':'s'}.</span>`;
  };
}

// Google Business Profile: pop-ups shown on the website also post to the BBL Google page.
function googleCard(){
  const el=$('#gbp');if(!el)return;
  const back=new URLSearchParams(location.search).get('gbp');
  if(back)history.replaceState(null,'',location.pathname);
  const note=back?(back==='connected'?'<p class="small good">Google connected.</p>':`<p class="small bad">${esc(back)}</p>`):'';
  growthApi('gbpStatus').then(g=>{
    const owner=S.role==='owner';
    el.innerHTML=note+(g.connected?`<div class="ih"><b>Connected${g.locationTitle?': '+esc(g.locationTitle):''}</b><span class="good small">ON</span></div>
      <p class="mut small">Every pop-up you show on the website is also posted to your Google page as an event (checked every 10 minutes). Hiding or removing the pop-up removes the Google post.</p>
      ${g.lastError?`<p class="small warn">Last problem: ${esc(g.lastError)}</p>`:''}${owner?'<p><button class="btn ghost sm" id="gSync">Post now</button> <button class="link" id="gOff">Disconnect</button></p>':''}`
      :`<b>Post pop-ups to Google automatically</b><p class="mut small">Pop-ups you show on the website also appear on your Google page and Maps listing.</p>
      ${!g.ready?'<p class="small warn">Waiting on setup: Google needs to approve Business Profile API access, then the Google sign-in keys get added. Ask Claude for the steps.</p>':owner?'<button class="btn" id="gOn">Connect Google</button>':'<p class="mut small">The owner can connect this.</p>'}
      ${g.lastError?`<p class="small warn">${esc(g.lastError)}</p>`:''}`);
    const on=$('#gOn');if(on)on.onclick=async()=>{on.disabled=true;try{location.href=(await growthApi('gbpStart')).url;}catch(e){on.disabled=false;alert(e.message);}};
    const sy=$('#gSync');if(sy)sy.onclick=async()=>{sy.disabled=true;try{const r=await growthApi('gbpSyncNow');alert(r.error?r.error:`Posted ${r.posted||0} pop-up${r.posted===1?'':'s'}.`);}catch(e){alert(e.message);}googleCard();};
    const off=$('#gOff');if(off)off.onclick=async()=>{if(confirm('Disconnect Google? New pop-ups won\'t post to your Google page.')){await growthApi('gbpDisconnect');googleCard();}};
  }).catch(e=>{el.innerHTML=note+`<p class="mut small">${esc(e.message)}</p>`;});
}
// Instagram: connect, and auto-post website pop-ups.
function instaCard(){
  const el=$('#igc');if(!el)return;
  const back=new URLSearchParams(location.search).get('ig');
  if(back)history.replaceState(null,'',location.pathname);
  const note=back?(back==='connected'?'<p class="small good">Instagram connected.</p>':`<p class="small bad">${esc(back)}</p>`):'';
  growthApi('igStatus').then(g=>{
    const owner=S.role==='owner';
    const W={eve:'The night before at 7 PM',morning:'The morning of at 7 AM','2days':'2 days before at noon',week:'1 week before at noon'};
    el.innerHTML=note+(g.connected?`<div class="ih"><b>Connected: @${esc(g.username)}</b><span class="good small">ON</span></div>
      <p class="mut small">Post or schedule from any event's <b>📸 Instagram post</b> button. You can swap in your own photo there.</p>
      <p class="mut small">Your latest posts show on the home page automatically and refresh every 10 minutes. Deleted a post on Instagram? Tap Refresh now to take it off right away. <button class="link" id="igFeedGo">Refresh now</button> <span id="igFeedMsg" class="small"></span></p>
      ${owner?`<label class="ib" style="gap:8px;margin:8px 0"><input type="checkbox" id="igAuto" style="width:auto" ${g.auto.on?'checked':''}> Auto-post every pop-up shown on the website</label>
      <select id="igWhen">${Object.entries(W).map(([k,v])=>`<option value="${k}" ${g.auto.when===k?'selected':''}>${v}</option>`).join('')}</select>
      <p class="mut small">Auto-posts use the BBL design and show as "Scheduled (auto)" on the event, so you can change the photo or caption, or cancel, before it goes out.</p>`:''}
      ${g.lastError?`<p class="small warn">Last problem: ${esc(g.lastError)}</p>`:''}${owner?'<p><button class="link" id="igOff">Disconnect</button></p>':''}`
      :`<b>Post to Instagram from the app</b><p class="mut small">Post or schedule pop-up announcements straight to @{{brand.instagram}}, or have them go out automatically.</p>
      ${!g.ready?'<p class="small warn">Waiting on setup: the Instagram app keys need to be added. Ask Claude for the steps.</p>':owner?`${g.fbReady?'<button class="btn" id="igFb">Connect with Facebook</button> ':''}${g.igReady?`<button class="btn${g.fbReady?' ghost':''}" id="igOn">Connect with Instagram</button>`:''}${g.fbReady?'<p class="mut small">Facebook way: sign in as Joe and pick the BBL Page and @{{brand.instagram}} when asked.</p>':''}`:'<p class="mut small">The owner can connect this.</p>'}
      ${g.lastError?`<p class="small warn">${esc(g.lastError)}</p>`:''}`);
    const go=(b,via)=>{if(b)b.onclick=async()=>{b.disabled=true;try{location.href=(await growthApi('igStart',{via})).url;}catch(e){b.disabled=false;alert(e.message);}};};
    go($('#igOn'),'ig');go($('#igFb'),'fb');
    const off=$('#igOff');if(off)off.onclick=async()=>{if(confirm('Disconnect Instagram? Scheduled posts won\'t go out.')){await growthApi('igDisconnect');instaCard();}};
    const save=async()=>{try{await growthApi('igAutoSet',{on:$('#igAuto').checked,when:$('#igWhen').value});}catch(e){alert(e.message);}};
    const fr=$('#igFeedGo');if(fr)fr.onclick=async()=>{fr.disabled=true;try{const r=await growthApi('igFeed');$('#igFeedMsg').innerHTML=`<span class="good">Updated: ${r.items} posts.</span>`;}catch(e){$('#igFeedMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}fr.disabled=false;};
    if($('#igAuto')){$('#igAuto').onchange=save;$('#igWhen').onchange=save;}
  }).catch(e=>{el.innerHTML=note+`<p class="mut small">${esc(e.message)}</p>`;});
}
// END

// Owners: send the app's emails from {{brand.email}} (Brevo has to verify {{brand.site}} first).
async function emailCard(){
  const el=$('#mailc');if(!el)return;
  let st;try{st=await growthApi('sendDomainStatus');}catch(e){el.innerHTML=`<p class="small bad">${esc(e.message)}</p>`;return;}
  if(st.on){el.innerHTML=`<p class="small"><b class="good">✓ App emails come from ${esc(st.from)}</b></p><p class="small mut">Quotes, menus, receipts and rewards emails all use it.</p>`;return;}
  el.innerHTML=`<b>Send emails from ${esc(st.from)}</b>
    <p class="small" style="margin:6px 0">Right now the app's emails still come from {{brand.emailSend}}. To switch: copy a few records into Squarespace for <b>${esc(st.domain)}</b>. The app does the rest and switches on its own once Brevo checks them.</p>
    <button class="btn sm" id="mRec">Show my Squarespace records</button><div id="mList"></div>
    <button class="btn sm" id="mGo" style="margin-top:10px">Check now</button><p class="small" id="mMsg">${st.pending?'<span class="good">Waiting on Brevo. The app checks every 30 minutes and sends you a phone alert when it switches. Nothing else to do.</span>':''}</p>`;
  const copyBtn=v=>`<button class="btn ghost sm" data-cp="${esc(v)}">Copy</button>`;
  $('#mRec').onclick=async()=>{$('#mRec').disabled=true;$('#mList').innerHTML='<p class="small mut">Setting it up in Brevo…</p>';
    try{const r=await growthApi('sendDomainRecords');
      $('#mList').innerHTML=`<p class="small" style="margin:8px 0 4px">In Squarespace → Domains → <b>${esc(r.domain)}</b> → DNS → <b>Add record</b>. Make one record for each box below, then tap <b>Save</b>. ${r.authenticated?'<b class="good">Brevo says these are all in. ✓</b>':''}</p>`+
        r.records.map((x,n)=>`<div class="card" style="margin:8px 0;padding:10px"><b>Record ${n+1}</b>${x.ok?' <span class="small good">✓ Brevo sees it</span>':''}
          <div class="small" style="margin-top:6px">Type: <b>${esc(x.type)}</b></div>
          <div class="small" style="display:flex;gap:8px;align-items:center;margin-top:4px">Name: <b style="word-break:break-all">${esc(x.name)}</b> ${copyBtn(x.name)}</div>
          <div class="small mut" style="margin-top:4px">Priority and TTL: leave as is</div>
          <div class="small" style="display:flex;gap:8px;align-items:center;margin-top:4px">Data: <span style="word-break:break-all;font-family:monospace;font-size:12px">${esc(x.data.length>60?x.data.slice(0,60)+'…':x.data)}</span> ${copyBtn(x.data)}</div></div>`).join('')+
        `<p class="small mut">Only add these. Don't change or delete records that are already there (those run your email forwarding and website). The app now checks on its own every 30 minutes.</p>`;
      $('#mMsg').innerHTML='<span class="good">Saved. The app checks every 30 minutes and sends you a phone alert when emails switch over.</span>';}
    catch(e){$('#mList').innerHTML=`<p class="small bad">${esc(e.message)}</p>`;}$('#mRec').disabled=false;};
  $('#mList').onclick=async e=>{const b=e.target.closest('[data-cp]');if(!b)return;try{await navigator.clipboard.writeText(b.dataset.cp);b.textContent='Copied ✓';setTimeout(()=>b.textContent='Copy',1500);}catch(x){prompt('Copy this:',b.dataset.cp);}};
  $('#mGo').onclick=async()=>{$('#mGo').disabled=true;$('#mMsg').textContent='Checking…';try{const r=await growthApi('sendDomainCheck');$('#mMsg').innerHTML=`<span class="${r.on?'good':'mut'}">${esc(r.message)}</span>`;if(r.on)setTimeout(emailCard,2500);}catch(e){$('#mMsg').innerHTML=`<span class="bad">${esc(e.message)}</span>`;}$('#mGo').disabled=false;};
}
