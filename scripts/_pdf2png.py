"""把产物里的 PDF 光栅化成 PNG，用于给用户看。

为什么不用 EDA 的画布截图：截图受窗口像素限制（实测 737x410），整页原理图会被裁掉边缘，
而且看不出全貌。Schematic.pdf / Board.pdf 是 EDA 自己导出的矢量 PDF，用 PyMuPDF 按 DPI
渲染能拿到完整整页，且尺寸可控。

用法：python scripts/_pdf2png.py <in.pdf> <out.png> [dpi]
退出码：0 成功 / 2 参数或读取问题
"""
import sys
import fitz

def main():
    if len(sys.argv) < 3:
        print("用法: python scripts/_pdf2png.py <in.pdf> <out.png> [dpi]")
        return 2
    src, dst = sys.argv[1], sys.argv[2]
    dpi = int(sys.argv[3]) if len(sys.argv) > 3 else 200
    doc = fitz.open(src)
    if doc.page_count == 0:
        print("PDF 没有页")
        return 2
    # 只渲染第一页（EDA 导出的是单页）
    page = doc[0]
    rect = page.rect
    zoom = dpi / 72.0
    mat = fitz.Matrix(zoom, zoom)
    pix = page.get_pixmap(matrix=mat, alpha=False)
    pix.save(dst)
    print("in=%s page=%.1fx%.1fpt dpi=%d -> out=%s %dx%d" % (
        src, rect.width, rect.height, dpi, dst, pix.width, pix.height))
    return 0

if __name__ == "__main__":
    sys.exit(main())
