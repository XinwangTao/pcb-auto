"""Identify which Board.pdf page is the assembly/silkscreen plot for the V5 board.

Renders every page at low dpi and reports size + grey histogram, so the artwork page
can be picked by evidence (the plot encodes mask/copper/silk as three grey levels),
not by guessing "page 4".

Run:  F:\\ANACONDA\\1\\python.exe probe_board_pdf.py <Board.pdf> <outdir>
"""
import json
import sys
from pathlib import Path

import fitz  # PyMuPDF
import numpy as np
from PIL import Image

def main() -> int:
    pdf = Path(sys.argv[1])
    out = Path(sys.argv[2]); out.mkdir(parents=True, exist_ok=True)
    doc = fitz.open(pdf)
    rep = {"pdf": str(pdf), "pages": doc.page_count, "rows": []}
    for i, page in enumerate(doc):
        r = page.rect
        pix = page.get_pixmap(dpi=150)
        arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
        g = arr[:, :, :3].mean(axis=2)
        hist = np.histogram(g, bins=16, range=(0, 256))[0].tolist()
        # dominant grey levels (coarse)
        top = sorted(
            ((int(b * 16 + 8), int(c)) for b, c in enumerate(hist)),
            key=lambda t: -t[1],
        )[:5]
        p = out / f"page{i+1}-150dpi.png"
        Image.fromarray(np.clip(arr[:, :, :3], 0, 255).astype(np.uint8)).save(p)
        rep["rows"].append({
            "page": i + 1,
            "pt": [round(r.width, 2), round(r.height, 2)],
            "px150": [pix.width, pix.height],
            "nonwhite_pct": round(float((g < 245).mean() * 100), 2),
            "levels_top5": top,
            "file": p.name,
        })
    print(json.dumps(rep, ensure_ascii=False, indent=2))
    return 0

if __name__ == "__main__":
    sys.exit(main())
