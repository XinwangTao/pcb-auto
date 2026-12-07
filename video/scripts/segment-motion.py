"""逐段核对：每段的「内部运动量」够不够。

verify-motion 只看「有没有连续静止 ≥3s」，会漏掉一种情况：某段整体在动，但动的是
鼠标/滚动条，而**用户要看的主体**（走线、代码）没变。所以这里再按段统计：
  段内平均 diff、最小 diff、以及「几乎不动」的采样占比

对布线/覆铜段，主体是板子区域；对代码段，主体是文字区。
"""
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

VID = Path(sys.argv[1])
SCRIPT = Path(sys.argv[2])
OUT = VID.parent / "_segmotion"
OUT.mkdir(parents=True, exist_ok=True)


def durations():
    text = SCRIPT.read_text(encoding="utf-8")
    # 【正则必须容忍 `to: null`】a5-full 用了 `to: null`（整段用源文件时长），
    # 原来的 `to: ([\d.]+)` 匹配不上它，于是 `id` 与 `from/to` 错配到下一段 —— 结果是
    # 段名整体后移一位，测量表里的每一行都标着别人的名字（实测 15 段只出 14 行）。
    # 这种错最危险：数字看着正常，指的东西却不对。
    spans = re.findall(r"id: '([\w-]+)'[^}]*?from: ([\d.]+), to: ([\d.]+|null)", text, re.S)
    segdir = VID.parent / "_seg"
    files = sorted(segdir.glob("*.mp4"))
    marks, t = [], 0.0
    for i, (sid, a, b) in enumerate(spans):
        if i < len(files):
            d = float(subprocess.run(
                ["ffprobe", "-v", "error", "-show_entries", "format=duration",
                 "-of", "csv=p=0", str(files[i])], capture_output=True, text=True,
                check=True).stdout.strip())
        else:
            d = float(b) - float(a)
        marks.append((sid, round(t, 3), round(t + d, 3)))
        t += d
    return marks


def grab(t):
    p = OUT / "x.png"
    subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.2f}", "-i", str(VID),
                    "-frames:v", "1", "-y", str(p)], check=True)
    im = Image.open(p).convert("L")
    im = im.crop((0, 0, im.width, im.height - 260))   # 去掉字幕带
    im = im.resize((216, 340))
    return np.asarray(im, dtype=np.float32)


def main():
    marks = durations()
    print(f"{'段':<12}{'区间':>16}{'均diff':>9}{'最小':>8}{'近静止%':>9}")
    bad = []
    for sid, a, b in marks:
        times = [a + i * 0.25 for i in range(max(2, int((b - a) * 4)))]
        prev, ds = None, []
        for t in times:
            cur = grab(min(t, b - 0.05))
            if prev is not None:
                ds.append(float(np.abs(cur - prev).mean()))
            prev = cur
        if not ds:
            continue
        still_pct = sum(1 for d in ds if d < 0.15) / len(ds) * 100
        flag = ' <<<' if still_pct > 50 else ''
        print(f"{sid:<12}{a:6.1f}-{b:6.1f}{np.mean(ds):9.2f}{min(ds):8.2f}{still_pct:8.0f}%{flag}")
        if still_pct > 50:
            bad.append((sid, still_pct))
    print(f"\n内部近静止 >50% 的段：{len(bad)} 个")
    for sid, p in bad:
        print(f"  {sid}  {p:.0f}%")
    return 0


if __name__ == "__main__":
    sys.exit(main())
