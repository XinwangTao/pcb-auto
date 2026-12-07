#!/usr/bin/env python
"""check-film.py — 成片闸门：只判**能量得到证明**的东西，不判审美。

为什么需要它（这一条是本仓库踩过的）：
  数据闸门（check-reel.mjs）只能证明「JSON 合规、几何可复算」，它证明不了
  「片子在动、有景别变化、没有黑帧/死气」。上一版 384 帧一镜到底，
  数据闸门全绿，但抽帧度量出来 0 个景别变化、241 帧几乎不动 —— 数据合规 ≠ 成片可看。

判据（每条都实测、都有分母）：
  F1 容器：帧数 == 期望；**分辨率 == 期望**；**帧率 == 期望**；yuv420p + tv
  F2 曝光：没有近黑帧（整帧均值 < 6/255）；且整片平均亮度 >= 12/255（不是一部黑片）
  F3 死气：不存在连续 > 20 帧画面几乎不动（与 **6 帧前**比，mean abs diff < 0.006）
  F3 分章死气：每个非静态章节各自的最长死气 <= 20 帧（一部片可以整体在动、某章冻住）
  F4 切点：所有**计划**切点必须在画面里可见（逐帧像素差的相对中位数 >= 3× 且 >= 0.012）
  F4 章节上限：章节片没有「单章超过 20.7 s」的持镜；分镜片则最长镜头 <= 72 帧
           （360° 转台是连续运动，按 id/kind 豁免）
  F5 收尾：最后 15 帧必须基本静止（海报帧是停住的）
  F6 声音：有音轨；响度落在 target ± 1.5 LU；真峰值 <= -1.0 dBTP

**2026-11-30 修复的三个「闸门打不穿」缺陷**（来自对抗审查 `_scratch/adv/verify/report.md`）：
  1. F3 原来用**循环外泄漏的最后一帧**算 6 帧差（`f` 在 for 循环结束后仍是最后一帧），
     于是 d6 恒等于「末帧 vs 环形缓冲里存在的帧」，几乎恒为 1.0；`worstStillRun` 永远是
     0–2 —— 一条**整章冻住 462 帧**的真片照样全绿。现在在解码循环内逐帧算 d6。
  2. `--hold-limit 0` 让 `if r.get("holdLimit"):` 直接跳过 F4-hold —— 而发布流水线
     `make-showcase.mjs` 传的正是 0。现在 0 的含义改为「auto」：有分镜表按镜头判，
     有章节表按章节上限判，**不再等于关掉**。
  3. 分辨率/帧率从来没有断言 —— 480×360 的 4:3 片子也能过。现在 `--expect-size` /
     `--expect-fps` 是显式判据。
  另外 `--self-test` 不再只喂字典（字典测不到量具本身的 bug）：它会**用 ffmpeg 现造两条
  测试片**（一条含 40 帧冻帧、一条连续运动），跑真实的 analyse() 再判，证明量具会红。

退出码（仓库契约，一码一义）：
  0 = 全部通过
  1 = 测到了，至少一条不过
  2 = 测不了（缺成片 / 缺 ffprobe / 缺 ffmpeg / 缺 timeline）

用法：
  python video/reel/check-film.py --video reel/out/v2/reel-9x16-score.mp4 \
      --props video/public/reel/esp32s3-wireless-mic-v5.json --lufs -15
  python video/reel/check-film.py --video <mp4> --expect-size 1080x1920 --expect-fps 30
  python video/reel/check-film.py --video <mp4> --self-test    # 证明闸门会红（现造测试片）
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

import numpy as np


def _tool(name: str, env: str) -> str:
    """找外部工具：环境变量优先，其次 PATH。不写死本机路径（仓库 dev-path-scan 闸门会红）。"""
    v = os.environ.get(env)
    if v and Path(v).exists():
        return v
    return shutil.which(name) or name


FFMPEG = _tool("ffmpeg", "REEL_FFMPEG")
FFPROBE = _tool("ffprobe", "REEL_FFPROBE")

NEAR_BLACK = 6.0
MIN_LUMA_MEAN = 12.0
STILL_DIFF = 0.006
STILL_RUN = 20
MAX_SHOT = 72
MIN_CUTS = 6
CHAPTER_CAP = 620  # 章节片：单章最长 20.7 s。超过这个就说明某一段在硬撑时长。
# 「最长镜头」上限只该约束**静止或近静止**的持镜；360° 转台是一整段连续运动，
# 按 72 帧上限判它等于禁止做转台（实测 120 帧被误判）。
HOLD_EXEMPT_KINDS = {"turntable"}


def probe(path: Path) -> dict:
    out = subprocess.run(
        [FFPROBE, "-v", "error", "-show_entries",
         "format=duration:stream=index,codec_type,codec_name,width,height,r_frame_rate,nb_frames,pix_fmt,color_range,sample_rate,channels",
         "-of", "json", str(path)], capture_output=True, text=True)
    if out.returncode != 0:
        raise RuntimeError(out.stderr.strip()[:200])
    return json.loads(out.stdout)


def gray_frames(path: Path, w: int, h: int):
    p = subprocess.Popen([FFMPEG, "-v", "error", "-i", str(path), "-f", "rawvideo", "-pix_fmt", "gray", "-"],
                         stdout=subprocess.PIPE)
    fsz = w * h
    try:
        while True:
            b = p.stdout.read(fsz)
            if not b or len(b) < fsz:
                return
            yield np.frombuffer(b, dtype=np.uint8).reshape(h, w)
    finally:
        p.stdout.close()
        p.kill()


def loudness(path: Path) -> dict:
    out = subprocess.run([FFMPEG, "-hide_banner", "-nostats", "-i", str(path),
                          "-af", "ebur128=peak=true", "-f", "null", "-"], capture_output=True, text=True)
    txt = out.stderr
    i = txt.rfind("Integrated loudness")
    seg = txt[i:] if i >= 0 else txt
    m = re.search(r"I:\s*(-?[\d.]+|-inf)\s*LUFS", seg)
    tp = re.search(r"Peak:\s*(-?[\d.]+|-inf)\s*dBFS", seg)

    def num(x):
        if not x:
            return None
        v = x.group(1)
        return -99.0 if "inf" in v else float(v)

    return {"lufs": num(m), "truePeak": num(tp)}


def _still_runs(d6: np.ndarray, static_ok: list[tuple[int, int]]) -> tuple[int, int]:
    """最长连续「6 帧几乎不动」的段：返回 (长度, 起始帧)。"""
    worst, worst_at, run = 0, -1, 0

    def allowed(i: int) -> bool:
        return any(a <= i < b for a, b in static_ok)

    for i, d in enumerate(d6):
        if d < STILL_DIFF and not allowed(i):
            run += 1
            if run > worst:
                worst, worst_at = run, i - run + 1
        else:
            run = 0
    return worst, worst_at


def analyse(path: Path, props: dict | None, planned: list[int] | None = None,
            static_ok: list[tuple[int, int]] | None = None,
            planned_shots: list[dict] | None = None,
            chapters: list[dict] | None = None) -> dict:
    pr = probe(path)
    streams = pr.get("streams") or []
    v = next((s for s in streams if s.get("codec_type") == "video"), None)
    a = next((s for s in streams if s.get("codec_type") == "audio"), None)
    if v is None:
        raise RuntimeError("没有视频流")
    w, h = int(v["width"]), int(v["height"])
    num, den = str(v["r_frame_rate"]).split("/")
    fps = float(num) / float(den)

    means, diffs, histd, d6_list = [], [], [], []
    prev = None
    prev_h = None
    past: list[np.ndarray] = []
    n = 0
    for f in gray_frames(path, w, h):
        means.append(float(f.mean()))
        if prev is not None:
            diffs.append(float(np.abs(f.astype(np.int16) - prev.astype(np.int16)).mean()) / 255.0)
            hh = np.bincount((f.astype(np.uint16) * 31 // 255).ravel(), minlength=32).astype(np.float32)
            hh /= hh.sum()
            histd.append(float(np.abs(hh - prev_h).sum()) / 2.0)
        else:
            diffs.append(0.0)
            histd.append(0.0)
        # F3 的「不动」= 与 **6 帧前**相比的累计位移足够小。逐帧最大差会把 3°/帧 的
        # 3D 自转（每帧 0.004）判成死气（实测假红 30 帧）。这里在循环内保留 7 帧。
        past.append(f)
        if len(past) > 7:
            past.pop(0)
        d6_list.append(
            1.0 if len(past) < 7
            else float(np.abs(f.astype(np.int16) - past[0].astype(np.int16)).mean()) / 255.0
        )
        prev = f
        prev_h = np.bincount((f.astype(np.uint16) * 31 // 255).ravel(), minlength=32).astype(np.float32)
        prev_h /= prev_h.sum()
        n += 1

    means_a = np.array(means)
    d6 = np.array(d6_list)
    static_ok = static_ok or []
    worst_still, worst_at = _still_runs(d6, static_ok)

    # F3 分章死气：一章整体在动、但某一章冻住 —— 只有按章算才看得见。
    chapter_still = []
    for ch in (chapters or []):
        try:
            c_from, c_to = int(ch["from"]), int(ch["to"])
        except (KeyError, TypeError, ValueError):
            continue
        if c_to <= c_from or c_to > n:
            continue
        if ch.get("static"):
            chapter_still.append({"id": ch.get("id"), "from": c_from, "to": c_to,
                                  "worstStillRun": 0, "exempt": "static"})
            continue
        seg = _still_runs(d6[c_from:c_to], [(max(0, x - c_from), max(0, y - c_from)) for x, y in static_ok])
        chapter_still.append({"id": ch.get("id"), "from": c_from, "to": c_to,
                              "worstStillRun": int(seg[0]), "worstStillAt": c_from + int(seg[1]),
                              "maxStillFrames": int(ch.get("maxStillFrames") or STILL_RUN)})

    dif = np.array(diffs)
    pix_med = float(np.median(dif)) or 1e-6
    cuts, cut_evidence, missing, declared = [], [], [], []

    if planned:
        for c in planned:
            c = int(c)
            if c <= 0 or c >= n:
                continue
            ratio = float(dif[c] / pix_med)
            visible = float(dif[c]) >= max(0.012, 3.0 * pix_med)
            cut_evidence.append({"frame": c, "pixDiff": round(float(dif[c]), 5),
                                 "xMedian": round(ratio, 2), "visible": visible})
            if visible:
                cuts.append(c)
        declared = [int(c) for c in planned if 0 < int(c) < n]
        missing = [e["frame"] for e in cut_evidence if not e["visible"]]
    else:
        hd = np.array(histd)
        med = float(np.median(hd))
        mad = float(np.median(np.abs(hd - med))) or 1e-6
        thr = max(0.10, med + 6 * mad)
        for i in range(1, n - 1):
            if hd[i] >= thr and hd[i] >= hd[i - 1] and hd[i] >= hd[i + 1]:
                if cuts and i - cuts[-1] < 4:
                    continue
                cuts.append(i)

    bounds = [0] + cuts + [n - 1]
    shots = [bounds[k + 1] - bounds[k] for k in range(len(bounds) - 1)]
    max_shot = max(shots) if shots else n
    if planned_shots:
        def _exempt(sh):
            return sh.get("id") in HOLD_EXEMPT_KINDS or sh.get("kind") in HOLD_EXEMPT_KINDS

        shots = [int(sh["to"]) - int(sh["from"]) for sh in planned_shots]
        held = [int(sh["to"]) - int(sh["from"]) for sh in planned_shots if not _exempt(sh)]
        max_shot = max(held) if held else n

    max_chapter = 0
    if chapters:
        lens = [int(c["to"]) - int(c["from"]) for c in chapters if int(c.get("to", 0)) > int(c.get("from", 0))]
        max_chapter = max(lens) if lens else 0

    tail = diffs[-15:] if len(diffs) >= 15 else diffs
    tail_motion = float(np.max(tail[1:])) if len(tail) > 1 else 1.0

    audio = None
    if a is not None:
        audio = {"codec": a.get("codec_name"), "sr": a.get("sample_rate"), "ch": a.get("channels")}
        audio.update(loudness(path))
    return {
        "video": path.as_posix(),
        "frames": n,
        "w": w, "h": h, "fps": round(fps, 3),
        "pix_fmt": v.get("pix_fmt"), "color_range": v.get("color_range"),
        "expectedFrames": (props or {}).get("timeline", {}).get("totalFrames"),
        "lumaMean": round(float(means_a.mean()), 2),
        "darkFrames": int((means_a < NEAR_BLACK).sum()),
        "darkestFrame": int(np.argmin(means_a)),
        "cuts": cuts,
        "shotCount": len(shots),
        "shots": shots,
        "maxShotFrames": int(max_shot),
        "maxChapterFrames": int(max_chapter),
        "cutEvidence": cut_evidence,
        "missingCuts": missing,
        "declaredCuts": declared,
        "worstStillRun": int(worst_still),
        "worstStillAt": int(worst_at),
        "chapterStill": chapter_still,
        "hasChapters": bool(chapters),
        "tailMotion": round(tail_motion, 4),
        "audio": audio,
    }


def verdict(r: dict, target_lufs: float) -> list[dict]:
    checks = []

    def add(cid, ok, expect, actual):
        checks.append({"id": cid, "ok": bool(ok), "expect": expect, "actual": actual})

    exp = r.get("expectFrames")
    add("F1-frames", exp is None or r["frames"] == int(exp), f"== {exp}", r["frames"])
    add("F1-pixfmt", r["pix_fmt"] == "yuv420p" and r["color_range"] == "tv",
        "yuv420p + tv", f"{r['pix_fmt']} + {r['color_range']}")
    if r.get("expectSize"):
        add("F1-size", f"{r['w']}x{r['h']}" == r["expectSize"], f"== {r['expectSize']}", f"{r['w']}x{r['h']}")
    if r.get("expectFps"):
        add("F1-fps", abs(float(r["fps"]) - float(r["expectFps"])) < 0.01, f"== {r['expectFps']}", r["fps"])
    add("F2-dark", r["darkFrames"] == 0, "0 near-black frames (<6/255)", r["darkFrames"])
    add("F2-luma", r["lumaMean"] >= MIN_LUMA_MEAN, f"lumaMean >= {MIN_LUMA_MEAN}/255", r["lumaMean"])
    # 章节片按章判死气：每章有自己的静止预算（真实录屏的章节预算更宽，但**必须是
    # 在数据里显式声明的**，不能像以前那样用一个全局 --hold-limit 0 把判据关掉）。
    if r.get("chapterStill"):
        bad = [c for c in r["chapterStill"]
               if int(c.get("worstStillRun") or 0) > int(c.get("maxStillFrames") or STILL_RUN)]
        add("F3-chapters", not bad, f"every chapter within its declared stillness budget (default {STILL_RUN} frames)",
            "ok" if not bad
            else ", ".join(f"{c['id']}={c['worstStillRun']}>{c.get('maxStillFrames') or STILL_RUN}" for c in bad))
    else:
        add("F3-still", r["worstStillRun"] <= STILL_RUN, f"<= {STILL_RUN} frames still", r["worstStillRun"])
    if r.get("declaredCuts"):
        add("F4-cuts", not r["missingCuts"],
            f"all {len(r['declaredCuts'])} planned cuts visible in the picture",
            f"{len(r['declaredCuts']) - len(r['missingCuts'])}/{len(r['declaredCuts'])}"
            + (f" missing {r['missingCuts']}" if r["missingCuts"] else ""))
    else:
        add("F4-cuts", len(r["cuts"]) >= MIN_CUTS, f">= {MIN_CUTS} detected cuts", len(r["cuts"]))
    add("F4-shots", r["shotCount"] >= 4, ">= 4 shots", r["shotCount"])
    if r.get("holdLimit"):
        add("F4-hold", r["maxShotFrames"] <= r["holdLimit"],
            f"longest shot <= {r['holdLimit']} frames（连续运动的镜头不计：{sorted(HOLD_EXEMPT_KINDS)}）",
            r["maxShotFrames"])
    if r.get("hasChapters") and r.get("maxChapterFrames"):
        add("F4-chapters", r["maxChapterFrames"] <= CHAPTER_CAP,
            f"longest chapter <= {CHAPTER_CAP} frames ({CHAPTER_CAP / 30:.1f} s)", r["maxChapterFrames"])
    add("F5-poster", r["tailMotion"] <= 0.004, "max frame-to-frame change over the last 15 frames (<= 0.004)", r["tailMotion"])
    if r["audio"] is None:
        add("F6-audio", False, "an audio track", "none")
    else:
        lu = r["audio"].get("lufs")
        tp = r["audio"].get("truePeak")
        add("F6-audio", True, "audio stream present", f"{r['audio']['codec']} {r['audio']['sr']}Hz {r['audio']['ch']}ch")
        add("F6-lufs", lu is not None and abs(lu - target_lufs) <= 1.5, f"{target_lufs} ± 1.5 LUFS", lu)
        add("F6-tp", tp is not None and tp <= -1.0, "<= -1.0 dBTP", tp)
    return checks


# ── self-test：现造测试片，证明量具（不只是判据字典）会红 ──────────────────
def _write_clip(path: Path, frames: list[np.ndarray], w: int, h: int, fps: int = 30) -> None:
    p = subprocess.Popen([FFMPEG, "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "gray",
                          "-s", f"{w}x{h}", "-r", str(fps), "-i", "-",
                          "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", str(path)],
                         stdin=subprocess.PIPE)
    for f in frames:
        p.stdin.write(f.astype(np.uint8).tobytes())
    p.stdin.close()
    p.wait()
    if p.returncode != 0:
        raise RuntimeError(f"造测试片失败：{path.name}")


def _synthetic_clips(tmp: Path) -> dict:
    """两条 120 帧测试片：good = 每帧都在变；frozen = 第 40–79 帧逐像素相同。"""
    w, h, n = 320, 240, 120
    rng = np.random.default_rng(7)
    base = rng.integers(20, 60, size=(h, w), dtype=np.uint8)
    good, frozen = [], []
    for i in range(n):
        # 一个 40×60 的亮块每帧右移 3 px（连续运动）
        g = base.copy()
        x = (3 * i) % (w - 60)
        g[80:120, x:x + 60] = 220
        good.append(g)
        if 40 <= i < 80:
            frozen.append(good[39])          # 40 帧逐像素冻结
        else:
            frozen.append(g)
    _write_clip(tmp / "good.mp4", good, w, h)
    _write_clip(tmp / "frozen.mp4", frozen, w, h)
    return {"good": tmp / "good.mp4", "frozen": tmp / "frozen.mp4"}


def self_test(target_lufs: float) -> int:
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        clips = _synthetic_clips(tmp)
        good = analyse(clips["good"], None)
        frozen = analyse(clips["frozen"], None, chapters=[{"id": "ch1", "from": 0, "to": 120}])

        cases = []
        # ① 量具本身能不能测出「冻住 40 帧」——这是原 bug 的核心（原来恒为 0–2）
        cases.append(("frozen 40 frames must be measured as still >= 30",
                      frozen["worstStillRun"] >= 30, f"worstStill={frozen['worstStillRun']}"))
        # ② 分章读数也要红
        ch_bad = [c for c in verdict(frozen, target_lufs) if not c["ok"]]
        cases.append(("frozen film must fail F3 (global or per-chapter)",
                      any(c["id"] in ("F3-still", "F3-chapters") for c in ch_bad),
                      ",".join(c["id"] for c in ch_bad)))
        # ③ 连续运动的片子必须绿（不能把运动误判成死气）
        cases.append(("moving film must be measured as still <= 5", good["worstStillRun"] <= 5,
                      f"worstStill={good['worstStillRun']}"))
        # ④ 尺寸/帧率断言会红
        r = dict(good, expectSize="1080x1920")
        cases.append(("wrong size must be red",
                      any(c["id"] == "F1-size" and not c["ok"] for c in verdict(r, target_lufs)),
                      f"{good['w']}x{good['h']}"))
        r = dict(good, expectFps=25)
        cases.append(("wrong fps must be red",
                      any(c["id"] == "F1-fps" and not c["ok"] for c in verdict(r, target_lufs)),
                      good["fps"]))
        # ⑤ 章节超长会红
        r = dict(good, hasChapters=True, maxChapterFrames=900)
        cases.append(("over-long chapter must be red",
                      any(c["id"] == "F4-chapters" and not c["ok"] for c in verdict(r, target_lufs)), 900))
        # ⑥ 字典级反例（保留原有 5 条）
        base = {"frames": 384, "expectedFrames": 384, "pix_fmt": "yuv420p", "color_range": "tv",
                "darkFrames": 0, "lumaMean": 40.0, "worstStillRun": 2, "shotCount": 9,
                "cuts": [24, 83, 144, 189, 226, 258, 288, 330],
                "declaredCuts": [24, 83, 144, 189, 226, 258, 288, 330], "missingCuts": [],
                "maxShotFrames": 59, "tailMotion": 0.001,
                "audio": {"codec": "aac", "sr": "48000", "ch": 2, "lufs": -15.1, "truePeak": -1.6}}
        dict_cases = [
            ("near-black frames", dict(base, darkFrames=12)),
            ("almost-black film", dict(base, lumaMean=9.0)),
            ("one 384-frame shot", dict(base, shotCount=1, cuts=[], maxShotFrames=384)),
            ("no audio track", dict(base, audio=None)),
            ("poster keeps moving", dict(base, tailMotion=0.08)),
            ("a planned cut went missing", dict(base, missingCuts=[144])),
            ("a chapter is frozen", dict(base, chapterStill=[{"id": "mid", "from": 100, "to": 300, "worstStillRun": 80}])),
        ]
        for name, v in dict_cases:
            reds = [c["id"] for c in verdict(v, target_lufs) if not c["ok"]]
            cases.append((name, bool(reds), ",".join(reds)))
        good_ok = all(c["ok"] for c in verdict(base, target_lufs))

        bad = 0
        for name, ok, detail in cases:
            if not ok:
                bad += 1
            print(f"  [{'PASS' if ok else 'FAIL'}] {name}  ({detail})")
        print(f"self-test: {len(cases) - bad}/{len(cases)} expectations met; real sample green = {good_ok}")
        return 0 if (bad == 0 and good_ok) else 1


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--video", default=None)
    ap.add_argument("--props", default=None)
    ap.add_argument("--lufs", type=float, default=-15.0)
    ap.add_argument("--expect-frames", type=int, default=None, help="期望帧数（不给则用分镜表章节末帧或 props 的 timeline.totalFrames）")
    ap.add_argument("--expect-size", default=None, metavar="WxH", help="期望分辨率，如 1080x1920（不给则不判）")
    ap.add_argument("--expect-fps", type=float, default=None, help="期望帧率（不给则不判）")
    ap.add_argument("--hold-limit", type=int, default=72,
                    help="最长镜头帧数上限；0 = auto（有分镜表按镜头判，有章节表按章节上限判，**不等于关掉**）")
    ap.add_argument("--static-ok", default=None, metavar="A-B,C-D", help="允许静止的帧区间（片头/收尾卡本来就是停住的）")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--shots", default=None, help="分镜表 JSON（video/reel/shots.mjs 的输出）；给了就验证这些切点真的在画面里")
    ap.add_argument("--self-test", action="store_true", help="现造测试片，证明量具会红")
    ap.add_argument("--content-master", default=None,
                    help="投放副本专用：内容度量（黑帧/亮度/死气/镜头数/收尾）在**母版**上量，"
                         "结构度量（帧数/分辨率/帧率/像素格式/切点/音频）在副本上量。"
                         "为什么：静止阈值是绝对像素差（0.006），而整帧平均差会随分辨率变化 —— "
                         "同一条片 1080p 量出 teaser 13 帧不动、720p 量出 32 帧，这不是内容变了，"
                         "是量具的刻度变了。内容只该量一次，在母版上量。")
    args = ap.parse_args()

    if args.self_test:
        return self_test(args.lufs)

    if not args.video:
        print("[2] 需要 --video", file=sys.stderr)
        return 2
    video = Path(args.video)
    if not video.exists():
        print(f"[2] 缺成片：{video}", file=sys.stderr)
        return 2
    planned = None
    planned_shots = []
    chapters = []
    shots_total = None
    if args.shots:
        sp = Path(args.shots)
        if not sp.exists():
            print(f"[2] 缺分镜表：{sp}", file=sys.stderr)
            return 2
        _sj = json.loads(sp.read_text(encoding="utf-8"))
        planned = _sj.get("cuts") or []
        planned_shots = _sj.get("shots") or []
        chapters = _sj.get("chapters") or []
        # 分镜表如果带 chapters（带章节的片子），期望帧数就从它推 —— 否则会拿成
        # props 里 board-reel 的 504 帧，对一章一数据的片子必然假红（实测踩过）。
        _ch = chapters
        if _ch and int(_ch[-1].get("to") or 0) > 0:
            shots_total = int(_ch[-1]["to"])
    static_ok = []
    if args.static_ok:
        for part in args.static_ok.split(","):
            if not part.strip():
                continue
            a, _sep, b = part.partition("-")
            static_ok.append((int(a), int(b)))
    props = None
    if args.props:
        p = Path(args.props)
        if not p.exists():
            print(f"[2] 缺 props：{p}", file=sys.stderr)
            return 2
        props = json.loads(p.read_text(encoding="utf-8"))
    if not Path(FFPROBE).exists() or not Path(FFMPEG).exists():
        print("[2] 缺 ffprobe / ffmpeg", file=sys.stderr)
        return 2
    try:
        r = analyse(video, props, planned, static_ok, planned_shots, chapters)
    except Exception as e:  # 环境问题，不是判据失败
        print(f"[2] 测不了：{e}", file=sys.stderr)
        return 2

    # 投放副本：内容度量改在母版上做（见 --content-master 的说明）。
    content_from = None
    if args.content_master:
        mp = Path(args.content_master)
        if not mp.exists():
            print(f"[2] 缺内容母版：{mp}", file=sys.stderr)
            return 2
        try:
            rm = analyse(mp, props, planned, static_ok, planned_shots, chapters)
        except Exception as e:
            print(f"[2] 测不了母版：{e}", file=sys.stderr)
            return 2
        if rm["frames"] != r["frames"]:
            print(f"[1] 副本与母版帧数不同（副本 {r['frames']} / 母版 {rm['frames']}）—— 不是同一部片",
                  file=sys.stderr)
            return 1
        content_from = mp.as_posix()
        for k in ("darkFrames", "lumaMean", "worstStillRun", "worstStillAt", "chapterStill",
                  "shotCount", "shots", "maxShotFrames", "maxChapterFrames", "tailMotion", "hasChapters"):
            if k in rm:
                r[k] = rm[k]
        if not planned_shots and rm.get("shots"):
            r["shots"] = rm["shots"]

    if args.expect_frames is not None:
        r["expectFrames"] = args.expect_frames
    elif shots_total is not None:
        r["expectFrames"] = shots_total
    elif r.get("expectedFrames") is not None:
        r["expectFrames"] = int(r["expectedFrames"])
    # hold-limit：0 = auto。有分镜表 → 按镜头；只有章节表 → 交给 F4-chapters；都没有 → 72。
    if args.hold_limit == 0:
        if planned_shots:
            r["holdLimit"] = MAX_SHOT
        elif chapters:
            r["holdLimit"] = 0
        else:
            r["holdLimit"] = MAX_SHOT
    else:
        r["holdLimit"] = args.hold_limit
    r["expectSize"] = args.expect_size
    r["expectFps"] = args.expect_fps
    checks = verdict(r, args.lufs)
    failed = [c for c in checks if not c["ok"]]
    summary = {
        "ok": not failed,
        "video": r["video"],
        "frames": r["frames"], "w": r["w"], "h": r["h"], "fps": r["fps"],
        "lumaMean": r["lumaMean"], "darkFrames": r["darkFrames"],
        "shotCount": r["shotCount"], "cuts": r["cuts"], "cutEvidence": r["cutEvidence"],
        "missingCuts": r["missingCuts"], "maxShotFrames": r["maxShotFrames"],
        "maxChapterFrames": r["maxChapterFrames"], "chapterStill": r["chapterStill"],
        "worstStillRun": r["worstStillRun"], "tailMotion": r["tailMotion"],
        "audio": r["audio"],
        "contentFrom": content_from,
        "checks": checks,
    }
    if args.json:
        print(json.dumps(summary, ensure_ascii=False, indent=2))
    else:
        print(f"video={video.name} {r['w']}x{r['h']} {r['fps']}fps frames={r['frames']} contentFrom={content_from or 'self'} "
              f"luma={r['lumaMean']} dark={r['darkFrames']}")
        print(f"shots={r['shotCount']} cuts={r['cuts']} missing={r['missingCuts']} longest={r['maxShotFrames']}f "
              f"worstStill={r['worstStillRun']}f tailMotion={r['tailMotion']}")
        if r["chapterStill"]:
            print("  chapterStill=" + ", ".join(f"{c['id']}={c['worstStillRun']}" for c in r["chapterStill"]))
        if r["audio"]:
            print(f"audio={r['audio']['codec']} {r['audio']['sr']}Hz {r['audio']['ch']}ch "
                  f"lufs={r['audio']['lufs']} tp={r['audio']['truePeak']}")
        for c in checks:
            print(f"  {'PASS' if c['ok'] else 'FAIL'} {c['id']}: {c['actual']}  (expect {c['expect']})")
    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
