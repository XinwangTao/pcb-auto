#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""pcb-auto · 拟真表面处理渲染器（finish_render.py）

把 charm 的 ``design.json`` 几何渲染成接近实物的预览图：同一种阻焊油颜色，
在沉金 ENIG / 喷锡 HASL / OSP 裸铜 / 沉银 / 沉锡 下呈现明显不同的观感。

设计要点
--------
* 不改上游 GPL 技能（vendor/anime-pcb-charm）：只读它写出的 design.json 几何
  （board / gold / copper / pale / silk / tab / 可选 back），自己栅格化。
* 线性 RGB、2x 超采样（默认 28 px/mm → 14 px/mm）：高度场 → 法线 → GGX + 菲涅尔
  + 解析影棚环境反射 → ACES 近似色调映射 → sRGB。
* 阻焊：介质漫反射 + 清漆高光；有铜区（copper）压暗加饱和、无铜区（pale）提亮降饱和。
* 金属：各工艺独立 F0 / roughness / metalness；HASL 额外做厚锡圆顶（距离变换）+ 橘皮团块。
* 确定性：噪声由 sha256(design.json 字节 + finish + 版本 + maskColor [+ --seed]) 播种；
  同输入两次运行输出 PNG 字节完全一致。
* 原子写：先写临时文件再 os.replace；失败不覆盖旧预览。

CLI
---
  python core/render/finish_render.py --list-finishes
  python core/render/finish_render.py --check-env
  python core/render/finish_render.py --design D.json --out-dir OUT \
      --finish enig|hasl|osp|silver|tin|flat [--mask-color "#RRGGBB"] \
      [--finish-scheme solid|auto] [--zones-file zones.json] \
      [--seed N] [--ppmm 14] [--render-ppmm 28] [--quiet]

混合工艺（v1.1.0）
-----------------
* ``--finish-scheme solid``（默认）：整板开窗金属用同一种工艺，行为与 v1.0 相同。
* ``--finish-scheme auto``：由 ``finish_zones.py`` 的通用策略按几何自动分区
  （大焊盘/挂环→HASL，贴白油的细线→ENIG，贴深色阻焊→HASL，贴浅色阻焊→OSP）。
* ``--zones-file z.json``：显式分区（``{"zones":[{"finish":"hasl","polygons":[[[x,y],...]]}]}``），
  先出现的优先；可与 auto 叠加（显式覆盖自动）。只作用于开窗金属（gold）层。
* ``mixed`` 是 ``auto`` 的别名（同一套 finish_zones.py 策略）。
* ``--finish-policy hypothetical|jlc-standard``（v1.2.0）：嘉立创标准打样整板只接一种表面处理，
  ``mixed``/``auto`` 只能配 ``hypothetical``（默认）→ 预览图右下角打水印、回执 feasibility 标
  ``not_fabricable_jlc_standard``；配 ``jlc-standard`` 会直接退 2（要可下单就用 solid）。

退出码：0 成功；2 参数/输入/依赖问题（stderr 给一句人话原因）。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sys
import tempfile
import time
from pathlib import Path

VERSION = "1.2.0"
RENDERER = "finish_render.py"
DEFAULT_MASK = "#2C4E8A"
BG_SRGB = (247, 246, 242)
PAD_MM = 2.0
PPMM = 14.0
RENDER_PPMM = 28.0
REAL_DPI = 96.0
EXPOSURE = 1.0

FINISH_ORDER = ["enig", "hasl", "osp", "silver", "tin", "flat"]

# 唯一工艺注册表：f0 为线性 RGB，roughness 为 GGX 感知粗糙度，thickness 为示意增厚（mm）。
REGISTRY = {
    "enig": {
        "id": "enig", "name": "ENIG", "nameZh": "沉金", "metal": True,
        "f0": [0.95, 0.72, 0.25], "roughness": 0.18, "metalness": 1.0,
        "thickness": 0.005,
        "notes": "暖金镜面：平滑反射渐变 + 细拉丝高光；不能只是平黄",
    },
    "hasl": {
        "id": "hasl", "name": "HASL", "nameZh": "喷锡", "metal": True,
        "f0": [0.74, 0.75, 0.76], "roughness": 0.42, "metalness": 1.0,
        "thickness": 0.10,
        "notes": "银灰亮锡：厚锡圆顶 + 橘皮团块，高光圆润发散、明显不均匀",
    },
    "osp": {
        "id": "osp", "name": "OSP", "nameZh": "OSP 裸铜", "metal": True,
        "f0": [0.62, 0.27, 0.10], "roughness": 0.58, "metalness": 0.85,
        "thickness": 0.0,
        "notes": "哑光红棕裸铜：细晶粒、柔和漫反射光泽，无明显镜面高光",
    },
    "silver": {
        "id": "silver", "name": "Immersion Silver", "nameZh": "沉银", "metal": True,
        "f0": [0.87, 0.88, 0.87], "roughness": 0.28, "metalness": 1.0,
        "thickness": 0.004,
        "notes": "缎面亮银白：干净柔和的反射",
    },
    "tin": {
        "id": "tin", "name": "Immersion Tin", "nameZh": "沉锡", "metal": True,
        "f0": [0.72, 0.74, 0.76], "roughness": 0.40, "metalness": 1.0,
        "thickness": 0.004,
        "notes": "偏冷哑光浅灰：细颗粒、比沉银更暗更哑",
    },
    "flat": {
        "id": "flat", "name": "Flat (legacy)", "nameZh": "旧平涂", "metal": False,
        "f0": [0.0, 0.0, 0.0], "roughness": 1.0, "metalness": 0.0,
        "thickness": 0.0,
        "notes": "不重绘：原样保留上游三张平涂预览（逐字节不变）",
    },
}

# 光源（图像坐标：x 右、y 下、z 朝向观察者）：主光左上偏前 + 右侧补光 + 底部轮廓光
LIGHTS = [
    ((-0.50, -0.60, 0.75), (1.00, 0.96, 0.88), 2.6),
    ((0.72, 0.18, 0.55), (0.86, 0.92, 1.00), 1.1),
    ((0.10, 0.85, 0.35), (1.00, 0.95, 0.90), 0.7),
]

try:  # 延迟到运行时检查；--check-env 需要如实报告
    import numpy as np  # type: ignore
except Exception:  # pragma: no cover
    np = None  # type: ignore
try:
    from PIL import Image, ImageDraw, ImageChops  # type: ignore
except Exception:  # pragma: no cover
    Image = ImageDraw = ImageChops = None  # type: ignore
try:
    from scipy.ndimage import (
        gaussian_filter as _gf, distance_transform_edt as _edt, maximum_filter as _mf,
    )
    HAVE_SCIPY = True
except Exception:  # pragma: no cover
    _gf = _edt = _mf = None
    HAVE_SCIPY = False

try:  # 混合工艺分区策略（同目录；缺失时 --finish-scheme auto 会明确报错）
    import finish_zones as _zones_mod  # type: ignore
except Exception:  # pragma: no cover
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import finish_zones as _zones_mod  # type: ignore
    except Exception:
        _zones_mod = None  # type: ignore

METAL_IDS = ["enig", "hasl", "osp", "silver", "tin"]
SCHEME_ALIASES = {"mixed": "auto"}
WATERMARK_TEXT = "MIXED-FINISH PREVIEW · 混合工艺示意 · 非嘉立创标准工艺"
FEASIBILITY_MIXED = "not_fabricable_jlc_standard"
POLICIES = ("hypothetical", "jlc-standard")


def _font(size):
    """水印字体：优先系统中文黑体，失败退回 PIL 默认字体。"""
    for fp in (r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf",
               "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
               "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"):
        try:
            from PIL import ImageFont
            return ImageFont.truetype(fp, size)
        except Exception:
            continue
    try:
        from PIL import ImageFont
        return ImageFont.load_default()
    except Exception:
        return None


def _add_watermark(img, text):
    """在图像右下角加一条半透明水印条（只用于 mixed/auto 的示意预览）。"""
    try:
        from PIL import ImageDraw
        im = img.convert("RGBA")
        W, H = im.size
        fs = max(9, int(round(W * 0.021)))
        layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
        dr = ImageDraw.Draw(layer)
        font = _font(fs)
        box = (0, 0, int(W * 0.6), fs)
        tw, th = int(W * 0.6), fs
        for _ in range(8):
            try:
                box = dr.textbbox((0, 0), text, font=font)
                tw, th = box[2] - box[0], box[3] - box[1]
            except Exception:
                tw, th = int(len(text) * fs * 0.7), fs
            if tw <= W * 0.92 or fs <= 7:
                break
            fs -= 1
            font = _font(fs)
        pad = max(4, fs // 2)
        x1 = W - pad
        x0 = max(0, x1 - tw - 2 * pad)
        y1 = H - pad
        y0 = max(0, y1 - th - 2 * pad)
        dr.rectangle([x0, y0, x1, y1], fill=(20, 24, 34, 165))
        dr.text((x0 + pad, y0 + pad - box[1]), text, font=font, fill=(255, 255, 255, 235))
        im = Image.alpha_composite(im, layer).convert("RGB")
        return im
    except Exception:
        return img


# ─────────────────────────────────────────────────────────────────────────────
# 小工具
# ─────────────────────────────────────────────────────────────────────────────
def _die(msg, code=2):
    sys.stderr.write("[finish_render] %s\n" % msg)
    return code


def _hex_to_rgb(hexstr):
    h = str(hexstr).strip().lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def _norm_hex(value, default=None):
    """校验并规范化 6 位 hex；非法返回 None。"""
    if value is None:
        return default
    s = str(value).strip()
    if not s:
        return default
    if s.startswith("#"):
        s = s[1:]
    if len(s) != 6 or any(c not in "0123456789abcdefABCDEF" for c in s):
        return None
    return "#" + s.lower()


def _srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def _linear_to_srgb(c):
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * (c ** (1.0 / 2.4)) - 0.055).astype(np.float32)


def _aces(x):
    a, b, c, d, e = 2.51, 0.03, 2.43, 0.59, 0.14
    return np.clip((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0).astype(np.float32)


def _norm3(x, y, z):
    inv = 1.0 / math.sqrt(x * x + y * y + z * z)
    return x * inv, y * inv, z * inv


def _gauss(arr, sigma):
    """二维高斯模糊（scipy 优先；无 scipy 时用可分离 numpy 卷积回退）。"""
    if HAVE_SCIPY:
        return _gf(arr, sigma=sigma, mode="nearest").astype(np.float32)
    if isinstance(sigma, (tuple, list)):
        sy, sx = float(sigma[0]), float(sigma[1])
    else:
        sy = sx = float(sigma)
    out = arr.astype(np.float32)
    for axis, sg in ((0, sy), (1, sx)):
        if sg <= 1e-6:
            continue
        r = max(1, int(math.ceil(sg * 3.0)))
        x = np.arange(-r, r + 1, dtype=np.float32)
        k = np.exp(-0.5 * (x / sg) ** 2)
        k /= k.sum()
        pad = [(0, 0)] * out.ndim
        pad[axis] = (r, r)
        p = np.pad(out, pad, mode="edge")
        acc = np.zeros_like(out)
        for i, kv in enumerate(k):
            sl = [slice(None)] * out.ndim
            sl[axis] = slice(i, i + out.shape[axis])
            acc += kv * p[tuple(sl)]
        out = acc
    return out


def _dist_mm(mask_bool, S):
    """到最近 False 像素的欧氏距离（mm）。scipy 优先；无 scipy 时用两遍 chamfer 回退。"""
    m = mask_bool.astype(bool)
    if HAVE_SCIPY:
        return _edt(m).astype(np.float32) / float(S)
    INF = 1.0e9
    d = np.where(m, INF, 0.0).astype(np.float32)
    h, w = d.shape
    for y in range(h):
        row = d[y]
        up = d[y - 1] if y > 0 else None
        for x in range(w):
            if not m[y, x]:
                continue
            v = row[x]
            if x > 0 and row[x - 1] + 1.0 < v:
                v = row[x - 1] + 1.0
            if up is not None:
                if up[x] + 1.0 < v:
                    v = up[x] + 1.0
                if x > 0 and up[x - 1] + 1.41421356 < v:
                    v = up[x - 1] + 1.41421356
                if x + 1 < w and up[x + 1] + 1.41421356 < v:
                    v = up[x + 1] + 1.41421356
            row[x] = v
    for y in range(h - 1, -1, -1):
        row = d[y]
        dn = d[y + 1] if y + 1 < h else None
        for x in range(w - 1, -1, -1):
            if not m[y, x]:
                continue
            v = row[x]
            if x + 1 < w and row[x + 1] + 1.0 < v:
                v = row[x + 1] + 1.0
            if dn is not None:
                if dn[x] + 1.0 < v:
                    v = dn[x] + 1.0
                if x > 0 and dn[x - 1] + 1.41421356 < v:
                    v = dn[x - 1] + 1.41421356
                if x + 1 < w and dn[x + 1] + 1.41421356 < v:
                    v = dn[x + 1] + 1.41421356
            row[x] = v
    return d / float(S)


def _max_filter(arr, size):
    if HAVE_SCIPY:
        return _mf(arr, size=size, mode="nearest").astype(np.float32)
    return arr


def _rasterize(polys, W, H, tp):
    """多边形（可带 holes）→ 0..1 覆盖率；用 ImageChops.lighter 合并多个多边形。"""
    im = Image.new("L", (W, H), 0)
    for p in polys or []:
        if isinstance(p, dict):
            ext = p.get("ext")
            holes = p.get("holes") or []
        else:
            ext, holes = p, []
        if not ext:
            continue
        tmp = Image.new("L", (W, H), 0)
        d = ImageDraw.Draw(tmp)
        d.polygon([tp(float(x), float(y)) for x, y in ext], fill=255)
        for hole in holes:
            if hole:
                d.polygon([tp(float(x), float(y)) for x, y in hole], fill=0)
        im = ImageChops.lighter(im, tmp)
    return np.asarray(im, dtype=np.float32) / 255.0


def _hole_mask(tab, W, H, S, tp):
    out = np.zeros((H, W), np.float32)
    if not tab or not tab.get("hole"):
        return out
    try:
        cx, cy = tp(float(tab["cx"]), float(tab["cy"]))
        r = float(tab["hole"]) / 2.0 * S
    except Exception:
        return out
    im = Image.new("L", (W, H), 0)
    dr = ImageDraw.Draw(im)
    dr.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    return np.asarray(im, dtype=np.float32) / 255.0


def _effective_design(d, side):
    """按上游 render_preview 的口径返回该面的几何覆盖视图。"""
    if side != "back":
        return d
    if isinstance(d.get("back"), dict):
        eff = dict(d)
        eff.update(d["back"])
        eff["board"] = d.get("board", [])
        eff["tab"] = d.get("tab")
        return eff
    if d.get("gold_front_only"):
        eff = dict(d)
        eff["gold"] = []
        return eff
    return d


def _dir(az, el):
    """方位角 az（0=图像上方 -y，向右为正）+ 仰角 el → 单位方向。"""
    r = math.cos(el)
    return (r * math.sin(az), -r * math.cos(az), math.sin(el))


# 三个解析式柔光箱的中心方向与角半径（弧度）；用方向点积/夹角，避免天顶处 atan2 的 2π 跳变
_ENV_BOXES = (
    (_dir(-0.50, 1.20), 0.46, (1.00, 0.94, 0.84), 1.45),   # 左上大柔光箱（主反射）
    (_dir(0.95, 1.00), 0.26, (0.84, 0.91, 1.00), 0.90),    # 右侧补光条
    (_dir(0.00, 1.50), 0.30, (0.82, 0.87, 0.96), 0.25),    # 头顶宽条
)


def _env_map(rx, ry, rz):
    """解析式影棚环境：天顶渐变 + 三个方向柔光箱（全方向连续，无极点奇点）。"""
    rz = np.clip(rz, -1.0, 1.0)
    el = np.arcsin(rz)
    t = np.clip(el / (math.pi / 2.0), 0.0, 1.0)
    w = t * t * (3.0 - 2.0 * t)
    zen = np.array([0.17, 0.18, 0.21], np.float32)
    hor = np.array([0.035, 0.040, 0.050], np.float32)
    col = hor[None, None, :] * (1.0 - w[..., None]) + zen[None, None, :] * w[..., None]
    for (cx, cy, cz), sigma, tint, inten in _ENV_BOXES:
        dot = np.clip(rx * cx + ry * cy + rz * cz, -1.0, 1.0)
        ang = np.arccos(dot)
        s = np.exp(-(ang / sigma) ** 2)
        col = col + s[..., None] * (np.asarray(tint, np.float32) * inten)[None, None, :]
    return col.astype(np.float32)


def _shade_spec(nx, ny, nz, f0, rough, ao, env_scale=1.0):
    """镜面/清漆层：环境反射 + 三盏方向光 GGX（Schlick 菲涅尔）。"""
    f0 = np.asarray(f0, dtype=np.float32)
    if f0.ndim == 0:
        f0 = np.array([float(f0)] * 3, np.float32)
    NdotV = np.clip(nz, 1e-4, 1.0)
    rx = 2.0 * NdotV * nx
    ry = 2.0 * NdotV * ny
    rz = 2.0 * NdotV * nz - 1.0
    env = _env_map(rx, ry, rz)
    fmax = np.maximum(1.0 - rough, f0)
    fv = ((1.0 - NdotV) ** 5)[..., None]
    F = f0[None, None, :] + (fmax[None, None, :] - f0[None, None, :]) * fv
    out = env * F * (0.62 + 0.38 * (1.0 - rough)) * ao[..., None] * float(env_scale)
    alpha = max(rough * rough, 0.0025)
    a2 = alpha * alpha
    for (Lx, Ly, Lz), lc, li in LIGHTS:
        Lx, Ly, Lz = _norm3(Lx, Ly, Lz)
        NdotL = np.clip(nx * Lx + ny * Ly + nz * Lz, 0.0, 1.0)
        Hx, Hy, Hz = _norm3(Lx, Ly, Lz + 1.0)  # V=(0,0,1)
        NdotH = np.clip(nx * Hx + ny * Hy + nz * Hz, 0.0, 1.0)
        VdotH = Hz
        denom = NdotH * NdotH * (a2 - 1.0) + 1.0
        D = a2 / (math.pi * denom * denom)
        k = (rough + 1.0) ** 2 / 8.0
        G = (NdotV / (NdotV * (1.0 - k) + k)) * (NdotL / (NdotL * (1.0 - k) + k))
        Fh = f0[None, None, :] + (1.0 - f0[None, None, :]) * ((1.0 - VdotH) ** 5)
        spec = (D * G / (4.0 * NdotV + 1e-6))[..., None] * Fh * (np.asarray(lc, np.float32) * li)[None, None, :] * NdotL[..., None]
        out = out + spec
    return out.astype(np.float32)


def _shade_metal(nx, ny, nz, fin, ao):
    f0 = np.asarray(fin["f0"], dtype=np.float32)
    rough = float(fin["roughness"])
    metalness = float(fin["metalness"])
    out = _shade_spec(nx, ny, nz, f0, rough, ao)
    if metalness < 0.999:
        # 非全金属（OSP）：补一部分漫反射，避免像镜面金属
        irr = np.zeros((nx.shape[0], nx.shape[1], 3), np.float32)
        irr[...] = np.array([0.30, 0.32, 0.36], np.float32)
        for (Lx, Ly, Lz), lc, li in LIGHTS:
            Lx, Ly, Lz = _norm3(Lx, Ly, Lz)
            NdotL = np.clip(nx * Lx + ny * Ly + nz * Lz, 0.0, 1.0)
            irr += (NdotL * li * 0.30)[..., None] * np.asarray(lc, np.float32)[None, None, :]
        irr *= ao[..., None]
        out = out * metalness + f0[None, None, :] * (1.0 - metalness) * irr * 0.9
    return out.astype(np.float32)


# ─────────────────────────────────────────────────────────────────────────────
# 混合工艺：金属高度场（按工艺分支）与显式分区校验
# ─────────────────────────────────────────────────────────────────────────────
def _metal_height(finish_id, d_mm, S, noise):
    """某种工艺在「它的金属区域」内的高度贡献（mm）。噪声抽取顺序与 v1.0 保持一致。"""
    t = np.clip(d_mm / 0.55, 0.0, 1.0)
    cap = np.sqrt(np.clip(1.0 - (1.0 - t) ** 2, 0.0, 1.0)).astype(np.float32)
    if finish_id == "hasl":
        local_r = _max_filter(d_mm, max(3, int(round(0.75 * S)) | 1))
        scale = np.clip(local_r / 0.30, 0.55, 1.0)
        t2 = np.clip(d_mm / 0.50, 0.0, 1.0)
        cap2 = np.sqrt(np.clip(1.0 - (1.0 - t2) ** 2, 0.0, 1.0)).astype(np.float32)
        lump = noise(0.22 * S) * 0.060 + noise(0.07 * S) * 0.020 + noise(0.55 * S) * 0.030
        h_gold = 0.040 + 0.24 * scale * cap2 + 0.008 * cap + lump * 0.8
    elif finish_id == "enig":
        brush = noise(0.05 * S, sigma_x=1.4 * S) * 0.0028
        micro = noise(0.035 * S) * 0.0006
        wave_m = noise(0.55 * S) * 0.0040
        h_gold = 0.040 + 0.005 + 0.032 * cap + brush + micro + wave_m
    elif finish_id == "silver":
        grain = noise(0.035 * S) * 0.0007 + noise(0.50 * S) * 0.0015
        h_gold = 0.040 + 0.004 + 0.012 * cap + grain
    elif finish_id == "tin":
        grain = noise(0.030 * S) * 0.0014 + noise(0.40 * S) * 0.0012
        h_gold = 0.040 + 0.004 + 0.010 * cap + grain
    elif finish_id == "osp":
        grain = noise(0.030 * S) * 0.0016 + noise(0.35 * S) * 0.0010
        h_gold = 0.040 + 0.008 * cap + grain
    else:  # 不应到达（flat 在 main 已分流）
        h_gold = 0.040 + 0.008 * cap
    return h_gold.astype(np.float32)


def _load_zones_file(path):
    """读显式分区 JSON：{"zones":[{"finish":"hasl","name":"...","polygons":[[[x,y],...]]}]}。"""
    with open(path, "r", encoding="utf-8-sig") as f:
        raw = json.load(f)
    if not isinstance(raw, dict) or not isinstance(raw.get("zones"), list):
        raise ValueError("zones 文件必须是 {\"zones\": [...]} 对象")
    out = []
    for i, z in enumerate(raw["zones"]):
        if not isinstance(z, dict):
            raise ValueError("zones[%d] 不是对象" % i)
        fid = str(z.get("finish", "")).lower()
        if fid not in METAL_IDS:
            raise ValueError("zones[%d].finish 必须是 %s 之一：%r" % (i, "/".join(METAL_IDS), z.get("finish")))
        polys = z.get("polygons")
        if not isinstance(polys, list) or not polys:
            raise ValueError("zones[%d].polygons 必须是非空多边形数组" % i)
        for p in polys:
            ext = p.get("ext") if isinstance(p, dict) else p
            if not isinstance(ext, list) or len(ext) < 3:
                raise ValueError("zones[%d] 的多边形至少要有 3 个顶点" % i)
            for pt in ext:
                if not (isinstance(pt, (list, tuple)) and len(pt) == 2):
                    raise ValueError("zones[%d] 的顶点必须是 [x, y]" % i)
        out.append({"finish": fid, "name": str(z.get("name") or ""), "polygons": polys})
    return out


def _explicit_report(labels, S, zones):
    """显式分区的面积报告（不含邻接角色）。"""
    total = int((labels >= 0).sum())
    rows = []
    for i, fid in enumerate(METAL_IDS):
        cnt = int((labels == i).sum())
        if cnt == 0:
            continue
        rows.append({"finish": fid, "areaMm2": round(cnt / (S * S), 3),
                     "share": round(cnt / max(1, total), 4)})
    return {"policy": "explicit", "policyVersion": VERSION, "totalAreaMm2": round(total / (S * S), 3),
            "zones": rows, "explicitZones": [{"finish": z["finish"], "name": z["name"]} for z in zones]}


# ─────────────────────────────────────────────────────────────────────────────
# 单面渲染
# ─────────────────────────────────────────────────────────────────────────────
def render_side(d, side, W, H, S, tp, finish_id, mask_hex, rng, scheme="solid", zones=None, report=None,
                zone_maps=None, aux=None):
    """渲染一面，返回 (H, W, 3) float32 sRGB 0..1。

    scheme="solid" 且 zones 为空时与 v1.0 完全一致（整面单一工艺）；
    scheme="auto" 用 finish_zones.py 推导每像素工艺；zones 显式分区覆盖在最上面。
    """
    fin = REGISTRY[finish_id]
    eff = _effective_design(d, side)
    board_solid = _rasterize([{"ext": p.get("ext", p) if isinstance(p, dict) else p}
                              for p in (eff.get("board") or [])], W, H, tp)
    if float(board_solid.max()) <= 0.0:
        raise ValueError("board geometry is empty")
    pale = _rasterize(eff.get("pale", []), W, H, tp) * board_solid
    copper = _rasterize(eff.get("copper", []), W, H, tp) * board_solid
    gold = _rasterize(eff.get("gold", []), W, H, tp) * board_solid
    silk = _rasterize(eff.get("silk", []), W, H, tp) * board_solid
    hole = _hole_mask(eff.get("tab"), W, H, S, tp)

    # 图层优先级（与上游 render_preview 一致）：board → pale → copper → gold → silk → hole
    keep = 1.0 - hole
    w_silk = silk * keep
    w_gold = gold * (1.0 - silk) * keep
    w_copper = copper * (1.0 - gold) * (1.0 - silk) * keep
    w_pale = board_solid * (1.0 - copper) * (1.0 - gold) * (1.0 - silk) * keep
    mask_cov = w_pale + w_copper

    # ── 混合工艺标签图（-1 = 非金属；0..4 = METAL_IDS 下标）─────────────
    labels = None
    if scheme == "auto" or zones:
        if scheme == "auto":
            if _zones_mod is None:
                raise ValueError("--finish-scheme auto 需要 core/render/finish_zones.py 与 scipy")
            labels, rep = _zones_mod.assign(gold, silk, copper, pale, S, base=finish_id,
                                            tab=eff.get("tab"), tp=tp)
        else:
            labels = np.full((H, W), -1, dtype=np.int8)
            labels[gold > 0.5] = METAL_IDS.index(finish_id)
        if zones:
            for z in zones:  # 先出现的优先
                zm = _rasterize(z["polygons"], W, H, tp) > 0.5
                labels[zm & (gold > 0.5)] = METAL_IDS.index(z["finish"])
        if report is not None:
            if scheme == "auto":
                rep = dict(rep)
                # 显式分区叠加后按最终 labels 重算面积，保持报告与画面一致
                total = int((labels >= 0).sum())
                zrows = []
                for i, fid in enumerate(METAL_IDS):
                    cnt = int((labels == i).sum())
                    if cnt == 0:
                        continue
                    row = next((r for r in rep.get("zones", []) if r["finish"] == fid), None)
                    if row is None:
                        row = {"finish": fid, "roles": []}
                    row = dict(row)
                    row["areaMm2"] = round(cnt / (S * S), 3)
                    row["share"] = round(cnt / max(1, total), 4)
                    zrows.append(row)
                rep["zones"] = zrows
                rep["totalAreaMm2"] = round(total / (S * S), 3)
                if zones:
                    rep["explicitZones"] = [{"finish": z["finish"], "name": z["name"]} for z in zones]
                report[side] = rep
            else:
                report[side] = _explicit_report(labels, S, zones)
        if zone_maps is not None and labels is not None:
            zone_maps[side] = labels.copy()
        if aux is not None:
            aux[side] = (board_solid.copy(), hole.copy())

    # 噪声发生器：确定性、顺序固定
    def noise(sigma, sigma_x=None):
        n = rng.standard_normal((H, W), dtype=np.float32)
        if sigma_x is not None:
            n = _gauss(n, (float(sigma), float(sigma_x)))
        else:
            n = _gauss(n, float(sigma))
        s = float(n.std())
        if s > 1e-8:
            n = n / s
        return n.astype(np.float32)

    # ── 高度场（mm）──────────────────────────────────────────────────────
    copper_frac = w_copper / np.maximum(mask_cov, 1e-4)
    H_pale, H_copper = 0.020, 0.055
    h = (w_pale * H_pale + w_copper * H_copper).astype(np.float32)

    # 阻焊微结构：橘皮 + 大尺度起伏
    peel = noise(0.09 * S)
    wave = noise(0.90 * S)
    h = h + mask_cov * (peel * 0.00050 + wave * 0.0018)

    # 白油：略高于阻焊，哑光白墨，带轻微颗粒
    silk_grain = noise(0.035 * S)
    h_silk = 0.020 + 0.035 * copper_frac + 0.022
    h = h + w_silk * (h_silk + silk_grain * 0.0008)

    # 金属焊盘：按工艺分区累加各自的高度场（单一工艺时就是整块 gold 一个分区）
    if float(gold.max()) > 0.0:
        if labels is None:
            parts = [(finish_id, gold > 0.5)]
        else:
            parts = [(fid, labels == i) for i, fid in enumerate(METAL_IDS) if bool((labels == i).any())]
        h_gold_total = np.zeros((H, W), np.float32)
        for fid, m in parts:
            d_mm = _dist_mm(m, S)
            h_gold_total += m.astype(np.float32) * _metal_height(fid, d_mm, S, noise)
        h = h + w_gold * h_gold_total

    h = _gauss(h, 0.6).astype(np.float32)
    gx = np.gradient(h, axis=1).astype(np.float32) * S
    gy = np.gradient(h, axis=0).astype(np.float32) * S
    inv = (1.0 / np.sqrt(gx * gx + gy * gy + 1.0)).astype(np.float32)
    nx = (-gx * inv).astype(np.float32)
    ny = (-gy * inv).astype(np.float32)
    nz = inv

    # 轻微腔体 AO：低于周围的高度变暗
    h_s = _gauss(h, 2.2 * S / 14.0)
    cav = np.clip((h_s - h) * S * 1.6, 0.0, 1.0)
    ao = (1.0 - 0.32 * cav).astype(np.float32)

    # ── 阻焊基色 ─────────────────────────────────────────────────────────
    mask_rgb = np.array(_hex_to_rgb(mask_hex), np.float32) / 255.0
    deep_srgb = np.clip(mask_rgb * 0.52, 0.0, 1.0)
    pale_srgb = np.clip(mask_rgb * 1.55, 0.0, 1.0)
    g = pale_srgb.mean(axis=-1, keepdims=True)
    pale_srgb = np.clip(pale_srgb * 0.86 + g * 0.14 + 0.02, 0.0, 1.0)
    deep_lin = _srgb_to_linear(deep_srgb)
    pale_lin = _srgb_to_linear(pale_srgb)

    # ── 光照：漫反射辐照度 ───────────────────────────────────────────────
    NdotV = np.clip(nz, 1e-4, 1.0)
    irr = np.zeros((H, W, 3), np.float32)
    irr[...] = np.array([0.30, 0.32, 0.36], np.float32)
    for (Lx, Ly, Lz), lc, li in LIGHTS:
        Lx, Ly, Lz = _norm3(Lx, Ly, Lz)
        NdotL = np.clip(nx * Lx + ny * Ly + nz * Lz, 0.0, 1.0)
        irr += (NdotL * li * 0.30)[..., None] * np.asarray(lc, np.float32)[None, None, :]
    irr *= ao[..., None]

    spec_mask = _shade_spec(nx, ny, nz, 0.04, 0.20, ao, env_scale=0.18)
    # 影棚柔光在阻焊清漆上的斜向高光带（产品摄影观感；幅度克制，不改变阻焊基色）
    yy = np.arange(H, dtype=np.float32)[:, None] / max(H - 1, 1)
    xx = np.arange(W, dtype=np.float32)[None, :] / max(W - 1, 1)
    band = np.exp(-(((xx + 0.35 * yy) - 0.46) / 0.24) ** 2) * np.exp(-((yy - 0.36) / 0.55) ** 2)
    band = band.astype(np.float32)
    spec_mask = spec_mask * (0.85 + 0.50 * band[..., None]) + band[..., None] * 0.006 * np.array([0.90, 0.95, 1.00], np.float32)
    mask_pale = pale_lin[None, None, :] * irr + spec_mask
    mask_copper = deep_lin[None, None, :] * irr + spec_mask

    silk_base = np.array([0.90, 0.90, 0.87], np.float32)[None, None, :] * (1.0 + silk_grain[..., None] * 0.02)
    silk_col = silk_base * irr + _shade_spec(nx, ny, nz, 0.04, 0.55, ao, env_scale=0.12) * 0.6

    if labels is None:
        gold_col = _shade_metal(nx, ny, nz, fin, ao)
    else:
        gold_col = np.zeros((H, W, 3), np.float32)
        for i, fid in enumerate(METAL_IDS):
            m = labels == i
            if not bool(m.any()):
                continue
            gold_col += m[..., None].astype(np.float32) * _shade_metal(nx, ny, nz, REGISTRY[fid], ao)

    board_lin = (w_pale[..., None] * mask_pale + w_copper[..., None] * mask_copper
                 + w_gold[..., None] * gold_col + w_silk[..., None] * silk_col)

    # 板边倒角：靠近外轮廓 0.30mm 内略暗
    dist_in = _dist_mm(board_solid > 0.5, S)
    edge = np.clip(1.0 - dist_in / 0.30, 0.0, 1.0)
    board_lin = board_lin * (1.0 - 0.22 * edge)[..., None]

    board_v = np.clip(w_pale + w_copper + w_gold + w_silk, 0.0, 1.0)
    safe_v = np.maximum(board_v, 1e-4)
    board_norm = board_lin / safe_v[..., None]
    board_srgb = _linear_to_srgb(_aces(board_norm * EXPOSURE))

    # 背景 + 柔和接触投影（只紧贴板边，2mm pad 的角落保持纯背景色）
    bg = np.array(BG_SRGB, np.float32) / 255.0
    shadow = _gauss(board_solid, 0.9 * S)
    sh = np.zeros_like(shadow)
    dy = int(round(0.45 * S))
    dx = int(round(0.30 * S))
    if dy > 0 or dx > 0:
        sh[dy:, dx:] = shadow[:H - dy, :W - dx]
    else:
        sh = shadow
    alpha = np.clip((sh - 0.10) * 0.55, 0.0, 0.22)
    dist_out = _dist_mm(board_solid < 0.5, S)
    alpha = alpha * ((board_solid < 0.5) & (dist_out <= 1.6)).astype(np.float32)
    bg_pix = bg[None, None, :] * (1.0 - alpha[..., None])

    final = bg_pix * (1.0 - board_v[..., None]) + board_srgb * board_v[..., None]
    return np.clip(final, 0.0, 1.0).astype(np.float32)


# 分区示意图的配色（仅用于 preview_zones.png，不是拟真颜色）
ZONE_LEGEND = {
    "enig": [255, 196, 64],
    "hasl": [214, 220, 228],
    "osp": [205, 122, 64],
    "silver": [196, 206, 216],
    "tin": [150, 162, 176],
}


def _zone_map_image(labels, board_solid, hole, mask_hex, S):
    """把标签图涂成示意图：阻焊=压暗的油色、金属=各工艺代表色、孔=背景色。"""
    H, W = labels.shape
    mr, mg, mb = _hex_to_rgb(mask_hex)
    base = np.zeros((H, W, 3), np.float32)
    bg = np.array(BG_SRGB, np.float32) / 255.0
    base[...] = bg
    # 阻焊底色（暗一档，保证金属色跳出来）
    mr2, mg2, mb2 = mr * 0.55 / 255.0, mg * 0.55 / 255.0, mb * 0.55 / 255.0
    board_vis = board_solid * (1.0 - hole)
    base = base * (1.0 - board_vis[..., None]) + np.array([mr2, mg2, mb2], np.float32)[None, None, :] * board_vis[..., None]
    for i, fid in enumerate(METAL_IDS):
        m = (labels == i).astype(np.float32) * (1.0 - hole)
        if float(m.max()) <= 0:
            continue
        col = np.array(ZONE_LEGEND[fid], np.float32) / 255.0
        base = base * (1.0 - m[..., None]) + col[None, None, :] * m[..., None]
    return np.clip(base, 0.0, 1.0)


# ─────────────────────────────────────────────────────────────────────────────
# IO
# ─────────────────────────────────────────────────────────────────────────────
def _sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _save_png_atomic(img, path):
    d = os.path.dirname(os.path.abspath(path)) or "."
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".finish_tmp_", suffix=".png", dir=d)
    os.close(fd)
    try:
        img.save(tmp, format="PNG")
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _write_json_atomic(obj, path):
    d = os.path.dirname(os.path.abspath(path)) or "."
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".finish_tmp_", suffix=".json", dir=d)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            json.dump(obj, f, ensure_ascii=False, indent=2)
            f.write("\n")
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _out_meta(path):
    meta = {"file": os.path.basename(path), "sha256": _sha256_file(path)}
    try:
        with Image.open(path) as im:
            w, h = im.size
        meta["width"] = int(w)
        meta["height"] = int(h)
    except Exception:
        # 非图片产物（如 zones.json）：只给文件级元数据
        meta["bytes"] = os.path.getsize(path)
    return meta


def _board_bounds(d):
    xs, ys = [], []
    for p in d.get("board") or []:
        ext = p.get("ext") if isinstance(p, dict) else p
        for x, y in ext or []:
            xs.append(float(x))
            ys.append(float(y))
    if not xs or not ys:
        raise ValueError("design.json 里没有可用板框（board 为空）")
    return min(xs), max(xs), min(ys), max(ys)


def _seed_hex(design_bytes, finish_id, mask_hex, salt):
    h = hashlib.sha256()
    h.update(design_bytes)
    h.update(b"|")
    h.update(finish_id.encode("ascii"))
    h.update(b"|")
    h.update(VERSION.encode("ascii"))
    h.update(b"|")
    h.update(mask_hex.encode("ascii"))
    if salt is not None:
        h.update(b"|")
        h.update(str(salt).encode("utf-8"))
    return h.hexdigest()


# ─────────────────────────────────────────────────────────────────────────────
# 主流程
# ─────────────────────────────────────────────────────────────────────────────
def run_render(a):
    design_path = os.path.abspath(a.design)
    out_dir = os.path.abspath(a.out_dir)
    finish_id = str(a.finish or "enig").lower()
    if finish_id not in REGISTRY:
        return _die("未知 finish: %s（可选：%s）" % (a.finish, " / ".join(FINISH_ORDER)), 2)
    if not os.path.isfile(design_path):
        return _die("design.json 不存在或不是文件：%s" % design_path, 2)

    design_bytes = Path(design_path).read_bytes()
    try:
        d = json.loads(design_bytes.decode("utf-8-sig"))
    except Exception as e:
        return _die("design.json 解析失败：%s" % e, 2)

    mc_raw = a.mask_color if a.mask_color is not None else (d.get("mask_hex") or DEFAULT_MASK)
    mask_hex = _norm_hex(mc_raw, DEFAULT_MASK)
    if mask_hex is None:
        return _die("mask-color 必须是 6 位 hex（如 #2C4E8A）：%s" % mc_raw, 2)
    try:
        ppmm = float(a.ppmm)
        rppmm = float(a.render_ppmm)
    except Exception:
        return _die("ppmm / render-ppmm 必须是数字", 2)
    if not (ppmm > 0 and rppmm > 0):
        return _die("ppmm / render-ppmm 必须为正数", 2)
    if rppmm < ppmm:
        rppmm = ppmm

    scheme = str(getattr(a, "finish_scheme", None) or "solid").lower()
    scheme = SCHEME_ALIASES.get(scheme, scheme)
    if scheme not in ("solid", "auto"):
        return _die("未知 finish-scheme: %s（可选：solid / auto / mixed）" % a.finish_scheme, 2)
    policy = str(getattr(a, "finish_policy", None) or "hypothetical").lower()
    if policy not in POLICIES:
        return _die("未知 finish-policy: %s（可选：%s）" % (a.finish_policy, " / ".join(POLICIES)), 2)
    if policy == "jlc-standard" and (scheme != "solid" or getattr(a, "zones_file", None)):
        return _die("嘉立创标准打样整板只接一种表面处理（官方：金手指只在选 ENIG 时镀金，选 HASL 则为锡；"
                    "客服答复不支持局部喷锡+镀金）。--finish-policy jlc-standard 不能配 mixed/auto/zones；"
                    "要可下单请用 --finish-scheme solid --finish <enig|hasl|osp|silver|tin>", 2)
    zones = None
    zones_sha = ""
    zpath = getattr(a, "zones_file", None)
    if zpath:
        if not os.path.isfile(zpath):
            return _die("zones 文件不存在：%s" % zpath, 2)
        try:
            zones = _load_zones_file(zpath)
        except Exception as e:
            return _die("zones 文件不合法：%s" % e, 2)
        zones_sha = hashlib.sha256(json.dumps(zones, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
    if finish_id == "flat" and (scheme != "solid" or zones):
        return _die("--finish flat 只支持 --finish-scheme solid（旧平涂不重绘，不能分区）", 2)

    os.makedirs(out_dir, exist_ok=True)
    t0 = time.time()
    salt = getattr(a, "seed", None)
    if scheme != "solid" or zones:
        salt = "%s|%s|%s" % (salt or "", scheme, zones_sha)
    seed_hex = _seed_hex(design_bytes, finish_id, mask_hex, salt)
    input_sha = hashlib.sha256(design_bytes).hexdigest()

    # ── flat：旧平涂，原样保留上游三张预览 ──────────────────────────────
    if finish_id == "flat":
        names = ("preview_front.png", "preview_back.png", "preview_real.png")
        missing = [n for n in names if not (os.path.isfile(os.path.join(out_dir, n)) and os.path.getsize(os.path.join(out_dir, n)) > 0)]
        if missing:
            return _die("--finish flat 需要 out-dir 里已有上游平涂预览，缺：%s" % "、".join(missing), 2)
        receipt = {
            "finish": "flat", "requested": "flat", "renderer": RENDERER, "version": VERSION,
            "seed": seed_hex, "maskColor": mask_hex, "ppmm": ppmm, "renderPpmm": rppmm,
            "inputSha256": input_sha, "vendorDesignFinish": d.get("finish"),
            "outputs": {
                "front": _out_meta(os.path.join(out_dir, "preview_front.png")),
                "back": _out_meta(os.path.join(out_dir, "preview_back.png")),
                "real": _out_meta(os.path.join(out_dir, "preview_real.png")),
            },
            "scheme": "solid",
            "zones": {},
            "legacy": True,
            "elapsedMs": int(round((time.time() - t0) * 1000)),
        }
        _write_json_atomic(receipt, os.path.join(out_dir, "finish.json"))
        if not a.quiet:
            print("[finish_render] flat: 原样保留上游平涂预览 → %s" % out_dir)
        return 0

    if np is None or Image is None:
        return _die("缺依赖：numpy / Pillow 未安装（用 vendor/anime-pcb-charm/.venv 的 python 运行）", 2)

    # ── 几何边界与坐标映射（与上游 render_preview 同口径）───────────────
    try:
        minx, maxx, miny, maxy = _board_bounds(d)
    except Exception as e:
        return _die(str(e), 2)
    W = int(round((maxx - minx + 2 * PAD_MM) * rppmm))
    H = int(round((maxy - miny + 2 * PAD_MM) * rppmm))
    W = max(8, W)
    H = max(8, H)
    S = rppmm
    if max(W, H) > 4200:
        # 超大面积保护：降低渲染 ppmm，保持输出 ppmm 不变
        scale = 4200.0 / max(W, H)
        rppmm = rppmm * scale
        S = rppmm
        W = max(8, int(round((maxx - minx + 2 * PAD_MM) * S)))
        H = max(8, int(round((maxy - miny + 2 * PAD_MM) * S)))

    def tp(x, y):
        return ((x - minx + PAD_MM) * S, (maxy - y + PAD_MM) * S)

    rng = np.random.default_rng(int(seed_hex[:16], 16))
    report = {}
    zone_maps = {}
    aux = {}
    try:
        front = render_side(d, "front", W, H, S, tp, finish_id, mask_hex, rng,
                            scheme=scheme, zones=zones, report=report, zone_maps=zone_maps, aux=aux)
        back = render_side(d, "back", W, H, S, tp, finish_id, mask_hex, rng,
                           scheme=scheme, zones=zones, report=report, zone_maps=zone_maps, aux=aux)
    except ValueError as e:
        return _die(str(e), 2)
    except Exception as e:  # pragma: no cover
        return _die("渲染失败：%s: %s" % (type(e).__name__, e), 2)

    hi_front = Image.fromarray(np.clip(front * 255.0 + 0.5, 0, 255).astype(np.uint8), "RGB")
    hi_back = Image.fromarray(np.clip(back * 255.0 + 0.5, 0, 255).astype(np.uint8), "RGB")

    W_out = max(1, int(round((maxx - minx + 2 * PAD_MM) * ppmm)))
    H_out = max(1, int(round((maxy - miny + 2 * PAD_MM) * ppmm)))
    size = d.get("size") or [maxx - minx, maxy - miny]
    real_w = max(80, int(round(float(size[0]) / 25.4 * REAL_DPI)))
    real_h = max(1, int(round(real_w * H / float(W))))

    img_front = hi_front if (W, H) == (W_out, H_out) else hi_front.resize((W_out, H_out), Image.LANCZOS)
    img_back = hi_back if (W, H) == (W_out, H_out) else hi_back.resize((W_out, H_out), Image.LANCZOS)
    img_real = hi_front.resize((real_w, real_h), Image.LANCZOS)

    p_front = os.path.join(out_dir, "preview_front.png")
    p_back = os.path.join(out_dir, "preview_back.png")
    p_real = os.path.join(out_dir, "preview_real.png")
    _save_png_atomic(img_front, p_front)
    _save_png_atomic(img_back, p_back)
    _save_png_atomic(img_real, p_real)

    # 只要最终画面里真的出现了 >1 种金属工艺，就是「混合示意」，必须打水印并标不可制造；
    # 只用了单一工艺（哪怕走了 zones-file）仍是单工艺预览，不吓唬人。
    _used = set()
    for _side in (report or {}).values():
        for _z in _side.get("zones", []):
            _used.add(_z["finish"])
    mixed_preview = len(_used) > 1
    if mixed_preview:
        # 混合工艺在嘉立创标准打样上不可制造：三张拟真预览都打水印，避免被当成可下单效果图
        for im_obj, fname in ((img_front, p_front), (img_back, p_back), (img_real, p_real)):
            _save_png_atomic(_add_watermark(im_obj, WATERMARK_TEXT), fname)

    p_zones = None
    if zone_maps:
        try:
            for side_name, fname in (("front", "preview_zones.png"), ("back", "preview_zones_back.png")):
                if side_name not in zone_maps:
                    continue
                bs, hl = aux[side_name]
                zimg = _zone_map_image(zone_maps[side_name], bs, hl, mask_hex, S)
                zi = Image.fromarray(np.clip(zimg * 255.0 + 0.5, 0, 255).astype(np.uint8), "RGB")
                if zi.size != (W_out, H_out):
                    zi = zi.resize((W_out, H_out), Image.LANCZOS)
                _save_png_atomic(zi, os.path.join(out_dir, fname))
                if side_name == "front":
                    p_zones = os.path.join(out_dir, fname)
        except Exception as e:  # 示意图失败不该让主渲染失败，但要如实写进回执
            p_zones = None

    receipt = {
        "finish": finish_id, "requested": finish_id, "renderer": RENDERER, "version": VERSION,
        "seed": seed_hex, "maskColor": mask_hex, "ppmm": ppmm, "renderPpmm": rppmm,
        "inputSha256": input_sha, "vendorDesignFinish": d.get("finish"),
        "outputs": {
            "front": _out_meta(p_front),
            "back": _out_meta(p_back),
            "real": _out_meta(p_real),
        },
        "material": {
            "f0": list(REGISTRY[finish_id]["f0"]), "roughness": REGISTRY[finish_id]["roughness"],
            "metalness": REGISTRY[finish_id]["metalness"], "thickness": REGISTRY[finish_id]["thickness"],
        },
        "scheme": scheme,
        "policy": policy,
        "feasibility": (FEASIBILITY_MIXED if mixed_preview else "single_finish_preview"),
        "watermark": (WATERMARK_TEXT if mixed_preview else None),
        "zones": report,
        "legacy": False,
        "elapsedMs": int(round((time.time() - t0) * 1000)),
    }
    if p_zones:
        receipt["outputs"]["zones"] = _out_meta(p_zones)
        receipt["zoneLegend"] = {f: ZONE_LEGEND[f] for f in METAL_IDS}
    if report:
        used = []
        for side_rep in report.values():
            for z in side_rep.get("zones", []):
                if z["finish"] not in used:
                    used.append(z["finish"])
        receipt["finishesUsed"] = [f for f in METAL_IDS if f in used]
        receipt["materials"] = {f: {"f0": list(REGISTRY[f]["f0"]), "roughness": REGISTRY[f]["roughness"],
                                    "metalness": REGISTRY[f]["metalness"], "thickness": REGISTRY[f]["thickness"]}
                                for f in receipt["finishesUsed"]}
    else:
        receipt["finishesUsed"] = [finish_id]
    _write_json_atomic(receipt, os.path.join(out_dir, "finish.json"))
    if report:
        zones_doc = {
            "schema": "finish-zones/1",
            "policy": policy,
            "feasibility": receipt["feasibility"],
            "scheme": scheme,
            "base": finish_id,
            "finishesUsed": receipt.get("finishesUsed", []),
            "policyId": (report.get("front") or {}).get("policy"),
            "policyVersion": (report.get("front") or {}).get("policyVersion"),
            "rules": (report.get("front") or {}).get("rules"),
            "thresholds": (report.get("front") or {}).get("thresholds"),
            "watermark": receipt.get("watermark"),
            "sides": report,
        }
        _write_json_atomic(zones_doc, os.path.join(out_dir, "zones.json"))
        receipt["outputs"]["zonesJson"] = _out_meta(os.path.join(out_dir, "zones.json"))
        _write_json_atomic(receipt, os.path.join(out_dir, "finish.json"))
    if not a.quiet:
        extra = ("  scheme=%s policy=%s used=%s feasibility=%s" % (scheme, policy, ",".join(receipt.get("finishesUsed") or []), receipt["feasibility"])) if report else ""
        print("[finish_render] %s → %s  front %dx%d / back %dx%d / real %dx%d  %.2fs%s"
              % (finish_id, out_dir, W_out, H_out, W_out, H_out, real_w, real_h, time.time() - t0, extra))
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(
        prog="finish_render.py",
        description="pcb-auto 拟真表面处理渲染器：同一种阻焊色，沉金/喷锡/OSP/沉银/沉锡显示效果不同。",
    )
    ap.add_argument("--version", action="version", version="%(prog)s " + VERSION)
    ap.add_argument("--list-finishes", action="store_true", help="打印工艺注册表 JSON 并退出")
    ap.add_argument("--check-env", action="store_true", help="检查 numpy/Pillow 并打印 JSON")
    ap.add_argument("--design", default=None, help="charm design.json 路径")
    ap.add_argument("--out-dir", default=None, help="产物目录（读/写 preview_*.png 与 finish.json）")
    ap.add_argument("--finish", default="enig", help="表面处理工艺：enig|hasl|osp|silver|tin|flat")
    ap.add_argument("--finish-scheme", default="solid", help="solid（默认：整板单一工艺）| auto / mixed（按 finish_zones.py 通用策略自动分区混合，mixed 是 auto 的别名）")
    ap.add_argument("--zones-file", default=None, help="显式分区 JSON：{zones:[{finish, name?, polygons:[[[x,y],...]]}]}；先出现的优先，可与 auto 叠加")
    ap.add_argument("--finish-policy", default="hypothetical", help="hypothetical（默认：允许混合示意，图带水印、回执 feasibility=not_fabricable_jlc_standard）| jlc-standard（整板单一工艺才允许，混配退 2）")
    ap.add_argument("--mask-color", default=None, help="仅渲染用阻焊色覆盖 hex（默认取 design.json mask_hex 或 #2C4E8A）")
    ap.add_argument("--seed", default=None, help="额外确定性盐（可选）")
    ap.add_argument("--ppmm", type=float, default=PPMM, help="输出像素密度 px/mm（默认 14）")
    ap.add_argument("--render-ppmm", type=float, default=RENDER_PPMM, help="超采样渲染密度 px/mm（默认 28）")
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args(argv)

    if a.list_finishes:
        payload = {
            "version": VERSION, "renderer": RENDERER,
            "finishes": [REGISTRY[k] for k in FINISH_ORDER],
            "schemes": ["solid", "auto", "mixed"],
            "policies": list(POLICIES),
            "zonePolicy": (getattr(_zones_mod, "POLICY_ID", None) if _zones_mod is not None else None),
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0
    if a.check_env:
        ok = (np is not None and Image is not None)
        payload = {
            "ok": bool(ok),
            "numpy": getattr(np, "__version__", None) if np is not None else None,
            "pillow": getattr(Image, "__version__", None) if Image is not None else None,
            "scipy": HAVE_SCIPY,
        }
        print(json.dumps(payload, ensure_ascii=False))
        if not ok:
            sys.stderr.write("[finish_render] 缺依赖：numpy / Pillow（用 vendor/anime-pcb-charm/.venv 的 python 运行）\n")
            return 2
        return 0
    if not a.design:
        return _die("必须给 --design <design.json>（或用 --list-finishes / --check-env）", 2)
    if not a.out_dir:
        return _die("必须给 --out-dir <目录>", 2)
    return run_render(a)


if __name__ == "__main__":
    sys.exit(main())
