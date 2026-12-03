// Address suggestions as you type (website, customer app and team app).
// addressAuto(input) shows up to 5 matching addresses under the box; tap one to fill it in.
// If the lookup isn't available, the box simply works like a normal text box.
const FN = 'https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/growth';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

let styled = false;
function style() {
  if (styled) return; styled = true;
  const s = document.createElement('style');
  s.textContent = `.addr-box{position:relative}.addr-list{position:absolute;left:0;right:0;top:100%;z-index:80;margin-top:4px;background:#fff;color:#1F1A14;border:1.5px solid #d8c9a6;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.18);overflow:hidden;text-align:left}
.addr-list button{display:block;width:100%;text-align:left;background:none;border:0;border-top:1px solid #efe6d2;padding:10px 12px;font:inherit;font-size:15px;color:inherit;cursor:pointer;line-height:1.25}
.addr-list button:first-child{border-top:0}.addr-list button:hover,.addr-list button.on{background:#FBF3DD}.addr-list small{display:block;color:#7A7064;font-size:13px}
.addr-list .by{padding:4px 12px 6px;font-size:11px;color:#9a8f80;text-align:right;border-top:1px solid #efe6d2}`;
  document.head.appendChild(s);
}

export function addressAuto(input) {
  if (!input || input.dataset.addrAuto) return;
  input.dataset.addrAuto = '1';
  style();
  input.setAttribute('autocomplete', 'off');
  const box = document.createElement('div');
  box.className = 'addr-box';
  input.parentNode.insertBefore(box, input);
  box.appendChild(input);
  const list = document.createElement('div');
  list.className = 'addr-list'; list.hidden = true;
  box.appendChild(list);
  let session = '', timer = 0, seq = 0, items = [], pick = -1, off = false;
  const hide = () => { list.hidden = true; pick = -1; };
  const draw = () => {
    if (!items.length) return hide();
    list.innerHTML = items.map((x, i) => `<button type="button" data-i="${i}" class="${i === pick ? 'on' : ''}">${esc(x.main || x.text)}${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</button>`).join('') + '<div class="by">Suggestions by Google</div>';
    list.hidden = false;
  };
  const choose = i => {
    const x = items[i]; if (!x) return;
    input.value = x.text; hide(); session = '';
    input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  input.addEventListener('focus', () => { if (!session) session = uid(); });
  input.addEventListener('input', e => {
    if (off || e.isTrusted === false) return;
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 3) { items = []; return hide(); }
    timer = setTimeout(async () => {
      const my = ++seq;
      try {
        const r = await fetch(FN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'addr', q, s: session || (session = uid()) }) });
        const d = await r.json();
        if (my !== seq) return;
        if (d.off) { off = true; return hide(); }
        items = d.items || []; pick = -1; draw();
      } catch (x) { hide(); }
    }, 280);
  });
  input.addEventListener('keydown', e => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { pick = Math.min(items.length - 1, pick + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { pick = Math.max(0, pick - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter' && pick >= 0) { choose(pick); e.preventDefault(); }
    else if (e.key === 'Escape') hide();
  });
  list.addEventListener('pointerdown', e => { const b = e.target.closest('[data-i]'); if (b) { e.preventDefault(); choose(Number(b.dataset.i)); } });
  input.addEventListener('blur', () => setTimeout(hide, 150));
}
