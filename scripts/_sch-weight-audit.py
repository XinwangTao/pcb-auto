"""量「图到底有多细」：线宽分布 + 字号分布 + 等效屏幕像素。

用户反馈「红线、各种线太小看不清楚」。前面几轮我一直在数"压字对数"，
但从没量过**线宽**和**字号在屏幕上占几个像素** —— 这两个才是"看不看得清"的直接原因。

用法：python scripts/_sch-weight-audit.py <Schematic.pdf> [--json o.json]
退出码 0/2
"""
import sys
import json
import collections
import fitz


def main():
    if len(sys.argv) < 2:
        print("用法: python scripts/_sch-weight-audit.py <Schematic.pdf> [--json o.json]")
        return 2
    src = sys.argv[1]
    out_json = sys.argv[sys.argv.index("--json") + 1] if "--json" in sys.argv else None
    doc = fitz.open(src)
    page = doc[0]
    PW, PH = page.rect.width, page.rect.height

    # ---------- 线宽分布 ----------
    widths = collections.Counter()
    colors = collections.Counter()
    n_items = 0
    for dr in page.get_drawings():
        w = dr.get("width")
        if w is None and dr.get("fill") is None:
            w = 0.0
        if w is not None:
            widths[round(float(w), 2)] += 1
        col = dr.get("color") or dr.get("fill")
        if col:
            colors[tuple(round(c, 2) for c in col)] += 1
        n_items += len(dr.get("items", []))

    # ---------- 字号分布 ----------
    sizes = collections.Counter()
    for blk in page.get_text("dict").get("blocks", []):
        for ln in blk.get("lines", []):
            for sp in ln.get("spans", []):
                t = (sp.get("text") or "").strip()
                if not t:
                    continue
                sizes[round(sp.get("size", 0), 1)] += 1

    # ---------- 等效屏幕像素 ----------
    # 用户看图的两种典型方式：
    #   A. 整页 fit 到宽 1600px 的屏幕
    #   B. 整页 fit 到宽 2400px（我发给他的 PNG 被缩到约这个尺寸）
    def px_at(screen_w, pt_size):
        return pt_size * (screen_w / PW)

    print("文件 %s   页 %.0f x %.0f pt  (=%.0f x %.0f mm)" %
          (src, PW, PH, PW * 25.4 / 72, PH * 25.4 / 72))
    print()
    print("  线宽分布（pt）：")
    tw = 0
    for w, n in sorted(widths.items()):
        tw += n
        mm = w * 25.4 / 72
        print("     %6.2f pt (%5.3f mm)  %5d 条" % (w, mm, n))
    print("     合计 %d 条描边路径 / %d 个图元" % (tw, n_items))
    print()
    print("  颜色分布（RGB）：")
    for c, n in colors.most_common(8):
        print("     %s  %d 条" % (c, n))
    print()
    print("  字号分布（pt）与等效屏幕像素：")
    print("     %-7s %-6s %-12s %-12s %s" % ("字号", "个数", "fit-1600px", "fit-2400px", "可读性"))
    for s, n in sorted(sizes.items(), reverse=True):
        if n < 2:
            continue
        a = px_at(1600, s)
        b = px_at(2400, s)
        verdict = "★清晰" if b >= 10 else ("可读" if b >= 7 else ("勉强" if b >= 5.5 else "看不清"))
        print("     %6.1f  %5d   %8.1f px   %8.1f px    %s" % (s, n, a, b, verdict))

    # ---------- 结论摘要 ----------
    thin = sum(n for w, n in widths.items() if w < 0.5)
    tot = sum(widths.values())
    small = sum(n for s, n in sizes.items() if px_at(2400, s) < 7)
    text_n = sum(sizes.values())
    res = {
        "pdf": src, "page_pt": [round(PW, 1), round(PH, 1)],
        "page_mm": [round(PW * 25.4 / 72), round(PH * 25.4 / 72)],
        "widths": {str(k): v for k, v in sorted(widths.items())},
        "thin_below_0_5pt": thin, "strokes_total": tot,
        "sizes": {str(k): v for k, v in sorted(sizes.items())},
        "text_smaller_than_7px_at_2400": small, "text_total": text_n,
    }
    print()
    print("  【判据】")
    print("     线宽 < 0.5pt 的描边：%d / %d 条 (%.0f%%)" %
          (thin, tot, 100.0 * thin / max(1, tot)))
    print("     在 2400px 宽屏上 < 7px 的字：%d / %d 个 (%.0f%%)" %
          (small, text_n, 100.0 * small / max(1, text_n)))
    if out_json:
        with open(out_json, "w", encoding="utf-8") as fh:
            json.dump(res, fh, ensure_ascii=False, indent=1)
        print("  JSON -> %s" % out_json)
    return 0


if __name__ == "__main__":
    sys.exit(main())
