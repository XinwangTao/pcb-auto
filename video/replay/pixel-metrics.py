#!/usr/bin/env python3
"""pixel-metrics.py · 无视觉能力时的画面度量（PIL + numpy），不是审美判断。

用法：
  python video/replay/pixel-metrics.py <png> [<png> ...]
  python video/replay/pixel-metrics.py --safe-top 150 --safe-bottom 220 <png> ...

输出（每个文件）：
  size / bytes / mean luminance / max luminance / unique colors
  ink@12 ink@30 ink@60 ink@120 —— 亮度超过该阈值的像素占比（背景底纹 ≈ 12–28）
  safe-top / safe-bottom —— 顶部/底部危险带里 >40 亮度的像素数（竖屏安全区）
  edge —— 最外 4px 里 >40 亮度的像素数（检查是否被裁切）
每两个相邻文件之间：mean abs diff（0–255 RGB 均值）+ 差异 >8 的像素占比。

退出码恒为 0：这是量具，不是闸门；判定逻辑在 check-replay.mjs 与验收命令里。
"""
import sys
import os
import numpy as np
from PIL import Image


def parse_args(argv):
    safe_top, safe_bottom = 0, 0
    files = []
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--safe-top":
            i += 1
            safe_top = int(argv[i])
        elif a == "--safe-bottom":
            i += 1
            safe_bottom = int(argv[i])
        elif a in ("-h", "--help"):
            print(__doc__)
            sys.exit(0)
        else:
            files.append(a)
        i += 1
    return files, safe_top, safe_bottom


def load(path):
    im = Image.open(path).convert("RGB")
    arr = np.asarray(im).astype(np.float32)
    return im, arr


def metrics(path, safe_top, safe_bottom):
    im, arr = load(path)
    lum = arr.mean(axis=2)
    h, w = lum.shape
    out = {
        "file": os.path.basename(path),
        "size": f"{w}x{h}",
        "bytes": os.path.getsize(path),
        "mean": float(lum.mean()),
        "max": float(lum.max()),
        "colors": int(len(np.unique(arr.reshape(-1, 3), axis=0))),
    }
    for th in (12, 30, 60, 120):
        out[f"ink@{th}"] = float((lum > th).mean() * 100)
    if safe_top > 0:
        out["safe-top>40"] = int((lum[: min(safe_top, h), :] > 40).sum())
    if safe_bottom > 0:
        out["safe-bottom>40"] = int((lum[max(0, h - safe_bottom) :, :] > 40).sum())
    band = 4
    edge = np.concatenate(
        [
            lum[:band, :].ravel(),
            lum[-band:, :].ravel(),
            lum[:, :band].ravel(),
            lum[:, -band:].ravel(),
        ]
    )
    out["edge>40"] = int((edge > 40).sum())
    return out, arr


def main():
    files, safe_top, safe_bottom = parse_args(sys.argv[1:])
    if not files:
        print(__doc__)
        return
    prev = None
    for p in files:
        m, arr = metrics(p, safe_top, safe_bottom)
        parts = [f"{k}={v}" for k, v in m.items() if k != "file"]
        print(f"{m['file']}\n  " + "  ".join(parts))
        if prev is not None:
            d = np.abs(arr - prev)
            print(
                f"  diff vs previous: mean_abs={float(d.mean()):.3f}  "
                f"pixels_>8={float((d.mean(axis=2) > 8).mean() * 100):.2f}%"
            )
        prev = arr


if __name__ == "__main__":
    main()
