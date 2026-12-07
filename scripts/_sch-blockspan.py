"""离线量「块摆放的连通性代价」——在改代码之前先算清楚值不值得改。

## 为什么要先量

用户看到的是「绿色导线横贯整页」（最长 853pt ≈ 半页宽）。
我试过两种「改布线」的办法，都把网表搞坏了（见 pipeline3.js 里的记录）。
在猜第三种之前，先把问题量化：

- 13 个功能块，每个块含哪几个器件（从 PDF 的框几何反推，与构建日志一致）
- 块与块之间共享几根网（设计 JSON 是权威）
- 块当前在 x 方向的位置
- 于是可以算：**每条跨块连线要跨越多少距离**，以及「按连通性重排」后能省多少

这个脚本只读不写，跑一次几秒，不用等 15 分钟的构建。

用法：python scripts/_sch-blockspan.py <Schematic.pdf> <design.json> [--json o.json]
退出码 0 / 2
"""
import json
import sys
import re


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if len(args) < 2:
        print("用法: python scripts/_sch-blockspan.py <Schematic.pdf> <design.json> [--json o.json]")
        return 2
    pdf, design = args[0], args[1]
    out_json = sys.argv[sys.argv.index("--json") + 1] if "--json" in sys.argv else None

    try:
        import pymupdf as fitz
    except ImportError:
        import fitz

    # ---------- 1. 从 PDF 反推每块含哪些器件 ----------
    import subprocess
    # __file__ = scripts/_sch-blockspan.py，所以父目录就是 scripts/，不要再拼 "scripts/"。
    # （上一版拼成 scripts/scripts/... 导致子进程静默失败，只在末尾报「读不到结果」。）
    herd = __file__.rsplit("\\", 1)[0].rsplit("/", 1)[0]
    boxc = f"{herd}/_sch-box-content.py"
    tmp = (out_json or "boxspan") + ".boxes.json"
    subprocess.run([sys.executable, boxc, pdf, "--json", tmp], capture_output=True, text=True)
    try:
        boxes = json.load(open(tmp, encoding="utf-8")).get("rows") or []
    except Exception as e:
        print(f"读不到框内容对账结果: {e}")
        return 2

    # ---------- 2. 设计 JSON：器件 → 网 ----------
    D = json.load(open(design, encoding="utf-8"))
    des2nets = {}
    net2des = {}
    for c in D.get("connections", []):
        if len(c) < 3:
            continue
        d, net = str(c[0]), str(c[2])
        des2nets.setdefault(d, set()).add(net)
        net2des.setdefault(net, set()).add(d)

    # ---------- 3. 块与块之间共享的网 ----------
    # 【分母必须是「真的会画成导线」的网】
    # 第一版把 GND/3V3/VM 也算了进去，于是每个块都和每个块"共享 2 个网"，
    # 贪心重排算出「比现在差 289%」—— 而 GND/3V3 走的是电源标志、根本不画线。
    # 本仓库只有 **2 引脚且非电源** 的网才会被 routeWires 布线（35 个），
    # 所以跨块连线的代价只能按这一类算。这也是「分母定义错，结论会反号」的实例。
    RAIL = re.compile(r'^(GND|VSS|AGND|DGND|VCC|VDD|3V3|3\.3V|5V|5VOUT|VM|VBUS|VIN|VBAT|VOUT|VREG)$', re.I)
    des2box = {}
    for b in boxes:
        for d in b["designators"]:
            des2box[d] = b["idx"]
    span = {}
    wired_nets = []
    for net, ds in net2des.items():
        if RAIL.match(net) or len(ds) != 2:
            continue
        wired_nets.append(net)
        bs = sorted({des2box[d] for d in ds if d in des2box})
        for i in range(len(bs)):
            for j in range(i + 1, len(bs)):
                k = (bs[i], bs[j])
                span.setdefault(k, []).append(net)

    bx = {b["idx"]: (b["bbox"][0], b["bbox"][2], b.get("label", ""), b.get("n_des", 0))
          for b in boxes}
    order = sorted(bx, key=lambda i: bx[i][0])

    print(f"文件 {pdf}")
    print(f"  块 {len(boxes)} 个；会画成导线的 2 脚非电源网 {len(wired_nets)} 个，其中跨块 {sum(1 for v in span.values() for _ in v)} 条")
    print()
    print("  块在页面上的横向顺序（左→右）：")
    for i in order:
        x0, x1, lab, nd = bx[i]
        print("    #%-2d %-14s x %6.0f~%-6.0f  %d 件" % (i, lab, x0, x1, nd))
    print()
    print("  跨块连线明细（共享网数降序）—— 「跨度」= 两块中心 x 的距离：")
    rows = []
    for (a, b), nets in span.items():
        ca = (bx[a][0] + bx[a][1]) / 2
        cb = (bx[b][0] + bx[b][1]) / 2
        rows.append((abs(ca - cb), a, b, len(nets), nets))
    rows.sort(reverse=True)
    tot = 0.0
    for dist, a, b, k, nets in rows:
        tot += dist * k
        print("    %6.0f pt × %d 网 = %8.0f   #%d %s  ↔  #%d %s   %s"
              % (dist, k, dist * k, a, bx[a][2], b, bx[b][2], ",".join(sorted(nets)[:6])))
    print()
    print("  【当前摆法】Σ(跨度 × 网数) = %.0f pt·网" % tot)

    # ---------- 4. 贪心重排能省多少 ----------
    # 只算「如果按连通性把块排成一条链，总代价会降到多少」，不落到具体坐标。
    adj = {}
    for (a, b), nets in span.items():
        adj.setdefault(a, {}).setdefault(b, len(nets))
        adj.setdefault(b, {}).setdefault(a, len(nets))
    wid = {i: (bx[i][1] - bx[i][0]) for i in bx}
    start = max(bx, key=lambda i: bx[i][3] or 0)
    seq = [start]
    left = set(bx) - {start}
    while left:
        best, score = None, -1
        for cand in left:
            s = sum(adj.get(cand, {}).get(p, 0) for p in seq[-2:])
            if s > score:
                score, best = s, cand
        seq.append(best)
        left.discard(best)
    # 按顺序累加宽度得到中心 x
    cx = {}
    cur = 0.0
    for i in seq:
        cx[i] = cur + wid[i] / 2
        cur += wid[i] + 80
    gtot = 0.0
    for (a, b), nets in span.items():
        gtot += abs(cx[a] - cx[b]) * len(nets)
    print("  【按连通性重排后】Σ(跨度 × 网数) ≈ %.0f pt·网   （降低 %.0f%%）"
          % (gtot, 100 * (1 - gtot / tot) if tot else 0))
    print("    建议顺序: " + " → ".join(f"#{i}{bx[i][2]}" for i in seq))

    if out_json:
        json.dump({"pdf": pdf, "boxes": boxes,
                   "pairs": [{"a": a, "b": b, "nets": n, "dist": d} for d, a, b, n, _ in rows],
                   "current_cost": round(tot), "greedy_cost": round(gtot),
                   "suggested_order": seq}, open(out_json, "w", encoding="utf-8"),
                  ensure_ascii=False, indent=1)
        print(f"  JSON -> {out_json}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

