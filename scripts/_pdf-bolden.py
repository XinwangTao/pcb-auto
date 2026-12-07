"""把 EDA 导出的原理图 PDF 里「0 宽发丝线」加粗成可见线宽。

## 为什么要这么做

EDA 导出的符号图形（红色的引脚框、器件轮廓）用的是 PDF 的 **0 宽描边**。
PDF 规范里 `0 w` 的含义是「当前输出设备能画出的最细线」—— 它**不随缩放变粗**：
屏幕上永远是 1 像素。所以「放大看」对这类线完全无效，这也正是
2026-12-06 用户反馈「红线、各种线太小完全看不清楚」而放大也救不回来的原因。

实测（d14b / A2，`_sch-weight-audit.py`）：
    0.00 pt  1107 条  (72%)   ← 全是符号图形，细到看不见
    0.72 pt   410 条  (27%)   ← 导线 / 总线
    2.16 pt    13 条  ( 0.9%) ← 功能块框

## 它改了什么、没改什么

只改内容流里的 `w`（line-width）操作数：
    · 线宽 < 0.5pt  → 0.60pt（0.21mm）
    · 0.5~0.8pt     → 0.85pt（0.30mm）
    · 其它（块框等）→ 原样
**文字一个字不动、坐标一个点不动、颜色不动。** 所以网表/几何/可打样性与本文件无关 ——
它只是「同一张图的另一种渲染」，用来读图和打印。

## 用法

python scripts/_pdf-bolden.py <in.pdf> <out.pdf> [--hairline 0.60] [--wire 0.85]
退出码 0 成功 / 2 参数或读取失败
"""
import re
import sys


def main():
    if len(sys.argv) < 3:
        print("用法: python scripts/_pdf-bolden.py <in.pdf> <out.pdf> "
              "[--hairline 0.60] [--wire 0.85]")
        return 2
    src, dst = sys.argv[1], sys.argv[2]
    hair = 0.60
    wire = 0.85
    if "--hairline" in sys.argv:
        hair = float(sys.argv[sys.argv.index("--hairline") + 1])
    if "--wire" in sys.argv:
        wire = float(sys.argv[sys.argv.index("--wire") + 1])

    try:
        import pymupdf as fitz
    except ImportError:
        import fitz

    doc = fitz.open(src)
    page = doc[0]
    # 同一个内容流可能被多页共享；这里单页原理图，但仍然按 xref 去重
    xrefs = list(page.get_contents())
    total_w = 0
    changed = 0
    hist = {}

    # `w` 操作符：`<num> w`。不能误伤 `W`（裁剪路径）和 `W*`，所以只匹配小写 w 且后接空白/边界。
    pat = re.compile(rb"(?<![\d.])(\d+(?:\.\d*)?|\.\d+)\s+w(?=[\s\]/<(]|$)")

    def repl(m):
        nonlocal changed
        old = float(m.group(1))
        hist[old] = hist.get(old, 0) + 1
        if old < 0.001:
            new = hair
        elif old < 0.5:
            new = hair
        elif old < 0.8:
            new = wire
        else:
            return m.group(0)
        changed += 1
        return ("%g w" % new).encode()

    for x in xrefs:
        data = doc.xref_stream(x)
        if not data:
            continue
        total_w += 1
        new = pat.sub(repl, data)
        if new != data:
            doc.update_stream(x, new)

    doc.save(dst, garbage=3, deflate=True)
    doc.close()

    print("in  %s" % src)
    print("out %s" % dst)
    print("  改写的内容流： %d 个" % total_w)
    print("  被加粗的线宽操作数： %d 个" % changed)
    print("  原线宽直方图：")
    for w, n in sorted(hist.items()):
        tag = "→ %.2fpt" % (hair if w < 0.5 else wire) if w < 0.8 else "原样"
        print("     %6.2f pt  %5d 条   %s" % (w, n, tag))
    return 0


if __name__ == "__main__":
    sys.exit(main())
