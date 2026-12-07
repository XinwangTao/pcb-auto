"""比 measure_motion.py 更准的运动判据：**变化像素占比**，不是全帧平均差。

为什么换：UI 里画一条走线只改变画面很小一块，全帧平均差会被大片静止背景稀释成
「看起来没动」。真正该问的是「有多少比例的像素在这一帧里真的变了」。

输出：
  changedPct  相邻帧中 |diff|>8 的像素占比（全片均值）
  movingPct   有多少比例的帧其 changedPct > 0.05%（即「画面确实更新了」）
  frozenRun   最长连续「几乎无变化」帧数
  progressPct 首帧与末帧的差异（整片到底前进了多少）
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np


def probe(path: Path) -> dict:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=width,height,nb_frames,r_frame_rate,duration",
         "-of", "json", str(path)],
        capture_output=True, text=True, check=True).stdout
    s = json.loads(out)["streams"][0]
    return {"w": int(s["width"]), "h": int(s["height"]),
            "frames": int(s.get("nb_frames") or 0),
            "fps": s.get("r_frame_rate"), "dur": float(s.get("duration") or 0)}


def frames_gray(path: Path, w=320, h=180):
    cmd = ["ffmpeg", "-v", "error", "-i", str(path),
           "-vf", f"scale={w}:{h}:flags=area", "-pix_fmt", "gray",
           "-f", "rawvideo", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    n = len(raw) // (w * h)
    return np.frombuffer(raw[: n * w * h], dtype=np.uint8).reshape(n, h, w).astype(np.int16)


def runs(flags):
    best = cur = 0
    for f in flags:
        cur = cur + 1 if f else 0
        best = max(best, cur)
    return best


def analyse(path: Path, px_delta=8, min_changed=0.0005) -> dict:
    info = probe(path)
    f = frames_gray(path)
    if len(f) < 3:
        return {**info, "error": "too few frames"}
    d = np.abs(np.diff(f, axis=0))
    changed = (d > px_delta).mean(axis=(1, 2))          # per-transition changed-pixel fraction
    frozen = changed < min_changed
    progress = float((np.abs(f[-1] - f[0]) > px_delta).mean() * 100)
    return {
        **info,
        "decoded": int(len(f)),
        "changedPct": round(float(changed.mean() * 100), 3),
        "changedMax": round(float(changed.max() * 100), 3),
        "movingPct": round(float((~frozen).mean() * 100), 1),
        "frozenRun": runs(frozen),
        "progressPct": round(progress, 2),
        "usable": bool((~frozen).mean() > 0.6 and progress > 0.5),
    }


if __name__ == "__main__":
    for a in sys.argv[1:]:
        p = Path(a)
        if not p.exists():
            print(json.dumps({"file": Path(a).name, "error": "missing"}, ensure_ascii=False))
            continue
        print(json.dumps({"file": p.name, **analyse(p)}, ensure_ascii=False), flush=True)
