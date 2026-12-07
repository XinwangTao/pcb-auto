"""共享度量：逐帧「变化像素占比」（changed-pixel fraction）。

判据与 `reel/tools/measure_motion2.py` 同一套：
  相邻帧灰度差 |diff| > px_delta(8) 的像素占比 = 该帧真的「更新了」多少画面。
不同点：这里改成**流式解码**（不把整片塞进内存），并支持**分区域**统计
（顶部 STEP 条 / 画布 / 底部字幕条），这样才能回答「动的到底是画布还是 UI」。

只读度量，不写任何东西。所有路径用相对路径，ffmpeg 从 PATH 取。
"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

import numpy as np

FFMPEG = "ffmpeg"
FFPROBE = "ffprobe"

# 区域带（以 1080x1920 源帧的归一化 y 比例给出，扫描时按实际解码高度换算）
# 量法：抽帧肉眼 + 逐行活动度复核（见 eda_bounds.py 的输出）
BANDS = {
    "header": (0.000, 0.160),   # STEP 02/11 + 标题 + 进度条（y 0..307）
    "canvas": (0.3125, 0.607),  # EDA 画布主体（y 600..1165，走线在这里生长）
    "subtitle": (0.833, 0.9375),# 白底中文字幕条（y 1600..1800）
}


def probe(path: Path) -> dict:
    out = subprocess.run(
        [FFPROBE, "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=width,height,nb_frames,r_frame_rate,duration,codec_name,pix_fmt",
         "-of", "json", str(path)],
        capture_output=True, text=True, check=True).stdout
    s = json.loads(out)["streams"][0]
    num, den = s.get("r_frame_rate", "30/1").split("/")
    return {"w": int(s["width"]), "h": int(s["height"]),
            "frames": int(s.get("nb_frames") or 0),
            "fps": round(int(num) / int(den), 3),
            "dur": round(float(s.get("duration") or 0), 3),
            "codec": s.get("codec_name"), "pix_fmt": s.get("pix_fmt")}


def iter_gray(path: Path, w: int = 270, h: int = 480):
    """流式产出灰度帧数组 (h, w) uint8。"""
    cmd = [FFMPEG, "-v", "error", "-i", str(path),
           "-vf", f"scale={w}:{h}:flags=area", "-pix_fmt", "gray",
           "-f", "rawvideo", "-"]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    n = w * h
    try:
        while True:
            buf = p.stdout.read(n)
            if len(buf) < n:
                break
            yield np.frombuffer(buf, dtype=np.uint8).reshape(h, w)
    finally:
        try:
            p.stdout.close()
        except Exception:
            pass
        p.wait()


def scan(path: Path, w: int = 270, h: int = 480, px_delta: int = 8,
         bands: dict | None = None) -> dict:
    """逐帧扫描。返回 changed[i] = 第 i→i+1 帧的改动像素占比（0..1）。

    bands: {name: (y0_frac, y1_frac)}，逐区域同样算改动占比。
    profile: 逐行累计改动像素数（用来量画布上下边界）。
    """
    bands = bands or {}
    band_px = {k: (int(v[0] * h), int(v[1] * h)) for k, v in bands.items()}
    changed: list[float] = []
    band_series: dict[str, list[float]] = {k: [] for k in band_px}
    luma: list[float] = []
    profile = np.zeros(h, dtype=np.int64)
    first = prev = None
    n = 0
    for f in iter_gray(path, w, h):
        cur = f.astype(np.int16)
        if first is None:
            first = cur.copy()
        if prev is not None:
            d = np.abs(cur - prev) > px_delta
            changed.append(float(d.mean()))
            profile += d.sum(axis=1)
            for k, (y0, y1) in band_px.items():
                band_series[k].append(float(d[y0:y1].mean()))
        luma.append(float(f.mean()) / 255.0)
        prev = cur
        n += 1
    progress = 0.0
    if first is not None and prev is not None:
        progress = float((np.abs(prev - first) > px_delta).mean())
    return {"path": str(path), "frames": n, "decoded": n,
            "changed": changed, "bands": band_series, "luma": luma,
            "progress": progress,
            "profile": (profile / max(1, n - 1) / w).tolist()}


def runs(flags) -> int:
    best = cur = 0
    for f in flags:
        cur = cur + 1 if f else 0
        best = max(best, cur)
    return best


def summarise(res: dict, px_delta: int = 8, min_changed: float = 0.0005) -> dict:
    ch = np.asarray(res["changed"], dtype=np.float64)
    frozen = ch < min_changed
    return {
        "frames": res["frames"],
        "changedPct": round(float(ch.mean() * 100), 3),
        "changedMax": round(float(ch.max() * 100), 3),
        "movingPct": round(float((~frozen).mean() * 100), 1),
        "frozenRun": runs(frozen),
        "progressPct": round(res["progress"] * 100, 2),
        "usable": bool((~frozen).mean() > 0.6 and res["progress"] > 0.005),
        "bandChangedPct": {k: round(float(np.mean(v) * 100), 3)
                           for k, v in res["bands"].items()},
    }
