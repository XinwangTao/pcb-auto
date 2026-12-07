#!/usr/bin/env python
"""Build a photorealistic 3D render of the assembled ESP32-S3 wireless-mic PCB.

Everything is derived from the real manufacturing output (nothing invented):

  1. geometry  : esp32s3-mic-sim/vendor/board/board.obj
                 = the board's own EasyEDA Pro 3D export (Board.obj inside
                 pcb-auto/out/ESP32S3_Wireless_Mic_V6a_V4-20261127-204837/Board.obj)
                 57,413 faces / 35,215 verts / 30 materials.  Every component is
                 separate geometry with its own material -> a populated board.
  2. artwork   : Board.pdf page 4 (assembly / silkscreen plot, JLC EDA output)
                 rendered at 1200 dpi by the esp32s3-mic-sim project and shipped as
                 board-dark.png + board-hi-p4.png.  These are colourised here into
                 soldermask / copper-under-mask / silkscreen maps.  The two images
                 are calibrated to the OBJ through the board outline (see
                 TEXTURE_CALIBRATION).
  3. materials : materials.json -- the material-index -> colour -> role -> PBR table.
  4. render    : scene.html (three.js) driven headless through Playwright
                 (SwiftShader WebGL2), 3 framings.

Run with the Python that has playwright + Pillow + numpy:

    F:\\ANACONDA\\1\\python.exe build-scene.py

Outputs live next to this script:
    board.obj, board.mtl, textures/*.png, materials.json,
    render-hero.png, render-low.png, render-closeup.png, render-verify.json

Coordinate conventions (measured, see REPORT.md):
  * OBJ is Z-up, millimetres, board-local X 0.013..33.007, Y -100.614..-0.013,
    Z -1.750..3.247.  The board substrate itself spans Y -93.967..-0.013 and
    Z -1.750..0.000 (top face at Z=0); the ESP32-S3 module overhangs the board
    edge down to Y=-100.614 (that is the 100.61 mm overall length).
  * Texture px <-> OBJ mm (from the Board.pdf board outline, stroke centre):
        px = 72.174 + x_mm * 47.281
        py = 72.000 + (-y_mm) * 47.258
    and the page raster is 1705 x 4940 px (36.07 x 104.56 mm at 1200 dpi).
"""
from __future__ import annotations

import json
import math
import re
import shutil
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

HERE = Path(__file__).resolve().parent            # pcb-auto/video/reel/3d
WORKSPACE = HERE.parents[3]                       # .../default-workspace
VENDOR = WORKSPACE / "esp32s3-mic-sim" / "vendor"
# assets/: the V5 OBJ+MTL unpacked from EDA's get3DFile("obj") — see
# scripts/export-3d-activate.js (the PCB document must be the active tab).
SRC_BOARD = HERE / "assets"
RUN = WORKSPACE / "pcb-auto" / "out" / "ESP32S3_Wireless_Mic_V5-20261130-094908"
PDF = RUN / "Board.pdf"
THREE_DIR = VENDOR / "three" / "lib" / "build"

# board facts from the manufacturing output (verified in the source project)
W_MM, H_MM, T_MM = 33.02, 93.98, 1.6
FULL_LEN_MM = 100.61
OBJ_BBOX = dict(x=[0.012699, 33.007366], y=[-100.627056, -0.012700],
                z=[-1.750028, 3.247032])

# texture calibration: Board.pdf page-4 board-outline stroke centres, 1200 dpi
TEX_W, TEX_H = 1705, 4940
# Measured on the V5 Board.pdf page-4 raster (1200 dpi, 1705x4940): the board-outline
# strokes sit at x 71..77 / 1630..1636 and y 66..72 / 4507..4512, so the stroke centres
# give origin (74.0, 69.0) and 47.21 / 47.24 px per mm.  (V6a used 72.174/72.000/
# 47.281/47.258; the two boards differ by < 0.1 mm, i.e. under 5 px of texture.)
TEX_X0, TEX_Y0 = 74.0, 69.0              # px of OBJ (0, 0)
TEX_SX, TEX_SY = 47.21, 47.24            # px per mm
TEX_BOARD_W, TEX_BOARD_H = 1559.0, 4440.0

# This builder only produces the assets plus ONE still for eyeballing.  The turntable
# frames are rendered by turntable_v5.py, which drives the same scene.html.
VIEWS = {"still-hero": (1440, 1440)}
RESOLUTION = (1440, 1440)
VIEW_KEYS = {"still-hero": "hero"}

# ---------------------------------------------------------------------------------------
# 1. materials: the full colour -> role -> PBR table
# ---------------------------------------------------------------------------------------
# The EasyEDA export splits by material only; there is no soldermask green and no
# photo texture, so every material is re-assigned here.  Roles come from the measured
# geometry (where the material sits, its z range and which components use it) plus the
# original MTL Kd colour.
MATERIAL_TABLE = {
    # idx  mtl      role               colour      metal rough env   note
    "mtl1":  dict(role="gold_pad",        color="#c9a24a", metal=1.00, rough=0.30, env=1.0,
                  note="ENIG gold pads / pin plating (Kd 0.59 0.46 0.00)"),
    "mtl2":  dict(role="tin_lead",        color="#b3ab9a", metal=0.55, rough=0.42, env=0.65,
                  note="solder-plated lead frame / ceramic body, mid grey (Kd 0.85)"),
    "mtl3":  dict(role="ceramic_light",   color="#bdb6a6", metal=0.05, rough=0.58, env=0.5,
                  note="light ceramic / white plastic used by caps, SOT and ESP module"),
    "mtl4":  dict(role="white_plastic",   color="#cbc8be", metal=0.02, rough=0.56, env=0.5,
                  note="white moulding (switch parts, 0402 leads)"),
    "mtl5":  dict(role="led_body",        color="#57a35c", metal=0.00, rough=0.18, env=1.2,
                  note="0805 LED epoxy body (green LED, KT-0805G, BOM line D1); emissive in scene"),
    "mtl6":  dict(role="led_lens",        color="#8fe0a4", metal=0.00, rough=0.14, env=1.4,
                  note="LED emitting face (tiny top facet) - emissive green"),
    "mtl7":  dict(role="metal_small",     color="#9aa0a4", metal=1.00, rough=0.30, env=0.9,
                  note="small metal detail on the LED"),
    "mtl8":  dict(role="black_epoxy",     color="#141518", metal=0.05, rough=0.55, env=0.6,
                  note="black epoxy / plastic IC + switch bodies (Kd 0.00)"),
    "mtl9":  dict(role="dark_plastic",    color="#3a3d41", metal=0.20, rough=0.48, env=0.8,
                  note="dark grey plastic / plated contact (Kd 0.25)"),
    "mtl10": dict(role="chip_body_tan",   color="#8a5f2c", metal=0.05, rough=0.55, env=0.6,
                  note="tan resistor body / terminal (Kd 0.50 0.25 0.00)"),
    "mtl11": dict(role="metal_grey",      color="#b9bcbe", metal=0.85, rough=0.35, env=0.9,
                  note="light grey metal (Kd 0.75)"),
    "mtl12": dict(role="switch_body", color="#a6a6a2", metal=0.10, rough=0.58, env=0.55,
                  note="switch housing grey moulding (Kd 0.75)"),
    "mtl13": dict(role="metal_dome",      color="#8f9498", metal=0.90, rough=0.38, env=0.9,
                  note="switch inner dome / shield (Kd 0.53)"),
    "mtl14": dict(role="solder",          color="#c9c7b4", metal=0.92, rough=0.34, env=0.9,
                  note="solder paste / fillet (pale flat plates, Kd 1.00 1.00 0.75)"),
    "mtl15": dict(role="switch_actuator", color="#1d1e20", metal=0.05, rough=0.46, env=0.5,
                  note="tactile-switch actuator: dark plastic nub (Kd 0.00 0.00 0.75)"),
    "mtl16": dict(role="module_pcb",      color="#10160f", metal=0.05, rough=0.62, env=0.4,
                  note="ESP32-S3-WROOM-1 module PCB (Kd 0.21 dark)"),
    "mtl17": dict(role="shield_can",      color="#4a4f53", metal=0.68, rough=0.58, env=0.24,
                  note="ESP32-S3 module metal shield can (Kd 0.67), brushed stainless in render"),
    "mtl18": dict(role="gold_pad",        color="#c7a04d", metal=1.00, rough=0.28, env=1.0,
                  note="module castellated gold pads (Kd 0.83 0.67 0.13)"),
    "mtl19": dict(role="black_plastic",   color="#26282a", metal=0.08, rough=0.52, env=0.6,
                  note="SOT-223 / SOT-23-6 black moulding (Kd 0.25)"),
    "mtl20": dict(role="part_marking",    color="#cfcabc", metal=0.00, rough=0.62, env=0.4,
                  note="laser/ink part markings on top of ICs and switches (Kd 0.64->0.45, "
                       "thin z 1.59..1.75 plates). Geometry reassigned to mtl4 white plastic in "
                       "the derived OBJ so all 30 identities stay in use"),
    "mtl21": dict(role="metal_pin",       color="#b3b6b8", metal=1.00, rough=0.30, env=1.0,
                  note="SOT lead pins / THT pin metal (Kd 0.77)"),
    "mtl22": dict(role="qfn_body", color="#5c3c38", metal=0.05, rough=0.50, env=0.6,
                  note="TQFN exposed pad / moulding (Kd 0.54 0.35 0.34)"),
    "mtl23": dict(role="black_plastic",   color="#17181a", metal=0.04, rough=0.52, env=0.6,
                  note="USB-C / QFN black insulator (Kd 0.22)"),
    "mtl24": dict(role="metal_light",     color="#b8b6b2", metal=0.95, rough=0.32, env=1.0,
                  note="USB-C / QFN metal contacts (Kd 0.65 0.62 0.59)"),
    "mtl25": dict(role="gold_pad",        color="#d3b872", metal=1.00, rough=0.26, env=1.0,
                  note="gold-plated QFN pads (Kd 0.97 0.88 0.60)"),
    "mtl26": dict(role="usb_shell",       color="#6d7276", metal=1.00, rough=0.40, env=0.42,
                  note="USB-C stainless shell (Kd 0.85)"),
    "mtl27": dict(role="black_plastic",   color="#1b1c1e", metal=0.05, rough=0.55, env=0.6,
                  note="USB-C black insulator (Kd 0.18)"),
    "mtl28": dict(role="gold_pad",        color="#d6ae55", metal=1.00, rough=0.27, env=1.0,
                  note="USB-C gold contacts (Kd 0.95 0.76 0.18)"),
    "mtl29": dict(role="soldermask", color="#0f4a2f", metal=0.00, rough=0.74, env=0.20,
                  note="board TOP surface (soldermask). Kd white in the export; carries the "
                       "colourised Board.pdf page-4 artwork (traces + silkscreen)"),
    "mtl30": dict(role="fr4_edge",        color="#153b28", metal=0.00, rough=0.68, env=0.5,
                  note="FR4 substrate: board sides + bottom, dark green (Kd white in export)"),
}


def clean_table() -> dict:
    """Strip the little construction hacks above into a plain table."""
    out = {}
    for k, v in MATERIAL_TABLE.items():
        d = dict(v)
        d["role"] = str(d["role"])
        out[k] = d
    return out


def read_mtl(path: Path) -> dict:
    """mtl name -> Kd tuple from the real board.mtl."""
    mats, cur = {}, None
    for line in path.read_text(errors="replace").splitlines():
        p = line.split()
        if not p:
            continue
        if p[0] == "newmtl":
            cur = p[1]
            mats[cur] = {}
        elif cur and p[0] in ("Ka", "Kd", "Ks"):
            mats[cur][p[0]] = [float(x) for x in p[1:4]]
    return mats


def read_pnp() -> dict:
    """designator -> (mid_x, mid_y, footprint) in the same mm frame as board.obj."""
    import csv
    path = RUN / "PnP.csv"
    out = {}
    for r in csv.DictReader(path.open(encoding="utf-8-sig")):
        out[r["Designator"].strip()] = (float(r["Mid X"]), float(r["Mid Y"]),
                                        r["Footprint"].strip())
    return out


# Per-component material overrides.  The EDA export colours by material only, so a few
# parts share a material with parts of a different physical kind.  These are the only
# edits made to the exported OBJ, and they only rewrite `usemtl` (geometry untouched):
#   * LED D1 : its white-plastic body faces become mtl5 (LED epoxy, green)
#   * ESP32 module : the antenna trace on the module's overhang becomes mtl18 (gold)
#   * part markings (mtl20) : become mtl4 (white ink), because they are laser/ink text
OVERRIDES = [
    dict(des="D1", from_mtl="mtl4", to_mtl="mtl5",
         note="LED body: white plastic -> green LED epoxy (real BOM part KT-0805G is green)"),
    dict(des="U1", from_mtl="mtl17", to_mtl="mtl18", face_y_lt=-94.0,
         note="ESP32-S3 module antenna trace (overhang beyond the board edge) -> gold/copper"),
    dict(des="*", from_mtl="mtl20", to_mtl="mtl4",
         note="part markings (thin z 1.59..1.75 plates) -> white marking ink"),
]


def classify_obj(src: Path, dst: Path, pnp: dict) -> dict:
    """Write the derived OBJ with per-component `usemtl` overrides.

    Segmentation is by vertex connectivity (union-find); each island is matched to the
    nearest PnP component centre, which is what lets the rules above target a single part.
    """
    verts: list[tuple[float, float, float]] = []
    faces: list[tuple[str, list[int]]] = []
    _cur = None
    with open(src, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            if line.startswith("v "):
                p = line.split()
                verts.append((float(p[1]), float(p[2]), float(p[3])))
            elif line.startswith("usemtl "):
                _cur = line.split()[1]
            elif line.startswith("f "):
                idx = [int(t.split("/")[0]) - 1 for t in line.split()[1:]]
                faces.append((_cur, idx))

    # union-find over vertices
    parent = list(range(len(verts)))
    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    for _, idx in faces:
        r0 = find(idx[0])
        for j in idx[1:]:
            rj = find(j)
            if rj != r0:
                parent[rj] = r0

    islands: dict[int, list[int]] = {}
    for fi, (_, idx) in enumerate(faces):
        islands.setdefault(find(idx[0]), []).append(fi)

    # island -> nearest designator
    isl_des: dict[int, str] = {}
    for root, fis in islands.items():
        vids = set()
        for fi in fis:
            vids.update(faces[fi][1])
        xs = [verts[i][0] for i in vids]
        ys = [verts[i][1] for i in vids]
        cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
        best, bd = None, 1e9
        for des, (px, py, _fp) in pnp.items():
            d = math.hypot(px - cx, py - cy)
            if d < bd:
                bd, best = d, des
        isl_des[root] = best if bd <= 6.0 else ""

    # final material per face
    final = [None] * len(faces)
    applied = []
    for fi, (mtl, idx) in enumerate(faces):
        root = find(idx[0])
        des = isl_des.get(root, "")
        cy = sum(verts[i][1] for i in idx) / len(idx)
        new = mtl
        for ov in OVERRIDES:
            if ov["from_mtl"] != mtl:
                continue
            if ov["des"] not in ("*", des):
                continue
            if "face_y_lt" in ov and not (cy < ov["face_y_lt"]):
                continue
            new = ov["to_mtl"]
            applied.append(dict(des=des or "*", island_root=root, mtl=mtl, to=new))
            break
        final[fi] = new

    # emit: keep every v/vn line verbatim, only rewrite usemtl before the faces
    out: list[str] = ["# Derived from esp32s3-mic-sim/vendor/board/board.obj "
                      "(same archive as the board's Board.obj).\n",
                      "# Only `usemtl` assignments were changed; vertices, normals and faces "
                      "are byte-for-byte the EDA export.\n"]
    cur_face = 0
    cur_mtl = None
    with open(src, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            if line.startswith("f "):
                m = final[cur_face]
                if m != cur_mtl:
                    out.append(f"usemtl {m}\n")
                    cur_mtl = m
                out.append(line)
                cur_face += 1
            elif line.startswith(("v ", "vn ")):
                out.append(line)
            # everything else (mtllib / comments / usemtl) is regenerated
    with open(dst, "w", encoding="utf-8", newline="\n") as f:
        f.writelines(out)

    summary = {}
    for a in applied:
        key = (a["des"], a["mtl"], a["to"])
        summary[key] = summary.get(key, 0) + 1
    return dict(islands=len(islands), faces=len(faces),
                overrides=[dict(des=k[0], mtl=k[1], to=k[2], faces=v)
                           for k, v in sorted(summary.items())])



# ---------------------------------------------------------------------------------------
# 2. artwork: colourise the Board.pdf page-4 plot -> soldermask maps
# ---------------------------------------------------------------------------------------
def make_textures(dst: Path) -> dict:
    # The V6a pipeline read two pre-made PNGs from the sim project; the V5 board has no
    # such hand-made pair, so both are derived here from the板子自己的 Board.pdf page 4.
    # make_textures only needs (a) the bright plot and (b) its inverse: the silk mask is
    # `p4 < 40 and dark > 180`, the copper mask `p4 > 225 and dark < 45`.
    import fitz  # PyMuPDF
    _doc = fitz.open(PDF)
    _pix = _doc[3].get_pixmap(dpi=1200)   # page 4 = assembly / silkscreen plot
    _arr = np.frombuffer(_pix.samples, dtype=np.uint8).reshape(_pix.height, _pix.width, _pix.n)
    p4 = _arr[:, :, :3].mean(axis=2).astype(np.float32)
    dark = (255.0 - p4).astype(np.float32)
    assert p4.shape == (TEX_H, TEX_W), (p4.shape, (TEX_H, TEX_W))
    H, W = dark.shape
    assert (W, H) == (TEX_W, TEX_H), (W, H)

    ys, xs = np.mgrid[0:H, 0:W]
    border = 9.0
    inside = ((xs >= TEX_X0 + border) & (xs <= TEX_X0 + TEX_BOARD_W - border) &
              (ys >= TEX_Y0 + border) & (ys <= TEX_Y0 + TEX_BOARD_H - border))
    edge_ring = ((xs >= TEX_X0 - border) & (xs <= TEX_X0 + TEX_BOARD_W + border) &
                 (ys >= TEX_Y0 - border) & (ys <= TEX_Y0 + TEX_BOARD_H + border)) & ~inside

    # Board.pdf page 4 encodes the plotted artwork as: board = 204, copper = 255,
    # silkscreen = 0; board-dark.png is the same plot inverted for a dark theme, which
    # separates silkscreen (255) from copper (0).  Both are calibrated to the OBJ.
    silk = inside & (p4 < 40) & (dark > 180)
    copper = inside & (p4 > 225) & (dark < 45)
    plain = inside & ~silk & ~copper

    base = np.array([12, 66, 42], np.float32)        # #0c422a soldermask green
    trace = np.array([22, 84, 53], np.float32)       # mask over copper, only slightly lighter
    silk_col = np.array([205, 200, 185], np.float32) # silkscreen
    edge = np.array([10, 40, 26], np.float32)        # board edge / bare laminate

    # fine soldermask noise (only on plain mask; keeps traces/silk crisp)
    rng = np.random.default_rng(7)
    for cell, amp in ((2, 1.1), (9, 1.6), (36, 1.0)):
        raw = rng.normal(0, 1, (H // cell + 2, W // cell + 2)).astype(np.float32)
        n = (np.asarray(Image.fromarray(((raw * 40) + 128).clip(0, 255).astype(np.uint8))
                        .resize((W, H), Image.BICUBIC)).astype(np.float32) - 128) / 128.0
        if cell == 2:
            noise = n * amp
        else:
            noise += n * amp

    col = np.zeros((H, W, 3), np.float32) + edge
    col[plain] = base
    col[copper] = trace
    col[silk] = silk_col
    col[inside] += (noise[inside] * 1.1)[:, None]

    # panel background outside the board: neutral dark (never sampled, keeps preview tidy)
    col[~(inside | edge_ring)] = np.array([10, 12, 12], np.float32)

    # --- roughness / metalness ------------------------------------------------
    rough = np.full((H, W), 0.72, np.float32)
    rough[plain] = 0.74
    rough[copper] = 0.68
    rough[silk] = 0.84
    rough[edge_ring] = 0.64
    metal = np.zeros((H, W), np.float32)             # soldermask: dielectric
    metal[silk] = 0.0

    # --- normal map: soldermask is nearly flat; silk/copper only a hair proud ---
    height = np.zeros((H, W), np.float32)
    height[copper] = 0.05
    height[silk] = 0.12
    hb = np.asarray(Image.fromarray(((height * 0.5 + 0.5) * 255).astype(np.uint8))
                    .filter(ImageFilter.GaussianBlur(1.6))).astype(np.float32) / 255.0
    hb = hb * 2 - 1
    gy, gx = np.gradient(hb)
    nx, ny = -gx * 0.9, -gy * 0.9
    # kill the fake bevel the mask boundary would otherwise produce: no relief in the
    # outer 14 px of the board (that band is the real board edge, modelled by geometry).
    fade = np.clip(np.minimum.reduce([
        xs - (TEX_X0 + border), (TEX_X0 + TEX_BOARD_W - border) - xs,
        ys - (TEX_Y0 + border), (TEX_Y0 + TEX_BOARD_H - border) - ys,
    ]) / 14.0, 0.0, 1.0).astype(np.float32)
    nx, ny = nx * fade, ny * fade
    ln = np.sqrt(nx * nx + ny * ny + 1.0)
    normal = np.stack([nx / ln, ny / ln, 1 / ln], -1) * 0.5 + 0.5

    tex = dst / "textures"
    tex.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.clip(col, 0, 255).astype(np.uint8)).save(tex / "top-color.png")
    Image.fromarray((np.clip(rough, 0, 1) * 255).astype(np.uint8)).save(tex / "top-rough.png")
    Image.fromarray((np.clip(metal, 0, 1) * 255).astype(np.uint8)).save(tex / "top-metal.png")
    Image.fromarray(np.clip(normal * 255, 0, 255).astype(np.uint8)).save(tex / "top-normal.png")

    # ---- bottom side: Board.pdf page 5, same grey semantics as page 4 ----------
    # 实测 p5 = 底层图（204 掩膜 89%、>225 铜 8.7%、<40 丝印 0.3%），与 p4 同一套编码。
    # 没有它，转台转到背面就是一整片纯绿 —— 真板背面是有铜的。
    _pix5 = _doc[4].get_pixmap(dpi=1200)
    _a5 = np.frombuffer(_pix5.samples, dtype=np.uint8).reshape(_pix5.height, _pix5.width, _pix5.n)
    p5 = _a5[:, :, :3].mean(axis=2).astype(np.float32)
    assert p5.shape == (TEX_H, TEX_W), p5.shape
    d5 = (255.0 - p5).astype(np.float32)
    silk5 = inside & (p5 < 40) & (d5 > 180)
    copper5 = inside & (p5 > 225) & (d5 < 45)
    plain5 = inside & ~silk5 & ~copper5
    col5 = np.zeros((H, W, 3), np.float32) + edge
    col5[plain5] = base
    col5[copper5] = trace
    col5[silk5] = silk_col
    col5[inside] += (noise[inside] * 1.1)[:, None]
    col5[~(inside | edge_ring)] = np.array([10, 12, 12], np.float32)
    rough5 = np.full((H, W), 0.72, np.float32)
    rough5[plain5] = 0.74; rough5[copper5] = 0.68; rough5[silk5] = 0.84; rough5[edge_ring] = 0.64
    metal5 = np.zeros((H, W), np.float32)
    height5 = np.zeros((H, W), np.float32)
    height5[copper5] = 0.05; height5[silk5] = 0.12
    hb5 = np.asarray(Image.fromarray(((height5 * 0.5 + 0.5) * 255).astype(np.uint8))
                     .filter(ImageFilter.GaussianBlur(1.6))).astype(np.float32) / 255.0
    hb5 = hb5 * 2 - 1
    gy5, gx5 = np.gradient(hb5)
    nx5, ny5 = -gx5 * 0.9, -gy5 * 0.9
    nx5, ny5 = nx5 * fade, ny5 * fade
    ln5 = np.sqrt(nx5 * nx5 + ny5 * ny5 + 1.0)
    normal5 = np.stack([nx5 / ln5, ny5 / ln5, 1 / ln5], -1) * 0.5 + 0.5
    Image.fromarray(np.clip(col5, 0, 255).astype(np.uint8)).save(tex / "bottom-color.png")
    Image.fromarray((np.clip(rough5, 0, 1) * 255).astype(np.uint8)).save(tex / "bottom-rough.png")
    Image.fromarray((np.clip(metal5, 0, 1) * 255).astype(np.uint8)).save(tex / "bottom-metal.png")
    Image.fromarray(np.clip(normal5 * 255, 0, 255).astype(np.uint8)).save(tex / "bottom-normal.png")
    bottom_cov = {"plain_pct": round(100.0 * float(plain5.sum()) / float(inside.sum()), 2),
                  "copper_pct": round(100.0 * float(copper5.sum()) / float(inside.sum()), 2),
                  "silk_pct": round(100.0 * float(silk5.sum()) / float(inside.sum()), 2)}
    print(f"[textures] bottom side from Board.pdf p5: {bottom_cov}")
    preview = Image.fromarray(np.clip(col, 0, 255).astype(np.uint8))
    preview.thumbnail((480, 1400))
    preview.save(tex / "top-color-preview.png")

    cov = dict(plain=float(plain.sum()), copper=float(copper.sum()),
               silk=float(silk.sum()), inside=float(inside.sum()), bottom=bottom_cov)
    for k in ("plain", "copper", "silk"):
        cov[k + "_pct"] = round(100.0 * cov[k] / cov["inside"], 2)
    return cov


# ---------------------------------------------------------------------------------------
# 3. assets + tables
# ---------------------------------------------------------------------------------------
def stage_assets() -> dict:
    for name in ("board.obj", "board.mtl"):
        shutil.copyfile(SRC_BOARD / name, HERE / name)
    (HERE / "textures").mkdir(parents=True, exist_ok=True)
    pnp = read_pnp()
    cls = classify_obj(HERE / "board.obj", HERE / "board-classified.obj", pnp)
    return dict(board_obj=(HERE / "board.obj").stat().st_size,
                board_classified=(HERE / "board-classified.obj").stat().st_size,
                board_mtl=(HERE / "board.mtl").stat().st_size,
                three_module=(THREE_DIR / "three.module.js").stat().st_size,
                classification=cls)


def obj_measure(path: Path) -> dict:
    """Independent measurement of the OBJ we ship (bbox / counts / material use)."""
    vmin = np.array([1e9, 1e9, 1e9]); vmax = -vmin
    nv = nf = nvn = 0
    use = {}
    with open(path, "r", encoding="utf-8", errors="replace") as f:
        cur = None
        for line in f:
            if line.startswith("v "):
                p = line.split()
                x, y, z = float(p[1]), float(p[2]), float(p[3])
                vmin = np.minimum(vmin, (x, y, z)); vmax = np.maximum(vmax, (x, y, z))
                nv += 1
            elif line.startswith("vn "):
                nvn += 1
            elif line.startswith("usemtl "):
                cur = line.split()[1]
                use.setdefault(cur, 0)
            elif line.startswith("f "):
                nf += 1
                if cur:
                    use[cur] += 1
    return dict(vertices=nv, normals=nvn, faces=nf, materials=len(use),
                bbox_min=[round(float(v), 6) for v in vmin],
                bbox_max=[round(float(v), 6) for v in vmax],
                bbox_size=[round(float(v), 6) for v in (vmax - vmin)],
                material_faces=use)


def material_coverage(path: Path, px_per_mm: float = 6.0) -> dict:
    """Per-material visible-pixel coverage from a top-down orthographic z-buffer raster.

    Independent of the renderer: every triangle of the shipped OBJ is projected onto the
    board plane, depth-tested and counted.  This is the "how many distinct materials are
    actually visible from above" measurement quoted in REPORT.md.
    """
    verts: list[tuple[float, float, float]] = []
    faces: list[tuple[int, int, int]] = []
    fmats: list[int] = []
    names: list[str] = []
    cur = -1
    with open(path, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            if line.startswith("v "):
                p = line.split()
                verts.append((float(p[1]), float(p[2]), float(p[3])))
            elif line.startswith("usemtl "):
                n = line.split()[1]
                if n not in names:
                    names.append(n)
                cur = names.index(n)
            elif line.startswith("f "):
                idx = [int(t.split("/")[0]) - 1 for t in line.split()[1:]]
                for k in range(1, len(idx) - 1):
                    faces.append((idx[0], idx[k], idx[k + 1]))
                    fmats.append(cur)
    V = np.asarray(verts, np.float64)
    F = np.asarray(faces, np.int64)
    MAT = np.asarray(fmats, np.int64)

    x0, x1 = V[:, 0].min(), V[:, 0].max()
    y0, y1 = V[:, 1].min(), V[:, 1].max()
    W = int(math.ceil((x1 - x0) * px_per_mm))
    H = int(math.ceil((y1 - y0) * px_per_mm))
    zbuf = np.full((H, W), -1e9, np.float64)
    matbuf = np.full((H, W), -1, np.int16)

    # pixel-centre coordinates of every pixel (px, py) -> board mm
    ys, xs = np.mgrid[0:H, 0:W]
    px = x0 + (xs + 0.5) / px_per_mm
    py = y1 - (ys + 0.5) / px_per_mm

    for fi in range(len(F)):
        a, b, c = V[F[fi]]
        minx, maxx = min(a[0], b[0], c[0]), max(a[0], b[0], c[0])
        miny, maxy = min(a[1], b[1], c[1]), max(a[1], b[1], c[1])
        c0 = max(0, int((minx - x0) * px_per_mm) - 1)
        c1 = min(W - 1, int((maxx - x0) * px_per_mm) + 1)
        r0 = max(0, int((y1 - maxy) * px_per_mm) - 1)
        r1 = min(H - 1, int((y1 - miny) * px_per_mm) + 1)
        if c0 > c1 or r0 > r1:
            continue
        X = px[r0:r1 + 1, c0:c1 + 1]
        Y = py[r0:r1 + 1, c0:c1 + 1]
        d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(d) < 1e-12:
            continue
        w0 = ((b[1] - c[1]) * (X - c[0]) + (c[0] - b[0]) * (Y - c[1])) / d
        w1 = ((c[1] - a[1]) * (X - c[0]) + (a[0] - c[0]) * (Y - c[1])) / d
        w2 = 1.0 - w0 - w1
        inside = (w0 >= -1e-9) & (w1 >= -1e-9) & (w2 >= -1e-9)
        if not inside.any():
            continue
        z = w0 * a[2] + w1 * b[2] + w2 * c[2]
        sub = zbuf[r0:r1 + 1, c0:c1 + 1]
        upd = inside & (z > sub)
        if upd.any():
            sub[upd] = z[upd]
            matbuf[r0:r1 + 1, c0:c1 + 1][upd] = MAT[fi]

    vis = matbuf >= 0
    total = int(vis.sum())
    rows = []
    for i, n in enumerate(names):
        cnt = int((matbuf == i).sum())
        rows.append(dict(mtl=n, pixels=cnt,
                         pct=round(100.0 * cnt / total, 3) if total else 0.0))
    rows.sort(key=lambda r: -r["pixels"])
    return dict(raster=[W, H], px_per_mm=px_per_mm, total_pixels=total,
                visible_materials=sum(1 for r in rows if r["pixels"] > 0),
                coverage=rows)

# ---------------------------------------------------------------------------------------
# 4. rendering (delegated to shot.py -- the Playwright half of this pipeline)
# ---------------------------------------------------------------------------------------
from shot_v5 import render_views as _render_views, post_photographic  # noqa: E402

VIEW_LIST = [(name, VIEW_KEYS[name]) for name in VIEWS]


def render_views() -> dict:
    return _render_views(VIEW_LIST, RESOLUTION, HERE)


# ---------------------------------------------------------------------------------------
# 5. main
# ---------------------------------------------------------------------------------------
def main() -> int:
    t0 = time.time()
    print(f"[out] {HERE}")

    stage = stage_assets()
    cls = stage["classification"]
    print(f"[assets] board.obj {stage['board_obj']/1024:.0f} KB -> "
          f"board-classified.obj {stage['board_classified']/1024:.0f} KB, "
          f"board.mtl {stage['board_mtl']} B, three.module.js {stage['three_module']/1024:.0f} KB")
    print(f"[classify] {cls['islands']} mesh islands / {cls['faces']} faces; "
          f"{len(cls['overrides'])} material override rules applied:")
    for ov in cls["overrides"]:
        print(f"   {ov['des']:>3s} {ov['mtl']} -> {ov['to']}  ({ov['faces']} faces)")

    obj = obj_measure(HERE / "board-classified.obj")
    print(f"[obj] {obj['faces']} faces / {obj['vertices']} verts / {obj['normals']} normals / "
          f"{obj['materials']} materials")
    print(f"[obj] bbox min {obj['bbox_min']} max {obj['bbox_max']} size {obj['bbox_size']}")

    mcover = material_coverage(HERE / "board-classified.obj")
    print(f"[coverage] top-down z-buffer {mcover['raster'][0]}x{mcover['raster'][1]} px "
          f"({mcover['px_per_mm']} px/mm): {mcover['visible_materials']}/{obj['materials']} "
          f"materials visible")
    for r in mcover["coverage"]:
        if r["pixels"]:
            print(f"   {r['mtl']:6s} {r['pct']:6.2f}%  {r['pixels']:6d} px")

    tcover = make_textures(HERE)
    print(f"[textures] soldermask artwork 1705x4940 from Board.pdf p4: "
          f"mask {tcover['plain_pct']}%, copper {tcover['copper_pct']}%, silk {tcover['silk_pct']}%")

    mtl = read_mtl(HERE / "board.mtl")
    table = clean_table()
    assert set(table) == set(mtl), (sorted(set(table) ^ set(mtl)))
    rows = []
    for i, name in enumerate(sorted(mtl, key=lambda s: int(re.sub(r"\D", "", s))), 1):
        t = table[name]
        rows.append(dict(index=i, mtl=name, kd=[round(v, 3) for v in mtl[name].get("Kd", [])],
                         role=t["role"],
                         three={k: t[k] for k in ("color", "metal", "rough", "env")},
                         note=t["note"],
                         faces=obj["material_faces"].get(name, 0)))
    roles = {}
    for r in rows:
        roles[r["role"]] = roles.get(r["role"], 0) + 1
    materials_doc = dict(
        board=dict(name="ESP32S3_Wireless_Mic_V6a", outline_mm=[W_MM, H_MM],
                   thickness_mm=T_MM, overall_length_mm=FULL_LEN_MM,
                   obj_bbox_mm=OBJ_BBOX, obj_counts={k: obj[k] for k in
                                                     ("faces", "vertices", "normals", "materials")},
                   texture=dict(width=TEX_W, height=TEX_H,
                                calibration=dict(x0=TEX_X0, y0=TEX_Y0, sx=TEX_SX, sy=TEX_SY,
                                                 note="px = origin + mm * scale; Board.pdf p4 board-outline stroke centres at 1200 dpi"))),
        materials=rows, role_counts=roles,
        component_overrides=cls["overrides"],
        classification_note=("Every one of the 30 exported materials is re-assigned a role; "
                             "none is left as the export's white default. Materials are "
                             "classified by their measured geometry (bbox / z-range / usage) "
                             "and the original MTL Kd colour, not uniformly. The derived "
                             "board-classified.obj rewrites `usemtl` for the component-level "
                             "cases listed in component_overrides; vertices/faces are the "
                             "EDA export unchanged."),
    )
    (HERE / "materials.json").write_text(json.dumps(materials_doc, ensure_ascii=False, indent=2),
                                         encoding="utf-8")
    print(f"[materials] {len(rows)} materials -> {len(roles)} roles: " +
          ", ".join(f"{k}={v}" for k, v in sorted(roles.items())))

    res = render_views()

    for name in VIEWS:
        p = HERE / f"{name}.png"
        if p.exists():
            post_photographic(Image.open(p).convert("RGB")).save(p)

    # ---- verification -------------------------------------------------------
    scene = res.get("scene", {})
    bbox = scene.get("bbox")
    size_ok = bbox and all(abs(a - b) < 0.02 for a, b in
                           zip(bbox["size"], [32.995, 100.614, 4.997]))
    colors = scene.get("materialNonWhite", 0)
    verify = dict(
        generated_at=time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        obj=obj,
        texture_coverage=tcover,
        materials=dict(count=len(rows), roles=roles, non_white=colors),
        material_coverage=mcover,
        scene=scene,
        bbox_expected=[32.995, 100.614, 4.997],
        bbox_matches=bool(size_ok),
        views=res,
        total_seconds=round(time.time() - t0, 1),
    )
    (HERE / "render-verify.json").write_text(json.dumps(verify, ensure_ascii=False, indent=2),
                                             encoding="utf-8")
    print(f"[verify] bbox {bbox}")
    print(f"[verify] bbox matches expected 32.995 x 100.614 x 4.997 mm: {size_ok}")
    print(f"[verify] non-white materials after classification: {colors}/{len(rows)}")
    for name in VIEWS:
        v = res.get(name)
        if v:
            print(f"[verify] {name}: {v['width']}x{v['height']}  {v['bytes']/1024:.0f} KB  "
                  f"{v['seconds']:.1f}s")
    print(f"[done] total {time.time()-t0:.1f}s -> {HERE}")
    return 0 if size_ok else 1


if __name__ == "__main__":
    sys.exit(main())








