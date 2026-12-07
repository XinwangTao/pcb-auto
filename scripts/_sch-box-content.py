"""对抗性审查 3：块名 vs 框内实际器件 —— 逐框对账。

这是最该先做、而我前面一直没做的检查：图上每个框都写了名字，
但**名字说的是不是里面真有的东西**？如果 5 个框都叫「步进驱动」，
或者一个框里装的是 BOOT 按键却被叫成「步进驱动」，那这张图就在骗人。

做法：从 PDF 里取 13 个粗线框的几何，取所有位号文字（5.2pt 的 D1/C1/U2…），
按几何归属到框，再找每个框上方的那行 11.1pt 块名。逐框对账。

用法：python scripts/_sch-box-content.py <Schematic.pdf> [--json o.json]
"""
import sys
import json
import collections
import fitz

DES_RE = None


def is_des(t):
    # 位号：字母前缀 + 数字，如 R1 / C13 / U4 / J2 / LED1 / SW2 / D1 / L1 / H1
    import re
    return bool(re.fullmatch(r"(?:R|C|U|J|L|D|H|SW|LED|Q|Y|F|K|TP)\d{1,3}", t))


def cjk(t):
    return any('\u4e00' <= ch <= '\u9fff' for ch in t)


def main():
    if len(sys.argv) < 2:
        print("用法: python scripts/_sch-box-content.py <Schematic.pdf> [--json o.json]")
        return 2
    src = sys.argv[1]
    out_json = sys.argv[sys.argv.index("--json") + 1] if "--json" in sys.argv else None
    page = fitz.open(src)[0]

    # ---------- 粗线框 ----------
    cand = []
    for dr in page.get_drawings():
        w = dr.get("width") or 0
        if dr.get("fill") is not None:
            continue
        for it in dr.get("items", []):
            if it[0] == "re":
                r = it[1]
                if r.width > 80 and r.height > 80:
                    cand.append(((r.x0, r.y0, r.x1, r.y1), w))
    if not cand:
        print("找不到框")
        return 2
    wmax = max(w for _, w in cand)
    frames = []
    for r, w in cand:
        if w < wmax * 0.6:
            continue
        if not any(abs(r[0] - f[0]) < 4 and abs(r[1] - f[1]) < 4
                   and abs(r[2] - f[2]) < 4 and abs(r[3] - f[3]) < 4 for f in frames):
            frames.append(r)
    frames.sort(key=lambda r: (round(r[1] / 50), r[0]))

    # ---------- 文字 ----------
    des, names = [], []
    for blk in page.get_text("dict").get("blocks", []):
        for ln in blk.get("lines", []):
            for sp in ln.get("spans", []):
                t = (sp.get("text") or "").strip()
                if not t:
                    continue
                b = tuple(sp["bbox"])
                sz = round(sp.get("size", 0), 1)
                if 10.0 <= sz <= 13.0 and cjk(t):
                    names.append({"t": t, "b": b})
                if is_des(t) and sz < 7.5:
                    des.append({"t": t, "b": b})

    def center(b):
        return ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)

    def inside(b, r, m=3):
        c = center(b)
        return r[0] - m <= c[0] <= r[2] + m and r[1] - m <= c[1] <= r[3] + m

    # ---------- 逐框对账 ----------
    rows = []
    used_names = set()
    for idx, r in enumerate(frames):
        parts = sorted({d["t"] for d in des if inside(d["b"], r)})
        # 该框上方的块名：中心 x 落在框内、底边在框顶之上 0~30pt
        nm = None
        for n in names:
            cx = (n["b"][0] + n["b"][2]) / 2
            if (r[0] - 6 <= cx <= r[2] + 6) and (r[1] - 30 <= n["b"][3] <= r[1] + 6):
                # 取离框顶最近的一个；连续多段（「CAN 收发」被拆开）则拼接
                if nm is None or n["b"][3] > nm[1]["b"][3]:
                    nm = (n["t"], n)
        label = nm[0] if nm else "(无块名)"
        if nm:
            used_names.add(id(nm[1]))
        rows.append({"idx": idx, "label": label,
                     "bbox": [round(v, 1) for v in r],
                     "w": round(r[2] - r[0]), "h": round(r[3] - r[1]),
                     "n_des": len(parts), "designators": parts})

    # ---------- 汇总 ----------
    label_count = collections.Counter(r["label"].split(" ")[0] for r in rows)
    dup = {k: v for k, v in label_count.items() if v > 1}
    small = [r for r in rows if r["n_des"] <= 3]
    areas = sorted(r["w"] * r["h"] for r in rows)
    total_des = sum(r["n_des"] for r in rows)

    print("文件 %s" % src)
    print("  框 %d 个   归属到框的位号合计 %d 个" % (len(rows), total_des))
    print()
    print("  %-3s %-14s %-5s %-6s %s" % ("#", "块名", "器件", "尺寸", "框内位号"))
    for r in rows:
        print("  %-3d %-14s %-5d %-6s %s" %
              (r["idx"], r["label"], r["n_des"],
               "%dx%d" % (r["w"], r["h"]),
               " ".join(r["designators"])[:78]))
    print()
    print("  同名类别 : %s" % (dup if dup else "无"))
    print("  碎框(<=3件) : %d 个 -> %s" %
          (len(small), ["%s[%s]" % (r["label"], " ".join(r["designators"])) for r in small]))
    if areas:
        print("  框面积 : 最小 %.0f / 中位 %.0f / 最大 %.0f pt²  (最大/最小 = %.1f×)" %
              (areas[0], areas[len(areas) // 2], areas[-1], areas[-1] / max(1, areas[0])))

    res = {"pdf": src, "frames": len(rows), "total_designators": total_des,
           "rows": rows, "dup_classes": dup,
           "small_frames": [[r["label"], r["designators"]] for r in small]}
    if out_json:
        with open(out_json, "w", encoding="utf-8") as fh:
            json.dump(res, fh, ensure_ascii=False, indent=1)
        print("  JSON -> %s" % out_json)
    return 0


if __name__ == "__main__":
    sys.exit(main())
