#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
sch-render.py · 离线原理图排版渲染器（第 2 步：out/_zoom/layout.json → out/_zoom/layout.png）

读 `test/sch-render.mjs` 写出的 layout.json，按 A4（1170×825 单位，1 单位 = 0.01 in）
放大 1.6 倍画成 PNG：

  图纸外框 / 可用区框 / 标题栏      灰
  器件本体 hw×hh                    深色边框，按功能组换浅色底（8 色循环）
  位号 des + 值 value               画在矩形下方（Pillow 默认字体，不下载字体）
  引脚 stub                         每条边 8 单位短线段，3 px，用来判断朝向
  导线 wires                        绿色 2 px 折线
  网络标志 flags                    红色 6×10 标记 + 6 px 小字（太挤就只画标记）
  溢出器件 outside                  红色虚线框 + OUTSIDE 字样，绝不静默丢件

退出码：0 成功 / 2 环境问题（读不到 JSON、没有 Pillow、写不出 PNG）
"""
import json
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT_DIR = os.path.join(ROOT, "out", "_zoom")
JSON_PATH = os.path.join(OUT_DIR, "layout.json")
PNG_PATH = os.path.join(OUT_DIR, "layout.png")
SCALE = 1.6


def envskip(msg):
    print("PNG=ENVSKIP  " + msg)
    sys.exit(2)


try:
    from PIL import Image, ImageDraw, ImageFont
except Exception as e:  # noqa: BLE001 - 环境问题一律归 2
    envskip("没有 Pillow（%s）" % e)


def font(size):
    """Pillow 自带字体；不同版本对 load_default(size=) 支持不同，失败退回不带参数。"""
    try:
        return ImageFont.load_default(size=size)
    except Exception:  # noqa: BLE001
        return ImageFont.load_default()


def brief(items, limit=12):
    """stdout 有界：器件名清单最多打 12 个，剩下的折成 +N。"""
    items = [str(x) for x in items]
    if len(items) <= limit:
        return ",".join(items)
    return ",".join(items[:limit]) + ",...(+%d)" % (len(items) - limit)


try:
    with open(JSON_PATH, "r", encoding="utf-8") as f:
        data = json.load(f)
except Exception as e:  # noqa: BLE001
    envskip("读不到/解析不了 out/_zoom/layout.json（%s）—— 先跑 `node test/sch-render.mjs`" % e)

comps = data.get("components") or []
wires = data.get("wires") or []
flags = data.get("flags") or []
outside = data.get("outside") or []
sheet = data.get("sheet") or {"x0": 40, "y0": 40, "x1": 1101, "y1": 756,
                              "titleBlock": {"x0": 661, "y1": 210}}
paper = data.get("paper") or {"w": 1170, "h": 825}
stats = data.get("stats") or {}
groups = data.get("groups") or []
pad_scale = data.get("padScale")
gap_used = data.get("gapUsed")
design = data.get("design") or "?"
# layout 函数把「跑出图框」的器件记进 outside：有的给了位置（被夹回框内/压到别的件），
# 有的根本没排上（mjs 放到图框下方溢出区）。两种都按「红色虚线框 + OUTSIDE」画。
outside_des = {str(o.get("des")) for o in outside if isinstance(o, dict)}

PW, PH = float(paper.get("w") or 1170), float(paper.get("h") or 825)

# ── 画布范围：A4 整张都要在；溢出器件/标签画到框外时自动扩画布 ──────────────
bx0, bx1, by0, by1 = 0.0, PW, 0.0, PH
for c in comps:
    hw, hh = float(c["hw"]), float(c["hh"])
    x, y = float(c["x"]), float(c["y"])
    bx0 = min(bx0, x - hw)
    bx1 = max(bx1, x + hw)
    by0 = min(by0, y - hh - 20)       # 矩形下方要写字（约 20 单位 = 32 px 够两行）
    by1 = max(by1, y + hh)
for w in wires:
    for p in (w.get("pts") or []):
        bx0 = min(bx0, float(p[0]))
        bx1 = max(bx1, float(p[0]))
        by0 = min(by0, float(p[1]))
        by1 = max(by1, float(p[1]))

W = max(320, int(round((bx1 - bx0) * SCALE)))
H = max(240, int(round((by1 - by0) * SCALE)))


def sx(x):
    return (float(x) - bx0) * SCALE


def sy(y):
    return (by1 - float(y)) * SCALE


BASE = Image.new("RGB", (W, H), (255, 255, 255))
DRAW = ImageDraw.Draw(BASE)

# ── 配色 ────────────────────────────────────────────────────────────────
C_PAPER = (110, 110, 110)
C_SHEET = (150, 150, 150)
C_TITLE = (150, 150, 150)
C_BOX = (55, 60, 72)
C_PIN = (40, 70, 140)
C_WIRE = (0, 150, 60)
C_FLAG = (215, 35, 35)
C_LABEL = (25, 25, 30)
C_GRID = (233, 236, 240)
C_OVER = (230, 0, 0)

# 8 色循环：功能组底色（半透明浅色）
PALETTE = [
    (176, 210, 240), (180, 228, 196), (247, 214, 170), (232, 190, 222),
    (196, 190, 236), (172, 228, 230), (240, 234, 170), (214, 200, 184),
]

F_HEAD = font(30)
F_DES = font(12)
F_VAL = font(9)
F_FLAG = font(6)
F_TB = font(10)


def dashed_rect(d, x0, y0, x1, y1, color, width=2, dash=7, gap=5):
    """屏幕坐标下的虚线矩形。"""
    edges = [((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)),
             ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))]
    for (ax, ay), (bx, by) in edges:
        length = math.hypot(bx - ax, by - ay)
        if length < 1e-6:
            continue
        ux, uy = (bx - ax) / length, (by - ay) / length
        pos = 0.0
        while pos < length:
            end = min(pos + dash, length)
            d.line([(ax + ux * pos, ay + uy * pos), (ax + ux * end, ay + uy * end)],
                   fill=color, width=width)
            pos = end + gap


# ── 1. 栅格点（原理图 10 单位栅格，浅到不抢戏）─────────────────────────────
step = 10
gy = 0
while gy <= PH:
    gx = 0
    while gx <= PW:
        px, py = sx(gx), sy(gy)
        if -2 <= px < W + 2 and -2 <= py < H + 2:
            DRAW.rectangle([px, py, px + 1, py + 1], fill=C_GRID)
        gx += step
    gy += step

# ── 2. 图纸外框 / 可用区 / 标题栏 ────────────────────────────────────────
DRAW.rectangle([sx(0), sy(PH), sx(PW), sy(0)], outline=C_PAPER, width=2)

tb = sheet.get("titleBlock") or {}
tb_x0, tb_y1 = float(tb.get("x0", sheet.get("x1"))), float(tb.get("y1", sheet.get("y0")))
DRAW.rectangle([sx(float(sheet["x0"])), sy(float(sheet["y1"])),
                sx(float(sheet["x1"])), sy(float(sheet["y0"]))], outline=C_SHEET, width=1)
DRAW.rectangle([sx(tb_x0), sy(tb_y1), sx(float(sheet["x1"])), sy(float(sheet["y0"]))],
               outline=C_TITLE, width=2)

# ── 3. 导线（绿色 2 px）──────────────────────────────────────────────────
for w in wires:
    pts = [(sx(p[0]), sy(p[1])) for p in (w.get("pts") or [])]
    if len(pts) >= 2:
        DRAW.line(pts, fill=C_WIRE, width=2, joint="curve")

# ── 4. 器件底色（按功能组，半透明浅色）───────────────────────────────────
overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
od = ImageDraw.Draw(overlay)
for c in comps:
    if c.get("overflow"):
        continue
    gi = int(c.get("group", -1))
    col = PALETTE[gi % len(PALETTE)] if gi >= 0 else (225, 225, 225)
    if str(c.get("des")) in outside_des:
        col = (250, 205, 205)
    hw, hh = float(c["hw"]), float(c["hh"])
    x, y = float(c["x"]), float(c["y"])
    od.rectangle([sx(x - hw), sy(y + hh), sx(x + hw), sy(y - hh)], fill=col + (110,))
BASE = Image.alpha_composite(BASE.convert("RGBA"), overlay).convert("RGB")
DRAW = ImageDraw.Draw(BASE)

# ── 5. 器件本体 / 引脚 / 位号 ────────────────────────────────────────────
for c in comps:
    hw, hh = float(c["hw"]), float(c["hh"])
    x, y = float(c["x"]), float(c["y"])
    box = [sx(x - hw), sy(y + hh), sx(x + hw), sy(y - hh)]
    is_out = bool(c.get("overflow")) or str(c.get("des")) in outside_des
    if is_out:
        dashed_rect(DRAW, box[0], box[1], box[2], box[3], C_OVER, width=2)
    else:
        DRAW.rectangle(box, outline=C_BOX, width=2)

    # 引脚 stub：从矩形边界向外 8 单位（3 px），用来一眼看出朝向
    for p in (c.get("pins") or []):
        px, py = float(p["x"]), float(p["y"])
        side = p.get("side")
        if side == "left":
            seg = [(px, py), (px - 8, py)]
        elif side == "right":
            seg = [(px, py), (px + 8, py)]
        elif side == "top":
            seg = [(px, py), (px, py + 8)]
        else:
            seg = [(px, py), (px, py - 8)]
        DRAW.line([(sx(a), sy(b)) for a, b in seg], fill=C_PIN, width=3)

    # 位号 + 值：矩形下方两行
    tx = sx(x - hw)
    ty = sy(y - hh) + 2
    col = C_OVER if is_out else C_LABEL
    DRAW.text((tx, ty), str(c.get("des", "")), font=F_DES, fill=col)
    if c.get("value"):
        DRAW.text((tx, ty + 14), str(c["value"]), font=F_VAL, fill=col)
    if is_out:
        DRAW.text((tx, ty + 26), "OUTSIDE", font=F_VAL, fill=C_OVER)

# ── 6. 网络标志（红色 6×10 标记；太挤就不写字）───────────────────────────
placed = [(float(f["x"]), float(f["y"])) for f in flags if f.get("x") is not None]
for f in flags:
    if f.get("x") is None or f.get("y") is None:
        continue
    fx, fy = float(f["x"]), float(f["y"])
    mx, my = sx(fx), sy(fy)
    DRAW.rectangle([mx - 3 * SCALE, my - 5 * SCALE, mx + 3 * SCALE, my + 5 * SCALE],
                   fill=C_FLAG)
    # 最近邻距离 < 18 单位 ⇒ 只画标记，避免字糊成一片
    nearest = min((math.hypot(fx - ox, fy - oy) for ox, oy in placed
                   if (ox, oy) != (fx, fy)), default=1e9)
    if nearest >= 18.0:
        label = str(f.get("net", ""))
        tw = DRAW.textbbox((0, 0), label, font=F_FLAG)[2]
        lx = mx + 3 * SCALE + 2
        if lx + tw > W - 2:
            lx = mx - 3 * SCALE - 2 - tw
        DRAW.text((lx, my - 5), label, font=F_FLAG, fill=C_FLAG)

# ── 7. 左上角大号摘要 ────────────────────────────────────────────────────
nets = stats.get("nets", 0)
head = "padScale=%s  gap=%s  wires=%s/%s  flags=%s%s" % (
    pad_scale, gap_used, len(wires), nets, len(flags),
    "" if not outside else "  outside=%d" % len(outside),
)
DRAW.text((10, 6), head, font=F_HEAD, fill=(20, 20, 30))

# ── 8. 标题栏 + 页眉信息（离线渲染的元信息，别让人误当真实 EDA 截图）────────
# 【为什么元信息写在图框上方，不写进标题栏】实测 2026-11-30：排版函数并不总是
# 给标题栏留空（v6a 那轮 U2/C9 正好压在标题栏里），字写进去就糊在器件上。
# 图框上方 40 单位是纯留白，写在这里不遮任何东西。
tx0, ty0 = sx(tb_x0) + 8, sy(tb_y1) + 6
DRAW.text((tx0, ty0), "TITLE BLOCK", font=F_TB, fill=(150, 150, 150))

meta1 = "%s   sheet A4 1170x825 @1.6x   padScale=%s gap=%s colGap=%s" % (
    data.get("designName") or design, pad_scale, gap_used,
    data.get("colGap") if data.get("colGap") is not None else "-")
meta2 = "OFFLINE RENDER (synthetic pins)   comps=%s pins=%s groups=%s wires=%s/%s flags=%s outside=%s" % (
    stats.get("components", len(comps)), stats.get("pins", "?"), len(groups),
    len(wires), nets, len(flags), len(outside))
DRAW.text((10, 46), meta1, font=F_TB, fill=(70, 70, 76))
DRAW.text((10, 60), meta2, font=F_TB, fill=(70, 70, 76))

# ── 9. 落盘 ──────────────────────────────────────────────────────────────
try:
    os.makedirs(OUT_DIR, exist_ok=True)
    BASE.save(PNG_PATH, "PNG", optimize=True)
except Exception as e:  # noqa: BLE001
    envskip("写不出 out/_zoom/layout.png（%s）" % e)

size = os.path.getsize(PNG_PATH)
print("PNG ok %dx%d %.1f KiB -> out/_zoom/layout.png" % (W, H, size / 1024.0))
print("PNG detail design=%s padScale=%s gap=%s groups=%d wires=%d/%d flags=%d outside=%d"
      % (design, pad_scale, gap_used, len(groups), len(wires), nets, len(flags), len(outside)))
if stats.get("overlapPairs"):
    print("PNG overlap pairs=%s comps=%s/%s %s"
          % (stats.get("overlapPairs"), stats.get("overlappingComponents"),
             stats.get("components"), brief(stats.get("overlapDes") or [])))
if outside:
    print("PNG outside=%d %s  ← 红色虚线框（未排上的画在图框下方溢出区），未静默丢件"
          % (len(outside), brief([str(o.get("des")) for o in outside])))
sys.exit(0)
