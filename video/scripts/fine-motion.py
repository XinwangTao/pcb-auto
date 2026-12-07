"""细粒度找「画面真的在变」的瞬间，用来把突发式重绘拼成连续运动。

为什么之前的窗口选择不够：EDA 的自动布线器是「算完一次、重绘一次」，所以屏幕在
两次重绘之间是**完全静止**的（逐帧相同）。我上一版按「1 秒 diff」挑窗口，挑中的
每一秒里虽然有过一次变化，但那 1 秒内的其余 0.25 秒采样全是静止的（实测段内
近静止占比 67%–87%）——观众看到的就是「卡住的布线图」。

这一遍按 0.2 秒步长扫源，只看**板子区域**（排除日志栏/状态栏的持续抖动），
输出所有 diff 超过阈值的瞬间，供剪辑时逐点取样。

用法：python fine-motion.py <src.mp4> <lo> <hi> <outdir>
"""
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

SRC = Path(sys.argv[1])
LO = float(sys.argv[2])
HI = float(sys.argv[3])
OUT = Path(sys.argv[4])
OUT.mkdir(parents=True, exist_ok=True)

# 板子区域（源 1600×1000）。只取画布内的板，含左右少量飞线。
BOX = (430, 95, 950, 800)
STEP = 0.2


def grab(t):
    p = OUT / "x.png"
    subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.2f}", "-i", str(SRC),
                    "-frames:v", "1", "-y", str(p)], check=True)
    im = Image.open(p).convert("L").crop(BOX)
    im = im.resize((im.width // 2, im.height // 2))
    return np.asarray(im, dtype=np.float32)


def main():
    t = LO
    prev, rows = None, []
    while t <= HI:
        cur = grab(t)
        if prev is not None:
            rows.append((t, float(np.abs(cur - prev).mean())))
        prev = cur
        t = round(t + STEP, 2)

    print(f"扫描 {LO}–{HI}s，步长 {STEP}s，共 {len(rows)} 个采样")
    if not rows:
        return 1
    vals = np.array([d for _, d in rows])
    print(f"diff: 中位 {np.median(vals):.3f}  均值 {vals.mean():.3f}  最大 {vals.max():.3f}")

    thr = 1.0
    hot = [(t, d) for t, d in rows if d >= thr]
    print(f"diff ≥ {thr} 的瞬间: {len(hot)} 个（占 {len(hot)/len(rows)*100:.0f}%）")

    # 把相邻热点聚成事件（间隔 ≤0.4s 视为同一次重绘）
    events, cur = [], []
    for t, d in hot:
        if cur and t - cur[-1][0] > 0.4:
            events.append(cur)
            cur = []
        cur.append((t, d))
    if cur:
        events.append(cur)

    print(f"\n聚成 {len(events)} 次「重绘事件」：")
    out_lines = []
    for i, ev in enumerate(events):
        a, b = ev[0][0], ev[-1][0]
        peak = max(d for _, d in ev)
        print(f"  #{i:02d}  {a:7.2f}–{b:7.2f}s  {len(ev):2d}点  峰值 {peak:6.2f}")
        out_lines.append(f"{a:.2f},{b:.2f},{peak:.3f}")

    (OUT / "events.csv").write_text("start,end,peak\n" + "\n".join(out_lines) + "\n", encoding="utf-8")
    print(f"\n写出 {OUT/'events.csv'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
