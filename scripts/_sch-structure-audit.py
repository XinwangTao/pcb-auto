"""对抗性审查：量原理图的「结构性问题」，而不是只看字有没有压。

前面几轮我一直在优化「文字排版」这个局部指标，可能因此忽略了更根本的问题：
图能不能用来读电路？所以这里不看字，只看结构：
  1. 器件是否都在某个功能块框内（有器件掉在框外 = 分组失效）
  2. 功能块框是否互相重叠（重叠 = 区域划分不清）
  3. 文字是否跑出图框（跑出去 = 打印被切）
  4. 版面利用率（大面积空白 = 排版没铺开）
  5. 功能块尺寸分布（有没有 1 件器件的碎块）
  6. 块名是否仍有兜底名（「其他」这种没有信息量的名字）

用法：python scripts/_sch-structure-audit.py <Schematic.pdf> [--json out.json]
退出码 0 量成功 / 2 读不到
"""
import sys
import json
import collections
import fitz


def main():
    if len(sys.argv) < 2:
        print("用法: python scripts/_sch-structure-audit.py <Schematic.pdf> [--json out.json]")
        return 2
    src = sys.argv[1]
    out_json = sys.argv[sys.argv.index("--json") + 1] if "--json" in sys.argv else None

    doc = fitz.open(src)
    page = doc[0]
    PW, PH = page.rect.width, page.rect.height

    # ---------- 找功能块框：粗黑矩形（线宽最大那批） ----------
    rects = []
    maxw = 0
    for dr in page.get_drawings():
        w = dr.get("width") or 0
        r = dr.get("rect")
        if r is None:
            continue
        # 只看近似轴对齐的大矩形
        if r.width > 60 and r.height > 60:
            rects.append({"r": (r.x0, r.y0, r.x1, r.y1), "w": w,
                          "fill": dr.get("fill"), "color": dr.get("color")})
            if w > maxw:
                maxw = w
    # 粗线（块框）与细线（符号/网格）分开：取线宽 >= 最大线宽 60% 的
    frames = [x for x in rects if x["w"] >= maxw * 0.6 and x["fill"] is None]
    # 去重（同一矩形可能由多段路径画出）
    uniq = []
    for f in frames:
        if not any(abs(f["r"][0] - u["r"][0]) < 3 and abs(f["r"][1] - u["r"][1]) < 3
                   and abs(f["r"][2] - u["r"][2]) < 3 and abs(f["r"][3] - u["r"][3]) < 3 for u in uniq):
            uniq.append(f)
    frames = uniq

    def inside(r, f, tol=2):
        return (r[0] >= f[0] - tol and r[2] <= f[2] + tol
                and r[1] >= f[1] - tol and r[3] <= f[3] + tol)

    def overlaps(a, b):
        return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]

    # ---------- 文字 ----------
    spans = []
    for blk in page.get_text("dict").get("blocks", []):
        for line in blk.get("lines", []):
            for sp in line.get("spans", []):
                t = (sp.get("text") or "").strip()
                if not t:
                    continue
                b = sp["bbox"]
                spans.append({"t": t, "b": tuple(b), "size": round(sp.get("size", 0), 1)})

    # 块名 = 17pt 左右的**中文**字，且位置正好在某个框的上方
    # （不能直接用"最大字号"：标题栏里的 Schematic1/Board1 是 14.4pt 英文，会被误抓）
    def cjk(t):
        return any('\u4e00' <= ch <= '\u9fff' for ch in t)

    names = []
    for s in spans:
        if s["size"] < 14 or not cjk(s["t"]):
            continue
        cx = (s["b"][0] + s["b"][2]) / 2
        for f in frames:
            r = f["r"]
            # 文字在框上方 0~28pt 内且水平落在框内
            if r[0] - 4 <= cx <= r[2] + 4 and r[1] - 28 <= s["b"][3] <= r[1] + 4:
                names.append(s["t"])
                break

    # ---------- 1. 器件文字是否在框外 ----------
    # 【排除图框分区号】页边那圈 1..6 / A..D 是图纸自带的分区标记，本来就在框外。
    # 不排除会把它们全算成"跑出框"，把真问题淹掉。
    EDGE = 34
    def is_zone_marker(s):
        b = s["b"]
        if not (b[3] <= EDGE or b[1] >= PH - EDGE or b[2] <= EDGE or b[0] >= PW - EDGE):
            return False
        return len(s["t"]) <= 2

    dev_text = [s for s in spans if s["size"] < 14 and not is_zone_marker(s)]
    outside_frames = []
    for s in dev_text:
        if not frames:
            break
        if not any(inside(s["b"], f["r"]) for f in frames):
            outside_frames.append({"t": s["t"], "b": [round(v, 1) for v in s["b"]]})

    # ---------- 2. 框互相重叠 ----------
    ov = []
    for i in range(len(frames)):
        for j in range(i + 1, len(frames)):
            if overlaps(frames[i]["r"], frames[j]["r"]):
                a, b = frames[i]["r"], frames[j]["r"]
                ix = min(a[2], b[2]) - max(a[0], b[0])
                iy = min(a[3], b[3]) - max(a[1], b[1])
                ov.append({"i": i, "j": j, "overlap_w": round(ix, 1), "overlap_h": round(iy, 1)})

    # ---------- 3. 文字跑出图框 ----------
    out_sheet = [s for s in spans
                 if s["b"][0] < 0 or s["b"][1] < 0 or s["b"][2] > PW or s["b"][3] > PH]

    # ---------- 4. 版面利用率 & 重心 ----------
    if frames:
        fx0 = min(f["r"][0] for f in frames)
        fy0 = min(f["r"][1] for f in frames)
        fx1 = max(f["r"][2] for f in frames)
        fy1 = max(f["r"][3] for f in frames)
        used = (fx1 - fx0) * (fy1 - fy0)
        cover = used / (PW * PH)
        # 内容重心相对页心偏移
        cx = (fx0 + fx1) / 2
        cy = (fy0 + fy1) / 2
        shift = ((cx - PW / 2) / PW, (cy - PH / 2) / PH)
    else:
        cover, shift = 0, (0, 0)

    # ---------- 5. 块尺寸分布 ----------
    sizes = []
    for idx, f in enumerate(frames):
        r = f["r"]
        # 数这个框里有几个器件文字
        n = sum(1 for s in dev_text if inside(s["b"], r))
        sizes.append({"idx": idx, "w": round(r[2] - r[0], 0), "h": round(r[3] - r[1], 0),
                      "area_pct": round(100 * (r[2] - r[0]) * (r[3] - r[1]) / (PW * PH), 1),
                      "texts": n})

    # ---------- 6. 块名 ----------
    name_list = [t for t in names if len(t) <= 16]
    junk = [n for n in name_list if n in ("其他", "附属", "关联", "Other", "Aux", "Linked", "去耦")]

    res = {
        "pdf": src,
        "page_pt": [round(PW, 1), round(PH, 1)],
        "frames": len(frames),
        "text_spans": len(spans),
        "block_names": name_list,
        "junk_names": junk,
        "texts_outside_frames": len(outside_frames),
        "outside_samples": outside_frames[:14],
        "frame_overlaps": ov,
        "text_outside_sheet": len(out_sheet),
        "out_sheet_samples": [[s["t"], [round(v, 1) for v in s["b"]]] for s in out_sheet[:6]],
        "frame_bbox_cover_pct": round(100 * cover, 1),
        "content_center_shift": [round(shift[0], 3), round(shift[1], 3)],
        "frame_sizes": sizes,
        "tiny_frames": [x for x in sizes if x["texts"] <= 3],
    }

    print("文件 %s   页 %.0fx%.0f pt" % (src, PW, PH))
    print("  识别到功能块框 : %d 个" % res["frames"])
    print("  块名           : %s" % " | ".join(name_list))
    print("  兜底/无信息块名 : %s" % ("、".join(junk) if junk else "无"))
    print("  器件文字在框外 : %d 处" % res["texts_outside_frames"])
    for s in outside_frames[:10]:
        print("      %-16r bbox=%s" % (s["t"][:16], s["b"]))
    print("  框互相重叠     : %d 对" % len(ov))
    for o in ov[:6]:
        print("      #%d × #%d  重叠 %.0f×%.0f pt" % (o["i"], o["j"], o["overlap_w"], o["overlap_h"]))
    print("  文字跑出图框   : %d 处" % res["text_outside_sheet"])
    for s in res["out_sheet_samples"]:
        print("      %-16r bbox=%s" % (s[0][:16], s[1]))
    print("  框覆盖页面积   : %.1f%%" % res["frame_bbox_cover_pct"])
    print("  内容重心偏移   : x%+.1f%%  y%+.1f%%（相对页心）" % (shift[0] * 100, shift[1] * 100))
    print("  碎块(<=3 件)   : %d 个" % len(res["tiny_frames"]))
    for t in res["tiny_frames"]:
        print("      #%d  %.0fx%.0f pt  面积占比 %.1f%%  器件数 %d" %
              (t["idx"], t["w"], t["h"], t["area_pct"], t["texts"]))
    # 面积失衡
    if sizes:
        areas = sorted([x["area_pct"] for x in sizes])
        print("  块面积分布     : 最小 %.1f%% / 中位 %.1f%% / 最大 %.1f%%" %
              (areas[0], areas[len(areas) // 2], areas[-1]))

    if out_json:
        with open(out_json, "w", encoding="utf-8") as fh:
            json.dump(res, fh, ensure_ascii=False, indent=1)
        print("  JSON -> %s" % out_json)
    return 0


if __name__ == "__main__":
    sys.exit(main())

