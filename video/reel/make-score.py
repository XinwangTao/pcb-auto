#!/usr/bin/env python
"""给 board-reel 生成一条**确定性**的配乐（与画面同一份数据算出来的时间点）。

为什么是脚本而不是素材文件：
  片长、每个网络点亮的帧、上电帧全部来自 `video/public/reel/<slug>.json`。
  配乐必须跟着这些时刻走 —— 换一块板子/换一次提取，音乐的点位要自动跟着变，
  而不是重新去找一首 BGM 再手动对齐。silk-reel 的做法也是「把声音放在场景事件上」。

音频口径（实测，非估计）：
  - 采样率 48 kHz、立体声、16-bit PCM WAV
  - 片长 = timeline.totalFrames / fps（本板 384/30 = 12.8 s）
  - 生成后由 ffmpeg loudnorm 两遍法归一化到 `--lufs`（默认 -15.0 LUFS，TP -1.5 dB）

用法：
  python video/reel/make-score.py --props public/reel/esp32s3-wireless-mic-v5.json \
      --out public/reel/esp32s3-wireless-mic-v5.wav
  python video/reel/make-score.py --props ... --out ... --lufs -15 --json   # 打印口径

退出码：0 成功 / 1 输入不合法 / 2 环境缺件（没有 ffmpeg / numpy）
"""
from __future__ import annotations

import argparse
import re
import shutil
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

try:
    import numpy as np
except ImportError:  # pragma: no cover
    print("numpy 不可用：用 F:\\ANACONDA\\1\\python.exe", file=sys.stderr)
    raise SystemExit(2)

def _tool(name: str, env: str) -> str:
    """找外部工具：环境变量优先，其次 PATH。不写死本机路径（仓库闸门 dev-path-scan 会红）。"""
    v = os.environ.get(env)
    if v and Path(v).exists():
        return v
    w = shutil.which(name)
    return w or name
FFMPEG = _tool("ffmpeg", "REEL_FFMPEG")
FFPROBE = _tool("ffprobe", "REEL_FFPROBE")

SR = 48000


def envelope(n: int, attack: float, release: float, sr: int = SR) -> np.ndarray:
    a = max(1, int(attack * sr))
    r = max(1, int(release * sr))
    e = np.ones(n, dtype=np.float64)
    e[:a] = np.linspace(0.0, 1.0, a) ** 2
    e[-r:] *= np.linspace(1.0, 0.0, r) ** 1.5
    return e


def pluck(freq: float, dur: float, amp: float, sr: int = SR) -> np.ndarray:
    n = int(dur * sr)
    t = np.arange(n) / sr
    # 两次谐波 + 极短包络：像"点一下"，不是鼓
    w = np.sin(2 * np.pi * freq * t) + 0.35 * np.sin(2 * np.pi * freq * 2.01 * t)
    env = np.exp(-t / (dur * 0.16))
    return (amp * w * env).astype(np.float64)


def build(total_frames: int, fps: float, beats: list[dict], power_frame: int | None, hits: list[int] | None = None, offset: int = 0) -> np.ndarray:
    dur = total_frames / fps
    n = int(round(dur * SR))
    t = np.arange(n) / SR
    out = np.zeros(n, dtype=np.float64)

    # 1) 底噪层：两个低音正弦 + 一个五度，慢起慢收（房间感，不是旋律）
    pad = (
        0.115 * np.sin(2 * np.pi * 55.0 * t)
        + 0.070 * np.sin(2 * np.pi * 82.5 * t + 0.4)
        + 0.045 * np.sin(2 * np.pi * 110.2 * t + 1.1)
    )
    pad *= envelope(n, attack=dur * 0.22, release=dur * 0.28)
    # 极慢的亮度起伏（0.22 Hz），让长音不呆
    pad *= 0.82 + 0.18 * np.sin(2 * np.pi * 0.22 * t)
    out += pad

    # 2) 每个网络点亮一个「点」：音高按网络顺序在一个五声音阶里上行
    scale = [220.0, 261.63, 293.66, 329.63, 392.0, 440.0, 523.25]
    for i, b in enumerate(beats):
        t0 = max(0.0, float(b["fromFrame"]) + offset) / fps
        idx = int(t0 * SR)
        if idx >= n:
            continue
        freq = scale[i % len(scale)]
        # 越靠后的网络越轻（避免 27 下发糊）
        amp = 0.13 * (1.0 - 0.45 * (i / max(1, len(beats))))
        p = pluck(freq, 0.42, amp)
        end = min(n, idx + p.shape[0])
        out[idx:end] += p[: end - idx]

    # 2b) 额外重音（showcase 的章节起点）：低频闷击 + 五度，短衰减
    if hits:
        for i, f in enumerate(hits):
            idx = int((float(f) / fps) * SR)
            if idx >= n:
                continue
            hit = (
                0.26 * np.sin(2 * np.pi * 55.0 * t)
                + 0.10 * np.sin(2 * np.pi * 110.0 * t)
                + 0.06 * np.sin(2 * np.pi * 220.0 * t)
            )
            env = np.zeros(n, dtype=np.float64)
            env[idx:] = np.exp(-(t[: n - idx]) / (0.55 if i == 0 else 0.34))
            out += hit * env

    # 3) 上电：一个低频重音 + 大三和弦（片子的最高点）
    if power_frame is not None:
        t0 = max(0.0, power_frame + offset) / fps
        idx = int(t0 * SR)
        if idx < n:
            chord = (
                0.20 * np.sin(2 * np.pi * 55.0 * t)
                + 0.11 * np.sin(2 * np.pi * 110.0 * t)
                + 0.09 * np.sin(2 * np.pi * 164.81 * t)
                + 0.07 * np.sin(2 * np.pi * 220.0 * t)
            )
            boom_env = np.zeros(n, dtype=np.float64)
            boom_env[idx:] = np.exp(-(t[: n - idx]) / 0.85)
            out += chord * boom_env

    # 4) 收尾淡出
    out *= envelope(n, attack=0.02, release=dur * 0.16)
    # 归一化到 -20 dBFS RMS（loudnorm 再上到目标响度）
    peak = float(np.max(np.abs(out))) or 1.0
    out = out / peak * 0.72
    return out


def to_stereo(mono: np.ndarray) -> np.ndarray:
    # 轻微宽度：右声道 12ms 延迟（确定性），不做随机相移
    d = int(0.012 * SR)
    left = mono
    right = np.concatenate([np.zeros(d), mono[: mono.shape[0] - d]]) * 0.97
    return np.stack([left, right], axis=1)


def loudnorm(src: Path, dst: Path, target: float, tp: float) -> dict:
    """两遍法 loudnorm（linear）。不掺 alimiter —— 它的 level 默认是**开**的，
    会把已经归一化的信号再顶上去（实测 wav 被顶到 -12.5 LUFS / 0.0 dBTP）。"""
    def measure(cmd_af: str) -> dict:
        r = subprocess.run(
            [FFMPEG, "-hide_banner", "-nostats", "-i", str(src), "-af", cmd_af, "-f", "null", "-"],
            capture_output=True, text=True)
        info = {}
        for m in re.finditer(r"\{[^{}]*\"input_i\"[^{}]*\}", r.stderr, re.S):
            try:
                info = json.loads(m.group(0))
            except json.JSONDecodeError:
                continue
        return info

    first = measure(f"loudnorm=I={target}:TP={tp}:LRA=11:print_format=json")
    def fnum(k, dflt):
        try:
            v = float(first.get(k, dflt))
            return dflt if not np.isfinite(v) else v
        except (TypeError, ValueError):
            return dflt

    mi, mtp, mlra, mth = fnum("input_i", -70.0), fnum("input_tp", -9.0), fnum("input_lra", 0.0), fnum("input_thresh", -80.0)
    af = (f"loudnorm=I={target}:TP={tp}:LRA=11:measured_I={mi}:measured_TP={mtp}:"
          f"measured_LRA={mlra}:measured_thresh={mth}:linear=true:print_format=summary")
    subprocess.run(
        [FFMPEG, "-y", "-hide_banner", "-loglevel", "error", "-i", str(src), "-af", af,
         "-ar", str(SR), "-ac", "2", "-c:a", "pcm_s16le", str(dst)], check=True)

    # 复测成品（报出来的数必须是量出来的，不是算出来的）
    check = subprocess.run([FFMPEG, "-hide_banner", "-nostats", "-i", str(dst),
                            "-af", "ebur128=peak=true", "-f", "null", "-"], capture_output=True, text=True)
    tail = check.stderr[check.stderr.rfind("Integrated loudness"):] if "Integrated loudness" in check.stderr else ""
    gm = re.search(r"I:\s*(-?[\d.]+|-inf)\s*LUFS", tail)
    gt = re.search(r"Peak:\s*(-?[\d.]+|-inf)\s*dBFS", tail)
    def num(m):
        if not m:
            return None
        return -99.0 if "inf" in m.group(1) else float(m.group(1))
    return {
        "inputLufs": float(first.get("input_i", "nan")) if first.get("input_i", "x") != "-inf" else -99.0,
        "measuredLufs": num(gm),
        "measuredTruePeak": num(gt),
        "gainDb": round((num(gm) or 0) - mi, 2) if num(gm) is not None else None,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--props", required=True, help="board-reel JSON")
    ap.add_argument("--out", required=True, help="输出 wav")
    ap.add_argument("--lufs", type=float, default=-15.0)
    ap.add_argument("--tp", type=float, default=-1.5)
    ap.add_argument("--offset", type=int, default=0, help="把 netBeats/power 的事件整体后移 N 帧（showcase 里 reel 从第 90 帧开始）")
    ap.add_argument("--hits", default=None, help="逗号分隔的额外重音帧（章节起点），给了就不要求 timeline.netBeats")
    ap.add_argument("--seconds", type=float, default=None, help="覆盖片长（秒）；默认 = timeline.totalFrames/fps")
    ap.add_argument("--json", action="store_true", help="打印口径 JSON")
    args = ap.parse_args()

    props = Path(args.props)
    if not props.exists():
        print(f"缺 props：{props}", file=sys.stderr)
        return 1
    data = json.loads(props.read_text(encoding="utf-8"))
    tl = data.get("timeline") or {}
    total = int(tl.get("totalFrames") or 0)
    fps = float(tl.get("fps") or 30)
    if args.seconds:
        total = int(round(args.seconds * fps))
    if total <= 0:
        print("props 里没有 timeline.totalFrames（也没有给 --seconds）", file=sys.stderr)
        return 1
    beats = [b for b in (tl.get("netBeats") or []) if "fromFrame" in b]
    hits = None
    if args.hits:
        hits = [int(v) for v in args.hits.split(",") if v.strip() != ""]
        if not beats:
            # showcase 用的是 board-reel JSON，没有 netBeats：只留重音层
            beats = []
    power = next((int(s["fromFrame"]) for s in (tl.get("segments") or []) if s.get("id") == "power"), None)

    mono = build(total, fps, beats, power, hits, args.offset)
    stereo = to_stereo(mono)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as td:
        raw = Path(td) / "raw.wav"
        import wave

        pcm = (np.clip(stereo, -1.0, 1.0) * 32767.0).astype(np.int16)
        with wave.open(str(raw), "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(SR)
            w.writeframes(pcm.tobytes())
        loud = loudnorm(raw, out, args.lufs, args.tp)

    report = {
        "props": props.as_posix(),
        "out": out.as_posix(),
        "seconds": round(total / fps, 3),
        "frames": total,
        "fps": fps,
        "netBeats": len(beats),
        "hits": hits,
        "offsetFrames": args.offset,
        "powerFrame": power,
        "targetLufs": args.lufs,
        "targetTp": args.tp,
        **loud,
        "bytes": out.stat().st_size,
    }
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"[score] {out.name}  {report['seconds']}s  {report['bytes']} B  "
              f"input={loud['inputLufs']} LUFS  gain={loud['gainDb']} dB  ticks={len(beats)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

