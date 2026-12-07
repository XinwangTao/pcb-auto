#!/usr/bin/env python
"""Render the V5 board turntable: N frames, camera orbiting the real EDA 3D export.

Why this exists: the film's last shot has to be the board as it actually is (real EDA 3D
geometry + real component models + real soldermask artwork), slowly rotating so it can be
inspected.  `scene_v5.html` exposes `window.__turntable(azimuthDeg, w, h)`; this drives it
through headless Chromium (SwiftShader WebGL2, no GPU) and writes a PNG sequence.

Output contract (the Remotion side depends on it, do not rename):
    frames/f%04d.png      1200.., frame i is azimuth = i * 360/frames
    turntable.json        {frames, size, azimuthStep, az0, elapsed, scene, per-frame bytes}

Resumable: frames already on disk are skipped unless --force, so an interrupted run
continues where it stopped instead of restarting the whole orbit.
"""
from __future__ import annotations

import argparse
import base64
import functools
import http.server
import json
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORKSPACE = HERE.parents[3]                     # .../default-workspace


def serve_workspace():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(WORKSPACE))
    handler.log_message = lambda *a, **k: None
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--frames", type=int, default=120, help="frames per full revolution")
    ap.add_argument("--size", default="1440x1440", help="WxH")
    ap.add_argument("--outdir", default=str(HERE / "frames"))
    ap.add_argument("--from", dest="frm", type=int, default=0, help="first frame index")
    ap.add_argument("--to", dest="to", type=int, default=None, help="last frame index (exclusive)")
    ap.add_argument("--az0", type=float, default=0.0, help="azimuth of frame 0 (deg)")
    ap.add_argument("--sweep", type=float, default=360.0, help="total degrees over --frames")
    ap.add_argument("--force", action="store_true", help="re-render frames already on disk")
    ap.add_argument("--metadata", default=None, help="turntable.json path")
    args = ap.parse_args()

    from playwright.sync_api import sync_playwright

    outdir = Path(args.outdir); outdir.mkdir(parents=True, exist_ok=True)
    w, h = (int(v) for v in args.size.lower().split("x"))
    total = args.frames
    lo = max(0, args.frm)
    hi = total if args.to is None else min(total, args.to)

    httpd, port = serve_workspace()
    rel = (HERE / "scene_v5.html").relative_to(WORKSPACE).as_posix()
    url = f"http://127.0.0.1:{port}/{rel}"

    t_all = time.time()
    results = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(args=[
                "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
                "--disable-lcd-text", "--force-color-profile=srgb",
            ])
            page = browser.new_page(viewport={"width": min(w, 1280), "height": min(h, 800)},
                                    device_scale_factor=1)
            logs = []
            page.on("console", lambda m: logs.append(m.text))
            page.on("pageerror", lambda e: logs.append(f"PAGEERROR {e}"))
            t_load = time.time()
            page.goto(url)
            page.wait_for_function("window.__sceneReady === true", timeout=300_000)
            load_s = round(time.time() - t_load, 2)
            info = page.evaluate("window.__sceneInfo")
            page.set_viewport_size({"width": w, "height": h})
            tt_info = page.evaluate("window.__turntableInfo ? window.__turntableInfo() : null")

            for i in range(lo, hi):
                az = args.az0 + args.sweep * (i / total)
                out = outdir / f"f{i:04d}.png"
                if out.exists() and not args.force:
                    results.append({"i": i, "az": round(az, 3), "skipped": True})
                    continue
                t0 = time.time()
                page.evaluate(f"window.__turntable({az}, {w}, {h})")
                page.wait_for_function("window.__lastRenderDone === true", timeout=300_000)
                # 【不要用 page.screenshot 抓 WebGL】SwiftShader 下合成层拿到的常常是
                # 上一帧（实测：投影算出板子占画面 87.7%，截图里只有 46%，且整体上移）。
                # preserveDrawingBuffer=true 时 canvas.toDataURL 直接读后备缓冲，必然是
                # 刚渲染的那一帧。
                data_url = page.evaluate("document.querySelector('canvas').toDataURL('image/png')")
                out.write_bytes(base64.b64decode(data_url.split(',', 1)[1]))
                results.append({"i": i, "az": round(az, 3), "bytes": out.stat().st_size,
                                "seconds": round(time.time() - t0, 2)})
                if (i - lo) % 10 == 0 or i == hi - 1:
                    done = sum(1 for r in results if not r.get("skipped"))
                    print(f"[turntable] {i + 1}/{total}  az={az:7.2f}  "
                          f"{results[-1].get('bytes', 0) / 1024:.0f} KB  "
                          f"{results[-1].get('seconds', 0):.1f}s  (rendered {done})", flush=True)
            browser.close()
    finally:
        httpd.shutdown()

    meta = {
        "frames": total,
        "size": [w, h],
        "azimuthStep": round(args.sweep / total, 4),
        "az0": args.az0,
        "sweep": args.sweep,
        "range": [lo, hi],
        "load_seconds": load_s,
        "turntable": tt_info,
        "scene": info,
        "elapsed_seconds": round(time.time() - t_all, 1),
        "rendered": [r for r in results if not r.get("skipped")],
        "console": logs[:20],
    }
    mpath = Path(args.metadata) if args.metadata else (outdir.parent / "turntable.json")
    if not mpath.is_absolute():
        mpath = (HERE / mpath).resolve()
    mpath.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[done] frames {lo}..{hi - 1} of {total} -> {outdir}  "
          f"({meta['elapsed_seconds']}s)  meta={mpath}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
