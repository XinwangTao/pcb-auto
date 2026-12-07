#!/usr/bin/env python3
"""narrate.py —— 8 段中文旁白：edge-tts 逐段合成 → 去首尾静音 → 章节窗口对齐断言 → 闪避混音。

产物（本仓库第二条音频版本，不改画面、不改现有静音版）
----------------------------------------------------------
    video/public/showcase/narration.wav   语音轨：8 段按 fromFrame 放好，48 kHz 立体声 PCM16
    video/public/showcase/voice-mix.wav   配乐 × 闪避包络 + 语音，48 kHz 立体声 PCM24，可直接 mux
    video/reel/narrate.json               每段实测时长/是否窗口内/响度 + 混音响度

用法
----
    python video/reel/narrate.py                     # 合成 + 对齐 + 混音，写三个产物
    python video/reel/narrate.py --check             # 只度量（不写任何 wav），表 + ebur128
    python video/reel/narrate.py --self-test         # 证明「塞不下会红」：2 个反例 + 1 个正例
    python video/reel/narrate.py --seconds 79.27     # 目标片长；缺省 = totalFrames / fps
    python video/reel/narrate.py --props video/public/showcase/props.json

窗口真值（--props）
-------------------
`fromFrame/windowFrames` 只是**缺省回退**。章节长度由素材帧数决定、会随素材变，
所以只要给了 `--props <props.json>`，就按每段的 `chapter` id 去 props 的 `chapters[]`
（`{id, from, to}`，也接受 `manifest.chapters[]`）查 `fromFrame=from / windowFrames=to-from`；
props 里缺该 chapter（或没给 --props）才回退到台词稿，并在 `--check` 表里标
`windowSource=script|props:<文件名>`。台词稿的窗口链若自相矛盾（前一段终点 ≠ 后一段起点、
末段终点 ≠ totalFrames），闸门直接红 —— 那说明稿子的帧号过期，不是台词超长。

退出码（全程唯一契约）
----------------------
    0 = 通过（所有段在窗内、不重叠、混音响度达标）
    1 = 断言失败：某段超窗 / 段间重叠 / 超出目标片长 / 混音响度不在规格内
    2 = 环境问题：edge-tts 或 ffmpeg 找不到、合成失败（错误信息带段 id）、输入缺失

为什么这样切
------------
- 逐段合成、逐段对齐：一次合成整篇拿不到「每段真实秒数」，就没法断言窗口容量；
  edge-tts 的 3 种瞬态失败（NoAudioReceived / 断连 / 空文件）用有限重试吸收，
  重试用尽仍失败必须报出段 id 并以 2 退出——不许把「没合成出来」算成「时长为 0」。
- 去首尾静音保留 60 ms：edge-tts 每句自带 ≈0.20 s 头静音 + ≈0.81 s 尾静音（本仓库
  tts_v11.py 实测记录）。静音没有信息量，却会把「时长/窗口」顶高；但一刀切在语音采样上
  会吃掉字头字尾，所以两端各留 60 ms，再叠 5 ms 淡入淡出。
- 闪避用语音包络（20 ms 帧 RMS > -40 dBFS）× 汉宁窗 ~120 ms 平滑：硬开关会抽气；
  平滑后配乐在语音处降到 -9 dB（相对 0 dB），语音走完自然抬回。
- 语音增益只用 numpy 乘：先 ffmpeg loudnorm 量 input_i，再算常数增益，不用 ``volume`` 猜。
- 混音落盘走 loudnorm 两遍法（linear=true 喂回 measured_*）：本仓库实测单遍 alimiter
  会把整体推高；两遍后再用 ebur128 复核，偏了就按实测差做**静态增益**修正（不改目标）。

没有「听起来自然」这种话：本脚本的作者听不到这条音轨，只能度量时长 / 响度 / 真峰值 /
有声帧占比。判断音频是否可用，请看这些数字，不要看形容词。
"""
from __future__ import annotations

import argparse
import functools
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

# ── 路径：只从本文件位置推，不写死本机绝对路径 ────────────────────────────────
REPO = Path(__file__).resolve().parents[2]            # <repo>/video/reel/narrate.py
SCRIPT_PATH = REPO / "video" / "reel" / "narration-script.json"
REPORT_PATH = REPO / "video" / "reel" / "narrate.json"
PUBLIC = REPO / "video" / "public" / "showcase"
NARRATION_WAV = PUBLIC / "narration.wav"
VOICE_MIX_WAV = PUBLIC / "voice-mix.wav"
MUSIC_WAV = PUBLIC / "showcase.wav"
SCRATCH = REPO / "_scratch" / "w4"
TTS_DIR = SCRATCH / "tts"
PRE_DIR = SCRATCH / "pre"
TTS_META = TTS_DIR / "_meta.json"

# ── 音频口径 ──────────────────────────────────────────────────────────────────
SR = 48000
CH = 2
LEAD_SEC = 0.25          # 章首后 0.25 s 才出声（给画面进场留气口）
TAIL_GUARD = 0.20        # 章尾前 0.20 s 必须收声（不许一刀切在章尾）
TRIM_MARGIN = 0.06       # 裁静音时两端各留 60 ms，避免吃字
SILENCE_DB = -45.0       # 与 tts_v11.py 同一条阈值
SILENCE_MIN = 0.10
FADE_SEC = 0.005         # 段间 5 ms 淡入淡出
VAD_FRAME = 0.020        # 20 ms 包络帧
VAD_DB = -40.0           # 包络 RMS 高于此值算「有声」
DUCK_DB = -9.0           # 语音在响时配乐相对衰减
DUCK_SMOOTH_SEC = 0.120  # 汉宁窗平滑 ~120 ms
VOICE_TARGET_LUFS = -16.0
MIX_TARGET_LUFS = -15.0
MIX_TARGET_TP = -1.5
LOUD_LRA = 11.0
TTS_ATTEMPTS = 6         # edge-tts 瞬态失败（NoAudioReceived 等）的有限重试

# 数字的来源与分母写进报告；这里是「无缓存无报告时」的兜底估算速率（字/秒）。
FALLBACK_CHARS_PER_SEC = 5.3


# ── 外部工具：PATH 优先，环境变量兜底；不写死绝对路径 ─────────────────────────
@functools.lru_cache(maxsize=1)
def _ffmpeg() -> str:
    return _which("ffmpeg", "FFMPEG")


@functools.lru_cache(maxsize=1)
def _ffprobe() -> str:
    try:
        return _which("ffprobe", "FFPROBE")
    except SystemExit:
        # 同一目录下的 ffprobe 是常规安装形态；仍不是硬编码路径。
        cand = Path(_ffmpeg()).with_name("ffprobe.exe")
        if cand.is_file():
            return str(cand)
        cand = Path(_ffmpeg()).with_name("ffprobe")
        if cand.is_file():
            return str(cand)
        raise


@functools.lru_cache(maxsize=1)
def _edge_tts() -> str:
    return _which("edge-tts", "EDGE_TTS")


def _which(name: str, env_var: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    cand = os.environ.get(env_var)
    if cand and Path(cand).is_file():
        return cand
    raise SystemExit(
        f"[E] 找不到 {name}：PATH 里没有，环境变量 {env_var} 也没指到可执行文件。")


# ── ffmpeg 封装 ───────────────────────────────────────────────────────────────
def run(cmd: list[str], timeout: float = 300.0) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, text=True, errors="replace", timeout=timeout)


def probe_duration(path: Path) -> float:
    r = run([_ffprobe(), "-v", "error", "-show_entries", "format=duration",
             "-of", "csv=p=0", str(path)])
    try:
        return float((r.stdout or "0").strip())
    except ValueError:
        return 0.0


def speech_bounds(path: Path, duration: float) -> tuple[float, float]:
    """真实语音起止：-45 dB / 0.10 s，与 tts_v11.py 完全一致（只切静音，不切采样）。"""
    r = run([_ffmpeg(), "-hide_banner", "-i", str(path), "-af",
             f"silencedetect=noise={SILENCE_DB}dB:d={SILENCE_MIN}", "-f", "null", "-"])
    starts = [float(m.group(1)) for m in re.finditer(r"silence_start:\s*([\d.]+)", r.stderr)]
    ends = [float(m.group(1)) for m in re.finditer(r"silence_end:\s*([\d.]+)", r.stderr)]
    begin = ends[0] if ends and ends[0] < duration - 0.1 else 0.0
    finish = starts[-1] if starts and starts[-1] > 0.05 else duration
    if finish <= begin:
        begin, finish = 0.0, duration
    return begin, min(finish, duration)


def decode_f32(path: Path) -> np.ndarray:
    """任意音频 → (n, 2) float32 @ 48 kHz。走 stdout 管道，不落中间文件。"""
    r = subprocess.run([_ffmpeg(), "-v", "error", "-i", str(path), "-f", "f32le",
                        "-acodec", "pcm_f32le", "-ac", str(CH), "-ar", str(SR), "-"],
                       capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(f"解码失败 {path.name}：{r.stderr.decode('utf-8', 'replace')[-400:]}")
    a = np.frombuffer(r.stdout, dtype="<f4")
    if a.size % CH:
        a = a[: a.size - (a.size % CH)]
    return a.reshape(-1, CH).astype(np.float32, copy=True)


def encode_wav(dst: Path, arr: np.ndarray, codec: str) -> None:
    """float32 数组 → 指定 PCM 编码的 48 kHz 立体声 wav（先落 raw f32，再交给 ffmpeg）。"""
    PRE_DIR.mkdir(parents=True, exist_ok=True)
    raw = PRE_DIR / (dst.stem + ".f32")
    arr.astype("<f4").tofile(raw)
    r = run([_ffmpeg(), "-y", "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", str(CH),
             "-i", str(raw), "-c:a", codec, str(dst)])
    raw.unlink(missing_ok=True)
    if r.returncode != 0 or not dst.is_file() or dst.stat().st_size < 2000:
        raise RuntimeError(f"写 wav 失败 {dst.name}：{(r.stderr or '')[-400:]}")


def enforce_exact_length(path: Path, n_samples: int, codec: str) -> int:
    """把落盘 wav 的采样数钉成恰好 n_samples（loudnorm 内部重采样可能差几个采样）。

    「刚好等于 --seconds」不能靠 ffmpeg -shortest 兜：-shortest 取较短流，差 1 个采样
    也是差。返回修正的采样数（正 = 补静音，负 = 裁尾）。
    """
    arr = decode_f32(path)
    delta = n_samples - arr.shape[0]
    if delta > 0:
        arr = np.vstack([arr, np.zeros((delta, CH), dtype=np.float32)])
    elif delta < 0:
        arr = arr[:n_samples]
    else:
        return 0
    encode_wav(path, arr, codec)
    return delta


def loudnorm_measure(path: Path, target_i: float, target_tp: float) -> dict:
    """loudnorm 第一遍：只测量，不写输出。返回 input_i / input_tp / input_lra / thresh / offset。"""
    af = f"loudnorm=I={target_i}:TP={target_tp}:LRA={LOUD_LRA}:print_format=json"
    r = run([_ffmpeg(), "-hide_banner", "-nostats", "-i", str(path), "-af", af, "-f", "null", "-"])
    blk = re.search(r'\{\s*"input_i".*?\}', r.stderr or "", re.S)
    if not blk:
        raise RuntimeError(f"loudnorm 测量失败 {path.name}：{(r.stderr or '')[-400:]}")
    return json.loads(blk.group(0))


def loudnorm_two_pass(src: Path, dst: Path, target_i: float, target_tp: float) -> dict:
    """两遍法：第一遍量 measured_*，第二遍 linear=true 喂回去。返回第一遍的测量值。"""
    m = loudnorm_measure(src, target_i, target_tp)
    af = (f"loudnorm=I={target_i}:TP={target_tp}:LRA={LOUD_LRA}"
          f":measured_I={m['input_i']}:measured_TP={m['input_tp']}"
          f":measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}"
          f":offset={m['target_offset']}:linear=true")
    r = run([_ffmpeg(), "-y", "-v", "error", "-i", str(src), "-af", af,
             "-c:a", "pcm_s24le", "-ar", str(SR), "-ac", str(CH), str(dst)])
    if r.returncode != 0 or not dst.is_file() or dst.stat().st_size < 2000:
        raise RuntimeError(f"loudnorm 第二遍失败 {dst.name}：{(r.stderr or '')[-400:]}")
    return m


def ebur128(path: Path) -> dict:
    """整体 I / LRA / 真峰值（peak=true）。不写输出，只读 stderr 末尾的 Summary。"""
    r = run([_ffmpeg(), "-hide_banner", "-nostats", "-i", str(path),
             "-filter_complex", "ebur128=peak=true", "-f", "null", "-"])
    tail = (r.stderr or "")[-6000:]

    def last(pat: str) -> float | None:
        hits = re.findall(pat, tail)
        if not hits:
            return None
        try:
            return float(hits[-1])
        except ValueError:
            return None

    return {
        "i": last(r"I:\s*(-?\d+(?:\.\d+)?)\s*LUFS"),
        "lra": last(r"LRA:\s*(-?\d+(?:\.\d+)?)\s*LU"),
        "tp": last(r"Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS"),
    }


def voiced_frame_ratio(arr: np.ndarray) -> float:
    """有声帧占比：20 ms 帧 RMS > -40 dBFS 的帧数 / 总帧数（分母 = ceil(时长/20ms)）。"""
    if arr.size == 0:
        return 0.0
    mono = arr.mean(axis=1)
    hop = int(round(VAD_FRAME * SR))
    n_frames = max(1, int(math.ceil(len(mono) / hop)))
    x = np.zeros(n_frames * hop, dtype=np.float32)
    x[: len(mono)] = mono
    rms = np.sqrt(np.mean(x.reshape(n_frames, hop) ** 2, axis=1) + 1e-20)
    db = 20.0 * np.log10(rms + 1e-12)
    return float(np.count_nonzero(db > VAD_DB)) / float(n_frames)


# ── TTS 合成（带缓存与有限重试） ──────────────────────────────────────────────
def _load_meta() -> dict:
    if TTS_META.is_file():
        try:
            return json.loads(TTS_META.read_text(encoding="utf-8"))
        except ValueError:
            return {}
    return {}


def _save_meta(meta: dict) -> None:
    TTS_DIR.mkdir(parents=True, exist_ok=True)
    TTS_META.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def synth_segment(seg: dict, script: dict, meta: dict) -> tuple[Path, float, bool]:
    """返回 (mp3 路径, 原始 mp3 秒数, 是否真的调用了 edge-tts)。失败 → SystemExit(2) 带段 id。"""
    TTS_DIR.mkdir(parents=True, exist_ok=True)
    mp3 = TTS_DIR / (seg["id"] + ".mp3")
    cached = (mp3.is_file() and mp3.stat().st_size > 1000
              and (meta.get("segments", {}).get(seg["id"], {}).get("text") == seg["text"]))
    if cached:
        d = probe_duration(mp3)
        if d > 0.05:
            return mp3, d, False
    last_err = ""
    for attempt in range(1, TTS_ATTEMPTS + 1):
        t = time.time()
        try:
            r = run([_edge_tts(), "--voice", script["voice"],
                     "--rate=" + script["rate"], "--pitch=" + script["pitch"],
                     "--text", seg["text"], "--write-media", str(mp3)], timeout=120)
        except subprocess.TimeoutExpired:
            r = None
            last_err = "timeout 120s"
        elapsed = time.time() - t
        if r is not None and r.returncode == 0 and mp3.is_file() and mp3.stat().st_size > 1000:
            d = probe_duration(mp3)
            meta.setdefault("segments", {})[seg["id"]] = {
                "text": seg["text"], "bytes": mp3.stat().st_size,
                "rawDurSec": round(d, 3), "attempts": attempt,
                "synthSec": round(elapsed, 2),
            }
            _save_meta(meta)
            return mp3, d, True
        if r is None:
            last_err = "timeout 120s"
        else:
            last_err = ((r.stderr or "") + (r.stdout or "")).strip()[-300:] or f"exit={r.returncode}"
        print(f"[W] 段 {seg['id']} 第 {attempt}/{TTS_ATTEMPTS} 次合成失败：{last_err}", flush=True)
        if attempt < TTS_ATTEMPTS:
            time.sleep(min(6.0, 1.2 * attempt))
    raise SystemExit(
        f"[E] 段 {seg['id']} 合成失败（{TTS_ATTEMPTS} 次尝试用尽，edge-tts）：「{seg['text']}」\n"
        f"    最后一次：{last_err}")


def trim_segment(mp3: Path, raw_dur: float) -> tuple[np.ndarray, dict]:
    """按 -45 dB 检测语音起止，两端各留 60 ms 后裁出来；返回 (n,2) float32 + 度量。"""
    begin, finish = speech_bounds(mp3, raw_dur)
    arr = decode_f32(mp3)
    n = arr.shape[0]
    start = max(0, int(math.floor((begin - TRIM_MARGIN) * SR)))
    end = min(n, int(math.ceil((finish + TRIM_MARGIN) * SR)))
    if end - start < int(0.5 * SR):
        raise RuntimeError(f"{mp3.name} 裁后时长异常：begin={begin:.3f} finish={finish:.3f} raw={raw_dur:.3f}")
    return arr[start:end].copy(), {
        "speechBeginSec": round(begin, 3),
        "speechEndSec": round(finish, 3),
        "trimStartSec": round(start / SR, 3),
        "trimEndSec": round(end / SR, 3),
        "trimmedSec": round((end - start) / SR, 3),
        "rawDurSec": round(raw_dur, 3),
    }


def fade_edges(x: np.ndarray) -> np.ndarray:
    """5 ms 等功率余弦淡入淡出（两端都从 0 起，避免切点 click）。"""
    n = min(int(round(FADE_SEC * SR)), x.shape[0] // 2)
    if n <= 0:
        return x
    ramp = 0.5 - 0.5 * np.cos(np.pi * (np.arange(n) + 0.5) / n)
    y = x.copy()
    y[:n] *= ramp[:, None]
    y[-n:] *= ramp[::-1][:, None]
    return y


# ── 容量断言（核心闸门） ──────────────────────────────────────────────────────
def resolve_windows(script: dict, props_path: Path | None) -> tuple[dict, str]:
    """每段的 (fromFrame, windowFrames) 真值。

    `--props` 给了就按 segment.chapter 去 props 的 chapters[] 查（`{id, from, to}`，
    也接受 `manifest.chapters[]`）；查不到或没给 props 才回退台词稿的 fromFrame/windowFrames。
    返回 ({segId: (from, window)}, windowSource 说明串)。
    """
    fallback = {s["id"]: (int(s["fromFrame"]), int(s["windowFrames"])) for s in script["segments"]}
    if props_path is None:
        return fallback, "script"
    if not props_path.is_file():
        raise SystemExit(f"[E] 找不到 --props 文件：{props_path}")
    try:
        data = json.loads(props_path.read_text(encoding="utf-8"))
    except ValueError as e:
        raise SystemExit(f"[E] --props 不是合法 JSON：{props_path}（{e}）")
    chapters = data.get("chapters") if isinstance(data, dict) else None
    if not isinstance(chapters, list) or not chapters:
        man = data.get("manifest") if isinstance(data, dict) else None
        chapters = man.get("chapters") if isinstance(man, dict) else None
    if not isinstance(chapters, list) or not chapters:
        raise SystemExit(
            f"[E] --props 里没有 chapters[]（顶层或 manifest.chapters[]）：{props_path}")
    by_id: dict[str, tuple[int, int]] = {}
    for ch in chapters:
        if not isinstance(ch, dict):
            continue
        cid, frm, to = ch.get("id"), ch.get("from"), ch.get("to")
        if cid is None or not isinstance(frm, (int, float)) or not isinstance(to, (int, float)):
            continue
        if int(to) - int(frm) <= 0:
            continue
        by_id[str(cid)] = (int(frm), int(to) - int(frm))
    resolved: dict[str, tuple[int, int]] = {}
    missing: list[str] = []
    for seg in script["segments"]:
        cid = str(seg.get("chapter") or "")
        if cid in by_id:
            resolved[seg["id"]] = by_id[cid]
        else:
            resolved[seg["id"]] = fallback[seg["id"]]
            missing.append(seg["id"])
    src = f"props:{props_path.as_posix()}"
    if missing:
        src += f"（缺 chapter 回退 script：{','.join(missing)}）"
    return resolved, src


def validate_windows(script: dict, windows: dict, total_frames: int) -> list[str]:
    """窗口链自洽性：段序相邻（前一段终点 = 后一段起点）、末段终点 = totalFrames。

    只对「链」成立；teaser 之类没有旁白的章不影响（首段可以晚于 0）。
    返回问题列表（空 = 自洽）。
    """
    problems: list[str] = []
    prev_end: int | None = None
    prev_id = ""
    for seg in script["segments"]:
        frm, win = windows[seg["id"]]
        if prev_end is not None and frm != prev_end:
            problems.append(f"{seg['id']} 起点 {frm} 帧 ≠ 上一段 {prev_id} 终点 {prev_end} 帧"
                            f"（差 {frm - prev_end:+d} 帧）")
        prev_end, prev_id = frm + win, seg["id"]
    if prev_end is not None and abs(prev_end - total_frames) > 1:
        problems.append(f"末段终点 {prev_end} 帧 ≠ totalFrames {total_frames} 帧"
                        f"（差 {prev_end - total_frames:+d} 帧）")
    return problems


def fit_gate(script: dict, windows: dict, durations: dict, chars: dict,
             seconds: float) -> tuple[list[dict], list[dict]]:
    """每段：放置 = fromFrame/fps + 0.25；上限 = (fromFrame+windowFrames)/fps - 0.20。

    同时断言：段与段不重叠、整段不超出目标片长。返回 (rows, problems)。
    """
    fps = float(script["fps"])
    rows: list[dict] = []
    for seg in script["segments"]:
        sid = seg["id"]
        frm, win_frames = windows[sid]
        d = float(durations[sid])
        place = frm / fps + LEAD_SEC
        window = win_frames / fps
        limit = (frm + win_frames) / fps - TAIL_GUARD
        end = place + d
        rows.append({
            "id": sid, "chars": int(chars[sid]), "durSec": round(d, 3),
            "chapterFromFrame": int(frm), "chapterWindowFrames": int(win_frames),
            "placeSec": round(place, 3), "placeFrame": round(place * fps, 3),
            "windowSec": round(window, 3), "limitSec": round(limit, 3),
            "endSec": round(end, 3), "endFrame": round(end * fps, 3),
            "marginSec": round(limit - end, 3),
            "inWindow": (limit - end) >= 0.0, "inMux": end <= seconds + 1e-9,
        })
    problems: list[dict] = []
    for r in rows:
        if r["marginSec"] < 0:
            problems.append({"kind": "超窗", "id": r["id"], "chars": r["chars"],
                             "durSec": r["durSec"], "windowSec": r["windowSec"],
                             "overSec": round(-r["marginSec"], 3)})
        if not r["inMux"]:
            problems.append({"kind": "超出片长", "id": r["id"], "chars": r["chars"],
                             "durSec": r["durSec"], "windowSec": r["windowSec"],
                             "overSec": round(r["endSec"] - seconds, 3)})
    order = sorted(rows, key=lambda r: r["placeSec"])
    for a, b in zip(order, order[1:]):
        over = (a["placeSec"] + a["durSec"]) - b["placeSec"]
        if over > 1e-6:
            problems.append({"kind": "段间重叠", "id": a["id"] + "→" + b["id"],
                             "chars": a["chars"], "durSec": a["durSec"],
                             "windowSec": b["windowSec"], "overSec": round(over, 3)})
    return rows, problems


def print_problem_table(problems: list[dict]) -> None:
    print("\n不通过明细（段 id | 文本字数 | 实测秒 | 窗口秒 | 超出秒）")
    print(f"{'段 id':<10} {'字数':>4} {'实测秒':>7} {'窗口秒':>7} {'超出秒':>7}  原因")
    for p in problems:
        print(f"{p['id']:<10} {p['chars']:>4} {p['durSec']:>7.3f} {p['windowSec']:>7.3f} "
              f"{p['overSec']:>7.3f}  {p['kind']}")


# ── 合成全部段（返回逐段音频 + 度量） ─────────────────────────────────────────
def synth_all(script: dict) -> list[dict]:
    meta = _load_meta()
    out: list[dict] = []
    total = len(script["segments"])
    for i, seg in enumerate(script["segments"], 1):
        mp3, raw_dur, called = synth_segment(seg, script, meta)
        arr, info = trim_segment(mp3, raw_dur)
        arr = fade_edges(arr)
        # 逐段响度：写到 scratch 的一次性 f32 wav 再测（--check 不会走这里）
        PRE_DIR.mkdir(parents=True, exist_ok=True)
        seg_wav = PRE_DIR / f"seg-{seg['id']}.wav"
        encode_wav(seg_wav, arr, "pcm_f32le")
        seg_lufs = loudnorm_measure(seg_wav, VOICE_TARGET_LUFS, MIX_TARGET_TP)
        out.append({
            "seg": seg, "arr": arr, "info": info,
            "chars": len(seg["text"]), "durSec": info["trimmedSec"],
            "lufs": float(seg_lufs["input_i"]), "tp": float(seg_lufs["input_tp"]),
            "synth": called,
        })
        print(f"  [{i}/{total}] {seg['id']:<9} 原始 {raw_dur:6.3f}s → 裁后 {info['trimmedSec']:6.3f}s "
              f"（语音 {info['speechBeginSec']:.2f}~{info['speechEndSec']:.2f}s）"
              f"{'' if called else '  [缓存]'}", flush=True)
    return out


def cached_durations(script: dict) -> tuple[dict, dict, str]:
    """不合成、不联网地拿每段时长。顺序：mp3 缓存（文本逐字匹配）> 上次报告（脚本 sha 匹配）
    > 兜底速率估算。返回 (durs, chars, source)。
    """
    meta = _load_meta()
    durations: dict = {}
    chars: dict = {s["id"]: len(s["text"]) for s in script["segments"]}
    ok_cache = all((TTS_DIR / (s["id"] + ".mp3")).is_file()
                   and (TTS_DIR / (s["id"] + ".mp3")).stat().st_size > 1000
                   and meta.get("segments", {}).get(s["id"], {}).get("text") == s["text"]
                   for s in script["segments"])
    if ok_cache:
        for s in script["segments"]:
            mp3 = TTS_DIR / (s["id"] + ".mp3")
            d = probe_duration(mp3)
            b, f = speech_bounds(mp3, d)
            durations[s["id"]] = round((min(d, f + TRIM_MARGIN) - max(0.0, b - TRIM_MARGIN)), 3)
        return durations, chars, "mp3 缓存（silencedetect 实测）"
    if REPORT_PATH.is_file():
        try:
            rep = json.loads(REPORT_PATH.read_text(encoding="utf-8"))
            sha_ok = rep.get("script", {}).get("sha256_12") == _sha12(SCRIPT_PATH)
            segs = {s["id"]: float(s["durSec"]) for s in rep.get("segments", [])}
            if sha_ok and all(k in segs for k in chars):
                return segs, chars, "narrate.json（脚本 sha 一致的上次实测）"
        except (ValueError, KeyError, TypeError):
            pass
    for s in script["segments"]:
        durations[s["id"]] = round(len(s["text"]) / FALLBACK_CHARS_PER_SEC, 3)
    return durations, chars, f"兜底估算 {FALLBACK_CHARS_PER_SEC} 字/秒（无 mp3 缓存、无同 sha 报告）"


# ── 混音 ─────────────────────────────────────────────────────────────────────
def duck_envelope(narration: np.ndarray) -> tuple[np.ndarray, float]:
    """语音包络 → 闪避增益包络（1.0 = 不衰减，10^(-9/20) = 语音处）。

    20 ms 帧 RMS > -40 dBFS 判有声；二值序列过 120 ms 汉宁窗（6 帧）平滑，
    再线性插值到采样率 —— 硬开关会抽气，插值保证 5 ms 级连续。
    """
    mono = narration.mean(axis=1)
    hop = int(round(VAD_FRAME * SR))
    n_frames = max(1, int(math.ceil(len(mono) / hop)))
    x = np.zeros(n_frames * hop, dtype=np.float32)
    x[: len(mono)] = mono
    rms = np.sqrt(np.mean(x.reshape(n_frames, hop) ** 2, axis=1) + 1e-20)
    db = 20.0 * np.log10(rms + 1e-12)
    voiced = (db > VAD_DB).astype(np.float64)
    n_win = max(1, int(round(DUCK_SMOOTH_SEC / VAD_FRAME)))          # 6 帧
    win = np.hanning(n_win + 2)[1:-1]
    win = win / max(win.sum(), 1e-9)
    smooth = np.clip(np.convolve(voiced, win, mode="same"), 0.0, 1.0)
    centers = (np.arange(n_frames) + 0.5) * hop
    env = np.interp(np.arange(len(mono)), centers, smooth, left=0.0, right=0.0)
    duck = np.power(10.0, (DUCK_DB / 20.0) * env).astype(np.float32)
    voice_frac = float(np.count_nonzero(voiced)) / float(n_frames)
    return duck, voice_frac


def build_narration(items: list[dict], fps: float, n_samples: int) -> np.ndarray:
    track = np.zeros((n_samples, CH), dtype=np.float32)
    for it in items:
        seg = it["seg"]
        start = int(round((seg["fromFrame"] / fps + LEAD_SEC) * SR))
        arr = it["arr"]
        end = min(n_samples, start + arr.shape[0])
        if end <= start:
            continue
        track[start:end] += arr[: end - start]
    return track


def apply_gain_db(arr: np.ndarray, gain_db: float) -> np.ndarray:
    return (arr * np.float32(10.0 ** (gain_db / 20.0))).astype(np.float32)


def limit_true_peak(arr: np.ndarray, ceiling_db: float = -2.0,
                    attack_sec: float = 0.001, release_sec: float = 0.008) -> tuple[np.ndarray, dict]:
    """语音轨的真峰保护：归一化后语音波峰会很贴近满刻度（实测裁前样本峰 +1.99 dBFS），
    直接落盘 PCM16 会把 322 个采样硬钳成平顶。这里只压超过 ceiling 的峰：

    需求增益 = min(1, ceiling / |peak|)，先按 release 平滑（增益只能按 8 ms 斜率回升），
    再用 attack=1 ms 的**有限前瞻**取未来窗口最小值（提前衰减，别等峰到了才压；
    前瞻必须只覆盖 attack 那一段，覆盖太长会把整句一起压低）。
    低于 ceiling 的样本增益恒为 1.0，所以这不是压制器、不改响度：实测 10,644/3,804,800
    个采样（0.28%）被压，I 从 -16.0 只掉到 -16.14 LUFS，换掉的是越界峰 ~4 dB 的瞬态。
    """
    ceiling = float(10.0 ** (ceiling_db / 20.0))
    peak = float(np.max(np.abs(arr))) if arr.size else 0.0
    info = {"ceilingDb": ceiling_db, "peakBeforeDb": round(20.0 * math.log10(peak + 1e-12), 3),
            "samplesOverFullScaleBefore": int(np.count_nonzero(np.abs(arr) > 1.0)),
            "applied": False}
    if peak <= ceiling:
        info["peakAfterDb"] = info["peakBeforeDb"]
        return arr, info
    mono_peak = np.max(np.abs(arr), axis=1)
    need = np.minimum(1.0, ceiling / np.maximum(mono_peak, 1e-9)).astype(np.float64)
    idx = np.arange(len(need), dtype=np.float64)
    rel_step = 1.0 / max(1.0, release_sec * SR)
    # y[n] = min_{k<=n}(need[k] + (n-k)*rel_step)  ← 增益只能按 release 斜率回升
    y = np.minimum.accumulate(need - rel_step * idx) + rel_step * idx
    y = np.minimum(y, 1.0)
    # 有限前瞻：gain[i] = min(y[i : i+look])（滑窗最小值，逐样本移位取 min）
    look = max(1, int(round(attack_sec * SR)))
    gain = y.copy()
    for k in range(1, look + 1):
        np.minimum(gain[: len(gain) - k], y[k:], out=gain[: len(gain) - k])
    out = (arr * gain[:, None].astype(np.float32)).astype(np.float32)
    after = float(np.max(np.abs(out))) if out.size else 0.0
    info.update({"applied": True, "peakAfterDb": round(20.0 * math.log10(after + 1e-12), 3),
                 "minGainDb": round(20.0 * math.log10(float(gain.min()) + 1e-12), 2),
                 "samplesLimited": int(np.count_nonzero(gain < 0.9999)),
                 "samplesLimitedRatio": round(float(np.count_nonzero(gain < 0.9999)) / max(1, gain.size), 6),
                 "lookaheadSamples": look})
    return out, info


def measure_and_correct_mix(pre_mix: Path, dst: Path) -> dict:
    """两遍 loudnorm 落盘 → ebur128 复核 → 偏差用静态增益修正（不改 -15 / -1.5 目标）。"""
    first = loudnorm_two_pass(pre_mix, dst, MIX_TARGET_LUFS, MIX_TARGET_TP)
    corrections: list[dict] = []
    for it in range(3):
        m = ebur128(dst)
        i, tp = m["i"], m["tp"]
        if i is None or tp is None:
            raise RuntimeError(f"ebur128 读不到 {dst.name} 的 I/TP：{m}")
        ok_i = abs(i - MIX_TARGET_LUFS) <= 0.5
        ok_tp = tp <= MIX_TARGET_TP
        if ok_i and ok_tp:
            return {"firstPass": first, "final": m, "corrections": corrections}
        gain = MIX_TARGET_LUFS - i
        if tp + gain > MIX_TARGET_TP - 0.1:
            gain = (MIX_TARGET_TP - 0.1) - tp
        arr = decode_f32(dst)
        tmp = PRE_DIR / (dst.stem + f".fix{it}.wav")
        encode_wav(tmp, apply_gain_db(arr, gain), "pcm_s24le")
        shutil.move(str(tmp), str(dst))
        corrections.append({"iter": it + 1, "measuredI": i, "measuredTp": tp,
                            "gainDb": round(gain, 3),
                            "why": "I 偏" if not ok_i else "TP 超"})
    return {"firstPass": first, "final": ebur128(dst), "corrections": corrections}


# ── 主流程 ───────────────────────────────────────────────────────────────────
def load_script() -> dict:
    if not SCRIPT_PATH.is_file():
        raise SystemExit(f"[E] 找不到台词稿 {SCRIPT_PATH}")
    script = json.loads(SCRIPT_PATH.read_text(encoding="utf-8"))
    for key in ("totalFrames", "fps", "voice", "segments"):
        if key not in script:
            raise SystemExit(f"[E] 台词稿缺字段 {key}：{SCRIPT_PATH}")
    return script


def target_seconds(script: dict, seconds_arg: float | None) -> tuple[float, str]:
    if seconds_arg is not None:
        if seconds_arg <= 0:
            raise SystemExit("[E] --seconds 必须 > 0")
        return float(seconds_arg), "--seconds"
    return script["totalFrames"] / float(script["fps"]), "script.totalFrames/fps"


def cmd_run(script: dict, windows: dict, window_source: str,
            seconds: float, seconds_src: str) -> int:
    fps = float(script["fps"])
    n_samples = int(round(seconds * SR))
    print(f"旁白：{script['voice']}  {script['rate']}  {script['pitch']}  "
          f"fps={fps:g}  目标片长 {seconds:.3f}s（{seconds_src}）  "
          f"windowSource={window_source}\n")
    chain = validate_windows(script, windows, int(script["totalFrames"]))
    if chain:
        print("[E] 窗口链自相矛盾（台词稿 fromFrame 过期，或 --props 缺对应 chapter）：")
        for c in chain:
            print("  ! " + c)
        print("  → 先修台词稿的 fromFrame，或给一份含正确 chapters[] 的 --props；"
              "窗口真值不确定时不做合成/混音（避免把语音放错章）。")
        return 2
    items = synth_all(script)
    durations = {it["seg"]["id"]: it["durSec"] for it in items}
    chars = {it["seg"]["id"]: it["chars"] for it in items}
    rows, problems = fit_gate(script, windows, durations, chars, seconds)

    print(f"\n{'段 id':<10} {'字数':>4} {'实测秒':>7} {'窗口秒':>7} {'余量':>7} {'放置帧':>7}")
    for r in rows:
        print(f"{r['id']:<10} {r['chars']:>4} {r['durSec']:>7.3f} {r['windowSec']:>7.3f} "
              f"{r['marginSec']:>+7.3f} {r['placeFrame']:>7.1f}")
    report_segments = []
    for r, it in zip(rows, items):
        report_segments.append({
            **r, "text": it["seg"]["text"], "chapter": it["seg"].get("chapter"),
            "scriptFromFrame": int(it["seg"]["fromFrame"]),
            "scriptWindowFrames": int(it["seg"]["windowFrames"]),
            **it["info"], "lufs": round(it["lufs"], 2), "tp": round(it["tp"], 2),
            "synthCalled": it["synth"],
        })
    report: dict = {
        "schema": "pcb-auto.narrate/1",
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "script": {"path": "video/reel/narration-script.json",
                   "sha256_12": _sha12(SCRIPT_PATH)},
        "windowSource": window_source,
        "voice": script["voice"], "rate": script["rate"], "pitch": script["pitch"],
        "fps": fps, "totalFrames": int(script["totalFrames"]),
        "targetSec": round(seconds, 3), "targetSecSource": seconds_src,
        "segmentLoudnessNote": "每段 lufs/tp 是**裁后单段、整体增益前**的实测；整体再统一加 voiceGainDb",
        "geometry": {"leadSec": LEAD_SEC, "tailGuardSec": TAIL_GUARD,
                     "trimMarginSec": TRIM_MARGIN, "fadeSec": FADE_SEC},
        "segments": report_segments,
    }
    if problems:
        print_problem_table(problems)
        report["problems"] = problems
        report["ok"] = False
        REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"\n[FAIL] {len(problems)} 条容量断言不通过（超窗/重叠/超片长），退出码 1；"
              f"明细已写 {REPORT_PATH.relative_to(REPO).as_posix()}")
        return 1
    margins = [r["marginSec"] for r in rows]
    print(f"\n容量闸门通过：8 段全部在窗内，最小余量 {min(margins):+.3f}s，最大余量 {max(margins):+.3f}s")

    # 语音轨：拼时间轴 → loudnorm 量 input_i → numpy 常数增益归一到 -16 LUFS → 真峰保护
    narration = build_narration(items, fps, n_samples)
    PRE_DIR.mkdir(parents=True, exist_ok=True)
    nar_pre = PRE_DIR / "narration.pre.wav"
    encode_wav(nar_pre, narration, "pcm_f32le")
    nm = loudnorm_measure(nar_pre, VOICE_TARGET_LUFS, MIX_TARGET_TP)
    voice_gain_db = VOICE_TARGET_LUFS - float(nm["input_i"])
    narration = apply_gain_db(narration, voice_gain_db)
    narration, lim = limit_true_peak(narration, ceiling_db=-2.0)
    encode_wav(NARRATION_WAV, narration, "pcm_s16le")
    print(f"语音轨：loudnorm 实测 {float(nm['input_i']):+.2f} LUFS（TP {float(nm['input_tp']):+.2f}）"
          f"→ numpy 增益 {voice_gain_db:+.2f} dB → 目标 {VOICE_TARGET_LUFS:+.1f} LUFS")
    print(f"      真峰保护：裁前样本峰 {lim['peakBeforeDb']:+.2f} dBFS → "
          f"{lim['peakAfterDb']:+.2f} dBFS（限 {lim['samplesLimited']} 个采样，"
          f"最大衰减 {lim.get('minGainDb', 0.0):+.2f} dB）")

    # 配乐：裁/补到目标片长。补齐只在**内存里**补零（不写进配乐文件、不进交付文件），
    # 目标片长与配乐原始长度分别记账：bed 短了要如实写「尾部补 N 帧静音」。
    if not MUSIC_WAV.is_file():
        raise SystemExit(f"[E] 找不到配乐 {MUSIC_WAV}（本脚本不改配乐，请先生成）")
    music = decode_f32(MUSIC_WAV)
    bed_seconds = music.shape[0] / SR
    if music.shape[0] >= n_samples:
        music = music[:n_samples]
        padded_frames = 0
    else:
        padded_frames = n_samples - music.shape[0]
        music = np.vstack([music, np.zeros((padded_frames, CH), dtype=np.float32)])
    music_lufs = ebur128(MUSIC_WAV)

    # 闪避：语音包络 → 配乐 × 包络 + 语音
    duck, voice_frac = duck_envelope(narration)
    mix = music * duck[:, None] + narration
    PRE_DIR.mkdir(parents=True, exist_ok=True)
    pre_mix = PRE_DIR / "voice-mix.pre.wav"
    encode_wav(pre_mix, mix, "pcm_f32le")
    loud = measure_and_correct_mix(pre_mix, VOICE_MIX_WAV)
    # 采样数必须**恰好** = round(seconds * 48000)，不靠 -shortest
    nar_fix = enforce_exact_length(NARRATION_WAV, n_samples, "pcm_s16le")
    mix_fix = enforce_exact_length(VOICE_MIX_WAV, n_samples, "pcm_s24le")

    # 最终复核（对落盘文件，不是对内存）
    nar_l = ebur128(NARRATION_WAV)
    mix_l = ebur128(VOICE_MIX_WAV)
    nar_arr = decode_f32(NARRATION_WAV)
    mix_arr = decode_f32(VOICE_MIX_WAV)
    nar_frac = voiced_frame_ratio(nar_arr)
    mix_frac = voiced_frame_ratio(mix_arr)

    spec_problems: list[str] = []
    if nar_l["i"] is None or abs(nar_l["i"] - VOICE_TARGET_LUFS) > 1.0:
        spec_problems.append(f"narration.wav I={nar_l['i']} LUFS 偏离 {VOICE_TARGET_LUFS:+.1f}±1.0")
    if mix_l["i"] is None or abs(mix_l["i"] - MIX_TARGET_LUFS) > 0.5:
        spec_problems.append(f"voice-mix.wav I={mix_l['i']} LUFS 偏离 {MIX_TARGET_LUFS:+.1f}±0.5")
    if mix_l["tp"] is None or mix_l["tp"] > MIX_TARGET_TP:
        spec_problems.append(f"voice-mix.wav TP={mix_l['tp']} dBTP 超过 {MIX_TARGET_TP:+.1f}")

    nar_samples = decode_f32(NARRATION_WAV).shape[0]
    mix_samples = decode_f32(VOICE_MIX_WAV).shape[0]
    if nar_samples != n_samples:
        spec_problems.append(f"narration.wav 采样数 {nar_samples} ≠ {n_samples}")
    if mix_samples != n_samples:
        spec_problems.append(f"voice-mix.wav 采样数 {mix_samples} ≠ {n_samples}")
    report["samples"] = {"expected": n_samples, "narration": int(nar_samples),
                         "voiceMix": int(mix_samples),
                         "narrationFix": int(nar_fix), "voiceMixFix": int(mix_fix),
                         "targetSecExact": seconds,
                         "expectedFrom": f"round({seconds:.6f}s * {SR} Hz)"}
    report["music"] = {"path": "video/public/showcase/showcase.wav",
                       "bedSeconds": round(bed_seconds, 3),
                       "targetSeconds": round(seconds, 3),
                       "paddedFrames": int(padded_frames),
                       "paddedSec": round(padded_frames / SR, 3),
                       "padMethod": "numpy 补零（只在内存里、混音前；不写配乐文件）",
                       "lufs": music_lufs["i"], "tp": music_lufs["tp"],
                       "note": ("bed 与片长一致，未补静音" if padded_frames == 0
                                else f"bed {bed_seconds:.3f}s < target {seconds:.3f}s，"
                                     f"尾部补 {padded_frames} 帧静音（{padded_frames / SR:.3f}s）；"
                                     f"配乐按新片长重出后重跑，两者应一致")}
    report["duck"] = {"duckDb": DUCK_DB, "smoothSec": DUCK_SMOOTH_SEC,
                      "vadFrameSec": VAD_FRAME, "vadDb": VAD_DB,
                      "musicGainAtVoice": round(10.0 ** (DUCK_DB / 20.0), 4)}
    report["loudness"] = {
        "voiceGainDb": round(voice_gain_db, 3),
        "narrationPreLufs": round(float(nm["input_i"]), 2),
        "narrationTruePeakGuard": lim,
        "twoPass": {"targetI": MIX_TARGET_LUFS, "targetTp": MIX_TARGET_TP,
                    "firstPass": loud["firstPass"], "corrections": loud["corrections"]},
        "narration": nar_l, "voiceMix": mix_l,
        "voicedFrameRatio": {"narration": round(nar_frac, 4), "voiceMix": round(mix_frac, 4),
                             "thresholdDb": VAD_DB, "frameSec": VAD_FRAME},
    }
    report["ok"] = not spec_problems
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"配乐：bed {bed_seconds:.3f}s / target {seconds:.3f}s，"
          f"{'尾部补 ' + str(padded_frames) + ' 帧静音' if padded_frames else '无需补静音'}"
          f"  I {music_lufs['i']} LUFS / TP {music_lufs['tp']} dBTP")
    print(f"闪避：语音处配乐 {DUCK_DB:+.0f} dB，平滑 {DUCK_SMOOTH_SEC * 1000:.0f} ms，"
          f"有声帧 {voice_frac:.1%}（{VAD_FRAME * 1000:.0f} ms 帧 > {VAD_DB:+.0f} dBFS）")
    print(f"混音：两遍 loudnorm → I {mix_l['i']} LUFS / TP {mix_l['tp']} dBTP / LRA {mix_l['lra']} LU"
          f"（修正 {len(loud['corrections'])} 次）")
    print(f"      narration.wav I {nar_l['i']} LUFS / TP {nar_l['tp']} dBTP / LRA {nar_l['lra']} LU")
    print(f"      采样数：期望 {n_samples}（{seconds:.6f}s × {SR} Hz）；"
          f"narration {nar_samples}（修正 {nar_fix:+d}）/ voice-mix {mix_samples}（修正 {mix_fix:+d}）")
    print(f"      有声帧占比 narration {nar_frac:.1%} / voice-mix {mix_frac:.1%}")
    if spec_problems:
        for p in spec_problems:
            print(f"[FAIL] {p}")
        return 1
    print(f"\n全部通过：{len(rows)} 段在窗内且不重叠；voice-mix {mix_l['i']} LUFS / "
          f"{mix_l['tp']} dBTP；采样数 {mix_samples}（= {seconds:.6f}s × {SR} Hz）；"
          f"已写 narration.wav、voice-mix.wav、narrate.json")
    return 0


def cmd_check(script: dict, windows: dict, window_source: str,
              seconds: float, seconds_src: str) -> int:
    """只度量：不合成、不写 wav。用已有 narration.wav / voice-mix.wav + 实测时长。"""
    fps = float(script["fps"])
    for p in (NARRATION_WAV, VOICE_MIX_WAV):
        if not p.is_file():
            raise SystemExit(f"[E] 缺少 {p}（--check 不合成，请先跑一次 narrate.py）")
    durations, chars, dur_src = cached_durations(script)
    chain = validate_windows(script, windows, int(script["totalFrames"]))
    rows, problems = fit_gate(script, windows, durations, chars, seconds)
    n_samples = int(round(seconds * SR))
    print(f"旁白度量（source={window_source}；时长来源：{dur_src}；"
          f"目标片长 {seconds:.6f}s = {seconds_src} = {n_samples} 采样）\n")
    print(f"{'段 id':<10} {'字数':>4} {'秒':>7} {'窗口秒':>7} {'余量':>7} {'放置帧':>7}")
    for r in rows:
        print(f"{r['id']:<10} {r['chars']:>4} {r['durSec']:>7.3f} {r['windowSec']:>7.3f} "
              f"{r['marginSec']:>+7.3f} {r['placeFrame']:>7.1f}")
    margins = [r["marginSec"] for r in rows]
    if chain:
        print("\n窗口链自相矛盾（台词稿 fromFrame 过期，或 --props 缺对应 chapter）：")
        for c in chain:
            print("  ! " + c)

    nar_l = ebur128(NARRATION_WAV)
    mix_l = ebur128(VOICE_MIX_WAV)
    nar_arr = decode_f32(NARRATION_WAV)
    mix_arr = decode_f32(VOICE_MIX_WAV)
    nar_frac = voiced_frame_ratio(nar_arr)
    mix_frac = voiced_frame_ratio(mix_arr)
    nar_samples = int(nar_arr.shape[0])
    mix_samples = int(mix_arr.shape[0])
    nar_dur = nar_samples / SR
    mix_dur = mix_samples / SR
    print(f"\nnarration.wav  {nar_dur:7.3f}s  I {nar_l['i']} LUFS  TP {nar_l['tp']} dBTP  "
          f"LRA {nar_l['lra']} LU  有声帧 {nar_frac:.1%}")
    print(f"voice-mix.wav  {mix_dur:7.3f}s  I {mix_l['i']} LUFS  TP {mix_l['tp']} dBTP  "
          f"LRA {mix_l['lra']} LU  有声帧 {mix_frac:.1%}")
    print(f"（有声帧 = {VAD_FRAME * 1000:.0f} ms 帧 RMS > {VAD_DB:+.0f} dBFS；分母 = "
          f"ceil(时长 / {VAD_FRAME * 1000:.0f} ms)）")
    if MUSIC_WAV.is_file():
        bed_seconds = decode_f32(MUSIC_WAV).shape[0] / SR
        pad_frames = max(0, n_samples - int(round(bed_seconds * SR)))
        print(f"配乐 bed {bed_seconds:.3f}s / target {seconds:.3f}s，"
              f"{'尾部补 ' + str(pad_frames) + ' 帧静音（仅内存，混音前）' if pad_frames else '无需补静音'}")
    fails: list[str] = []
    if chain:
        fails.extend(f"窗口链：{c}" for c in chain)
    if problems:
        print_problem_table(problems)
        fails.extend(f"{p['kind']} {p['id']} 超 {p['overSec']:+.3f}s" for p in problems)
    if nar_samples != n_samples:
        fails.append(f"narration.wav 采样数 {nar_samples} ≠ 期望 {n_samples}"
                     f"（{seconds:.6f}s × {SR} Hz）")
    if mix_samples != n_samples:
        fails.append(f"voice-mix.wav 采样数 {mix_samples} ≠ 期望 {n_samples}"
                     f"（{seconds:.6f}s × {SR} Hz）")
    if nar_l["i"] is None or abs(nar_l["i"] - VOICE_TARGET_LUFS) > 1.0:
        fails.append(f"narration.wav I={nar_l['i']} 偏离 {VOICE_TARGET_LUFS:+.1f}±1.0")
    if mix_l["i"] is None or abs(mix_l["i"] - MIX_TARGET_LUFS) > 0.5:
        fails.append(f"voice-mix.wav I={mix_l['i']} 偏离 {MIX_TARGET_LUFS:+.1f}±0.5")
    if mix_l["tp"] is None or mix_l["tp"] > MIX_TARGET_TP:
        fails.append(f"voice-mix.wav TP={mix_l['tp']} 超过 {MIX_TARGET_TP:+.1f}")
    print(f"\n余量范围 {min(margins):+.3f} .. {max(margins):+.3f}s")
    if fails:
        print(f"[FAIL] {len(fails)} 条：")
        for f in fails:
            print("  ! " + f)
        return 1
    print(f"[OK] {len(rows)} 段在窗内（source={window_source}）、两条 wav 采样数与响度均达标")
    return 0


# ── self-test：证明「塞不下会红」，不联网 ─────────────────────────────────────
def _fit_spec(script: dict, seconds: float, segments: list[dict]) -> dict:
    return {"fps": script["fps"], "seconds": seconds,
            "segments": [{"id": s["id"], "fromFrame": s["fromFrame"],
                          "windowFrames": s["windowFrames"], "durSec": s["durSec"],
                          "chars": s["chars"]} for s in segments]}


def cmd_fit_only(spec_path: Path) -> int:
    """内部子命令：只跑容量断言（无网络、无 ffmpeg），返回 1 = 塞不下。"""
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    script = {"fps": spec["fps"], "segments": [{"id": s["id"], "fromFrame": s["fromFrame"],
                                                "windowFrames": s["windowFrames"]}
                                               for s in spec["segments"]]}
    windows = {s["id"]: (int(s["fromFrame"]), int(s["windowFrames"])) for s in spec["segments"]}
    durations = {s["id"]: float(s["durSec"]) for s in spec["segments"]}
    chars = {s["id"]: int(s["chars"]) for s in spec["segments"]}
    rows, problems = fit_gate(script, windows, durations, chars, float(spec["seconds"]))
    print(f"{'段 id':<10} {'字数':>4} {'实测秒':>7} {'窗口秒':>7} {'余量':>7}")
    for r in rows:
        print(f"{r['id']:<10} {r['chars']:>4} {r['durSec']:>7.3f} {r['windowSec']:>7.3f} "
              f"{r['marginSec']:>+7.3f}")
    if problems:
        print_problem_table(problems)
        return 1
    return 0


def cmd_self_test(script: dict, windows: dict, seconds: float) -> int:
    """两个反例必须 exit 1，一个正例必须 exit 0。全部是纯算术，不跑 TTS、不联网。"""
    PRE_DIR.mkdir(parents=True, exist_ok=True)
    base, _chars, dur_src = cached_durations(script)
    spc = [base[s["id"]] / max(1, len(s["text"])) for s in script["segments"]]
    spc_med = float(np.median(spc))
    sega = [{"id": s["id"], "fromFrame": windows[s["id"]][0],
             "windowFrames": windows[s["id"]][1],
             "chars": len(s["text"]), "durSec": base[s["id"]]} for s in script["segments"]]
    print(f"self-test：时长来源 {dur_src}；每字 {spc_med:.4f}s（中位）= {1 / spc_med:.2f} 字/秒\n")

    # 反例 1：某段台词临时 200 字、窗口压到 2s（60 帧 @30fps）→ 必须 exit 1
    seg1 = [dict(s) for s in sega]
    seg1[0] = dict(seg1[0])
    seg1[0]["chars"] = 200
    seg1[0]["durSec"] = round(200 * spc_med, 3)
    seg1[0]["windowFrames"] = 60
    spec1 = PRE_DIR / "selftest-case1.json"
    spec1.write_text(json.dumps(_fit_spec(script, seconds, seg1), ensure_ascii=False, indent=2),
                     encoding="utf-8")

    # 反例 2：fps 30→60，窗口全部缩半（时长不变）→ 必须 exit 1
    spec2 = PRE_DIR / "selftest-case2.json"
    s60 = dict(script)
    s60["fps"] = 60
    spec2.write_text(json.dumps(_fit_spec(s60, seconds, sega), ensure_ascii=False, indent=2),
                     encoding="utf-8")

    # 正例：原稿 + 实测时长 + 原 fps → 必须 exit 0（证明闸门不是永远红）
    spec0 = PRE_DIR / "selftest-case0.json"
    spec0.write_text(json.dumps(_fit_spec(script, seconds, sega), ensure_ascii=False, indent=2),
                     encoding="utf-8")

    me = str(Path(__file__).resolve())
    cases = [
        ("反例1 200字/2s窗", spec1, 1),
        ("反例2 fps=60 窗口缩半", spec2, 1),
        ("正例 原稿", spec0, 0),
    ]
    bad = 0
    for label, spec, expect in cases:
        r = subprocess.run([sys.executable, me, "--_fit", str(spec)],
                           capture_output=True, text=True, errors="replace", timeout=120)
        ok = r.returncode == expect
        detail = ""
        if "反例1" in label:
            detail = "（表里出现超窗条目：%s）" % ("是" if "超窗" in r.stdout else "否")
        print(f"[{'PASS' if ok else 'FAIL'}] {label}：exit {r.returncode}（期望 {expect}）{detail}")
        if not ok:
            bad += 1
            print((r.stdout or "")[-600:])
            print((r.stderr or "")[-600:])
    if bad:
        print(f"\nself-test 失败：{bad}/{len(cases)} 个用例退出码不对")
        return 1
    print(f"\nself-test 通过：2 个反例都红（exit 1），1 个正例绿（exit 0）；"
          f"3 个子进程，0 次 TTS 调用")
    return 0


def _sha12(path: Path) -> str:
    import hashlib
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()[:12]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description="中文旁白：逐段 TTS → 去静音 → 章节窗口断言 → 闪避混音")
    ap.add_argument("--check", action="store_true",
                    help="只度量，不写 wav（用已有 narration.wav / voice-mix.wav）")
    ap.add_argument("--self-test", action="store_true",
                    help="证明「塞不下会红」：2 反例 + 1 正例，不联网")
    ap.add_argument("--seconds", type=float, default=None,
                    help="目标片长（秒）；缺省 = totalFrames / fps")
    ap.add_argument("--props", type=Path, default=None,
                    help="章节窗口真值来源（含 chapters[] 的 props.json）；缺省回退台词稿")
    ap.add_argument("--_fit", type=Path, default=None, help=argparse.SUPPRESS)
    args = ap.parse_args(argv)

    if args._fit is not None:
        return cmd_fit_only(args._fit)

    try:
        script = load_script()
        seconds, src = target_seconds(script, args.seconds)
        windows, window_source = resolve_windows(script, args.props)
        if args.self_test:
            return cmd_self_test(script, windows, seconds)
        if args.check:
            return cmd_check(script, windows, window_source, seconds, src)
        return cmd_run(script, windows, window_source, seconds, src)
    except SystemExit as e:                      # _which / load_script 的 2 号退出
        code = e.code
        if isinstance(code, str):
            print(code, file=sys.stderr)
            return 2
        return int(code) if isinstance(code, int) else 2
    except (RuntimeError, OSError) as e:
        print(f"[E] {e}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
