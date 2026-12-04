// Opening splash: the stop-motion biscuit build, once per visit. Tap anywhere to skip.
(function () {
  try {
    if (sessionStorage.getItem('bblSplash')) return;
    sessionStorage.setItem('bblSplash', '1');
  } catch (e) {}
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var tall = window.innerHeight >= window.innerWidth;
  var k = tall ? 'v' : 'w';
  var wrap = document.createElement('div');
  wrap.id = 'bblSplash';
  wrap.setAttribute('aria-hidden', 'true');
  wrap.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#1F1A14 url(splash-' + k + '0.jpg?v=3) center/cover no-repeat;transition:opacity .45s ease;cursor:pointer';
  var v = document.createElement('video');
  v.src = 'splash-' + k + '.mp4?v=3';
  v.poster = 'splash-' + k + '0.jpg?v=3';
  v.muted = true; v.autoplay = true; v.playsInline = true;
  v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
  v.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block';
  var skip = document.createElement('span');
  skip.textContent = 'Skip';
  skip.style.cssText = 'position:absolute;right:18px;bottom:calc(env(safe-area-inset-bottom) + 18px);font:16px "BBL Lab","Arial Narrow",sans-serif;color:#FBF8F2;background:rgba(31,26,20,.45);padding:6px 14px;border-radius:999px';
  wrap.appendChild(v); wrap.appendChild(skip);

  var gone = false, prev = '';
  function done() {
    if (gone) return; gone = true;
    wrap.style.opacity = '0';
    document.documentElement.style.overflow = prev;
    setTimeout(function () { wrap.remove(); }, 480);
  }
  wrap.addEventListener('click', done);
  v.addEventListener('ended', function () { setTimeout(done, 350); });
  v.addEventListener('error', done);
  setTimeout(done, 9000);   // never hold anyone up

  function mount() {
    prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.appendChild(wrap);
    var p = v.play();
    if (p && p.catch) p.catch(done);   // autoplay blocked (e.g. Low Power Mode): skip quietly
  }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
