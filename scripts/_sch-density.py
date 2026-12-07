"""版面密度图：把整页切成网格，量每格的「墨量」，找空白区和过热区。

为什么需要：我一直在优化"文字压字对数"这个指标，但它回答不了更基本的问题 ——
版面是不是失衡？有没有大块空白？有没有某处挤成一团？这两个问题用密度图一眼就能看出来，
而且不依赖字义识别。

用法：python scripts/_sch-density.py <page.png> [--json out.json] [--cell 12]
退出码 0/2
"""
import sys
import json
from PIL import Image, ImageStat


def main():
    if len(sys.argv) < 2:
        print("用法: python scripts/_sch-density.py <page.png> [--json out.json] [--cell 12]")
        return 2
    src = sys.argv[1]
    out_json = sys.argv[sys.argv.index("--json") + 1] if "--json" in sys.argv else None
    cells = int(sys.argv[sys.argv.index("--cell") + 1]) if "--cell" in sys.argv else 12

    im = Image.open(src).convert("L")
    W, H = im.size
    px = im.load()

    # 白底约 250+；把 < 235 的算作「有墨」
    def ink(box):
        x0, y0, x1, y1 = box
        w = max(1, x1 - x0)
        h = max(1, y1 - y0)
        step = max(1, min(w, h) // 140)   # 抽样，避免慢
        n = 0
        tot = 0
        for y in range(y0, y1, step):
            for x in range(x0, x1, step):
                tot += 1
                if px[x, y] < 235:
                    n += 1
        return (n / tot) if tot else 0.0

    cw, ch = W // cells, H // cells
    grid = []
    flat = []
    for j in range(cells):
        row = []
        for i in range(cells):
            v = ink((i * cw, j * ch, min(W, (i + 1) * cw), min(H, (j + 1) * ch)))
            row.append(v)
            flat.append((v, i, j))
        grid.append(row)

    flat.sort()
    n = len(flat)
    p05 = flat[int(n * 0.05)][0]
    p50 = flat[int(n * 0.50)][0]
    p95 = flat[int(n * 0.95)][0]
    empties = [c for c in flat if c[0] < 0.004]
    hots = [c for c in flat if c[0] > max(0.30, p95)]
    mean = sum(v for v, _, _ in flat) / n
    # 变异系数：版面均衡度
    var = sum((v - mean) ** 2 for v, _, _ in flat) / n
    cv = (var ** 0.5) / mean if mean else 0

    print("图片 %s  网格 %dx%d  每格 %dx%d px" % (src, cells, cells, cw, ch))
    print("  墨量均值 %.3f  中位 %.3f  p95 %.3f  变异系数 %.2f" % (mean, p50, p95, cv))
    print("  空白格(<0.4%%) : %d / %d  (%.0f%%)" % (len(empties), n, 100.0 * len(empties) / n))
    print("  过热格        : %d / %d" % (len(hots), n))
    if empties:
        cells_s = sorted(empties, key=lambda c: (c[2], c[1]))
        print("  空白格分布（相对坐标 x,y）:")
        for v, i, j in cells_s[:16]:
            print("      (%.2f, %.2f)  墨 %.4f" % (i / cells, j / cells, v))
    if hots:
        print("  过热格（相对坐标）:")
        for v, i, j in sorted(hots, reverse=True)[:10]:
            print("      (%.2f, %.2f)  墨 %.3f" % (i / cells, j / cells, v))
    # 打印 ASCII 密度图，直接看形状
    ch_map = " .:-=+*#%@"
    print("  密度图（越右越密）:")
    for j in range(cells):
        line = ""
        for i in range(cells):
            v = grid[j][i]
            k = min(len(ch_map) - 1, int(v / max(0.001, p95) * (len(ch_map) - 1) * 0.9))
            line += ch_map[k]
        print("    |" + line + "|")

    res = {"png": src, "cells": cells, "mean": round(mean, 4), "p50": round(p50, 4),
           "p95": round(p95, 4), "cv": round(cv, 3),
           "empty_pct": round(100.0 * len(empties) / n, 1),
           "empty_cells": [[i, j] for v, i, j in empties],
           "hot_cells": [[i, j] for v, i, j in hots],
           "grid": [[round(x, 3) for x in row] for row in grid]}
    if out_json:
        with open(out_json, "w", encoding="utf-8") as fh:
            json.dump(res, fh, ensure_ascii=False, indent=1)
        print("  JSON -> %s" % out_json)
    return 0


if __name__ == "__main__":
    sys.exit(main())
