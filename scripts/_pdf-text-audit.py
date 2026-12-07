"""从 EDA 导出的 Schematic.pdf 里量「文字排版到底有多糟」。

为什么不用估算：`pipeline3.js` 里的标签压字自检只能按「8 单位/字符」猜字宽，
而真实字宽取决于 EDA 的字体。PDF 是矢量的，`get_text("dict")` 能直接拿到每个
文字 span 的**真实包围盒**（pt），所以这里量出来的重叠对数可以直接当验收依据。

量三件事：
  1. 文字互相重叠：两个不同 span 的包围盒相交（面积占比 > 阈值才算，避免边缘相切误报）
  2. 文字压线：span 包围盒与线条（drawings 里的 line/rect 边）相交
  3. 超长文字：单个 span 的宽度超过页面宽度的某个比例（说明值/料名太长）

用法：
  python scripts/_pdf-text-audit.py <Schematic.pdf> [--json out.json]
退出码：0 量成功 / 2 读不到
"""
import sys
import json
import fitz

OVL_FRAC = 0.12      # 相交面积 / 较小 span 面积 超过这个比例才算「压字」
LONG_FRAC = 0.06     # span 宽度 > 页宽 6% 记为「超长」


def inter(a, b):
    x0, y0 = max(a[0], b[0]), max(a[1], b[1])
    x1, y1 = min(a[2], b[2]), min(a[3], b[3])
    if x1 <= x0 or y1 <= y0:
        return 0.0
    return (x1 - x0) * (y1 - y0)


def area(a):
    return max(0.0, a[2] - a[0]) * max(0.0, a[3] - a[1])


def main():
    if len(sys.argv) < 2:
        print("用法: python scripts/_pdf-text-audit.py <Schematic.pdf> [--json out.json]")
        return 2
    src = sys.argv[1]
    out_json = None
    if "--json" in sys.argv:
        out_json = sys.argv[sys.argv.index("--json") + 1]

    doc = fitz.open(src)
    if doc.page_count == 0:
        print("PDF 没有页")
        return 2

    total_spans = 0
    total_pairs = 0
    total_cross = 0
    vert = 0
    mirror = 0
    long_spans = []
    samples = []
    page_reports = []

    for pno in range(doc.page_count):
        page = doc[pno]
        pw, ph = page.rect.width, page.rect.height

        # ---- 文字 span ----
        spans = []
        d = page.get_text("dict")
        for blk in d.get("blocks", []):
            for line in blk.get("lines", []):
                # 文字方向：dir=(-1,0) 是被旋转 180 度的倒字（读不了），必须单独报出来。
                # 「横排但文字朝左铺开」（正常的右对齐）与「倒字」在 PDF 里 dir 相同，
                # 所以这里只做**计数报警**，最终以渲染图为准。
                dx, dy = line.get("dir", (1, 0))
                for sp in line.get("spans", []):
                    txt = (sp.get("text") or "").strip()
                    if not txt:
                        continue
                    bbox = tuple(sp["bbox"])
                    if area(bbox) <= 0.5:
                        continue
                    if abs(dy) > 0.3:
                        vert += 1
                    elif dx < -0.3:
                        mirror += 1
                    spans.append({"t": txt, "b": bbox, "size": round(sp.get("size", 0), 1)})

        # ---- 线条（drawings 的边） ----
        segs = []
        for dr in page.get_drawings():
            for it in dr.get("items", []):
                if it[0] == "l":
                    segs.append((tuple(it[1]), tuple(it[2])))
                elif it[0] == "re":
                    r = it[1]
                    segs.append(((r.x0, r.y0), (r.x1, r.y0)))
                    segs.append(((r.x1, r.y0), (r.x1, r.y1)))
                    segs.append(((r.x1, r.y1), (r.x0, r.y1)))
                    segs.append(((r.x0, r.y1), (r.x0, r.y0)))

        def seg_hits_box(p, q, box):
            """线段是否穿过包围盒（只做粗略的包围盒相交，端点内缩 1pt 避免端点相切误报）"""
            bx0, by0, bx1, by1 = box[0] + 1, box[1] + 1, box[2] - 1, box[3] - 1
            if bx1 <= bx0 or by1 <= by0:
                return False
            sx0, sx1 = min(p[0], q[0]), max(p[0], q[0])
            sy0, sy1 = min(p[1], q[1]), max(p[1], q[1])
            return sx0 < bx1 and bx0 < sx1 and sy0 < by1 and by0 < sy1

        # ---- 1. 文字互相重叠 ----
        pairs = 0
        for i in range(len(spans) - 1):
            a = spans[i]
            for j in range(i + 1, len(spans)):
                b = spans[j]
                if a["t"] == b["t"]:
                    continue
                ia = inter(a["b"], b["b"])
                if ia <= 0:
                    continue
                frac = ia / max(1e-6, min(area(a["b"]), area(b["b"])))
                if frac >= OVL_FRAC:
                    pairs += 1
                    if len(samples) < 12:
                        samples.append({
                            "page": pno + 1, "frac": round(frac, 2),
                            "a": a["t"][:26], "b": b["t"][:26],
                        })

        # ---- 2. 文字压线 ----
        cross = 0
        for sp in spans:
            if len(sp["t"]) < 2:
                continue
            for (p, q) in segs:
                if seg_hits_box(p, q, sp["b"]):
                    cross += 1
                    break

        # ---- 3. 超长 ----
        for sp in spans:
            w = sp["b"][2] - sp["b"][0]
            if w > pw * LONG_FRAC:
                long_spans.append({"page": pno + 1, "w_pct": round(100 * w / pw, 1),
                                   "size": sp["size"], "t": sp["t"][:60]})

        total_spans += len(spans)
        total_pairs += pairs
        total_cross += cross
        page_reports.append({
            "page": pno + 1, "page_pt": [round(pw, 1), round(ph, 1)],
            "spans": len(spans), "overlap_pairs": pairs,
            "text_on_line": cross,
            "long_spans": len([x for x in long_spans if x["page"] == pno + 1]),
        })

    res = {
        "pdf": src,
        "pages": doc.page_count,
        "spans": total_spans,
        "overlap_pairs": total_pairs,
        "text_on_line": total_cross,
        "long_spans": len(long_spans),
        "long_samples": long_spans[:10],
        "overlap_samples": samples,
        "per_page": page_reports,
        "vertical_spans": vert,
        "mirror_spans": mirror,
        "thresholds": {"overlap_frac": OVL_FRAC, "long_frac_of_page": LONG_FRAC},
    }

    print("文件 %s  页数 %d" % (src, res["pages"]))
    print("  文字 span      : %d" % res["spans"])
    print("  竖排 span 数   : %d   （歪头才读得出）" % res["vertical_spans"])
    print("  倒字 span 数   : %d   （旋转 180 度，应为 0）" % res["mirror_spans"])
    print("  互相压字对数   : %d   （相交面积占较小者 ≥ %.0f%%）" % (res["overlap_pairs"], OVL_FRAC * 100))
    print("  文字压线处数   : %d" % res["text_on_line"])
    print("  超长 span 数   : %d   （宽 > 页宽 %.0f%%）" % (res["long_spans"], LONG_FRAC * 100))
    for s in res["overlap_samples"][:8]:
        print("    压字 p%d %.2f  %r × %r" % (s["page"], s["frac"], s["a"], s["b"]))
    for s in res["long_samples"][:8]:
        print("    超长 p%d %5.1f%% size=%.1f  %r" % (s["page"], s["w_pct"], s["size"], s["t"]))

    if out_json:
        with open(out_json, "w", encoding="utf-8") as fh:
            json.dump(res, fh, ensure_ascii=False, indent=1)
        print("  JSON -> %s" % out_json)
    return 0


if __name__ == "__main__":
    sys.exit(main())
