#!/usr/bin/env python
"""Render a deterministic orbit ("turntable") frame sequence of the ESP32-S3 mic PCB.

The 3D reconstruction itself is NOT rebuilt here: this drives the existing reconstruction
(`pcb-auto/video/out/mic-board-3d/`, read-only) through `scene-orbit.html`, a copy of that
reconstruction's scene.html with a parameter-driven camera API added on top.

    python video/turntable/render-orbit.py                       # 60 frames, 1080x1350
    python video/turntable/render-orbit.py --frames 8 --size 540x675 --outdir video/turntable/out/_probe

Every camera parameter is a pure function of the frame index (no clock, no randomness), so
re-running the same command reproduces byte-identical PNGs; the script re-renders two of the
frames at the end and compares sha256 to prove it.

WebGL runs on SwiftShader (software) through ANGLE -- no GPU required.  The workspace root is
served from an ephemeral localhost port; three.js and the board assets are plain files under
the workspace (no network, no npm install).

Outputs (per run, under <outdir>/<slug>/):
    frames/f0000.png ...   the frame sequence (the deliverable)
    manifest.json          camera curve + per-frame camera/pixels/sha256 + timings + input hashes
    stats.json             per-frame pixel metrics and adjacent-frame differences
    determinism/           the re-rendered control frames (sha256 must equal the main pass)
    preview.mp4            h264/yuv420p preview assembled with ffmpeg (preview only)
A copy of the latest run's stats.json is also written to video/turntable/stats.json.
"""
from __future__ import annotations

import argparse
import copy
import functools
import hashlib
import http.server
import json
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent          # pcb-auto/video/turntable
WORKSPACE = HERE.parents[2]                     # default-workspace (served over http)
SCENE = HERE / "scene-orbit.html"               # the orbit driver page (this repo)
RECON = HERE.parent / "out" / "mic-board-3d"    # read-only 3D reconstruction it reuses

LOCAL_TZ = timezone(timedelta(hours=8))         # the machine this was measured on (Asia/Shanghai)
SCHEMA = "pcb-auto/video/turntable@1"

# ---- camera curve (the single source of truth; scene-orbit.html only solves the fit) -------
# signs/units: degrees, millimetres, distance is a multiplier on the auto-fit distance.
CURVE = {
    "kind": "linear in frame index over the whole sequence (t = i / (frames - 1))",
    "azimuthDeg": {"start": 138.0, "sweep": 300.0,
                   "note": "3/4 hero azimuth 138 deg; 300 deg sweep, i.e. ends 60 deg short of a "
                           "full turn so the last frame is not a duplicate of the first"},
    "elevationDeg": {"start": 48.0, "end": 54.0,
                     "note": "slight crane-up. The brief's literal 28-34 deg was MEASURED at "
                             "10.13-12.24% board area (geometry) / 10.90-12.84% (pixels) of the 4:5 "
                             "frame -- below the required 15-75% band, because a 3:1 board at 28 deg "
                             "is foreshortened to sin(28)=0.47 of its area while its 100.6 mm length, "
                             "not its thickness, sets the frame width. 48-54 deg measures "
                             "15.90-17.73% (geometry) / 15.93-17.84% (pixels). Reproduce the A side "
                             "with --elevation 28:34; see README section 相机曲线."},
    "distanceScale": {"start": 1.0, "end": 0.98, "note": "2% push-in"},
    "fovDeg": 30.0,
    "targetZmm": 0.0,
    "rollDeg": 0.0,
    "exposure": 1.02,
    "tiltXDeg": 0.0,
    "tiltYDeg": 0.0,
    "fitElevationDeg": 54.0,   # fit the frame once at the sweep's max elevation
    "focus": "board auto-centred; camera distance solved over a full azimuth turn (72 samples, "
             "margin 96% width / 92% height of the half-frame) so no azimuth of the orbit clips",
}

# ---- input assets read (never written) -----------------------------------------------------
INPUT_ASSETS = [
    RECON / "board-classified.obj",
    RECON / "board.mtl",
    RECON / "materials.json",
    RECON / "textures" / "top-color.png",
    RECON / "textures" / "top-rough.png",
    RECON / "textures" / "top-metal.png",
    RECON / "textures" / "top-normal.png",
    RECON / "scene.html",                        # provenance: the file scene-orbit.html copies
    WORKSPACE / "esp32s3-mic-sim" / "vendor" / "three" / "lib" / "build" / "three.module.js",
    WORKSPACE / "esp32s3-mic-sim" / "vendor" / "three" / "lib" / "jsm" / "loaders" / "OBJLoader.js",
]
LUMA = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)   # Rec.709 on sRGB bytes


def iso_now() -> str:
    return datetime.now(LOCAL_TZ).isoformat(timespec="seconds")


def sanitize(text: str) -> str:
    """Keep machine-specific absolute paths out of the committed artifacts."""
    import re
    text = text.replace(str(WORKSPACE), "<workspace>")
    text = re.sub(r"[A-Za-z]:[\\/][^\s\"']*", "<abs-path>", text)
    text = re.sub(r"127\.0\.0\.1:\d+", "127.0.0.1:<port>", text)   # ephemeral server port
    return text


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k):     # the frame log is the progress report, not the http log
        pass


def serve_workspace():
    """Serve the workspace root on an ephemeral port (same approach as the reconstruction's shot.py)."""
    handler = functools.partial(_QuietHandler, directory=str(WORKSPACE))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def camera_at(i: int, n: int, curve: dict) -> dict:
    """Camera parameters for frame i. Pure function of (i, n, curve): no clock, no RNG."""
    t = 0.0 if n <= 1 else i / (n - 1)
    az = curve["azimuthDeg"]["start"] + curve["azimuthDeg"]["sweep"] * t
    el = curve["elevationDeg"]["start"] + (curve["elevationDeg"]["end"] - curve["elevationDeg"]["start"]) * t
    ds = curve["distanceScale"]["start"] + (curve["distanceScale"]["end"] - curve["distanceScale"]["start"]) * t
    return {
        "azimuthDeg": round(az % 360.0, 6),
        "azimuthRawDeg": round(az, 6),
        "elevationDeg": round(el, 6),
        "distanceScale": round(ds, 6),
        "fovDeg": curve["fovDeg"],
        "targetZmm": curve["targetZmm"],
        "rollDeg": curve["rollDeg"],
        "exposure": curve["exposure"],
        "tiltXDeg": curve["tiltXDeg"],
        "tiltYDeg": curve["tiltYDeg"],
        "fitElevationDeg": curve["fitElevationDeg"],
    }


def luma_of(img: Image.Image) -> np.ndarray:
    return np.asarray(img.convert("RGB"), dtype=np.float32) @ LUMA


def frame_metrics(path: Path) -> dict:
    """Pixel metrics for one PNG (measured, not estimated)."""
    arr = np.asarray(Image.open(path).convert("RGB"), dtype=np.float32)
    luma = arr @ LUMA
    n = luma.size
    return {
        "mean": round(float(luma.mean()), 3),
        "std": round(float(luma.std()), 3),
        "blackRatio": round(float((luma < 12.0).sum() / n), 5),
        "nonBgRatio": round(float((luma > 26.0).sum() / n), 5),
        "pixels": int(n),
    }


def ffmpeg_exe() -> str | None:
    from shutil import which
    return which("ffmpeg")


def make_preview(frames_dir: Path, out_mp4: Path, fps: int, width: int, height: int) -> dict:
    exe = ffmpeg_exe()
    if exe is None:
        return {"ok": False, "reason": "ffmpeg not on PATH (preview skipped; frames are complete)"}
    # yuv420p needs even dimensions; sizes like 540x675 are odd, so pad by 1 px if needed.
    cmd = [
        exe, "-y", "-hide_banner", "-loglevel", "error",
        "-framerate", str(fps), "-i", str(frames_dir / "f%04d.png"),
        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20",
        "-movflags", "+faststart", str(out_mp4),
    ]
    t0 = time.time()
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        return {"ok": False, "reason": (proc.stderr or "").strip()[-600:], "exit": proc.returncode,
                "command": " ".join(cmd[1:])}
    return {"ok": True, "seconds": round(time.time() - t0, 2), "bytes": out_mp4.stat().st_size,
            "command": "ffmpeg -framerate %d -i f%%04d.png -c:v libx264 -pix_fmt yuv420p preview.mp4" % fps}


def render(args) -> int:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:      # environment problem, not a rendering failure
        print(f"[fatal] playwright is not importable ({exc}); install it into the python that runs "
              f"this script -- nothing was rendered", file=sys.stderr)
        return 2

    curve = copy.deepcopy(CURVE)
    if args.elevation:
        try:
            el0, el1 = (float(v) for v in args.elevation.split(":"))
        except ValueError:
            print("[fatal] --elevation must be START:END, e.g. 48:54", file=sys.stderr)
            return 2
        curve["elevationDeg"].update({"start": el0, "end": el1})
        curve["fitElevationDeg"] = max(el0, el1)
        print(f"[curve] elevation overridden to {el0}->{el1} deg (fit at {max(el0, el1)})")

    if args.distance:
        try:
            d0, d1 = (float(v) for v in args.distance.split(":"))
        except ValueError:
            print("[fatal] --distance must be START:END, e.g. 0.72:0.7", file=sys.stderr)
            return 2
        curve["distanceScale"].update({"start": d0, "end": d1})
        print(f"[curve] distanceScale overridden to {d0}->{d1} (1.0 = the auto-fit distance)")

    width, height = (int(v) for v in args.size.lower().split("x"))
    n = args.frames
    outdir = Path(args.outdir).resolve() / args.slug
    frames_dir = outdir / "frames"
    det_dir = outdir / "determinism"

    missing = [str(p.relative_to(WORKSPACE)) for p in INPUT_ASSETS if not p.exists()]
    if missing or not SCENE.exists():
        print(f"[fatal] missing input: {missing or [str(SCENE)]}", file=sys.stderr)
        return 2

    outdir.mkdir(parents=True, exist_ok=True)
    if frames_dir.exists() and not args.keep_frames:
        for old in frames_dir.glob("f*.png"):
            old.unlink()
    frames_dir.mkdir(parents=True, exist_ok=True)
    det_dir.mkdir(parents=True, exist_ok=True)

    inputs_sha = {p.relative_to(WORKSPACE).as_posix(): sha256_file(p) for p in INPUT_ASSETS}
    scene_sha = sha256_file(SCENE)
    started = iso_now()
    t_run = time.time()

    httpd, port = serve_workspace()
    rel = SCENE.relative_to(WORKSPACE).as_posix()
    url = f"http://127.0.0.1:{port}/{rel}?frame=1"
    frames_meta: list[dict] = []
    determinism = {"checked": [], "ok": False}
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(args=[
                "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
                "--disable-lcd-text", "--force-color-profile=srgb",
            ])
            page = browser.new_page(viewport={"width": width, "height": height},
                                    device_scale_factor=1)
            logs: list[str] = []
            page.on("console", lambda m: logs.append(m.text))
            page.on("pageerror", lambda e: logs.append(f"PAGEERROR {e}"))
            t0 = time.time()
            page.goto(url)
            page.wait_for_function("window.__sceneReady === true", timeout=600_000)
            load_seconds = round(time.time() - t0, 2)
            scene_info = page.evaluate("window.__sceneInfo")

            # provenance gate: does the page really copy the source scene it claims to?
            src_sha = inputs_sha.get("pcb-auto/video/out/mic-board-3d/scene.html")
            if scene_info.get("sourceSceneSha256") != src_sha:
                print(f"[fatal] provenance mismatch: page pinned {scene_info.get('sourceSceneSha256')} "
                      f"but video/out/mic-board-3d/scene.html is {src_sha}", file=sys.stderr)
                browser.close()
                return 1
            print(f"[scene] three r{scene_info.get('three')} objFaces={scene_info.get('objFaces')} "
                  f"meshes={scene_info.get('objMeshes')} materials={scene_info.get('objMaterialCount')} "
                  f"gl={scene_info.get('renderer')}")
            print(f"[scene] load {load_seconds}s  {width}x{height}  {n} frames  slug={args.slug}")

            page.set_viewport_size({"width": width, "height": height})
            render_times: list[float] = []
            cover_times: list[float] = []
            for i in range(n):
                cam = camera_at(i, n, curve)
                opts = dict(cam, width=width, height=height)
                t_f = time.time()
                info = page.evaluate("(o) => window.__renderFrame(o)", opts)
                path = frames_dir / f"f{i:04d}.png"
                page.screenshot(path=str(path))
                seconds = time.time() - t_f
                render_times.append(seconds)
                sha = sha256_file(path)
                # coverage is measured AFTER the screenshot: the drawing buffer is left holding
                # the board-hidden reference frame and the next __renderFrame() redraws anyway.
                t_c = time.time()
                cov = page.evaluate("(o) => window.__measureCoverage(o)",
                                    {"threshold": 6, "strongThreshold": 20})
                cover_times.append(time.time() - t_c)
                measured = info["camera"]
                # the renderer must have applied exactly the parameters the curve asked for
                for key in ("azimuthDeg", "elevationDeg", "distanceScale", "fovDeg", "distanceMm"):
                    want = cam.get(key)
                    if want is not None and abs(float(measured[key]) - float(want)) > 1e-4:
                        print(f"[fatal] frame {i}: camera {key} {measured[key]} != curve {want}",
                              file=sys.stderr)
                        browser.close()
                        return 1
                px = info["pixels"]
                frames_meta.append({
                    "frame": i,
                    "file": f"frames/{path.name}",
                    "width": info["width"], "height": info["height"],
                    "bytes": path.stat().st_size,
                    "sha256": sha,
                    "seconds": round(seconds, 3),
                    "renderMs": info.get("renderMs"),
                    "drawCalls": info.get("drawCalls"),
                    "triangles": info.get("triangles"),
                    "camera": {
                        "azimuthDeg": measured["azimuthDeg"],
                        "elevationDeg": measured["elevationDeg"],
                        "distanceScale": measured["distanceScale"],
                        "distanceMm": measured["distanceMm"],
                        "fitDistanceMm": measured["fitDistanceMm"],
                        "fovDeg": measured["fovDeg"],
                        "targetMm": measured["targetMm"],
                        "positionMm": measured["positionMm"],
                        "rollDeg": measured["rollDeg"],
                        "exposure": measured["exposure"],
                    },
                    "board": info.get("board"),
                    "coverage": cov,
                    "pixels_gpu": {"mean": px["mean"], "std": px["std"],
                                   "blackRatio": px["blackRatio"], "nonBgRatio": px["nonBgRatio"]},
                })
                print(f"[frame] {i:4d}/{n - 1}  az {measured['azimuthDeg']:7.2f}  el "
                      f"{measured['elevationDeg']:5.2f}  d {measured['distanceMm']:6.2f}mm  "
                      f"board {100 * (info.get('board') or {}).get('boardAreaRatio', 0):5.2f}%  "
                      f"cover {100 * cov['coverRatio']:5.2f}%  {seconds:5.2f}s+{cover_times[-1]:4.2f}s  "
                      f"{path.stat().st_size // 1024:4d} KB")

            # ---- determinism: re-render frames with identical parameters, compare sha256 ----
            det_frames = sorted({0, n // 2})[: args.determinism] if args.determinism else []
            if det_frames:
                page.set_viewport_size({"width": width, "height": height})
                for i in det_frames:
                    cam = camera_at(i, n, curve)
                    page.evaluate("(o) => window.__renderFrame(o)",
                                  dict(cam, width=width, height=height))
                    pth = det_dir / f"f{i:04d}.png"
                    page.screenshot(path=str(pth))
                    sha = sha256_file(pth)
                    same = sha == frames_meta[i]["sha256"]
                    determinism["checked"].append({
                        "frame": i, "sha256": sha,
                        "main_sha256": frames_meta[i]["sha256"], "match": same,
                        "file": f"determinism/{pth.name}",
                    })
                    print(f"[determinism] f{i:04d} re-render sha256 {'==' if same else '!='} main pass")
                determinism["ok"] = all(c["match"] for c in determinism["checked"])

            user_agent = page.evaluate("navigator.userAgent")
            browser.close()
    finally:
        httpd.shutdown()
        httpd.server_close()

    # ---- pixel metrics + adjacent differences (measured from the PNGs on disk) -------------
    t_stats = time.time()
    screenshot_mismatch = []
    for meta in frames_meta:
        meta["pixels"] = frame_metrics(outdir / meta["file"])
        gpu = meta["pixels_gpu"]
        # the screenshot must be the frame the page just rendered -- if these disagree the
        # drawing buffer and the saved PNG are not the same image, which would break the
        # determinism claim, so it is checked rather than assumed.
        delta = abs(gpu["mean"] - meta["pixels"]["mean"])
        meta["screenshot_delta_luma"] = round(delta, 3)
        if delta > 1.5:
            screenshot_mismatch.append({"frame": meta["frame"], "delta": round(delta, 3)})
    adjacent = []
    prev = None
    for meta in frames_meta:
        luma = luma_of(Image.open(outdir / meta["file"]))
        if prev is not None:
            adjacent.append({"from": meta["frame"] - 1, "to": meta["frame"],
                             "meanAbsDiff": round(float(np.abs(luma - prev).mean()), 4)})
        prev = luma
    stats_seconds = round(time.time() - t_stats, 2)

    render_total = round(sum(render_times), 2)
    per_frame = {
        "min": round(min(render_times), 3),
        "median": round(float(np.median(render_times)), 3),
        "mean": round(render_total / len(render_times), 3),
        "max": round(max(render_times), 3),
        "denominator": len(render_times),
    }
    board_ratios = [m["board"]["boardAreaRatio"] for m in frames_meta if m.get("board")]
    cover_ratios = [m["coverage"]["coverRatio"] for m in frames_meta]
    cover_body = [m["coverage"]["coverBodyRatio"] for m in frames_meta]
    diffs = [a["meanAbsDiff"] for a in adjacent]
    board_band = (0.15, 0.75)          # the delivery brief's "board占画面比例" band
    cover_out = [{"frame": m["frame"], "coverRatio": m["coverage"]["coverRatio"]}
                 for m in frames_meta if not board_band[0] <= m["coverage"]["coverRatio"] <= board_band[1]]
    geometry_out = [{"frame": m["frame"], "boardAreaRatio": m["board"]["boardAreaRatio"]}
                    for m in frames_meta if not board_band[0] <= m["board"]["boardAreaRatio"] <= board_band[1]]
    summary = {
        "frames": n, "width": width, "height": height,
        "frame_seconds": per_frame,
        "coverage_seconds": {"median": round(float(np.median(cover_times)), 3),
                             "denominator": len(cover_times)},
        "render_seconds_total": render_total,
        "load_seconds": load_seconds,
        "stats_seconds": stats_seconds,
        "wall_seconds_total": round(time.time() - t_run, 2),
        "blackFrames": sum(1 for m in frames_meta if m["pixels"]["blackRatio"] > 0.9),
        "boardAreaRatio": {"min": round(min(board_ratios), 5), "max": round(max(board_ratios), 5),
                           "median": round(float(np.median(board_ratios)), 5),
                           "denominator": len(board_ratios), "band": list(board_band),
                           "outOfBand": geometry_out},
        "coverRatio": {"min": round(min(cover_ratios), 5), "max": round(max(cover_ratios), 5),
                       "median": round(float(np.median(cover_ratios)), 5),
                       "denominator": len(cover_ratios), "band": list(board_band),
                       "outOfBand": cover_out},
        "coverBodyRatio": {"min": round(min(cover_body), 5), "max": round(max(cover_body), 5),
                           "denominator": len(cover_body)},
        "nonBgRatio": {"min": round(min(m["pixels"]["nonBgRatio"] for m in frames_meta), 5),
                       "max": round(max(m["pixels"]["nonBgRatio"] for m in frames_meta), 5),
                       "denominator": n,
                       "note": "luma>26 fraction; the studio floor is lit, so this is ~1 and is "
                               "reported for completeness only -- it is NOT board coverage"},
        "meanAbsDiff": {"min": round(min(diffs), 4) if diffs else None,
                        "median": round(float(np.median(diffs)), 4) if diffs else None,
                        "denominator": len(diffs)},
        "unique_frame_sha256": len({m["sha256"] for m in frames_meta}),
        "screenshot_vs_buffer": {
            "mismatch": screenshot_mismatch,
            "tolerance_luma": 1.5,
            "denominator": len(frames_meta),
            "note": "|mean(drawing buffer) - mean(saved PNG)| per frame; checks that the PNG really "
                    "is the frame the page rendered (readPixels vs Playwright screenshot)",
        },
    }

    preview = {"ok": False, "reason": "skipped (--no-video)"} if args.no_video else \
        make_preview(frames_dir, outdir / "preview.mp4", args.fps, width, height)

    finished = iso_now()
    manifest = {
        "schema": SCHEMA,
        "slug": args.slug,
        "created_iso": started,
        "finished_iso": finished,
        "local_timezone": "UTC+08:00",
        "command": "python video/turntable/render-orbit.py " + " ".join(args.argv),
        "frames": n, "width": width, "height": height, "fps": args.fps,
        "duration_seconds": round(n / args.fps, 3),
        "curve": curve,
        "reuse": {
            "what": "3D reconstruction of the ESP32-S3 wireless-mic board (V6a), not rebuilt",
            "source_run_dir": "pcb-auto/video/out/mic-board-3d/",
            "source_scene": "pcb-auto/video/out/mic-board-3d/scene.html (copied, sha256 pinned)",
            "driver": "pcb-auto/video/turntable/scene-orbit.html",
            "driver_sha256": scene_sha,
            "driver_source_scene_sha256": scene_info.get("sourceSceneSha256"),
        },
        "inputs_sha256": inputs_sha,
        "env": {
            "python": sys.version.split()[0], "numpy": np.__version__,
            "pillow": Image.__version__, "playwright_chromium_ua": user_agent,
            "webgl_renderer": scene_info.get("renderer"),
            "three_revision": scene_info.get("three"),
            "scene": scene_info,
            "software_rendering": True,
        },
        "camera": {
            "api": "__setCamera / __renderFrame in scene-orbit.html",
            "deterministic": "all parameters are a pure function of the frame index; "
                             "re-rendered control frames are compared by sha256",
            "determinism": determinism,
            "frames": frames_meta,
        },
        "timings": {
            "frame_seconds": per_frame,
            "coverage_seconds": {"median": round(float(np.median(cover_times)), 3),
                                 "denominator": len(cover_times)},
            "render_seconds_total": render_total,
            "load_seconds": load_seconds,
            "stats_seconds": stats_seconds,
            "wall_seconds_total": summary["wall_seconds_total"],
            "frames_per_second": round(n / render_total, 3) if render_total else None,
        },
        "preview": preview,
        "summary": summary,
        "console": logs[:40],
    }
    stats = {
        "schema": "pcb-auto/video/turntable/stats@1",
        "slug": args.slug,
        "generated_iso": finished,
        "source": f"python/PIL/numpy over {n} PNGs in {args.slug}/frames/ (measured, not estimated)",
        "frames": n, "width": width, "height": height,
        "definitions": {
            "mean": "mean luma over all pixels; luma = 0.2126R+0.7152G+0.0722B on sRGB bytes (0-255)",
            "std": "luma standard deviation over all pixels",
            "blackRatio": "fraction of pixels with luma < 12",
            "coverRatio": "fraction of pixels that change by >6 luma units when the board is hidden "
                          "(measured against a board-hidden render of the identical camera; includes "
                          "the board's contact shadow)",
            "coverBodyRatio": "same, with a >20 luma-unit threshold (board body/silhouette only, "
                              "shadow contribution mostly excluded)",
            "nonBgRatio": "fraction of pixels with luma > 26 -- informational only: the studio floor "
                          "is lit, so this is ~1.0 and it is NOT a coverage measure",
            "boardAreaRatio": "area of the board outline's top face / frame area, projected with the "
                              "frame's own camera matrices inside scene-orbit.html (geometry, not pixels)",
            "meanAbsDiff": "mean |luma(i) - luma(i-1)| over all pixels, in luma units (0-255)",
        },
        "frames_data": [
            {
                "frame": m["frame"], "file": m["file"],
                "mean": m["pixels"]["mean"], "std": m["pixels"]["std"],
                "blackRatio": m["pixels"]["blackRatio"],
                "nonBgRatio": m["pixels"]["nonBgRatio"],
                "boardAreaRatio": (m.get("board") or {}).get("boardAreaRatio"),
                "boardNdcBBox": (m.get("board") or {}).get("ndcBBox"),
                "coverRatio": m["coverage"]["coverRatio"],
                "coverBodyRatio": m["coverage"]["coverBodyRatio"],
                "sha256": m["sha256"], "seconds": m["seconds"],
                "camera": {"azimuthDeg": m["camera"]["azimuthDeg"],
                           "elevationDeg": m["camera"]["elevationDeg"],
                           "distanceScale": m["camera"]["distanceScale"]},
            } for m in frames_meta
        ],
        "adjacent": adjacent,
        "summary": summary,
    }
    (outdir / "manifest.json").write_text(sanitize(json.dumps(manifest, ensure_ascii=False, indent=2)) + "\n",
                                          encoding="utf-8")
    (outdir / "stats.json").write_text(sanitize(json.dumps(stats, ensure_ascii=False, indent=2)) + "\n",
                                       encoding="utf-8")
    # convenience mirror of the latest run (the path the delivery brief names)
    (HERE / "stats.json").write_text(sanitize(json.dumps(stats, ensure_ascii=False, indent=2)) + "\n",
                                     encoding="utf-8")

    print(f"[done] {n} frames {width}x{height} in {render_total:.1f}s render "
          f"({per_frame['median']:.2f}s/frame median, {n / render_total:.2f} fps equivalent); "
          f"wall {summary['wall_seconds_total']:.1f}s")
    print(f"[done] board area (geometry) {100 * summary['boardAreaRatio']['min']:.2f}% - "
          f"{100 * summary['boardAreaRatio']['max']:.2f}% of frame; pixel coverage "
          f"{100 * summary['coverRatio']['min']:.2f}% - {100 * summary['coverRatio']['max']:.2f}%; "
          f"adjacent meanAbsDiff min {summary['meanAbsDiff']['min']}; "
          f"unique sha256 {summary['unique_frame_sha256']}/{n}; determinism "
          f"{'OK' if determinism['ok'] else 'NOT CHECKED'}")
    print(f"[done] preview: {preview.get('ok')} {preview.get('reason', '')}".rstrip())
    print(f"[done] -> {outdir}")
    if not determinism["ok"]:
        print("[fail] determinism: re-rendered frames do not match the main pass", file=sys.stderr)
        return 1
    if screenshot_mismatch:
        print(f"[fail] {len(screenshot_mismatch)} frame(s) where the saved PNG is not the rendered "
              f"buffer: {screenshot_mismatch[:3]}", file=sys.stderr)
        return 1
    if geometry_out or cover_out:
        print(f"[fail] board coverage outside {board_band}: geometry {geometry_out[:3]} "
              f"({len(geometry_out)}/{n}), pixels {cover_out[:3]} ({len(cover_out)}/{n})",
              file=sys.stderr)
        return 1
    if summary["blackFrames"]:
        print(f"[fail] {summary['blackFrames']} black frame(s)", file=sys.stderr)
        return 1
    return 0


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--frames", type=int, default=60, help="number of frames (default 60)")
    ap.add_argument("--size", default="1080x1350", help="WxH, default 1080x1350 (4:5 portrait)")
    ap.add_argument("--outdir", default=str(HERE / "out"), help="run parent dir (default video/turntable/out)")
    ap.add_argument("--slug", default="mic-v6a", help="run name (default mic-v6a)")
    ap.add_argument("--fps", type=int, default=30, help="preview fps (default 30)")
    ap.add_argument("--elevation", default=None, metavar="START:END",
                    help="override the elevation curve, e.g. 28:34 (diagnostic / A-B framing runs; "
                         "the default 48:54 is what keeps the board inside the required 15-75%% band)")
    ap.add_argument("--distance", default=None, metavar="START:END",
                    help="override distanceScale, e.g. 0.72:0.70 (1.0 = auto-fit; smaller = tighter/taller "
                         "framing for a product shot; the auto-fit keeps the whole board unclipped at every azimuth)")
    ap.add_argument("--determinism", type=int, default=2,
                    help="how many frames to re-render for the sha256 determinism check (default 2)")
    ap.add_argument("--no-video", action="store_true", help="skip the preview.mp4 assembly")
    ap.add_argument("--keep-frames", action="store_true", help="do not clear old frames first")
    args = ap.parse_args(argv)
    args.argv = [sanitize(a) for a in argv]
    if args.frames < 1:
        print("[fatal] --frames must be >= 1", file=sys.stderr)
        return 2
    try:
        w, h = (int(v) for v in args.size.lower().split("x"))
    except ValueError:
        print("[fatal] --size must be WxH, e.g. 1080x1350", file=sys.stderr)
        return 2
    if w < 64 or h < 64:
        print("[fatal] --size too small", file=sys.stderr)
        return 2
    return render(args)


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
