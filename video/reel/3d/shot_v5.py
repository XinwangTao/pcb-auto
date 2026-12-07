#!/usr/bin/env python
"""Render the ESP32-S3 wireless-mic 3D reconstruction with headless Chromium (Playwright).

This is the rendering half of the pipeline; `build-scene.py` builds the assets
(board.obj -> board-classified.obj, textures, materials.json) and then calls in here.
Run standalone when the assets already exist:

    F:\\ANACONDA\\1\\python.exe shot.py                     # all three framings
    F:\\ANACONDA\\1\\python.exe shot.py hero                # one framing
    F:\\ANACONDA\\1\\python.exe shot.py --viewport 1280x720 # quick previews

WebGL runs on SwiftShader (software) through ANGLE, so no GPU is required.  The
workspace root is served from an ephemeral localhost port; three.js and the board
assets are plain files under the workspace.
"""
from __future__ import annotations

import argparse
import functools
import http.server
import json
import threading
import time
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
WORKSPACE = HERE.parents[3]                     # .../default-workspace
VIEW_KEYS = {"hero": "hero"}
ALL_VIEWS = [("still-hero", "hero")]
RESOLUTION = (1440, 1440)


def serve_workspace():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(WORKSPACE))
    handler.log_message = lambda *a, **k: None
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def render_views(views=None, resolution=RESOLUTION, outdir=None, verbose=True) -> dict:
    """Render the requested views and return a results dict (files, sizes, timings, scene info)."""
    from playwright.sync_api import sync_playwright

    views = views or ALL_VIEWS
    outdir = Path(outdir or HERE)
    width, height = resolution
    httpd, port = serve_workspace()
    rel = (outdir / "scene_v5.html").relative_to(WORKSPACE).as_posix()
    url = f"http://127.0.0.1:{port}/{rel}"
    results = {}
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(args=[
                "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
                "--disable-lcd-text", "--force-color-profile=srgb",
            ])
            page = browser.new_page(viewport={"width": 1280, "height": 800},
                                    device_scale_factor=1)
            logs = []
            page.on("console", lambda m: logs.append(m.text))
            page.on("pageerror", lambda e: logs.append(f"PAGEERROR {e}"))
            t_load = time.time()
            page.goto(url)
            page.wait_for_function("window.__sceneReady === true", timeout=300_000)
            results["load_seconds"] = round(time.time() - t_load, 2)
            results["scene"] = page.evaluate("window.__sceneInfo")
            for name, view in views:
                t0 = time.time()
                page.set_viewport_size({"width": width, "height": height})
                page.evaluate(f"window.__renderView('{view}', {width}, {height})")
                page.wait_for_function("window.__lastRenderDone === true", timeout=300_000)
                out = outdir / f"{name}.png"
                page.screenshot(path=str(out))
                results[name] = dict(file=out.name, view=view, width=width, height=height,
                                     bytes=out.stat().st_size,
                                     seconds=round(time.time() - t0, 2))
                if verbose:
                    print(f"[render] {name}: {width}x{height}  {out.stat().st_size/1024:.0f} KB  "
                          f"{results[name]['seconds']:.1f}s")
            results["console"] = logs[:30]
            browser.close()
    finally:
        httpd.shutdown()
    return results


def post_photographic(im: Image.Image) -> Image.Image:
    """Gentle photographer finish: vignette + a whisper of grain (aesthetic only)."""
    w, h = im.size
    a = np.asarray(im).astype(np.float32)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    cx, cy = w * 0.5, h * 0.52
    r = np.sqrt(((xx - cx) / (w * 0.62)) ** 2 + ((yy - cy) / (h * 0.62)) ** 2)
    vig = np.clip(1.0 - 0.17 * np.clip(r - 0.42, 0, None) ** 1.55, 0.70, 1.0)[..., None]
    rng = np.random.default_rng(11)
    grain = rng.normal(0, 2.0, (h, w, 1)).astype(np.float32)
    a = a * vig + grain
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("views", nargs="*", choices=sorted(VIEW_KEYS), help="views to render")
    ap.add_argument("--viewport", default="2560x1440", help="WxH, default 2560x1440")
    ap.add_argument("--outdir", default=str(HERE))
    ap.add_argument("--no-post", action="store_true", help="skip vignette + grain")
    args = ap.parse_args()

    w, h = (int(v) for v in args.viewport.lower().split("x"))
    names = args.views or [v for _f, v in ALL_VIEWS]
    views = [(f"render-{n}" if n != "closeup" else "render-closeup", n) for n in names]
    t0 = time.time()
    res = render_views(views, (w, h), Path(args.outdir))
    if not args.no_post:
        for name, _v in views:
            p = Path(args.outdir) / f"{name}.png"
            if p.exists():
                post_photographic(Image.open(p).convert("RGB")).save(p)
    (Path(args.outdir) / "render-verify.json").write_text(
        json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[done] {len(views)} views in {time.time()-t0:.1f}s -> {args.outdir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
