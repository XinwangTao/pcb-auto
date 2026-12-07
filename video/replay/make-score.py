#!/usr/bin/env python
"""给 Agent 回放片生成一条**确定性**配乐（时间点取自同一份 props 的 timeline）。

为什么是脚本而不是素材文件：
  片长、每个阶段/画布帧/交付物出现的帧号全部来自 `video/public/replay/<slug>.json`。
  换一次 run 重跑 build-replay，配乐的事件点必须自动跟着变，而不是「找一首 BGM 再手动对齐」。
  做法与 `video/reel/make-score.py` 同构（同样的两遍法 loudnorm 口径），但**不 import 它**，
  事件源也不同：这里取 segments 起始帧 + phaseBeats / frameBeats / artifactBeats 的起始帧。

音频口径（实测值回读打印，不是估计）：
  - 48 kHz、立体声、16-bit PCM WAV
  - 片长 = timeline.totalFrames / fps（本片 720/30 = 24.0 s）
  - 两遍法 loudnorm 到 --lufs（默认 -15.0 LUFS，TP -1.8 dB），生成后再用 ebur128 复测

用法：
  python video/replay/make-score.py --props public/replay/<slug>.json \
      --out public/replay/<slug>.wav [--lufs -15] [--tp -1.8] [--json]

退出码：0 成功 / 1 输入不合法 / 2 环境缺件（没有 numpy / ffmpeg）
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

try:
    import numpy as np
except ImportError:  # pragma: no cover
    print("numpy 不可用：用装了 numpy 的 python 解释器", file=sys.stderr)
    raise SystemExit(2)

SR = 48000


def resolve_ffmpeg() -> str | None:
    """ffmpeg 从哪里来：REEL_FFMPEG 环境变量 → PATH（shutil.which）。

    这里**不写本机绝对路径**（`test/dev-path-scan.mjs` 会把 C:\\ffmpeg\\bin 判成
    dev-ffmpeg-path 功能级问题；写死了换台机器也跑不了）。
    """
    cand = os.environ.get("REEL_FFMPEG") or shutil.which("ffmpeg")
    if cand and Path(cand).exists():
        return cand
    return None


FFMPEG = resolve_ffmpeg() or "ffmpeg"


def envelope(n: int, attack: float, release: float, sr: int = SR) -> np.ndarray:
    a = max(1, int(attack * sr))
    r = max(1, int(release * sr))
    e = np.ones(n, dtype=np.float64)
    e[:a] = np.linspace(0.0, 1.0, a) ** 2
    e[-r:] *= np.linspace(1.0, 0.0, r) ** 1.5
    return e


def pluck(freq: float, dur: float, amp: float, bright: float = 0.35, sr: int = SR) -> np.ndarray:
    """「点一下」的音：基频 + 一个略微失谐的二次谐波 + 指数衰减包络。"""
    n = int(dur * sr)
    t = np.arange(n) / sr
    w = np.sin(2 * np.pi * freq * t) + bright * np.sin(2 * np.pi * freq * 2.01 * t)
    return amp * w * np.exp(-t / (dur * 0.16))


def build(total_frames: int, fps: float, segs: list[dict], phase_beats: list[dict],
          frame_beats: list[dict], artifact_beats: list[dict]) -> np.ndarray:
    dur = total_frames / fps
    n = int(round(dur * SR))
    t = np.arange(n) / SR
    out = np.zeros(n, dtype=np.float64)

    # 1) 底噪层：两个低音 + 一个五度，慢起慢收（房间感，不是旋律）
    pad = (
        0.110 * np.sin(2 * np.pi * 55.0 * t)
        + 0.068 * np.sin(2 * np.pi * 82.5 * t + 0.4)
        + 0.044 * np.sin(2 * np.pi * 110.2 * t + 1.1)
    )
    pad *= envelope(n, attack=dur * 0.20, release=dur * 0.26)
    pad *= 0.82 + 0.18 * np.sin(2 * np.pi * 0.22 * t)  # 0.22 Hz 亮度起伏
    out += pad

    def hit(frame: int, kick: float, decay: float, chord: tuple[float, ...]) -> None:
        idx = int((int(frame) / fps) * SR)
        if idx >= n:
            return
        env = np.zeros(n, dtype=np.float64)
        env[idx:] = np.exp(-(t[: n - idx]) / decay) * kick
        for f, a in chord:
            out[:] += a * np.sin(2 * np.pi * f * t) * env

    # 2) 分段起点：低频重音（进新章节）
    for s in segs:
        frame = int(s.get("fromFrame") or 0)
        if s.get("id") == "intro":
            continue
        hit(frame, 1.0, 0.75, ((55.0, 0.16), (110.0, 0.09), (164.81, 0.06)))

    # 3) 阶段点：五声音阶上行的短点，越靠后越轻（17 个点，4 s 内不至于糊）
    scale = [220.0, 261.63, 293.66, 329.63, 392.0, 440.0, 523.25]
    for i, b in enumerate(phase_beats):
        idx = int((float(b["fromFrame"]) / fps) * SR)
        if idx >= n:
            continue
        amp = 0.085 * (1.0 - 0.35 * (i / max(1, len(phase_beats))))
        p = pluck(scale[i % len(scale)], 0.34, amp, bright=0.30)
        end = min(n, idx + p.shape[0])
        out[idx:end] += p[: end - idx]

    # 4) 画布帧点：高八度、更短（「咔」一下，16 张画布逐张出现）
    for i, b in enumerate(frame_beats):
        idx = int((float(b["fromFrame"]) / fps) * SR)
        if idx >= n:
            continue
        amp = 0.070 * (1.0 - 0.25 * (i / max(1, len(frame_beats))))
        p = pluck(scale[i % len(scale)] * 2.0, 0.26, amp, bright=0.45)
        end = min(n, idx + p.shape[0])
        out[idx:end] += p[: end - idx]

    # 5) 交付物点：6 个文件逐个落地，音高走下行（收束感）
    for i, b in enumerate(artifact_beats):
        idx = int((float(b["fromFrame"]) / fps) * SR)
        if idx >= n:
            continue
        freq = scale[(len(scale) - 1 - i) % len(scale)]
        p = pluck(freq, 0.55, 0.115, bright=0.55)
        end = min(n, idx + p.shape[0])
        out[idx:end] += p[: end - idx]

    # 6) 收尾淡出 + 归一化（loudnorm 再上到目标响度）
    out *= envelope(n, attack=0.02, release=dur * 0.18)
    peak = float(np.max(np.abs(out))) or 1.0
    return out / peak * 0.72


def to_stereo(mono: np.ndarray) -> np.ndarray:
    """轻微宽度：右声道 12 ms 延迟（确定性），不做随机相移。"""
    d = int(0.012 * SR)
    left = mono
    right = np.concatenate([np.zeros(d), mono[: mono.shape[0] - d]]) * 0.97
    return np.stack([left, right], axis=1)


def loudnorm(src: Path, dst: Path, target: float, tp: float) -> dict:
    """两遍法 loudnorm（linear）。不掺 alimiter —— 它的 level 默认是**开**的，
    会把已经归一化的信号再顶上去（实测 wav 被顶到 -12.5 LUFS / 0.0 dBTP）。"""
    def measure(af: str) -> dict:
        r = subprocess.run([FFMPEG, "-hide_banner", "-nostats", "-i", str(src), "-af", af, "-f", "null", "-"],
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

    mi = fnum("input_i", -70.0)
    mtp = fnum("input_tp", -9.0)
    mlra = fnum("input_lra", 0.0)
    mth = fnum("input_thresh", -80.0)
    af = (f"loudnorm=I={target}:TP={tp}:LRA=11:measured_I={mi}:measured_TP={mtp}:"
          f"measured_LRA={mlra}:measured_thresh={mth}:linear=true:print_format=summary")
    subprocess.run([FFMPEG, "-y", "-hide_banner", "-loglevel", "error", "-i", str(src), "-af", af,
                    "-ar", str(SR), "-ac", "2", "-c:a", "pcm_s16le", str(dst)], check=True)

    # 复测成品：报出来的数必须是量出来的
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
        "inputLufs": -99.0 if str(first.get("input_i", "")) in ("-inf", "inf") else float(first.get("input_i", "nan")),
        "measuredLufs": num(gm),
        "measuredTruePeak": num(gt),
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--props", required=True, help="pcb-auto.agent-replay/1 JSON")
    ap.add_argument("--out", required=True, help="输出 wav")
    ap.add_argument("--lufs", type=float, default=-15.0)
    ap.add_argument("--tp", type=float, default=-1.8)
    ap.add_argument("--json", action="store_true", help="打印口径 JSON")
    args = ap.parse_args()

    props = Path(args.props)
    if not props.exists():
        print(f"缺 props：{props}", file=sys.stderr)
        return 2
    try:
        data = json.loads(props.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        print(f"props 不是合法 JSON：{e}", file=sys.stderr)
        return 1
    tl = data.get("timeline") or {}
    total = int(tl.get("totalFrames") or 0)
    fps = float(tl.get("fps") or 30)
    if total <= 0:
        print("props 里没有 timeline.totalFrames", file=sys.stderr)
        return 1
    if not Path(FFMPEG).exists() and not shutil.which(FFMPEG):
        print(f"缺 ffmpeg（设 REEL_FFMPEG 或把 ffmpeg 放进 PATH）：{FFMPEG}", file=sys.stderr)
        return 2

    segs = [s for s in (tl.get("segments") or []) if "fromFrame" in s]
    phase_beats = [b for b in (tl.get("phaseBeats") or []) if "fromFrame" in b]
    frame_beats = [b for b in (tl.get("frameBeats") or []) if "fromFrame" in b]
    artifact_beats = [b for b in (tl.get("artifactBeats") or []) if "fromFrame" in b]
    if not (phase_beats and frame_beats and artifact_beats):
        print("props 里缺 phaseBeats / frameBeats / artifactBeats（时间点算不出来）", file=sys.stderr)
        return 1

    mono = build(total, fps, segs, phase_beats, frame_beats, artifact_beats)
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
        "events": {
            "segments": len(segs),
            "phaseBeats": len(phase_beats),
            "frameBeats": len(frame_beats),
            "artifactBeats": len(artifact_beats),
        },
        "targetLufs": args.lufs,
        "targetTp": args.tp,
        **loud,
        "bytes": out.stat().st_size,
    }
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"[score] {out.name}  {report['seconds']}s  {report['bytes']} B  "
              f"events={sum(report['events'].values())}  measured={loud['measuredLufs']} LUFS / "
              f"TP {loud['measuredTruePeak']} dBTP  target={args.lufs}")
    bad = []
    if loud["measuredLufs"] is None or abs(loud["measuredLufs"] - args.lufs) > 1.5:
        bad.append(f"LUFS {loud['measuredLufs']} not within {args.lufs}±1.5")
    if loud["measuredTruePeak"] is None or loud["measuredTruePeak"] > -1.0:
        bad.append(f"true peak {loud['measuredTruePeak']} > -1.0 dBTP")
    if bad:
        print(f"[score] FAIL {'; '.join(bad)}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
