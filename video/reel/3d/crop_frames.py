"""Crop the turntable frames to one fixed window around the board.

Why: the renderer frames a fixed orbit, so every PNG is 1080x1440 with most of it
transparent.  Dropping that padding is what makes the board readable in the film — but the
crop MUST be identical for every frame, otherwise the board would jump as the crop follows
it.  So the window is the union of the alpha bounding boxes over all frames, plus a small
pad, computed once and reused.

Writes the cropped frames in place (originals kept as `raw/f0000.png` …) and updates
turntable.json with the crop so the Remotion side can size the image by aspect alone.
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import numpy as np
from PIL import Image


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dir", required=True, help="frame directory")
    ap.add_argument("--alpha", type=int, default=8, help="alpha threshold for 'board pixel'")
    ap.add_argument("--pad", type=float, default=0.03, help="padding as a fraction of the box")
    ap.add_argument("--keep-raw", action="store_true", default=True)
    args = ap.parse_args()

    d = Path(args.dir)
    files = sorted(d.glob("f*.png"))
    if not files:
        raise SystemExit(f"no frames in {d}")

    x0 = y0 = 10 ** 9
    x1 = y1 = -1
    for f in files:
        a = np.asarray(Image.open(f))[:, :, 3]
        ys, xs = np.where(a > args.alpha)
        if not len(ys):
            raise SystemExit(f"{f.name}: fully transparent frame")
        x0 = min(x0, int(xs.min())); x1 = max(x1, int(xs.max()))
        y0 = min(y0, int(ys.min())); y1 = max(y1, int(ys.max()))

    bw, bh = x1 - x0 + 1, y1 - y0 + 1
    padx = int(round(bw * args.pad)); pady = int(round(bh * args.pad))
    raw0 = files[0]
    iw, ih = Image.open(raw0).size
    cx0 = max(0, x0 - padx); cy0 = max(0, y0 - pady)
    cx1 = min(iw - 1, x1 + padx); cy1 = min(ih - 1, y1 + pady)
    box = (cx0, cy0, cx1 + 1, cy1 + 1)

    raw = d / "raw"
    raw.mkdir(exist_ok=True)
    moved = 0
    for f in files:
        dest = raw / f.name
        if not dest.exists():
            shutil.move(str(f), str(dest))
            moved += 1
        Image.open(dest).crop(box).save(f, optimize=True)

    meta = {
        "sourceSize": [iw, ih],
        "unionBBox": [x0, y0, x1 + 1, y1 + 1],
        "cropBox": list(box),
        "size": [box[2] - box[0], box[3] - box[1]],
        "aspect": round((box[2] - box[0]) / (box[3] - box[1]), 5),
        "frames": len(files),
        "movedToRaw": moved,
        "padPct": args.pad,
    }
    print(json.dumps(meta, ensure_ascii=False, indent=2))

    tj = d.parent / "turntable.json"
    if tj.exists():
        doc = json.loads(tj.read_text(encoding="utf-8"))
        doc["crop"] = meta
        tj.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[ok] crop recorded in {tj}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
