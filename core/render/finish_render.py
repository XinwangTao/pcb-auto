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
import io
import json
import math
import os
import sys
import tempfile
import time
from pathlib import Path

VERSION = "1.5.0"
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
WATERMARK_TEXT_ASCII = "MIXED-FINISH PREVIEW - NOT FABRICABLE ON JLC STANDARD"
FEASIBILITY_MIXED = "not_fabricable_jlc_standard"
POLICIES = ("hypothetical", "jlc-standard")


_CJK_FONT_PATHS = (
    r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\simhei.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/System/Library/Fonts/PingFang.ttc",
)
_ASCII_FONT_PATHS = (
    r"C:\Windows\Fonts\arial.ttf", r"C:\Windows\Fonts\segoeui.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
)


def _load_font(size, cjk=True, paths=None):
    """加载字体。cjk=True 只接受真中文字体（找不到返回 (None, False)，由调用方切 ASCII 文案）；
    cjk=False 依次用 ASCII 字体文件 → Pillow 内置字体。绝不拿默认位图字体硬画中文冒充成功。"""
    from PIL import ImageFont
    if paths is None:
        paths = _CJK_FONT_PATHS if cjk else _ASCII_FONT_PATHS
    for fp in paths:
        try:
            if os.path.isfile(fp):
                return ImageFont.truetype(fp, int(size)), True
        except Exception:
            continue
    if cjk:
        return None, False
    try:
        return ImageFont.load_default(size=int(size)), True
    except Exception:
        try:
            return ImageFont.load_default(), True
        except Exception:
            return None, False


# 测试注入点：缺字体/强制失败场景下由测试替换（默认 None = 走系统字体）
_FONT_OVERRIDE = None  # type: ignore


def _wrap_lines(dr, text, font, max_w):
    """把一行文字折成不超过 max_w 的多行：优先按空格折，不行就逐字符折（中文没有空格）。"""
    def w(t):
        b = dr.textbbox((0, 0), t, font=font)
        return b[2] - b[0]
    if w(text) <= max_w:
        return [text]
    words = text.split(" ")
    if len(words) > 1:
        lines, cur = [], ""
        for word in words:
            trial = (cur + " " + word).strip()
            if not cur or w(trial) <= max_w:
                cur = trial
            else:
                lines.append(cur)
                cur = word
        if cur:
            lines.append(cur)
        if all(w(x) <= max_w for x in lines):
            return lines
    lines, cur = [], ""
    for ch in text:
        if not cur or w(cur + ch) <= max_w:
            cur = cur + ch
        else:
            lines.append(cur)
            cur = ch
    if cur:
        lines.append(cur)
    return lines


def _add_watermark(img, cjk_text=WATERMARK_TEXT, ascii_text=WATERMARK_TEXT_ASCII):
    """在图像底部叠加一条半透明说明条（只用于混合示意预览）。

    成功返回 ``(img, annotation_meta)``；**任何失败都抛异常**（绝不返回原图冒充已标注）。
    中文字体不可用时自动改用 ASCII 文案，并在 meta 里如实记 language="en" 与实际文本。
    小图（如 preview_real.png）先缩字号，仍放不下就自动折成多行，不会因放不下而失败或静默跳过。
    """
    from PIL import ImageDraw
    im = img.convert("RGBA")
    W, H = im.size
    if _FONT_OVERRIDE is not None:
        ok_load, _paths = _FONT_OVERRIDE
        if not ok_load:
            raise RuntimeError("水印字体不可用（测试注入）")
    cjk = True
    fs = max(9, int(round(W * 0.021)))
    font, ok = _load_font(fs, True)
    text = cjk_text
    if not ok or font is None:
        cjk = False
        text = ascii_text
        fs = max(9, int(round(W * 0.017)))
        font, ok = _load_font(fs, False)
        if not ok or font is None:
            raise RuntimeError("找不到任何可用字体（中文或 ASCII）来绘制必需的水印")
    layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
    dr = ImageDraw.Draw(layer)
    edge_x = max(1, W // 100)
    edge_y = max(1, H // 100)
    avail_h = H - 2 * edge_y

    def layout(fs_cur, fnt):
        """返回该字号下的完整布局（pad/gap/宽高都由这一处算，判定与绘制用同一份结果）。"""
        pad_ = max(2, fs_cur // 2)
        gap_ = max(1, fs_cur // 8)
        max_w_ = max(8, W - 2 * edge_x - 2 * pad_)
        lines_ = _wrap_lines(dr, text, fnt, max_w_)
        boxes_ = [dr.textbbox((0, 0), ln, font=fnt) for ln in lines_]
        widths_ = [b[2] - b[0] for b in boxes_]
        heights_ = [b[3] - b[1] for b in boxes_]
        block_w_ = max(widths_)
        block_h_ = sum(heights_) + gap_ * max(0, len(lines_) - 1)
        fits_ = (block_w_ <= max_w_) and (block_h_ + 2 * pad_ <= avail_h)
        return {"fs": fs_cur, "pad": pad_, "gap": gap_, "lines": lines_, "boxes": boxes_,
                "widths": widths_, "heights": heights_, "blockW": block_w_, "blockH": block_h_, "fits": fits_}

    lay = layout(fs, font)
    while not lay["fits"] and fs > 6:
        fs -= 1
        font, ok = _load_font(fs, cjk)
        if not ok or font is None:
            raise RuntimeError("水印字体在缩小到 %d px 时不可用" % fs)
        lay = layout(fs, font)
    if not lay["fits"]:
        raise RuntimeError("水印文字放不进画幅 %dx%d（%d 行，块 %dx%d，字号 %d）"
                           % (W, H, len(lay["lines"]), lay["blockW"] + 2 * lay["pad"], lay["blockH"] + 2 * lay["pad"], fs))
    pad = lay["pad"]
    gap = lay["gap"]
    lines, boxes, widths, heights = lay["lines"], lay["boxes"], lay["widths"], lay["heights"]
    block_w, block_h = lay["blockW"], lay["blockH"]
    x1 = W - edge_x
    x0 = max(0, x1 - block_w - 2 * pad)
    y1 = H - edge_y
    y0 = max(0, y1 - block_h - 2 * pad)
    dr.rectangle([x0, y0, x1, y1], fill=(20, 24, 34, 178))
    cy = y0 + pad
    for ln, b, wd, ht in zip(lines, boxes, widths, heights):
        dr.text((x0 + pad, cy - b[1]), ln, font=font, fill=(255, 255, 255, 242))
        cy += ht + gap
    out = Image.alpha_composite(im, layer).convert("RGB")
    meta = {"required": True, "applied": True, "text": text, "language": ("zh-CN" if cjk else "en"),
            "placement": "bottom-overlay", "lines": len(lines), "bbox": [int(x0), int(y0), int(x1), int(y1)],
            "fontPx": int(fs)}
    return out, meta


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


COORD_SYSTEMS = ("design", "board-local")


def _check_ring(ring, where):
    if not isinstance(ring, list) or len(ring) < 3:
        raise ValueError("%s 至少要有 3 个顶点" % where)
    for pt in ring:
        if not (isinstance(pt, (list, tuple)) and len(pt) == 2
                and all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(float(v)) for v in pt)):
            raise ValueError("%s 的顶点必须是有限的 [x, y]" % where)


def _load_zones_file(path):
    """读显式分区 JSON：{"zones":[{"finish":"hasl","name":"...","coordinateSystem":"design|board-local","polygons":[...]}]}。

    polygons 的每个元素是 [[x,y],...] 或 {"ext":[[x,y],...],"holes":[[[x,y],...]]}；
    默认 ``coordinateSystem: "design"`` = design.json 原始坐标（mm，x 右 y 上，不平移到板框左下角）。
    """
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
        cs = str(z.get("coordinateSystem") or "design")
        if cs not in COORD_SYSTEMS:
            raise ValueError("zones[%d].coordinateSystem 必须是 %s 之一：%r" % (i, "/".join(COORD_SYSTEMS), cs))
        polys = z.get("polygons")
        if not isinstance(polys, list) or not polys:
            raise ValueError("zones[%d].polygons 必须是非空多边形数组" % i)
        for p in polys:
            if isinstance(p, dict):
                _check_ring(p.get("ext"), "zones[%d] 的 polygon.ext" % i)
                for h in (p.get("holes") or []):
                    _check_ring(h, "zones[%d] 的 polygon.holes[]" % i)
            else:
                _check_ring(p, "zones[%d] 的多边形" % i)
        out.append({"finish": fid, "name": str(z.get("name") or ""), "coordinateSystem": cs, "polygons": polys})
    return out


def _shift_polys(polys, dx, dy):
    """把 board-local 坐标的顶点平移到 design 坐标（board-local 原点 = 板框左下角）。"""
    out = []
    for p in polys:
        if isinstance(p, dict):
            q = dict(p)
            q["ext"] = [[float(x) + dx, float(y) + dy] for x, y in p["ext"]]
            if p.get("holes"):
                q["holes"] = [[[float(x) + dx, float(y) + dy] for x, y in h] for h in p["holes"]]
            out.append(q)
        else:
            out.append([[float(x) + dx, float(y) + dy] for x, y in p])
    return out


def _cc_count(m):
    """最终标签图的连通块数（需要 scipy；缺 scipy 且无 auto 时返回 None）。"""
    ndi = getattr(_zones_mod, "_ndi", None) if _zones_mod is not None else None
    if ndi is None:
        return None
    _cc, n = ndi.label(m, structure=np.ones((3, 3), dtype=int))
    return int(n)


def _effective_report(labels, role_map, S, auto_rep, zones, visible_mask=None):
    """按**最终 labels** 生成单面报告（工艺面积、组件数、角色交集、可见面积）。

    * ``auto_rep``：自动策略的原始报告（可能为 None = 纯显式分区）；有显式覆盖时原样存进 ``automatic``，
      不再把它冒充最终统计。
    * ``role_map``：自动策略的逐像素角色图（可 None）；显式覆盖后按 (最终工艺 × 角色) 交集重算。
    * ``visible_mask``：最终画面里真正可见的金属像素（gold>0.5 且未被丝印/钻孔遮住）。
    """
    total = int((labels >= 0).sum())
    vis = visible_mask if visible_mask is not None else (labels >= 0)
    roles_mod = _zones_mod if (_zones_mod is not None and hasattr(_zones_mod, "ROLE_ORDER")) else None
    rows = []
    used = []
    vis_used = []
    for i, fid in enumerate(METAL_IDS):
        m = labels == i
        cnt = int(m.sum())
        if cnt == 0:
            continue
        vcnt = int((m & vis).sum())
        used.append(fid)
        if vcnt > 0:
            vis_used.append(fid)
        row = {"finish": fid, "areaMm2": round(cnt / (S * S), 3), "share": round(cnt / max(1, total), 4),
               "visibleAreaMm2": round(vcnt / (S * S), 3),
               "components": _cc_count(m)}
        roles_here = []
        if role_map is not None and roles_mod is not None:
            for ridx, role in enumerate(roles_mod.ROLE_ORDER):
                rcnt = int((m & (role_map == ridx)).sum())
                if rcnt > 0:
                    roles_here.append({"role": role, "roleZh": roles_mod.ROLE_LABELS[role], "areaMm2": round(rcnt / (S * S), 3)})
        row["roles"] = roles_here
        rows.append(row)

    if auto_rep is not None:
        rep = {k: auto_rep[k] for k in ("policy", "policyVersion", "rules", "thresholds", "tieBreakOrder",
                                        "roleSemantics", "goldComponents") if k in auto_rep}
        rep["totalAreaMm2"] = round(total / (S * S), 3)
        rep["zones"] = rows
        rep["overridden"] = bool(zones)
        # componentStats 是自动阶段的逐块诊断：未被显式覆盖时留在顶层；有覆盖时只放进 automatic（不再代表最终归属）
        if not zones and "componentStats" in auto_rep:
            rep["componentStats"] = auto_rep["componentStats"]
        # 主轮廓的最终归属：按角色图里的 main 像素统计（显式覆盖可能把它切给多种工艺）
        mc = auto_rep.get("mainComponent")
        if mc and zones and role_map is not None and roles_mod is not None and hasattr(roles_mod, "_ROLE_INDEX"):
            mm = role_map == roles_mod._ROLE_INDEX["main"]
            split = {}
            for i, fid in enumerate(METAL_IDS):
                c = int((mm & (labels == i)).sum())
                if c > 0:
                    split[fid] = round(c / (S * S), 3)
            mc2 = dict(mc)
            if len(split) == 1:
                fid = next(iter(split))
                mc2["finish"] = fid
                mc2["areaMm2"] = split[fid]
                mc2.pop("split", None)
            else:
                mc2["finish"] = None
                mc2["split"] = split
            rep["mainComponent"] = mc2
        else:
            rep["mainComponent"] = mc
        if zones:
            rep["explicitZones"] = [{"finish": z["finish"], "name": z["name"],
                                     "coordinateSystem": z.get("coordinateSystem", "design")} for z in zones]
            rep["automatic"] = {"zones": auto_rep.get("zones", []), "mainComponent": auto_rep.get("mainComponent"),
                                "totalAreaMm2": auto_rep.get("totalAreaMm2"),
                                "componentStats": auto_rep.get("componentStats", [])}
    else:
        rep = {"policy": "explicit", "policyVersion": VERSION, "totalAreaMm2": round(total / (S * S), 3),
               "zones": rows, "overridden": True,
               "explicitZones": [{"finish": z["finish"], "name": z["name"],
                                  "coordinateSystem": z.get("coordinateSystem", "design")} for z in zones or []],
               "roleSemantics": "纯显式分区：没有自动角色；roles 为空数组"}
    rep["finishesUsed"] = used
    rep["visibleFinishesUsed"] = vis_used
    return rep


# ─────────────────────────────────────────────────────────────────────────────
# 单面渲染
# ─────────────────────────────────────────────────────────────────────────────
def render_side(d, side, W, H, S, tp, finish_id, mask_hex, rng, scheme="solid", zones=None, report=None,
                zone_maps=None, aux=None, solid_stats=None):
    """渲染一面，返回 (H, W, 3) float32 sRGB 0..1。

    scheme="solid" 且 zones 为空时与 v1.0 同一算法（整面单一工艺，VERSION 进种子）；
    scheme="auto" 用 finish_zones.py 推导每块工艺；zones 显式分区覆盖在最上面（先出现的优先）。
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
        metal_mask = gold > 0.5
        auto_rep = None
        role_map = None
        if scheme == "auto":
            if _zones_mod is None:
                raise ValueError("--finish-scheme auto 需要 core/render/finish_zones.py 与 scipy")
            # 邻接统计用「可见图层」（与渲染的图层优先级一致）：silk 盖 copper，copper 盖 pale
            silk_vis = silk
            copper_vis = copper * (1.0 - silk)
            pale_vis = board_solid * (1.0 - copper) * (1.0 - silk)
            try:
                labels, auto_rep, role_map = _zones_mod.assign(
                    gold, silk_vis, copper_vis, pale_vis, S, base=finish_id,
                    tab=eff.get("tab"), tp=tp, return_roles=True)
            except ValueError as e:
                raise ValueError("混合工艺分区失败：%s" % e)
        else:
            labels = np.full((H, W), -1, dtype=np.int8)
            labels[metal_mask] = METAL_IDS.index(finish_id)
        if zones:
            # 显式分区：先出现的优先（claimed 只记录显式认领的金属像素；第一个显式分区仍覆盖 auto）
            try:
                _bx = _board_bounds(d)
            except Exception:
                _bx = (0.0, 0.0, 0.0, 0.0)
            claimed = np.zeros((H, W), bool)
            for z in zones:
                polys = z["polygons"]
                if z.get("coordinateSystem") == "board-local":
                    # board-local 原点 = 板框左下角 (minx, miny)；换到 design 坐标要加回去
                    polys = _shift_polys(polys, _bx[0], _bx[2])
                zm = _rasterize(polys, W, H, tp) > 0.5
                cand = zm & metal_mask
                apply = cand & (~claimed)
                labels[apply] = METAL_IDS.index(z["finish"])
                claimed |= cand
        if report is not None:
            # 最终画面里真正可见的金属：开窗金属、未被白油/钻孔盖住（w_gold > 0 的位置）
            visible_metal = (gold > 0.5) & (silk < 0.5) & (hole < 0.5)
            report[side] = _effective_report(labels, role_map, S, auto_rep, zones, visible_metal)
        if zone_maps is not None:
            zone_maps[side] = labels.copy()
        if aux is not None:
            aux[side] = (board_solid.copy(), hole.copy())

    if solid_stats is not None and labels is None:
        # solid：没有分区报告，但集合判定仍必须来自真实像素计数（零金属/全被丝印遮住/极小可见面积）
        solid_stats[side] = {"assignedPx": int((gold > 0.5).sum()),
                             "visiblePx": int(((gold > 0.5) & (silk < 0.5) & (hole < 0.5)).sum())}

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
    h_base = (w_pale * H_pale + w_copper * H_copper).astype(np.float32)

    # 阻焊微结构：橘皮 + 大尺度起伏
    peel = noise(0.09 * S)
    wave = noise(0.90 * S)
    h_base = h_base + mask_cov * (peel * 0.00050 + wave * 0.0018)

    # 白油：略高于阻焊，哑光白墨，带轻微颗粒
    silk_grain = noise(0.035 * S)
    h_silk = 0.020 + 0.035 * copper_frac + 0.022
    h_base = (h_base + w_silk * (h_silk + silk_grain * 0.0008)).astype(np.float32)

    def _fields(h_full):
        """高度场 → 平滑 → 法线 → 腔体 AO。"""
        hh = _gauss(h_full, 0.6).astype(np.float32)
        gx = np.gradient(hh, axis=1).astype(np.float32) * S
        gy = np.gradient(hh, axis=0).astype(np.float32) * S
        inv = (1.0 / np.sqrt(gx * gx + gy * gy + 1.0)).astype(np.float32)
        _nx = (-gx * inv).astype(np.float32)
        _ny = (-gy * inv).astype(np.float32)
        _nz = inv
        # 轻微腔体 AO：低于周围的高度变暗
        h_s = _gauss(hh, 2.2 * S / 14.0)
        cav = np.clip((h_s - hh) * S * 1.6, 0.0, 1.0)
        _ao = (1.0 - 0.32 * cav).astype(np.float32)
        return _nx, _ny, _nz, _ao

    # 金属高度。solid：整块 gold 一个工艺（与 v1.0 算法/噪声顺序一致）。
    # 混合：统一金属边界 d_gold（不把材质标签当金属边缘），逐工艺生成「连续候选表面」；
    #       法线/AO 各自从自己的候选表面求导，不对拼接后的材质高度阶跃求导 → 内部材质边界无假沟槽。
    cand_height = {}
    if float(gold.max()) > 0.0:
        if labels is None:
            d_mm = _dist_mm(gold > 0.5, S)
            h_gold = _metal_height(finish_id, d_mm, S, noise)
            h = h_base + w_gold * h_gold
        else:
            metal_geom = gold > 0.5
            d_gold = _dist_mm(metal_geom, S)
            h_gold_ref = np.zeros((H, W), np.float32)
            for i, fid in enumerate(METAL_IDS):
                m = labels == i
                if not bool(m.any()):
                    continue
                hg = _metal_height(fid, d_gold, S, noise)
                cand_height[i] = hg
                h_gold_ref += m.astype(np.float32) * hg
            h = h_base + w_gold * h_gold_ref
    else:
        h = h_base

    nx, ny, nz, ao = _fields(h)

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
        # 混合：每个工艺用自己候选表面的法线/AO，只对它实际分到的像素做 GGX/环境反射着色
        gold_col = np.zeros((H, W, 3), np.float32)
        for i, fid in enumerate(METAL_IDS):
            if i not in cand_height:
                continue
            m = labels == i
            if not bool(m.any()):
                continue
            if len(cand_height) == 1:
                # 只有一种候选工艺：上面已经对同一高度场算过 fields，直接复用（不再重复高斯/梯度）
                nxc, nyc, nzc, aoc = nx, ny, nz, ao
            else:
                hc = h_base + w_gold * cand_height[i]
                nxc, nyc, nzc, aoc = _fields(hc)
            shaded = _shade_metal(nxc[m][:, None], nyc[m][:, None], nzc[m][:, None],
                                  REGISTRY[fid], aoc[m][:, None])
            gold_col[m] = shaded[:, 0, :]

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
DERIVED_FILES = ("preview_zones.png", "preview_zones_back.png", "zones.json")
META_FIELDS = ("required", "applied", "text", "language", "placement", "lines", "bbox", "fontPx")


def _meta_doc(name, data, img=None):
    """产物元数据：从内存里的字节算哈希，不依赖「文件已经写成功」。"""
    meta = {"file": name, "sha256": hashlib.sha256(data).hexdigest()}
    if img is not None:
        meta["width"] = int(img.size[0])
        meta["height"] = int(img.size[1])
    else:
        meta["bytes"] = len(data)
    return meta


def _png_data(img):
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _json_bytes(obj):
    return (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


class _PublishError(Exception):
    """发布阶段失败，区分四种状态：
    state="snapshot_failed"  —— 读旧文件快照就失败了；未做任何替换，目标原有文件未被本函数改动。
    state="tmp_failed"       —— 写临时文件失败；未做任何替换，已尝试清理临时文件。
    state="rolled_back"      —— 替换中失败，已把已替换的目标按旧字节恢复（旧时不存在则删除），临时文件已清理。
    state="rollback_failed"  —— 替换中失败且回滚也有失败项：目录可能新旧混杂，不能当成有效一组。
    ``rolled_back`` 是旧属性（= state in ("snapshot_failed","tmp_failed","rolled_back")，即「没有留下本次新提交」）。
    """

    def __init__(self, msg, state):
        super().__init__(msg)
        self.state = state
        self.rolled_back = state in ("snapshot_failed", "tmp_failed", "rolled_back")


def _publish_group(out_dir, items, commit_obj, commit_name):
    """整组发布：产物与回执先全部写到同目录临时文件，再逐个 os.replace，回执最后提交。

    替换失败时**回滚旧字节**：发布前把每个目标文件的旧字节读进内存（不存在记 None）；替换中途失败就把已替换的
    文件按旧字节恢复（旧时不存在的删除），并清理所有残留临时文件。只恢复**字节**，不恢复权限/mtime/硬链接身份。
    ``os.replace`` 阶段被强杀/断电不会进入 except —— 文档 §11.7 写明该边界。
    """
    targets = [(os.path.join(out_dir, name), data) for name, data in items]
    cpath = os.path.join(out_dir, commit_name)
    targets.append((cpath, None))

    originals = {}
    for path, _d in targets:
        try:
            with open(path, "rb") as f:
                originals[path] = f.read()
        except FileNotFoundError:
            originals[path] = None
        except OSError as e:
            raise _PublishError("读不到旧文件 %s 的快照：%s。未做任何替换，目标原有文件未被本次改动。" % (os.path.basename(path), e),
                                "snapshot_failed")

    tmp_paths = []  # (tmp, target)
    def cleanup_tmps():
        for tmp, _p in tmp_paths:
            try:
                os.unlink(tmp)
            except OSError:
                pass

    try:
        for path, data in targets[:-1]:
            fd, tmp = tempfile.mkstemp(prefix=".finish_tmp_", suffix=os.path.splitext(path)[1], dir=out_dir)
            tmp_paths.append((tmp, path))  # 创建后立刻登记
            with os.fdopen(fd, "wb") as f:
                f.write(data)
        fd, ctmp = tempfile.mkstemp(prefix=".finish_tmp_", suffix=".json", dir=out_dir)
        tmp_paths.append((ctmp, cpath))
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            json.dump(commit_obj, f, ensure_ascii=False, indent=2)
            f.write("\n")
    except Exception as e:
        cleanup_tmps()
        raise _PublishError("写临时文件失败（%s: %s）。未做任何替换，已清理临时文件。" % (type(e).__name__, e), "tmp_failed")

    replaced = []
    try:
        for tmp, path in tmp_paths:
            os.replace(tmp, path)
            replaced.append(path)
    except Exception as e:
        failed_target = os.path.basename(path)  # 先存下来：回滚循环会改写 path
        failed_detail = "%s: %s" % (type(e).__name__, e)
        rollback_fail = []
        for rb_target in reversed(replaced):  # 不再复用 path
            try:
                old = originals.get(rb_target)
                if old is None:
                    if os.path.exists(rb_target):
                        os.unlink(rb_target)
                else:
                    fd2, rtmp = tempfile.mkstemp(prefix=".finish_rb_", suffix=os.path.splitext(rb_target)[1], dir=out_dir)
                    try:
                        with os.fdopen(fd2, "wb") as f:
                            f.write(old)
                        os.replace(rtmp, rb_target)
                    except Exception:
                        try:
                            os.unlink(rtmp)
                        except OSError:
                            pass
                        raise
            except Exception as e2:
                rollback_fail.append("%s（%s: %s）" % (os.path.basename(rb_target), type(e2).__name__, e2))
        cleanup_tmps()
        if rollback_fail:
            raise _PublishError("替换 %s 失败（%s），且回滚失败：%s —— 目录可能新旧混杂，请不要把本次目录结果当成有效的一组。"
                                % (failed_target, failed_detail, "；".join(rollback_fail)), "rollback_failed")
        raise _PublishError("替换 %s 失败（%s）；已按旧字节回滚（共恢复 %d 个已替换目标）并清理临时文件。"
                            % (failed_target, failed_detail, len(replaced)), "rolled_back")


RENDER_TARGETS = ("preview_front.png", "preview_back.png", "preview_real.png",
                  "preview_zones.png", "preview_zones_back.png", "zones.json", "finish.json")


def _same_file(a, b):
    """两个路径是否指向同一文件身份（规范化路径相同，或都已存在且 samefile——覆盖硬链接/大小写别名）。"""
    if os.path.normcase(os.path.abspath(a)) == os.path.normcase(os.path.abspath(b)):
        return True
    try:
        return os.path.exists(a) and os.path.exists(b) and os.path.samefile(a, b)
    except OSError:
        return False


def _collision_guard(out_dir, design_path, zpath):
    """输入文件不得与本轮任何写入/清理目标重名（design 位于 out-dir 但名字不同是安全的）。"""
    targets = [os.path.join(out_dir, n) for n in RENDER_TARGETS]
    for label, src in (("--design", design_path), ("--zones-file", zpath)):
        if not src:
            continue
        for t in targets:
            if _same_file(src, t):
                return _die("%s 与本次渲染的输出/清理目标重名（%s）：请把输入文件放在不会与产物同名的位置，避免被覆盖或删除。"
                            % (label, os.path.basename(t)), 2)
    return None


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
    zpath = getattr(a, "zones_file", None)
    if policy == "jlc-standard" and (scheme != "solid" or zpath):
        return _die("本项目标准打样表面处理约束（jlc-standard）要求整板只分配一种表面处理：官方帮助写明金手指只在选 ENIG 时镀金、"
                    "选 HASL 则为锡；官方客服答复不支持局部喷锡保护后再对金手指镀金。--finish-policy jlc-standard 不能配 "
                    "mixed/auto/--zones-file。——该约束只检查本项目的单一表面处理策略；工厂是否开放你选的工艺 / 层数档位，"
                    "请以下单页为准，本工具不核验。", 2)
    zones = None
    zones_sha = ""
    if zpath:
        if not os.path.isfile(zpath):
            return _die("zones 文件不存在：%s" % zpath, 2)
        try:
            zones = _load_zones_file(zpath)
        except Exception as e:
            return _die("zones 文件不合法：%s" % e, 2)
        zones_sha = hashlib.sha256(json.dumps(zones, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
    if finish_id == "flat" and (scheme != "solid" or zpath):
        return _die("--finish flat 只支持 --finish-scheme solid 且不能带 --zones-file（旧平涂不重绘，不能分区）", 2)
    if os.path.isdir(design_path):
        return _die("--design 指向的是目录：%s" % design_path, 2)
    guard = _collision_guard(out_dir, design_path, os.path.abspath(zpath) if zpath else None)
    if guard:
        return guard

    os.makedirs(out_dir, exist_ok=True)
    t0 = time.time()
    salt = getattr(a, "seed", None)
    if scheme != "solid" or zones:
        salt = "%s|%s|%s" % (salt or "", scheme, zones_sha)
    seed_hex = _seed_hex(design_bytes, finish_id, mask_hex, salt)
    input_sha = hashlib.sha256(design_bytes).hexdigest()

    # ── flat：旧平涂，原样保留上游三张预览（并校验来源清单）──────────────────
    if finish_id == "flat":
        names = ("preview_front.png", "preview_back.png", "preview_real.png")
        missing = [n for n in names if not (os.path.isfile(os.path.join(out_dir, n)) and os.path.getsize(os.path.join(out_dir, n)) > 0)]
        if missing:
            return _die("--finish flat 需要 out-dir 里已有上游平涂预览，缺：%s" % "、".join(missing), 2)
        prov_path = os.path.join(out_dir, "upstream_previews.json")
        legacy_source = "unverified"
        legacy_warning = None
        legacy_design_sha = None
        if os.path.isfile(prov_path):
            try:
                prov = json.loads(Path(prov_path).read_text(encoding="utf-8-sig"))
                exp = prov.get("previews") or {}
                problems = []
                if str(prov.get("designSha256") or "").lower() != input_sha:
                    problems.append("design.json 的 sha256 与来源清单不一致")
                for key, n in zip(("front", "back", "real"), names):
                    ent = exp.get(key) or {}
                    actual = _sha256_file(os.path.join(out_dir, n))
                    if str(ent.get("sha256") or "").lower() != actual:
                        problems.append("%s 的 sha256 与来源清单不一致" % n)
                if problems:
                    return _die("--finish flat 的上游平涂来源清单（upstream_previews.json）校验失败：%s。这三张图可能已被拟真渲染改写过；"
                                "要回退旧平涂请重跑 charm（design 阶段会重新生成上游图），不要对旧目录直接 flat。" % "；".join(problems), 2)
                legacy_source = "upstream-design-stage"
                legacy_design_sha = str(prov.get("designSha256") or "").lower()
            except Exception as e:
                return _die("--finish flat 读不懂来源清单 %s：%s" % (prov_path, e), 2)
        else:
            legacy_warning = ("没有 upstream_previews.json 来源清单：不能证明这 3 张图是上游平涂（可能是上一次拟真渲染的结果）；"
                              "字节原样保留，未改写。")
        receipt = {
            "finish": "flat", "requested": "flat", "renderer": RENDERER, "version": VERSION,
            "seed": seed_hex, "maskColor": mask_hex, "ppmm": ppmm, "renderPpmm": rppmm,
            "inputSha256": input_sha, "vendorDesignFinish": d.get("finish"),
            "outputs": {
                "front": _out_meta(os.path.join(out_dir, "preview_front.png")),
                "back": _out_meta(os.path.join(out_dir, "preview_back.png")),
                "real": _out_meta(os.path.join(out_dir, "preview_real.png")),
            },
            "scheme": "solid", "policy": policy, "feasibility": "legacy_flat_preserved",
            "previewRepresentation": "legacy-preview",
            "finishPolicyConformance": "pass", "manufacturerCapability": "unverified",
            "zones": {}, "legacy": True, "legacySource": legacy_source,
            "legacyDesignSha256": legacy_design_sha, "legacyWarning": legacy_warning,
            "baseFinish": "flat", "effectiveFinish": "flat", "finishesUsed": ["flat"],
            "visibleFinishesUsed": ["flat"], "appearance": "flat", "watermark": None,
            "annotation": {"required": False, "applied": False},
            "runId": (str(getattr(a, "run_id", "") or "") or None),
            "elapsedMs": int(round((time.time() - t0) * 1000)),
        }
        _write_json_atomic(receipt, os.path.join(out_dir, "finish.json"))
        # 切回 flat 成功后，上一轮的分区派生物不再属于本次结果
        for n in DERIVED_FILES:
            try:
                os.unlink(os.path.join(out_dir, n))
            except OSError:
                pass
        if not a.quiet:
            print("[finish_render] flat: 原样保留已有预览 → %s  legacySource=%s" % (out_dir, legacy_source))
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
    solid_stats = {}
    try:
        front = render_side(d, "front", W, H, S, tp, finish_id, mask_hex, rng,
                            scheme=scheme, zones=zones, report=report, zone_maps=zone_maps, aux=aux,
                            solid_stats=solid_stats)
        back = render_side(d, "back", W, H, S, tp, finish_id, mask_hex, rng,
                           scheme=scheme, zones=zones, report=report, zone_maps=zone_maps, aux=aux,
                           solid_stats=solid_stats)
    except Exception as e:
        return _die(str(e) if isinstance(e, ValueError) else "渲染失败：%s: %s" % (type(e).__name__, e), 2)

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

    # ── 分配结果 / 可见结果 / 混合判定（收到回执前全部算好）──────────────────
    used_alloc = []
    used_vis = []
    for side_rep in report.values():
        for f in side_rep.get("finishesUsed", []):
            if f not in used_alloc:
                used_alloc.append(f)
        for f in side_rep.get("visibleFinishesUsed", []):
            if f not in used_vis:
                used_vis.append(f)
    used_alloc = [f for f in METAL_IDS if f in used_alloc]
    used_vis = [f for f in METAL_IDS if f in used_vis]
    if not report:
        # solid 无分区：集合完全由原始像素计数决定（不虚构「必然有一种可见」）
        assigned_px = sum(v.get("assignedPx", 0) for v in solid_stats.values())
        visible_px = sum(v.get("visiblePx", 0) for v in solid_stats.values())
        used_alloc = [finish_id] if assigned_px > 0 else []
        used_vis = [finish_id] if visible_px > 0 else []
    # 混合判定用「分配集合」（保守）：哪怕第二种工艺恰好被丝印/钻孔遮住，也不把混配说成单一
    mixed_preview = len(used_alloc) > 1
    appearance = "single" if len(used_vis) == 1 else ("mixed" if len(used_vis) > 1 else "none")

    annotation = {"required": bool(mixed_preview), "applied": False}
    if mixed_preview:
        try:
            wf, mf = _add_watermark(img_front, WATERMARK_TEXT, WATERMARK_TEXT_ASCII)
            wb, mb = _add_watermark(img_back, WATERMARK_TEXT, WATERMARK_TEXT_ASCII)
            wr, mr = _add_watermark(img_real, WATERMARK_TEXT, WATERMARK_TEXT_ASCII)
        except Exception as e:
            return _die("混合预览的必需水印没有画上去（不会写出无水印图、也不会提交回执）：%s" % e, 2)
        img_front, img_back, img_real = wf, wb, wr
        fm = {k: mf.get(k) for k in META_FIELDS}
        annotation = {"required": True, "applied": True, "text": mf["text"], "language": mf["language"],
                      "placement": mf["placement"],
                      "perFile": {"preview_front.png": fm,
                                  "preview_back.png": {k: mb.get(k) for k in META_FIELDS},
                                  "preview_real.png": {k: mr.get(k) for k in META_FIELDS}}}

    # ── 所有产物先在内存里备齐；再整组写临时文件、最后提交回执 ──────────────
    items = []
    outputs = {}
    for name, img in (("preview_front.png", img_front), ("preview_back.png", img_back), ("preview_real.png", img_real)):
        data = _png_data(img)
        items.append((name, data))
        outputs[{"preview_front.png": "front", "preview_back.png": "back", "preview_real.png": "real"}[name]] = _meta_doc(name, data, img)

    zone_legend = None
    if report:
        try:
            for side_name, fname in (("front", "preview_zones.png"), ("back", "preview_zones_back.png")):
                if side_name not in zone_maps:
                    continue
                bs, hl = aux[side_name]
                zimg = _zone_map_image(zone_maps[side_name], bs, hl, mask_hex, S)
                zi = Image.fromarray(np.clip(zimg * 255.0 + 0.5, 0, 255).astype(np.uint8), "RGB")
                if zi.size != (W_out, H_out):
                    zi = zi.resize((W_out, H_out), Image.LANCZOS)
                data = _png_data(zi)
                items.append((fname, data))
                if side_name == "front":
                    outputs["zones"] = _meta_doc(fname, data, zi)
                else:
                    outputs["zonesBack"] = _meta_doc(fname, data, zi)
        except Exception as e:
            return _die("混合分区示意图生成失败（不提交半份结果）：%s: %s" % (type(e).__name__, e), 2)
        zone_legend = {f: ZONE_LEGEND[f] for f in METAL_IDS}

    height_model = "continuous-candidate-per-finish" if report else "solid-single-height"
    # materials 始终包含 base（回执的 material 字段要指向它），即便 auto 最终一块都没分给 base
    _mat_ids = list(used_alloc) + ([finish_id] if finish_id not in used_alloc else [])
    materials = {f: {"f0": list(REGISTRY[f]["f0"]), "roughness": REGISTRY[f]["roughness"],
                     "metalness": REGISTRY[f]["metalness"], "thickness": REGISTRY[f]["thickness"]}
                 for f in _mat_ids}
    receipt = {
        "finish": finish_id, "requested": finish_id, "renderer": RENDERER, "version": VERSION,
        "seed": seed_hex, "maskColor": mask_hex, "ppmm": ppmm, "renderPpmm": rppmm,
        "inputSha256": input_sha, "vendorDesignFinish": d.get("finish"),
        "outputs": outputs,
        "material": materials[finish_id],
        "materials": materials,
        "baseFinish": finish_id,
        "effectiveFinish": (used_alloc[0] if len(used_alloc) == 1 else None),
        "finishesUsed": used_alloc,
        "visibleFinishesUsed": used_vis,
        "scheme": scheme, "policy": policy,
        "appearance": appearance,
        "feasibility": (FEASIBILITY_MIXED if mixed_preview else "single_finish_preview"),
        "previewRepresentation": ("mixed-preview" if mixed_preview else "single-finish-preview"),
        "finishPolicyConformance": "pass",
        "manufacturerCapability": "unverified",
        "heightModel": height_model,
        "watermark": (annotation["text"] if mixed_preview else None),
        "annotation": annotation,
        "zones": report,
        # runId 由调用方（charm）给的本轮随机 token，仅用于「这份回执是不是本轮写的」；不进种子、不影响画面
        "runId": (str(getattr(a, "run_id", "") or "") or None),
        "legacy": False,
    }
    if zone_legend is not None:
        receipt["zoneLegend"] = zone_legend
    if report:
        zones_doc = {
            "schema": "finish-zones/2",
            "policy": policy,
            "feasibility": receipt["feasibility"],
            "scheme": scheme,
            "base": finish_id,
            "baseFinish": finish_id,
            "effectiveFinish": receipt["effectiveFinish"],
            "finishesUsed": used_alloc,
            "visibleFinishesUsed": used_vis,
            "appearance": appearance,
            "policyId": (report.get("front") or {}).get("policy"),
            "policyVersion": (report.get("front") or {}).get("policyVersion"),
            "rules": (report.get("front") or {}).get("rules"),
            "thresholds": (report.get("front") or {}).get("thresholds"),
            "tieBreakOrder": (report.get("front") or {}).get("tieBreakOrder"),
            "roleSemantics": (report.get("front") or {}).get("roleSemantics"),
            "annotation": annotation,
            "watermark": receipt["watermark"],
            "sides": report,
        }
        zdata = _json_bytes(zones_doc)
        items.append(("zones.json", zdata))
        outputs["zonesJson"] = _meta_doc("zones.json", zdata)
    receipt["elapsedMs"] = int(round((time.time() - t0) * 1000))

    try:
        _publish_group(out_dir, items, receipt, "finish.json")
    except _PublishError as e:
        # e 的消息本身已写明状态（未替换 / 已按旧字节回滚 / 回滚失败可能混杂），原样带出
        return _die("发布失败，本次没有提交成功回执：%s" % e, 2)
    except Exception as e:
        return _die("发布失败（%s: %s）。目录状态不确定，请不要把本次结果当作有效产物。" % (type(e).__name__, e), 2)

    # 发布成功后清掉不属于本次结果的旧分区派生物（mixed → solid / flat 复用同目录时不混入旧文件）。
    # 这是 best-effort：新回执/新图已提交，清理失败不影响新回执自洽（collectOutputs 只认回执里哈希一致的文件），
    # 但目录里仍可能留旧文件 → 必须可见地警告，不能静默成功。
    produced = {name for name, _data in items}
    cleanup_errors = []
    for n in DERIVED_FILES:
        if n not in produced:
            try:
                os.unlink(os.path.join(out_dir, n))
            except FileNotFoundError:
                pass
            except OSError as e:
                cleanup_errors.append("%s（%s）" % (n, e))
    if cleanup_errors:
        sys.stderr.write("[finish_render] 警告：新结果已提交（finish.json 是唯一有效凭据），但以下旧派生物清理失败、目录里仍可能残留旧文件：%s。"
                         "请手动删除或忽略它们；它们不属于本次回执的 outputs。\n" % "；".join(cleanup_errors))
    if not a.quiet:
        extra = ("  scheme=%s policy=%s used=%s visible=%s feasibility=%s"
                 % (scheme, policy, ",".join(used_alloc), ",".join(used_vis), receipt["feasibility"])) if report else ""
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
    ap.add_argument("--zones-file", default=None, help="显式分区 JSON：{zones:[{finish, name?, coordinateSystem?: 'design'|'board-local', polygons:[[[x,y],...]]}]}；坐标 mm、x 右 y 上，默认 design.json 原始坐标系；先出现的优先，可与 auto 叠加")
    ap.add_argument("--finish-policy", default="hypothetical", help="hypothetical（默认：允许混合示意，图带水印、回执 feasibility=not_fabricable_jlc_standard）| jlc-standard（整板单一工艺才允许，混配退 2）")
    ap.add_argument("--mask-color", default=None, help="仅渲染用阻焊色覆盖 hex（默认取 design.json mask_hex 或 #2C4E8A）")
    ap.add_argument("--seed", default=None, help="额外确定性盐（可选）")
    ap.add_argument("--ppmm", type=float, default=PPMM, help="输出像素密度 px/mm（默认 14）")
    ap.add_argument("--render-ppmm", type=float, default=RENDER_PPMM, help="超采样渲染密度 px/mm（默认 28）")
    ap.add_argument("--run-id", dest="run_id", default=None, help="调用方（charm）给的本轮随机 token，只写进回执用于核对「是不是本轮写的」；不进种子、不影响画面")
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args(argv)

    if a.list_finishes:
        payload = {
            "version": VERSION, "renderer": RENDERER,
            "finishes": [REGISTRY[k] for k in FINISH_ORDER],
            "schemes": ["solid", "auto", "mixed"],
            "policies": list(POLICIES),
            "zonePolicy": (getattr(_zones_mod, "POLICY_ID", None) if _zones_mod is not None else None),
            "zonePolicyVersion": (getattr(_zones_mod, "POLICY_VERSION", None) if _zones_mod is not None else None),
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
