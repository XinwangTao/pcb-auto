"""把原理图 PNG 的指定区域裁出来放大，用于逐处核对版面缺陷。

为什么需要：整页 3659x2645 的图缩到能看全时，每处文字只有几个像素，判断不了
「这里是文字重叠还是一行字」。裁切+放大才能确认到底是哪一类缺陷，避免凭感觉改代码。

用法：python scripts/_crop.py <in.png> <outdir> <x0,y0,x1,y1>[;...] [scale]
退出码：0 成功 / 2 参数或读取问题
"""
import sys
import os
import fitz  # PyMuPDF，自带 Pixmap 处理

def main():
    if len(sys.argv) < 4:
        print("用法: python scripts/_crop.py <in.png> <outdir> <x0,y0,x1,y1>[;...] [scale]")
        return 2
    src, outdir, spec = sys.argv[1], sys.argv[2], sys.argv[3]
    scale = float(sys.argv[4]) if len(sys.argv) > 4 else 2.0
    os.makedirs(outdir, exist_ok=True)

    doc = fitz.open(src)
    page = doc[0]
    # 用 Pixmap 直接取页面图像，再按比例裁
    pix0 = page.get_pixmap()
    W, H = pix0.width, pix0.height
    print("源图 %dx%d" % (W, H))

    for i, part in enumerate(spec.split(';')):
        part = part.strip()
        if not part:
            continue
        x0, y0, x1, y1 = [float(v) for v in part.split(',')]
        # 传入坐标按 0..1 归一化会让调用方好写；>1 视为像素
        if max(x0, y0, x1, y1) <= 1.0:
            x0, x1 = x0 * W, x1 * W
            y0, y1 = y0 * H, y1 * H
        clip = fitz.Rect(x0, y0, x1, y1)
        pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), clip=clip)
        out = os.path.join(outdir, "crop-%02d.png" % (i + 1))
        pix.save(out)
        print("  %s  clip=(%.0f,%.0f,%.0f,%.0f) -> %dx%d  %s" % (
            part, x0, y0, x1, y1, pix.width, pix.height, out))
    return 0

if __name__ == "__main__":
    sys.exit(main())
