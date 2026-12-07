"""量「画布区域」的真实边界：不靠我眼睛，靠全片逐行活动度 + 单帧亮度结构。

两种量法互相印证：
  1) 全片逐行改动像素量（活动度）—— 画布里的走线/布局在动，背景虚化不动。
     所以「有活动」的行区间 ≈ 画布纵向范围（顶栏/字幕另有明显峰，能区分开）。
  2) 单帧逐行「非背景」判据 —— 背景是模糊暗色，画布是一块深色+细网格矩形，
     用逐行亮度的阶跃找画布上下边缘。
输出 JSON + 人读表格，写入 seg/motion/。
"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

import numpy as np

import eda_metrics as M

HERE = Path(__file__).resolve().parent          # pcb-auto/video/reel/seg
SRC = HERE.parents[1] / "out" / "v9-074907.mp4"  # pcb-auto/video/out/...
OUT = HERE / "motion"
SRC_REL = "pcb-auto/video/out/v9-074907.mp4"
FULL_W, FULL_H = 1080, 1920


def still_gray(path: Path, t: float) -> np.ndarray:
    cmd = [M.FFMPEG, "-v", "error", "-ss", f"{t}", "-i", str(path),
           "-frames:v", "1", "-pix_fmt", "gray", "-f", "rawvideo", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    return np.frombuffer(raw[: FULL_W * FULL_H], dtype=np.uint8).reshape(FULL_H, FULL_W)


def segments(mask: np.ndarray, min_len: int = 8):
    """连续 True 的区间 [(start, end_exclusive, len)]。"""
    out, start = [], None
    for i, v in enumerate(mask):
        if v and start is None:
            start = i
        elif not v and start is not None:
            if i - start >= min_len:
                out.append((start, i, i - start))
            start = None
    if start is not None and len(mask) - start >= min_len:
        out.append((start, len(mask), len(mask) - start))
    return out


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    res = M.scan(SRC, w=270, h=480, bands=M.BANDS)
    prof = np.asarray(res["profile"])                      # (480,) 每行平均变动像素占比
    # 换算回 1920 高的行号
    prof_full = np.repeat(prof, 4)[:FULL_H]
    # 活动行阈值：取最大值的 6%
    thresh = max(prof_full.max() * 0.06, 0.0004)
    active = prof_full > thresh
    segs = segments(active, min_len=16)

    # 单帧结构：取画布中段与首段各一帧，逐行亮度
    rows_report = {}
    for tag, t in (("t03", 3.0), ("t13", 13.0), ("t20", 20.0)):
        g = still_gray(SRC, t)
        row_luma = g.mean(axis=1)
        row_std = g.std(axis=1)
        rows_report[tag] = {
            "row_luma": [round(float(v), 2) for v in row_luma],
            "row_std": [round(float(v), 2) for v in row_std],
        }

    payload = {
        "source": SRC_REL, "frames": res["frames"],
        "active_threshold": round(float(thresh), 5),
        "active_row_segments_1920": [
            {"y0": int(a), "y1": int(b), "h": int(c),
             "mean_activity_pct": round(float(prof_full[a:b].mean() * 100), 3)}
            for a, b, c in segs
        ],
        "row_activity_pct": [round(float(v) * 100, 4) for v in prof_full],
        "stills": rows_report,
    }
    (OUT / "bounds-v9.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")

    print("== 全片逐行活动度（y 为 1920 高源帧行号）==")
    print(f"阈值 {thresh:.5f}  (峰值 {prof_full.max():.5f})")
    for a, b, c in segs:
        print(f"  活动带 y={a:4d}..{b:4d}  h={c:4d}  平均活动 {prof_full[a:b].mean()*100:.4f}%")
    print("\n== 每 40 行活动度（% ，1920 高）==")
    for y in range(0, FULL_H, 40):
        band = prof_full[y:y + 40]
        bar = "#" * int(min(60, band.mean() * 100 * 400))
        print(f"  y={y:4d}-{y+40:4d} {band.mean()*100:7.4f} {bar}")
    print("\n== 单帧逐行亮度（抽点，判画布上下边缘）==")
    for tag, rep in rows_report.items():
        lum = rep["row_luma"]
        print(f"  {tag}: " + " ".join(f"{y}:{lum[y]:.1f}" for y in
                                      (0, 100, 300, 400, 500, 560, 600, 620, 640,
                                       700, 900, 1100, 1180, 1200, 1220, 1260,
                                       1400, 1580, 1620, 1660, 1700, 1760, 1800, 1900)))
    print(f"\n写出 {OUT/'bounds-v9.json'}")


if __name__ == "__main__":
    main()
