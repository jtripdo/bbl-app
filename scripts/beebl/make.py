# bee•bl video maker. Films the real app screens (with made-up demo data, never real
# customer or team info), has bee•bl say each step, and writes one MP4 per video to out/.
# Runs in GitHub Actions after every app change, so the videos always match the app.
#   python3 scripts/beebl/make.py [video-id ...]
import json, os, re, sys, wave, struct, math, subprocess, threading, asyncio, functools, http.server, socketserver
from datetime import date, datetime, timedelta
DEMO_DAY = date(2026, 12, 7)  # fixed, so a video only changes when the app does
from PIL import Image, ImageDraw, ImageFont
sys.path.insert(0, os.path.dirname(__file__))
from character import biscuit as _biscuit
biscuit = functools.lru_cache(maxsize=512)(lambda size, mouth, blink, look: _biscuit(size, mouth, blink, look))

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(HERE, "out"); os.makedirs(OUT, exist_ok=True)
CFG = json.load(open(os.path.join(HERE, "videos.json")))
W, H, FPS = 1080, 1920, 30
PORT = int(os.environ.get("BEEBL_PORT", "8799"))
BG = (18, 17, 15); CREAM = (251, 248, 242); GOLD = (226, 160, 76); LINE = (58, 49, 40)

def font(size, bold=False):
    for p in ([os.path.join(ROOT, "fonts", "BBLLab-Regular.ttf")] if bold == "brand" else []) + [
        "/usr/share/fonts/opentype/inter/Inter-Bold.otf" if bold else "/usr/share/fonts/opentype/inter/Inter-Medium.otf",
        "/usr/share/fonts/truetype/inter/Inter-Bold.ttf" if bold else "/usr/share/fonts/truetype/inter/Inter-Medium.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]:
        if os.path.exists(p): return ImageFont.truetype(p, size)
    return ImageFont.load_default()

# ---------- demo data (made up) ----------
def stub_core():
    t = DEMO_DAY; ds = lambda d: d.isoformat()
    data = {
        "listItems": [
            {"id": "o1", "scope": "opening", "text": "Ovens on to 400"},
            {"id": "o2", "scope": "opening", "text": "Set up the line"},
            {"id": "o3", "scope": "opening", "text": "Log fridge temps"},
            {"id": "o4", "scope": "opening", "text": "Fill the butter wells"},
            {"id": "p1", "scope": "prep_" + ds(t), "text": "Biscuit dough, 3 batches"},
            {"id": "p2", "scope": "prep_" + ds(t), "text": "Slice tomatoes"},
            {"id": "p3", "scope": "prep_" + ds(t), "text": "Hot honey"},
            {"id": "c1", "scope": "closing", "text": "Wipe down the flat top"},
            {"id": "c2", "scope": "closing", "text": "Label and date everything"},
            {"id": "k1", "scope": "cleaning", "text": "Sweep and mop"},
            {"id": "k2", "scope": "cleaning", "text": "Clean the fryer"}],
        "checks": [{"id": "x1", "key": "opening|" + ds(t), "itemId": "o1"}],
        "events": [
            {"id": "e1", "title": "Holiday market pop-up", "date": ds(t + timedelta(days=2)), "time": "10:00", "popup": True},
            {"id": "e2", "title": "Office breakfast catering, 4 dozen", "date": ds(t + timedelta(days=4)), "time": "08:30", "catering": True}],
        "handoffs": [{"id": "h1", "by": "Alex", "text": "Low on hot honey. Catering pickup at 10:30.", "atMs": 1, "seenBy": []}],
        "training": [
            {"id": "t1", "type": "recipe", "title": "Buttermilk biscuit dough", "category": "Biscuits"},
            {"id": "t2", "type": "recipe", "title": "Hot honey", "category": "Sauces"},
            {"id": "t3", "type": "sop", "title": "Biscuit bake-off: cutting and baking", "category": "Biscuits"}],
        "prepItems": [{"id": "l1", "name": "Biscuit dough"}, {"id": "l2", "name": "Sliced tomatoes"}],
        "boProducts": [{"id": "b1", "name": "Buttermilk", "vendor": "Dairy"}, {"id": "b2", "name": "Biscuit flour", "vendor": "Dry goods"}],
    }
    return """
export const S={me:"Sam",uid:"demo",role:"owner",subs:[]};
export const $=s=>document.querySelector(s);
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const sub=u=>{};
export const dstr=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
export const today=()=>dstr(new Date());
export const dd=d=>({id:d.id,...d.data()});
export const dlabel=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d).toLocaleDateString([], {weekday:'short',month:'short',day:'numeric'});};
export const t12=t=>{if(!t)return '';const [h,m]=t.split(':').map(Number);return (h%12||12)+':'+String(m).padStart(2,'0')+' '+(h>=12?'PM':'AM');};
export const setView=h=>{document.querySelector('#view').innerHTML=h;};
export const growthApi=async()=>({});
export const collection=(db,n)=>n; export const query=(c)=>c; export const where=()=>0; export const orderBy=()=>0; export const limit=()=>0; export const db={};
const RAW=""" + json.dumps(data) + """;
RAW.handoffs.forEach(h=>{h.at={toMillis:()=>Date.now()-3600e3}});
const docs=n=>(RAW[n]||[]).map(x=>({id:x.id,data:()=>x}));
export const onSnapshot=(q,cb)=>{setTimeout(()=>cb({docs:docs(q)}),30);return ()=>{};};
export const getDocs=async n=>({docs:docs(n)});
"""

WEATHER = {"current": {"temperature_2m": 72, "weather_code": 1}, "daily": {"temperature_2m_max": [79, 81], "precipitation_probability_max": [10, 20], "weather_code": [1, 2]}}
HARNESS = """<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/dark.css"></head><body><div id="view"></div>
<script type="module">
import {showShift} from "/shift.js"; import {mountQuickBar} from "/quickbar.js";
const go=v=>{ if(v==='shift') showShift(()=>true); };
showShift(()=>true); mountQuickBar(()=>true, go); window.__ready=true;
</script></body></html>"""

# ---------- capture ----------
def serve():
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    http.server.SimpleHTTPRequestHandler.log_message = lambda *a: None
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv

async def capture(video):
    from playwright.async_api import async_playwright
    core = stub_core(); shots = []
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        await pg.add_init_script("window.alert=()=>{};")  # never block
        async def route(r):
            u = r.request.url
            if re.search(r"/core\.js(\?|$)", u): return await r.fulfill(content_type="text/javascript", body=core)
            if "/brief.js" in u: return await r.fulfill(content_type="text/javascript", body="export function mountBrief(el){el.innerHTML='';}")
            if "/__harness" in u: return await r.fulfill(content_type="text/html", body=HARNESS)
            if "open-meteo" in u: return await r.fulfill(json=WEATHER)
            if u.startswith(f"http://127.0.0.1:{PORT}"): return await r.continue_()
            return await r.fulfill(status=404, body="")
        await pg.route("**/*", route)
        await pg.clock.set_fixed_time(datetime(DEMO_DAY.year, DEMO_DAY.month, DEMO_DAY.day, 8, 0))
        errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
        await pg.goto(f"http://127.0.0.1:{PORT}/__harness")
        await pg.wait_for_timeout(1200)
        for i, st in enumerate(video["steps"]):
            if st.get("close"): await pg.evaluate("document.getElementById('qsearch')?.remove()")
            tgt = st.get("target")
            sel, idx = (tgt.split("@") + ["0"])[:2] if tgt else (None, 0)
            box = None
            if sel:
                h = pg.locator(sel).nth(int(idx))
                if st.get("type"):
                    await pg.fill("#qsIn", st["type"]); await pg.wait_for_timeout(500)
                    h = pg.locator(sel).nth(int(idx))
                if await h.count():
                    await h.evaluate("e=>e.scrollIntoView({block:'center'})"); await pg.wait_for_timeout(250)
                    box = await h.bounding_box()
                else:
                    errs.append(f"target not found: {tgt}")
            f = os.path.join(OUT, f"_{video['id']}_{i}.jpg")
            await pg.screenshot(path=f, type="jpeg", quality=92)
            shots.append((f, box, bool(st.get("tap"))))
            if sel and st.get("tap"):  # film the tap first, then the next step shows what it opened
                await pg.locator(sel).nth(int(idx)).click(); await pg.wait_for_timeout(700)
        await b.close()
    if errs: print("  page notes:", errs)
    return shots

# ---------- voice ----------
_voice = None
def say(text, path):
    global _voice
    text = text.strip()
    try:
        from piper import PiperVoice
        if _voice is None:
            m = os.path.join(HERE, "voice", CFG["voice"] + ".onnx")
            _voice = PiperVoice.load(m)
        with wave.open(path, "wb") as wf:
            try:
                from piper import SynthesisConfig
                _voice.synthesize_wav(text, wf, syn_config=SynthesisConfig(length_scale=0.95))
            except ImportError:
                _voice.synthesize(text, wf, length_scale=0.95)
        return
    except Exception as e:
        if os.environ.get("BEEBL_NEED_VOICE"): raise
        print("  (no voice engine here, using a stand-in hum:", type(e).__name__, ")")
    # stand-in: a soft wobbling tone the length speech would take (local testing only)
    sr = 22050; n = int(sr * (0.35 + 0.068 * len(text)))
    with wave.open(path, "wb") as wf:
        wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(sr)
        wf.writeframes(b"".join(struct.pack("<h", int(3000 * abs(math.sin(i / sr * 5)) * math.sin(i / sr * 2 * math.pi * 180))) for i in range(n)))

def read_wav(path):
    with wave.open(path) as wf:
        sr, ch, sw, n = wf.getframerate(), wf.getnchannels(), wf.getsampwidth(), wf.getnframes()
        raw = wf.readframes(n)
    vals = struct.unpack("<%dh" % (len(raw) // 2), raw)[::ch]
    return sr, vals

# ---------- drawing ----------
PHONE_W = 640; PHONE_H = int(844 * PHONE_W / 390); PX, PY = 60, 250
def wrap(d, text, f, width):
    words, lines, cur = text.split(), [], ""
    for w in words:
        t = (cur + " " + w).strip()
        if d.textlength(t, font=f) <= width: cur = t
        else: lines.append(cur); cur = w
    if cur: lines.append(cur)
    return lines

def base_frame(title, shot, caption):
    im = Image.new("RGB", (W, H), BG); d = ImageDraw.Draw(im)
    d.text((70, 70), "bee•bl shows you", font=font(38), fill=GOLD)
    d.text((70, 118), title, font=font(72, "brand"), fill=CREAM)
    ph = Image.open(shot).convert("RGB").resize((PHONE_W, PHONE_H), Image.LANCZOS)
    mask = Image.new("L", ph.size, 0); ImageDraw.Draw(mask).rounded_rectangle([0, 0, PHONE_W - 1, PHONE_H - 1], 44, fill=255)
    d.rounded_rectangle([PX - 10, PY - 10, PX + PHONE_W + 10, PY + PHONE_H + 10], 54, fill=(40, 34, 28), outline=LINE, width=3)
    im.paste(ph, (PX, PY), mask)
    # speech bubble on the right
    bx0, bx1, by0 = PX + PHONE_W + 30, W - 30, 560
    f = font(38, True); lines = wrap(d, caption, f, bx1 - bx0 - 48)
    by1 = by0 + 48 + len(lines) * 52
    d.rounded_rectangle([bx0, by0, bx1, by1], 32, fill=CREAM)
    d.polygon([(bx1 - 150, by1 - 2), (bx1 - 90, by1 - 2), (bx1 - 140, by1 + 60)], fill=CREAM)
    for i, l in enumerate(lines): d.text((bx0 + 24, by0 + 24 + i * 52), l, font=f, fill=(30, 24, 18))
    d.text((70, H - 110), "#weloveBBL", font=font(40, "brand"), fill=GOLD)
    return im, by1

def ring(im, box, t, tap):
    if not box: return im
    d = ImageDraw.Draw(im, "RGBA"); k = PHONE_W / 390
    x0, y0 = PX + box["x"] * k, PY + box["y"] * k
    x1, y1 = x0 + box["width"] * k, y0 + box["height"] * k
    x0, y0, x1, y1 = max(x0, PX), max(y0, PY), min(x1, PX + PHONE_W), min(y1, PY + PHONE_H)
    pulse = 0.5 + 0.5 * math.sin(t * 6)
    g = 6 + 6 * pulse
    d.rounded_rectangle([x0 - g, y0 - g, x1 + g, y1 + g], 26, outline=(226, 160, 76, int(150 + 100 * pulse)), width=7)
    if tap and t < 1.2:  # finger tap
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2; rr = 30 + 40 * (t / 1.2)
        d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], outline=(255, 255, 255, int(220 * (1 - t / 1.2))), width=6)
        d.ellipse([cx - 22, cy - 22, cx + 22, cy + 22], fill=(255, 255, 255, 170))
    return im

def render(video):
    print("•", video["id"])
    shots = asyncio.run(capture(video))
    tmp = os.path.join(OUT, f"_{video['id']}.tmp.mp4"); final = os.path.join(OUT, video["id"] + ".mp4")
    wavs, plan = [], []
    for i, st in enumerate(video["steps"]):
        w = os.path.join(OUT, f"_{video['id']}_{i}.wav"); say(st["say"], w)
        sr, v = read_wav(w); wavs.append(w)
        dur = len(v) / sr + 0.45  # small breath between steps
        spf = sr // FPS; env = []
        for fi in range(int(dur * FPS)):
            seg = v[fi * spf:(fi + 1) * spf]
            env.append(math.sqrt(sum(x * x for x in seg) / len(seg)) if seg else 0)
        peak = max(env) or 1
        plan.append((dur, [min(1, e / peak * 1.4) for e in env]))
    # one audio track with the same breaks
    full = os.path.join(OUT, f"_{video['id']}.wav")
    with wave.open(full, "wb") as out:
        with wave.open(wavs[0]) as wf0: out.setparams(wf0.getparams())
        for w, (dur, _) in zip(wavs, plan):
            with wave.open(w) as wf:
                fr = wf.readframes(wf.getnframes()); out.writeframes(fr)
                pad = int(dur * wf.getframerate()) - wf.getnframes()
                out.writeframes(b"\0" * (2 * wf.getnchannels() * max(0, pad)))
    ff = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                           "-i", full, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k",
                           "-movflags", "+faststart", "-shortest", "-f", "mp4", tmp], stdin=subprocess.PIPE)
    g = 0
    for (shot, box, tap), st, (dur, env) in zip(shots, video["steps"], plan):
        caption = st["say"].replace("bee-bul", "bee•bl")
        base, by1 = base_frame(video["title"], shot, caption)
        cs = 340
        for fi, m in enumerate(env):
            t = fi / FPS; gt = g / FPS; g += 1
            im = ring(base.copy(), box, t, tap)
            blink = (gt % 3.4) < 0.12
            bob = int(6 * math.sin(gt * 3))
            ch = biscuit(cs, round(m, 1) if m > 0.12 else 0.0, blink, round(0.6 * math.sin(gt * 0.7), 1))
            im.paste(ch, (W - cs - 20, by1 + 70 + bob), ch)
            ff.stdin.write(im.tobytes())
    ff.stdin.close()
    if ff.wait() != 0: raise SystemExit("ffmpeg failed for " + video["id"])
    os.replace(tmp, final)
    for f in os.listdir(OUT):
        if f.startswith("_" + video["id"]): os.remove(os.path.join(OUT, f))
    print("  ->", final)

if __name__ == "__main__":
    srv = serve()
    want = sys.argv[1:]
    for v in CFG["videos"]:
        if not want or v["id"] in want: render(v)
    srv.shutdown()
