"""对抗性审查 2：块名 vs 框线、块名重复、标签重复、网标压引脚号。

第一版结构审计自己被误判卡住了（块名一个都没抓到、把标题栏当成框外器件）。
这一版用更硬的判据：

A. 块名被框线穿过 —— 块名画在框外上方，但上一个框的下边框正好横穿文字。
   判据：17pt 的 CJK 文字 bbox 与任意一条水平框线（y 在 bbox 内）相交。
B. 块名重复 —— 同一类别的块出现多次（「步进驱动 R1」「步进驱动 C10」…）。
   这不算重名（加了位号），但说明**分类没有区分度**，读者无法从中得到信息。
C. 同一连接点画了两个同网标签 —— 同一 net、同一坐标附近出现两条文字（横+竖）。
D. 网标压引脚号 —— 蓝色 net label 与符号自带的小号引脚数字重叠。

用法：python scripts/_sch-blockname-audit.py <Schematic.pdf> [--json out.json]
"""
import sys
import json
import collections
import fitz


def cjk(t):
    return any('\u4e00' <= ch <= '\u9fff' for ch in t)


def inter(a, b):
    x0, y0 = max(a[0], b[0]), max(a[1], b[1])
    x1, y1 = min(a[2], b[2]), min(a[3], b[3])
    if x1 <= x0 or y1 <= y0:
        return 0.0
    return (x1 - x0) * (y1 - y0)


def area(b):
    return max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])


def main():
    if len(sys.argv) < 2:
        print("用法: python scripts/_sch-blockname-audit.py <Schematic.pdf> [--json o.json]")
        return 2
    src = sys.argv[1]
    out_json = sys.argv[sys.argv.index("--json") + 1] if "--json" in sys.argv else None
    doc = fitz.open(src)
    page = doc[0]
    PW, PH = page.rect.width, page.rect.height

    # ---------- 取框线与文字 ----------
    hlines = []   # (y, x0, x1, width)
    vlines = []
    for dr in page.get_drawings():
        w = dr.get("width") or 0
        if dr.get("fill") is not None:
            continue
        for it in dr.get("items", []):
            if it[0] == "l":
                p, q = it[1], it[2]
                if abs(p.y - q.y) < 0.6 and abs(p.x - q.x) > 50:
                    hlines.append((p.y, min(p.x, q.x), max(p.x, q.x), w))
                elif abs(p.x - q.x) < 0.6 and abs(p.y - q.y) > 50:
                    vlines.append((p.x, min(p.y, q.y), max(p.y, q.y), w))
            elif it[0] == "re":
                r = it[1]
                if r.width > 50 and r.height > 50:
                    hlines.append((r.y0, r.x0, r.x1, w))
                    hlines.append((r.y1, r.x0, r.x1, w))
                    vlines.append((r.x0, r.y0, r.y1, w))
                    vlines.append((r.x1, r.y0, r.y1, w))
    # 只保留粗线（块框线宽明显大于符号细线）
    if hlines:
        wmax = max(h[3] for h in hlines)
        thick = [h for h in hlines if h[3] >= wmax * 0.6]
        thickv = [v for v in vlines if v[3] >= wmax * 0.6] if vlines else []
    else:
        thick, thickv, wmax = [], [], 0

    spans = []
    for blk in page.get_text("dict").get("blocks", []):
        for ln in blk.get("lines", []):
            d = ln.get("dir", (1, 0))
            for sp in ln.get("spans", []):
                t = (sp.get("text") or "").strip()
                if not t:
                    continue
                spans.append({"t": t, "b": tuple(sp["bbox"]),
                              "size": round(sp.get("size", 0), 1),
                              "rot": "V" if abs(d[1]) > 0.3 else "H"})

    # ---------- A. 块名被框线穿过 ----------
    # 【块名实际字号是 11.1pt，不是代码里写的 17pt】EDA 会按自己的规则重排字号。
    # 用 size>=14 过滤会一个块名都抓不到 —— 上一版审计就是这么瞎掉的。
    names = [s for s in spans if 10.0 <= s["size"] <= 13.0 and cjk(s["t"]) and len(s["t"]) <= 12]
    name_hits = []
    for s in names:
        b = s["b"]
        for (y, x0, x1, w) in thick:
            if b[1] - 1 <= y <= b[3] + 1 and x0 < b[2] and x1 > b[0]:
                name_hits.append({"name": s["t"], "line_y": round(y, 1),
                                  "bbox": [round(v, 1) for v in b],
                                  "overlap_x": round(min(b[2], x1) - max(b[0], x0), 1)})
                break

    # ---------- B. 块名重复（类别层面） ----------
    base = collections.Counter()
    for s in names:
        # 「步进驱动 R1」→ 类别 = 第一个空格前
        base[s["t"].split(" ")[0]] += 1
    dup_classes = {k: v for k, v in base.items() if v > 1}

    # ---------- C. 同一连接点两个同网标签 ----------
    texts = [s for s in spans if s["size"] < 14]
    near_dup = []
    byt = collections.defaultdict(list)
    for s in texts:
        byt[s["t"]].append(s)
    for t, lst in byt.items():
        if len(lst) < 2:
            continue
        for i in range(len(lst) - 1):
            for j in range(i + 1, len(lst)):
                a, b = lst[i], lst[j]
                ca = ((a["b"][0] + a["b"][2]) / 2, (a["b"][1] + a["b"][3]) / 2)
                cb = ((b["b"][0] + b["b"][2]) / 2, (b["b"][1] + b["b"][3]) / 2)
                d = ((ca[0] - cb[0]) ** 2 + (ca[1] - cb[1]) ** 2) ** 0.5
                if d < 8 and a["rot"] != b["rot"]:
                    near_dup.append({"net": t, "d": round(d, 1),
                                     "rot": a["rot"] + b["rot"],
                                     "at": [round(ca[0]), round(ca[1])]})

    # ---------- D. 网标压引脚号（重叠对里，一方是纯数字且字号 6~7） ----------
    dig = [s for s in spans if s["t"].isdigit() and 5.5 <= s["size"] <= 7.5]
    overl = []
    for a in texts:
        if a["t"].isdigit():
            continue
        for b in dig:
            ia = inter(a["b"], b["b"])
            if ia <= 0:
                continue
            f = ia / max(1e-6, min(area(a["b"]), area(b["b"])))
            if f >= 0.12:
                overl.append({"label": a["t"], "pin_no": b["t"], "frac": round(f, 2),
                              "at": [round(a["b"][0]), round(a["b"][1])]})

    res = {"pdf": src, "page_pt": [round(PW, 1), round(PH, 1)],
           "block_names": [s["t"] for s in names],
           "name_crossed_by_line": name_hits,
           "dup_classes": dup_classes,
           "same_net_dual_label": near_dup,
           "label_on_pin_number": overl,
           "thick_hline_count": len(thick)}

    print("文件 %s" % src)
    print("  块名 %d 个: %s" % (len(names), " | ".join(s["t"] for s in names)))
    print("  A. 块名被框线穿过 : %d 处" % len(name_hits))
    for h in name_hits:
        print("      %-14r 线 y=%.0f  压住宽度 %.1f pt  文字 bbox=%s" %
              (h["name"], h["line_y"], h["overlap_x"], h["bbox"]))
    print("  B. 类别重复        : %s" % (dup_classes if dup_classes else "无"))
    print("  C. 同点双标签      : %d 对" % len(near_dup))
    for x in near_dup[:10]:
        print("      %-10r 相距 %.1f pt  方向 %s  at(%d,%d)" %
              (x["net"], x["d"], x["rot"], x["at"][0], x["at"][1]))
    print("  D. 网标压引脚号    : %d 处" % len(overl))
    for x in overl[:10]:
        print("      %-12r × 引脚号 %-3r 压住 %.0f%%  at(%d,%d)" %
              (x["label"], x["pin_no"], x["frac"] * 100, x["at"][0], x["at"][1]))

    if out_json:
        with open(out_json, "w", encoding="utf-8") as fh:
            json.dump(res, fh, ensure_ascii=False, indent=1)
        print("  JSON -> %s" % out_json)
    return 0


if __name__ == "__main__":
    sys.exit(main())

