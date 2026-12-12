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
def seed():
    t = DEMO_DAY; ds = lambda d: d.isoformat()
    base = datetime(t.year, t.month, t.day, 8, 0).timestamp()
    at = lambda mins=0: {"seconds": int(base + mins * 60), "nanoseconds": 0}
    ms = lambda mins=0: int((base + mins * 60) * 1000)
    tm = t + timedelta(days=1)
    L = lambda scope, items: [{"id": f"{scope.replace('-', '')}{i}", "scope": scope, "text": x, "at": at(i)} for i, x in enumerate(items)]
    return {
        "listItems": L("opening", ["Ovens on to 400", "Set up the line", "Log fridge temps", "Fill the butter wells"])
            + L("closing", ["Wipe down the flat top", "Label and date everything", "Take out trash and recycling"])
            + L("cleaning", ["Sweep and mop", "Clean the fryer", "Wipe the reach-ins"])
            + L("prep_" + ds(t), ["Biscuit dough, 3 batches", "Slice tomatoes", "Hot honey", "Shred cheddar"])
            + L("prep_" + ds(tm), ["Biscuit dough, 4 batches", "Pickle onions"]),
        "checks": [{"id": "x1", "key": "opening|" + ds(t), "itemId": "opening0", "by": "Sam", "at": at(1)}],
        "events": [
            {"id": "e1", "title": "Holiday market pop-up", "date": ds(t + timedelta(days=2)), "time": "10:00", "end": "14:00", "location": "Downtown market", "popup": True, "active": True},
            {"id": "e2", "title": "Office breakfast, 4 dozen", "date": ds(t + timedelta(days=4)), "time": "08:30", "location": "Pickup", "catering": True, "active": True},
            {"id": "e3", "title": "Brewery pop-up", "date": ds(t + timedelta(days=6)), "time": "17:00", "end": "21:00", "location": "Local brewery", "popup": True, "active": True}],
        "handoffs": [{"id": "h1", "by": "Alex", "text": "Low on hot honey. Catering pickup at 10:30.", "at": ms(-600), "seenBy": []}],
        "training": [
            {"id": "t1", "type": "recipe", "title": "Buttermilk biscuit dough", "category": "Biscuits", "yield": "24 biscuits", "ingredients": "2 lb flour\n1 lb cold butter, cubed\n3 cups buttermilk\n2 tbsp baking powder\n1 tbsp salt", "steps": "Cut the butter into the flour.\nAdd buttermilk and fold until just combined.\nPat out, fold 3 times, cut.\nBake at 400 for 16 to 18 minutes.", "active": True},
            {"id": "t2", "type": "recipe", "title": "Hot honey", "category": "Sauces", "yield": "1 quart", "ingredients": "1 quart honey\n2 tbsp chili flakes\n1 tbsp vinegar", "steps": "Warm the honey with the chili.\nSteep 20 minutes, strain, add vinegar.", "active": True},
            {"id": "t3", "type": "sop", "title": "Opening the line", "category": "Every shift", "steps": "Ovens on to 400.\nSet up the line.\nLog fridge temps.", "active": True}],
        "trainingDone": [],
        "prepItems": [
            {"id": "l1", "name": "Biscuit dough", "shelf": 2, "shelfUnit": "days", "storage": "Walk-in", "active": True},
            {"id": "l2", "name": "Sliced tomatoes", "shelf": 1, "shelfUnit": "days", "storage": "Reach-in", "active": True},
            {"id": "l3", "name": "Hot honey", "shelf": 14, "shelfUnit": "days", "storage": "Dry storage", "active": True},
            {"id": "l4", "name": "Shredded cheddar", "shelf": 5, "shelfUnit": "days", "storage": "Walk-in", "active": True}],
        "prepLabels": [{"id": "pl1", "name": "Biscuit dough", "amount": "2 batches", "status": "on", "madeAt": ms(-120), "useBy": ms(60 * 40), "by": "Alex"}],
        "parItems": [
            {"id": "p1", "section": "Walk-in", "item": "Biscuit dough", "unit": "batch", "par": 6, "active": True, "at": at(0)},
            {"id": "p2", "section": "Walk-in", "item": "Buttermilk", "unit": "gal", "par": 4, "active": True, "at": at(1)},
            {"id": "p3", "section": "Dry storage", "item": "Flour", "unit": "bag", "par": 5, "active": True, "at": at(2)}],
        "boProducts": [
            {"id": "b1", "name": "Buttermilk", "vendor": "Dairy Co", "unit": "gal", "par": 6, "lastPrice": 5.2},
            {"id": "b2", "name": "Butter", "vendor": "Dairy Co", "unit": "lb", "par": 30, "lastPrice": 4.1, "packName": "case", "packQty": 36, "packUnit": "lb"},
            {"id": "b3", "name": "Biscuit flour", "vendor": "Dry Goods Co", "unit": "bag", "par": 6, "lastPrice": 18}],
        "boCounts": [{"id": "k1", "date": ds(t), "by": "Sam", "lines": [{"productId": "b1", "qty": 2}, {"productId": "b2", "qty": 12}, {"productId": "b3", "qty": 5}]}],
        "boVendors": [],
        "boRecipes": [
            {"id": "r1", "type": "batch", "name": "Biscuit Dough", "portions": 100, "yieldUnit": "biscuits", "ingredients": [{"productId": "b3", "qty": 1, "unit": "bag"}, {"productId": "b2", "qty": 4, "unit": "lb"}, {"productId": "b1", "qty": 1, "unit": "gal"}]},
            {"id": "r2", "type": "menu", "name": "Sausage, Egg, Cheese", "portions": 1, "price": 9, "ingredients": [{"recipeId": "r1", "qty": 1}, {"productId": "b2", "qty": 0.05, "unit": "lb"}]}],
        "inbox": [{"id": "m1", "status": "new", "name": "Dana R.", "from": "dana@example.com", "subject": "Catering for 30 on Friday?", "at": ms(-45)},
                  {"id": "m2", "status": "new", "name": "Office manager", "from": "office@example.com", "subject": "Can you do a breakfast order next week", "at": ms(-300)}],
        "drafts": [{"id": "d1", "status": "draft", "subject": "Biscuits for your team breakfast", "to": "lead@example.com"}],
        "aiCards": [{"id": "a1", "status": "waiting", "title": "Instagram post: weekend pop-up"}],
        "needs": [{"id": "n1", "text": "More to-go boxes", "done": False}],
        "eighty6": [{"id": "x1", "name": "Hot honey chicken", "at": ms(-30)}],
        "tempLogs": [{"id": "tl1", "unitId": "u1", "unitName": "Walk-in", "temp": 44, "ok": False, "at": ms(-20)}],
    }

def fake_api(url, body):
    a = (body or {}).get("action")
    if "teamAccount" in url: return {"name": "Sam", "role": os.environ.get("BEEBL_ROLE", "manager"), "username": "sam"}
    if "kdsLocations" in url: return {"locations": [{"id": "L1", "name": "Pop-ups"}]}
    if "kioskMenu" in url: return MENU
    if "kioskCheckout" in url:
        if a == "regLogin": return {"session": "demo-session", "name": "Sam"}
        if a == "quote": return {"subtotal": 900, "tax": 68, "discount": 0, "total": 968}
        if a in ("pay", "checkout"): return {"ok": True, "orderId": "demo"}
        return {"ok": True, "terminal": False}
    if a == "wsAdmin":
        return {"hasPrices": True, "accounts": [{"id": "w1", "business": "Sunrise Diner", "contact": "Pat", "phone": "813-555-0100", "email": "pat@example.com", "address": "", "active": True, "special": {"biscuit": 1.75}, "link": "https://example.com/wholesale-order.html?k=abc", "orders": 3, "spent": 912.5, "lastDate": "2026-12-01"}],
                "items": [{"key": "biscuit", "name": "Plain biscuit", "price": 2}, {"key": "r2", "name": "Sausage, Egg, Cheese", "price": 6}], "orders": [{"business": "Sunrise Diner", "date": "2026-12-01", "label": "Tue, Dec 1 · 7:00 AM", "pieces": 300, "total": 525, "method": "delivery"}]}
    if a == "wsView":
        t = lambda p: [{"from": 100, "to": 250, "price": p}, {"from": 251, "to": 450, "price": round(p - .75, 2)}, {"from": 451, "to": None, "price": round(p - 1.5, 2)}]
        return {"business": "Sunrise Diner", "contact": "Pat", "address": "123 Main St, Tampa", "minPieces": 100, "leadHours": 48, "tier": {},
                "items": [{"key": "biscuit", "name": "Plain biscuit", "note": "Baked fresh, ready to warm and serve", "photo": "wholesale-hero.jpg", "price": 2.5, "tiers": t(2.5)},
                          {"key": "r2", "name": "Sausage, Egg, Cheese", "note": "Breakfast sandwich, wrapped and ready to warm", "photo": "wholesale-sec.jpg", "price": 4.5, "tiers": t(4.5)}],
                "last": {"lines": {"biscuit": 200, "r2": 60}, "method": "delivery", "address": "123 Main St, Tampa"}, "recent": [{"date": "2026-12-01", "pieces": 260, "total": 770}]}
    if a == "wsQuote":
        return {"lines": [{"name": "Plain biscuit", "qty": 200, "each": 1.75}, {"name": "Sausage, Egg, Cheese", "qty": 60, "each": 3.75}], "pieces": 260, "subtotal": 575, "deliveryFee": 0, "total": 575}
    if a == "wsSlots": return {"slots": [{"at": "2026-12-15T12:00:00Z", "label": "7:00 AM"}]}
    if a in ("clockIn", "clockOut", "clockStatus"):
        if a == "clockIn": CLOCK["open"] = {"in": FIXED_MS + 60000, "place": "counter", "breaks": []}
        if a == "clockOut": CLOCK["open"] = None
        return {"now": FIXED_MS + 120000, "open": CLOCK["open"], "periodHours": 22.5, "period": {"from": DEMO_DAY.isoformat(), "to": (DEMO_DAY + timedelta(days=13)).isoformat()},
                "recent": [{"in": FIXED_MS - 86400000, "out": FIXED_MS - 86400000 + 6.5 * 3600000, "hours": 6.5}]}
    if a in ("prepPlan", "prepSettings", "prepExtra") and os.environ.get("BEEBL_PREP"):
        fx = json.load(open(os.environ["BEEBL_PREP"])); return fx["cfg"] if a == "prepSettings" else fx["plan"]
    if a == "stockGet":
        items = [{"id": "biscuit", "name": "Biscuits", "unit": "biscuits", "par": {str(d): 150 for d in range(7)}, "prepDays": [4], "recipeId": "", "comp": "biscuit", "onHand": 40, "onHandAt": FIXED_MS - 3600000},
                 {"id": "egg", "name": "Eggs", "unit": "portions", "par": {str(d): 60 for d in range(7)}, "prepDays": [3], "recipeId": "", "comp": "egg", "onHand": 24, "onHandAt": FIXED_MS - 3600000},
                 {"id": "par_p2", "name": "Sausage gravy", "unit": "qt", "par": {str(d): 4 for d in range(7)}, "prepDays": [], "recipeId": "", "comp": "", "onHand": 1, "onHandAt": FIXED_MS - 7200000}]
        return {"items": items, "switches": {"sales": True, "tossed": True, "ingredients": True}, "prepDay": DEMO_DAY.isoformat(),
                "today": {"date": DEMO_DAY.isoformat(), "needs": [{"itemId": "biscuit", "name": "Biscuits", "unit": "biscuits", "need": 110, "batches": 2, "catering": 0}, {"itemId": "egg", "name": "Eggs", "unit": "portions", "need": 36, "batches": 0, "catering": 0}, {"itemId": "par_p2", "name": "Sausage gravy", "unit": "qt", "need": 3, "batches": 0, "catering": 0}], "unset": []},
                "tomorrow": {"date": (DEMO_DAY + timedelta(days=1)).isoformat(), "needs": [], "unset": []}, "batches": [], "comps": []}
    if a == "stockOrder": return {"ingredients": [], "running": False, "noRecipe": []}
    if a == "prepCountGet":
        return {"items": [{"id": "biscuit", "name": "Biscuits", "unit": "biscuits"}, {"id": "egg", "name": "Eggs", "unit": "portions"}, {"id": "sausage", "name": "Sausage", "unit": "patties"}, {"id": "bacon", "name": "Bacon", "unit": "portions"}, {"id": "breadpudding", "name": "Bread pudding", "unit": "portions"}], "last": None, "prepDay": DEMO_DAY.isoformat(),
                "pars": [{"id": "p1", "section": "Walk-in", "item": "Biscuit dough", "unit": "batch", "par": 6, "last": None}, {"id": "p2", "section": "Walk-in", "item": "Buttermilk", "unit": "gal", "par": 4, "last": None}, {"id": "p3", "section": "Dry storage", "item": "Flour", "unit": "bag", "par": 5, "last": None}]}
    if a == "stockIngState":
        return {"running": True, "countDate": DEMO_DAY.isoformat(), "items": [
            {"id": "b1", "name": "Buttermilk", "unit": "gal", "category": "Dairy", "pack": None, "par": 6, "onHand": 2, "needsCount": False, "prepNeed": 3, "lastCount": {"date": DEMO_DAY.isoformat(), "by": "Sam"}},
            {"id": "b2", "name": "Butter", "unit": "lb", "category": "Dairy", "pack": {"name": "case", "qty": 36, "unit": "lb"}, "par": 36, "onHand": 50, "needsCount": False, "prepNeed": 10, "lastCount": None},
            {"id": "b3", "name": "Biscuit flour", "unit": "lb", "category": "Dry", "pack": {"name": "bag", "qty": 50, "unit": "lb"}, "par": 100, "onHand": 0, "needsCount": True, "prepNeed": 25, "lastCount": None}]}
    if a == "stockGet":
        return {"items": [{"id": "s1", "name": "Biscuits", "unit": "biscuits", "par": {str(d): 150 for d in range(7)}, "prepDays": [], "onHand": 100, "countedAt": FIXED_MS, "needsCount": False}], "switches": {"sales": True, "tossed": True, "ingredients": True},
                "today": {"date": DEMO_DAY.isoformat(), "needs": [{"name": "Biscuits", "need": 50, "unit": "biscuits", "batches": 1}]}, "tomorrow": {"date": DEMO_DAY.isoformat(), "needs": []}, "prepDay": DEMO_DAY.isoformat(), "batches": [], "comps": []}
    if a == "stockVariance":
        return {"rows": [{"kind": "prepped", "name": "Biscuits", "unit": "biscuits", "units": -6, "dollars": -4.42}], "missing": -4.42, "unmatched": []}
    if a == "clockBoard": return {"now": FIXED_MS, "period": {"from": DEMO_DAY.isoformat(), "to": DEMO_DAY.isoformat()}, "punches": [], "onNow": [], "team": []}
    return {}

MENU = {"categories": [{"id": "c1", "name": "Biscuits"}, {"id": "c2", "name": "Sides"}],
        "items": [{"id": "i1", "name": "Bacon, egg and cheese", "categoryId": "c1", "price": 900, "variations": [{"id": "v1", "name": "Regular", "price": 900}], "modifierLists": []},
                  {"id": "i2", "name": "Hot honey chicken", "categoryId": "c1", "price": 1100, "variations": [{"id": "v2", "name": "Regular", "price": 1100}], "modifierLists": []},
                  {"id": "i3", "name": "Butter and jam", "categoryId": "c1", "price": 500, "variations": [{"id": "v3", "name": "Regular", "price": 500}], "modifierLists": []},
                  {"id": "i4", "name": "French toast sticks", "categoryId": "c2", "price": 700, "variations": [{"id": "v4", "name": "Regular", "price": 700}], "modifierLists": []}],
        "popular": []}
WEATHER = {"current": {"temperature_2m": 72, "weather_code": 1}, "daily": {"temperature_2m_max": [79, 81], "precipitation_probability_max": [10, 20], "weather_code": [1, 2]}}
SITE = os.path.join(OUT, "_site")
FIXED_MS = int(datetime(DEMO_DAY.year, DEMO_DAY.month, DEMO_DAY.day, 8, 0).timestamp() * 1000)
CLOCK = {"open": None}

def build_site():
    import shutil
    if os.path.isdir(SITE): shutil.rmtree(SITE)
    os.makedirs(SITE)
    for f in os.listdir(ROOT):
        p = os.path.join(ROOT, f)
        if os.path.isfile(p) and not f.startswith("."): shutil.copy(p, SITE)
    subprocess.run(["node", os.path.join(ROOT, ".github", "scripts", "stamp.js"), SITE, "beebl"], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    for dname in ("fonts",):
        if os.path.isdir(os.path.join(ROOT, dname)): shutil.copytree(os.path.join(ROOT, dname), os.path.join(SITE, dname))

def serve():
    build_site()
    h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=SITE)
    http.server.SimpleHTTPRequestHandler.log_message = lambda *a: None
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(("127.0.0.1", PORT), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv

DEVICES = {"phone": (390, 844), "ipad": (820, 1180)}
JS_GO = "v=>{const [a,b]=v.split(':');const x=document.createElement('button');x.dataset.go=a;if(b)x.dataset.arg=b;x.style.display='none';document.body.appendChild(x);x.click();x.remove();}"

async def act(pg, a):
    if "go" in a: await pg.evaluate(JS_GO, a["go"]); await pg.wait_for_timeout(900)
    if "click" in a: await pg.locator(a["click"]).first.evaluate("e=>e.click()"); await pg.wait_for_timeout(a.get("wait", 600))
    if "fill" in a: await pg.locator(a["fill"][0]).first.fill(a["fill"][1]); await pg.wait_for_timeout(500)
    if "keys" in a:
        for k in a["keys"]: await pg.click(f'{a.get("pad", "#keypad")} [data-k="{k}"]'); await pg.wait_for_timeout(120)
        await pg.wait_for_timeout(900)
    if "eval" in a: await pg.evaluate(a["eval"]); await pg.wait_for_timeout(400)
    if "wait" in a and len(a) == 1: await pg.wait_for_timeout(a["wait"])

async def open_page(p, video):
    vw, vh = DEVICES[video.get("device", "phone")]
    b = await p.chromium.launch()
    pg = await b.new_page(viewport={"width": vw, "height": vh}, device_scale_factor=2)
    await pg.add_init_script("window.alert=()=>{};window.confirm=()=>true;window.prompt=()=>null;window.print=()=>{};window.__BEEBL_SEED=" + json.dumps(seed()) + ";"
        "try{localStorage.setItem('kiosk-location',JSON.stringify({id:'L1',name:'Pop-ups'}));localStorage.setItem('register-device','\"Register 1\"');localStorage.setItem('bblMode','team')}catch(e){}")
    fake = open(os.path.join(HERE, "fakefb.js")).read()
    async def route(r):
        u = r.request.url
        if "gstatic.com/firebasejs" in u: return await r.fulfill(content_type="text/javascript", body=fake)
        if "cloudfunctions.net" in u or "/kioskMenu" in u or "/kdsLocations" in u or "/kioskCheckout" in u:
            try: body = json.loads(r.request.post_data or "{}")
            except Exception: body = {}
            return await r.fulfill(json=fake_api(u, body))
        if "open-meteo" in u: return await r.fulfill(json=WEATHER)
        if u.startswith(f"http://127.0.0.1:{PORT}"): return await r.continue_()
        return await r.fulfill(status=404, body="")
    await pg.route("**/*", route)
    await pg.clock.set_fixed_time(datetime(DEMO_DAY.year, DEMO_DAY.month, DEMO_DAY.day, 8, 0))
    await pg.goto(f"http://127.0.0.1:{PORT}/{video.get('url', 'app.html')}")
    await pg.wait_for_timeout(1800)
    return b, pg

async def capture(video):
    from playwright.async_api import async_playwright
    shots = []; errs = []; CLOCK["open"] = video.get("clockedIn") and {"in": FIXED_MS - 3600000, "place": "counter", "breaks": []} or None
    async with async_playwright() as p:
        b, pg = await open_page(p, video)
        pg.on("pageerror", lambda e: errs.append(str(e)))
        for a in video.get("before", []): await act(pg, a)
        for i, st in enumerate(video["steps"]):
            for a in st.get("do", []): await act(pg, a)
            tgt = st.get("target"); box = None
            if tgt:
                sel, idx = (tgt.split("@") + ["0"])[:2]
                h = pg.locator(sel).nth(int(idx))
                if await h.count():
                    await h.evaluate("e=>e.scrollIntoView({block:'center'})"); await pg.wait_for_timeout(250)
                    box = await h.evaluate("e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}}")
                else: errs.append(f"target not found: {tgt}")
            f = os.path.join(OUT, f"_{video['id']}_{i}.jpg")
            await pg.screenshot(path=f, type="jpeg", quality=92)
            shots.append((f, box, bool(st.get("tap"))))
            if tgt and st.get("tap") and box:  # film the tap first, then the next step shows what it opened
                await h.evaluate("e=>e.click()"); await pg.wait_for_timeout(800)
            for a in st.get("after", []): await act(pg, a)
        await b.close()
    if errs: print("  page notes:", errs[:6])
    return shots

async def peek(views, device="phone"):
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        b, pg = await open_page(p, {"device": device, "url": "kiosk.html?mode=cashier" if views == ["cashier"] else "app.html"})
        errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
        for v in views:
            if v != "cashier": await act(pg, {"go": v})
            await pg.screenshot(path=os.path.join(OUT, f"peek_{v}.jpg"), type="jpeg", quality=80, full_page=True)
        print("errors:", errs); await b.close()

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
PX, PY = 60, 250
def fit(device):
    vw, vh = DEVICES[device]; k = min(640 / vw, 1385 / vh)
    return int(vw * k), int(vh * k)
PHONE_W, PHONE_H = fit("phone"); DEVW = 390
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
    d = ImageDraw.Draw(im, "RGBA"); k = PHONE_W / DEVW
    x0, y0 = PX + box["x"] * k, PY + box["y"] * k
    x1, y1 = x0 + box["width"] * k, y0 + box["height"] * k
    x0, y0, x1, y1 = max(x0, PX), max(y0, PY), min(x1, PX + PHONE_W), min(y1, PY + PHONE_H)
    if x1 - x0 < 4 or y1 - y0 < 4: return im
    pulse = 0.5 + 0.5 * math.sin(t * 6)
    g = 6 + 6 * pulse
    d.rounded_rectangle([x0 - g, y0 - g, x1 + g, y1 + g], 26, outline=(226, 160, 76, int(150 + 100 * pulse)), width=7)
    if tap and t < 1.2:  # finger tap
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2; rr = 30 + 40 * (t / 1.2)
        d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], outline=(255, 255, 255, int(220 * (1 - t / 1.2))), width=6)
        d.ellipse([cx - 22, cy - 22, cx + 22, cy + 22], fill=(255, 255, 255, 170))
    return im

def render(video):
    global PHONE_W, PHONE_H, DEVW
    print("•", video["id"])
    DEVW = DEVICES[video.get('device', 'phone')][0]; PHONE_W, PHONE_H = fit(video.get('device', 'phone'))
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
    if sys.argv[1:2] == ["peek"]:
        asyncio.run(peek(sys.argv[2:])); srv.shutdown(); sys.exit()
    want = sys.argv[1:]
    if want[:1] == ["frames"]:
        for v in CFG["videos"]:
            if len(want) == 1 or v["id"] in want[1:]:
                shots = asyncio.run(capture(v)); print(v["id"], len(shots))
                for i, (f, box, tap) in enumerate(shots):
                    im = Image.open(f); d = ImageDraw.Draw(im)
                    if box: d.rectangle([box["x"]*2, box["y"]*2, (box["x"]+box["width"])*2, (box["y"]+box["height"])*2], outline=(255,0,0), width=6)
                    im.save(os.path.join(OUT, f"f_{v['id']}_{i}.jpg"))
        srv.shutdown(); sys.exit()
    for v in CFG["videos"]:
        if not want or v["id"] in want: render(v)
    srv.shutdown()
