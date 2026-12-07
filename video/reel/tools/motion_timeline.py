"""按时间桶统计运动分布：找出「活跃段」与「静止段」，供时间压缩（time-lapse）剪辑用。

为什么需要：SolidWorks 建模过程是**爆发式**的 —— AI 发一条 MCP 命令，SW 计算若干秒
（画面完全静止），然后几何一次性出现。均匀倍速的结果是「大部分帧仍然相同」，
观感像幻灯片。正确做法是：静止段狠压、活跃段保留，做成 time-lapse。

输出：每 bucket 秒一行的活跃度，以及总活跃时长占比。
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np


def frames_gray(path: Path, w=320, h=180):
    cmd = ["ffmpeg", "-v", "error", "-i", str(path),
           "-vf", f"scale={w}:{h}:flags=area", "-pix_fmt", "gray",
           "-f", "rawvideo", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    n = len(raw) // (w * h)
    return np.frombuffer(raw[: n * w * h], dtype=np.uint8).reshape(n, h, w).astype(np.int16)


def probe(path: Path) -> dict:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=width,height,r_frame_rate,duration",
         "-of", "json", str(path)],
        capture_output=True, text=True, check=True).stdout
    s = json.loads(out)["streams"][0]
    return {"w": int(s["width"]), "h": int(s["height"]),
            "fps": s.get("r_frame_rate"), "dur": float(s.get("duration") or 0)}


def main() -> int:
    path = Path(sys.argv[1])
    bucket = float(sys.argv[2]) if len(sys.argv) > 2 else 5.0
    info = probe(path)
    f = frames_gray(path)
    d = np.abs(np.diff(f, axis=0))
    changed = (d > 8).mean(axis=(1, 2)) > 0.0005     # bool per transition
    fps = 30.0
    bf = max(1, int(round(bucket * fps)))
    rows = []
    t = 0.0
    for i in range(0, len(changed), bf):
        chunk = changed[i:i + bf]
        rows.append({
            "t0": round(i / fps, 2), "t1": round((i + len(chunk)) / fps, 2),
            "activePct": round(float(chunk.mean() * 100), 1),
        })
    active = [r for r in rows if r["activePct"] >= 20]
    idle = [r for r in rows if r["activePct"] < 5]
    total_active_s = sum((r["t1"] - r["t0"]) * r["activePct"] / 100 for r in rows)
    print(json.dumps({
        "file": path.name, **info,
        "bucketSec": bucket,
        "buckets": len(rows),
        "activeBucketsPct": round(100.0 * len(active) / len(rows), 1),
        "idleBucketsPct": round(100.0 * len(idle) / len(rows), 1),
        "effectiveActiveSec": round(total_active_s, 1),
        "timeline": rows,
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
