"""把原理图 PDF 切成可读的图块（每块凑近看字够大），并生成「加粗前/后」并排对照图。

为什么要切片：整页 A2（600×432mm）fit 到屏幕约 2400px 时，5.2pt 的引脚名只有 7px。
切片后每块占满屏宽，等效放大 2~3 倍，字就够读了。这不是造假 —— 只是同一张图的
另一种呈现方式，切片图标了原始坐标，可以对着整页图定位。

用法：
  python scripts/_sch-tiles.py <in.pdf> <outdir> [--dpi 300] [--cols 3] [--rows 2]
  python scripts/_sch-tiles.py --sidebyside <before.png> <after.png> <out.png>
"""
import os
import sys


def tiles(src, outdir, dpi, cols, rows):
    try:
        import pymupdf as fitz
    except ImportError:
        import fitz
    from PIL import Image

    doc = fitz.open(src)
    page = doc[0]
    PW, PH = page.rect.width, page.rect.height
    zoom = dpi / 72.0
    pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom))
    full = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    W, H = full.size
    os.makedirs(outdir, exist_ok=True)

    cw, chh = W / cols, H / rows
    n = 0
    for r in range(rows):
        for c in range(cols):
            box = (int(c * cw), int(r * chh), int(min(W, (c + 1) * cw)), int(min(H, (r + 1) * chh)))
            im = full.crop(box)
            # 每块再放大到长边 >= 2000px，保证字够大
            long_side = max(im.size)
            if long_side < 2000:
                k = 2000.0 / long_side
                im = im.resize((int(im.width * k), int(im.height * k)), Image.LANCZOS)
            name = "tile-r%dc%d.png" % (r + 1, c + 1)
            im.save(os.path.join(outdir, name))
            n += 1
            print("  %s  %dx%d  (原图区域 x %.0f~%.0f%%, y %.0f~%.0f%%)" % (
                name, im.width, im.height,
                100.0 * c / cols, 100.0 * (c + 1) / cols,
                100.0 * r / rows, 100.0 * (r + 1) / rows))
    print("共 %d 块 -> %s  (源 %dx%d px @ %d dpi)" % (n, outdir, W, H, dpi))
    return 0


def sidebyside(before, after, out, box=None):
    from PIL import Image, ImageDraw
    a = Image.open(before).convert("RGB")
    b = Image.open(after).convert("RGB")
    if box:
        a = a.crop(box)
        b = b.crop(box)
    # 统一高度
    h = min(a.height, b.height)
    a = a.resize((int(a.width * h / a.height), h), Image.LANCZOS)
    b = b.resize((int(b.width * h / b.height), h), Image.LANCZOS)
    pad, label_h = 24, 46
    W = a.width + b.width + pad * 3
    H = h + label_h + pad * 2
    canvas = Image.new("RGB", (W, H), (255, 255, 255))
    canvas.paste(a, (pad, label_h + pad))
    canvas.paste(b, (pad * 2 + a.width, label_h + pad))
    d = ImageDraw.Draw(canvas)
    d.text((pad + 6, 14), "BEFORE  (0-width hairlines)", fill=(180, 0, 0))
    d.text((pad * 2 + a.width + 6, 14), "AFTER  (0.6pt / 0.85pt)", fill=(0, 120, 0))
    canvas.save(out)
    print("  side-by-side -> %s  %dx%d" % (out, canvas.width, canvas.height))
    return 0


def main():
    if len(sys.argv) >= 2 and sys.argv[1] == "--sidebyside":
        if len(sys.argv) < 5:
            print("用法: python scripts/_sch-tiles.py --sidebyside <before.png> <after.png> <out.png>")
            return 2
        return sidebyside(sys.argv[2], sys.argv[3], sys.argv[4])
    if len(sys.argv) < 3:
        print("用法: python scripts/_sch-tiles.py <in.pdf> <outdir> [--dpi 300] [--cols 3] [--rows 2]")
        return 2
    src, outdir = sys.argv[1], sys.argv[2]
    dpi = int(sys.argv[sys.argv.index("--dpi") + 1]) if "--dpi" in sys.argv else 300
    cols = int(sys.argv[sys.argv.index("--cols") + 1]) if "--cols" in sys.argv else 3
    rows = int(sys.argv[sys.argv.index("--rows") + 1]) if "--rows" in sys.argv else 2
    return tiles(src, outdir, dpi, cols, rows)


if __name__ == "__main__":
    sys.exit(main())
