"""Measure real motion in a video: per-frame mean absolute difference, and the
fraction of frames that are effectively frozen.

Why: the pipeline records the EDA desktop with gdigrab, and AGENTS.md warns that
60-75% of those frames can be frozen because the browser cannot composite while the
API is writing primitives. A clip that "exists" is not a clip that "moves". This
measurement decides whether a recording is usable for a motion montage.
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
    return {
        "w": int(s["width"]), "h": int(s["height"]),
        "frames": int(s.get("nb_frames") or 0),
        "fps": s.get("r_frame_rate"), "dur": float(s.get("duration") or 0),
    }


def frames_gray(path: Path, w=160, h=90):
    """Decode the whole clip downscaled to w×h grey, as a list of arrays."""
    cmd = ["ffmpeg", "-v", "error", "-i", str(path),
           "-vf", f"scale={w}:{h}:flags=area", "-pix_fmt", "gray",
           "-f", "rawvideo", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    n = len(raw) // (w * h)
    return np.frombuffer(raw[: n * w * h], dtype=np.uint8).reshape(n, h, w).astype(np.int16)


def analyse(path: Path) -> dict:
    info = probe(path)
    f = frames_gray(path)
    if len(f) < 2:
        return {**info, "error": "too few frames"}
    d = np.abs(np.diff(f, axis=0)).mean(axis=(1, 2))  # per-transition mean abs diff
    # A frame is "frozen" when it barely differs from the previous one.
    # 0.6/255 is below the noise floor of an 8-bit re-encode but above a static UI.
    frozen = d < 0.6
    return {
        **info,
        "decoded": int(len(f)),
        "meanDiff": round(float(d.mean()), 3),
        "maxDiff": round(float(d.max()), 3),
        "frozenPct": round(float(frozen.mean() * 100), 1),
        "longestRun": int(max((len(list(g)) for k, g in __import__("itertools").groupby(frozen) if k), default=0)),
        "moving": bool(d.mean() > 1.5 and frozen.mean() < 0.5),
    }


if __name__ == "__main__":
    rows = []
    for a in sys.argv[1:]:
        p = Path(a)
        if not p.exists():
            print(f"MISSING {p}")
            continue
        r = analyse(p)
        rows.append((p.name, r))
        print(json.dumps({"file": p.name, **r}, ensure_ascii=False))
