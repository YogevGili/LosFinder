"""Phone-sized run of the whole app with made-up terrain and stand-in map servers.
Build dem/ from tests/make_sample.py first (see CLAUDE.md). Fails on the first broken step."""
import functools, http.server, io, os, pathlib, shutil, sys, threading
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = pathlib.Path(os.environ.get("OUT", "/tmp/losfinder")); OUT.mkdir(parents=True, exist_ok=True)
CHROME = os.environ.get("CHROME") or next((p for n in ("google-chrome", "chromium", "chrome") if (p := shutil.which(n))), None)
assert (ROOT / "dem/index.json").exists(), "build dem/ first, see CLAUDE.md"

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("localhost", 0), functools.partial(Quiet, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
buf = io.BytesIO(); Image.new("RGB", (256, 256), (122, 118, 82)).save(buf, "JPEG"); JPG = buf.getvalue()
CORS = {"access-control-allow-origin": "*"}

def check(name, ok, info=""):
    print("ok  " if ok else "FAIL", name, info)
    if not ok: page.screenshot(path=str(OUT / "fail.png")); sys.exit(1)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    c = b.new_context(viewport={"width": 393, "height": 852}, device_scale_factor=2, has_touch=True, is_mobile=True, locale="he-IL",
        geolocation={"latitude": 31.78, "longitude": 35.12, "accuracy": 12}, permissions=["geolocation", "clipboard-read", "clipboard-write"])
    c.route("https://tiles.maps.eox.at/**", lambda r: r.fulfill(body=JPG, content_type="image/jpeg", headers=CORS))
    c.route("https://tiles.openfreemap.org/**", lambda r: r.fulfill(json={"tiles": ["https://tiles.openfreemap.org/x/{z}/{x}/{y}.pbf"]}, headers=CORS) if r.request.url.endswith("planet") else r.fulfill(status=204, headers=CORS))
    page = c.new_page(); errors = []; page.on("pageerror", lambda e: errors.append(str(e)))
    # stands in for the iPhone's compass permission
    page.add_init_script("(window.DeviceOrientationEvent ||= function(){}).requestPermission = () => Promise.resolve('granted')")
    ready = lambda: page.wait_for_function("window.__app?.map.getSource('saved')", timeout=60000)
    done = lambda: page.wait_for_function("!__app.T.wait", timeout=60000)
    tap = lambda x, y: (page.touchscreen.tap(x, y), page.wait_for_timeout(600))
    text = lambda: page.inner_text("#sheet")
    shot = lambda n: page.screenshot(path=str(OUT / f"{n}.png"))
    tool = lambda n: page.click(f"[data-tool={n}]")
    act = lambda n, v=None: page.click(f"[data-act={n}]" + (f'[data-v="{v}"]' if v else ""))

    page.goto(f"http://localhost:{srv.server_port}/"); ready()
    page.evaluate("__app.map.jumpTo({center:[35.1,31.77],zoom:12.3})"); page.wait_for_timeout(2500)
    tool("coord"); tap(200, 350); done(); act("copy"); page.wait_for_timeout(200)
    clip = page.evaluate("navigator.clipboard.readText()"); check("coordinate copied, lat first", clip.startswith("31.") and ", 35." in clip, clip)
    tool("line"); tap(120, 250); tap(280, 400); done(); check("line", "אזימוט" in text()); act("save")
    tool("poly"); tap(100, 200); tap(250, 220); tap(200, 380); done(); check("polygon", "היקף" in text()); act("save")
    act("base", "topo"); tool("los"); tap(90, 300); tap(290, 200); done(); check("line of sight", "קו ראייה" in text() and page.locator("#chart").count() == 1); page.wait_for_timeout(1500); shot("los")
    tool("view"); tap(190, 280); done(); check("viewshed", "נצפה" in text() and page.evaluate("!!__app.map.getLayer('view')")); page.wait_for_timeout(1000); shot("viewshed")
    act("close")

    page.click("#gps"); page.wait_for_timeout(2000)
    off = page.evaluate("(()=>{const r=document.querySelector('.me').getBoundingClientRect(),q=__app.map.project([35.12,31.78]);return Math.hypot(r.x+r.width/2-q.x,r.y+r.height/2-q.y)})()")
    check("location marker is where it should be", off < 2, f"{off:.1f}px")
    page.evaluate("(()=>{const e=new Event('deviceorientation');e.webkitCompassHeading=60;e.webkitCompassAccuracy=8;dispatchEvent(e)})()"); page.wait_for_timeout(300)
    check("heading arrow", page.locator(".me.dir").count() == 1); shot("gps"); page.click("#gps")

    act("open", "layers")
    for k in ("kml", "gpx"):
        with page.expect_download() as d: act("export", k)
        d.value.save_as(str(OUT / f"x.{k}"))
    n = page.evaluate("__app.S.features.length")
    with page.expect_file_chooser() as fc: act("import")
    fc.value.set_files([str(OUT / "x.kml"), str(OUT / "x.gpx")]); page.wait_for_timeout(1200)
    check("export and import", page.evaluate("__app.S.features.length") == 3 * n, f"{n} items"); act("close")

    act("dim", "3"); page.wait_for_timeout(2500); check("3D", page.evaluate("!!__app.map.getTerrain() && __app.map.getPitch()>50")); shot("3d"); act("dim", "2"); page.wait_for_timeout(1200)
    page.evaluate("__app.map.jumpTo({center:[35.1,31.77],zoom:11.8,bearing:0})"); page.wait_for_timeout(1000)
    act("open", "offline"); page.wait_for_function("!document.querySelector('#dl').disabled && document.querySelector('#est').textContent.includes('MB')")
    page.click("#dl"); page.wait_for_function("document.querySelector('#sheet .list') && !document.querySelector('#sheet progress')", timeout=120000)
    check("area saved", page.evaluate("__app.S.areas[0].fail===0")); page.wait_for_timeout(1500)
    srv.shutdown(); srv.server_close(); c.set_offline(True); page.reload(); ready(); page.wait_for_timeout(2500)
    tool("view"); tap(190, 280); done(); check("viewshed with no network", "נצפה" in text(), ); page.wait_for_timeout(1000); shot("offline")
    check("no page errors", not errors, "; ".join(errors)); b.close()
print("all good, screenshots in", OUT)
