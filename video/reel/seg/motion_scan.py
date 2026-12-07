"""逐帧运动定位：找出 v9 里「画布最忙」的连续窗口。

做法：`eda_metrics.scan()` 逐帧算「相邻帧变化像素占比」，同时分带算
顶部 STEP 条 / 画布 / 字幕条，然后把曲线按秒打表、按候选窗口长度做滑窗搜索。

判据（为什么用画布带的均值排序，而不是全帧均值）：
  - 全帧均值会被 STEP 切换、字幕换字这种「整块跳变」拉高，但那些不是「在画线」；
  - 画布带（y 600..1165）只统计画布内部的像素，走线生长/布局移动都在这里，
    它高 = AI 真的在画布上连续操作。
  - 窗口内还要看 `movingPct`（有更新的帧占比）与窗口首末差异，避免选到长期冻结段。

输出：
  seg/motion/motion-v9.json      —— 每帧 changed 曲线 + 分带曲线 + 窗口搜索结果
  终端表格                        —— 写报告时直接引用
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np

import eda_metrics as M

HERE = Path(__file__).resolve().parent
SRC = HERE.parents[1] / "out" / "v9-074907.mp4"
OUT = HERE / "motion"
SRC_REL = "pcb-auto/video/out/v9-074907.mp4"

FPS = 30
# 候选窗口（帧）。倍速 1.5x 下 540~630 帧源 → 360~420 帧成片（12~14s）
CANDIDATES = [450, 480, 510, 540, 570, 600, 630, 660]


def smooth(x: np.ndarray, k: int = 15) -> np.ndarray:
    if k <= 1:
        return x
    ker = np.ones(k) / k
    return np.convolve(x, ker, mode="same")


def best_windows(score: np.ndarray, w: int, top: int = 4):
    """滑窗均值 Top-N（窗口互不重叠）。"""
    if len(score) < w:
        return []
    # 前缀和求每个窗口均值
    cs = np.concatenate([[0.0], np.cumsum(score)])
    means = (cs[w:] - cs[:-w]) / w           # means[i] = 窗口 [i, i+w)
    order = np.argsort(means)[::-1]
    picked = []
    for i in order:
        i = int(i)
        if all(abs(i - j) >= w for j in picked):
            picked.append(i)
        if len(picked) >= top:
            break
    return [(i, float(means[i])) for i in picked]


def stats_for(res: dict, f0: int, f1: int) -> dict:
    ch = np.asarray(res["changed"][f0:f1], dtype=np.float64)
    frozen = ch < 0.0005
    bands = {k: round(float(np.mean(v[f0:f1]) * 100), 3) for k, v in res["bands"].items()}
    # 窗口首末差异：用解码前/后帧比较（这里没有存帧，用相邻帧累计近似不行；
    # 精确首末差异由 render 后的成片用 verify 度量给出）
    return {
        "start_frame": f0, "end_frame": f1,
        "frames": f1 - f0, "seconds": round((f1 - f0) / FPS, 2),
        "changedPct": round(float(ch.mean() * 100), 3),
        "movingPct": round(float((~frozen).mean() * 100), 1),
        "frozenRun": M.runs(frozen),
        "bandChangedPct": bands,
    }


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    res = M.scan(SRC, w=270, h=480, bands=M.BANDS)
    ch = np.asarray(res["changed"], dtype=np.float64)
    cv = np.asarray(res["bands"]["canvas"], dtype=np.float64)
    hd = np.asarray(res["bands"]["header"], dtype=np.float64)
    st = np.asarray(res["bands"]["subtitle"], dtype=np.float64)
    sm = smooth(ch, 21)
    smc = smooth(cv, 21)
    n = len(ch)

    print(f"源片 {SRC.name}: {res['frames']} 帧 / {res['frames']/FPS:.1f}s @ {FPS}fps")
    print(f"全片：变化像素占比均值 {ch.mean()*100:.3f}%  最大 {ch.max()*100:.2f}%")
    print(f"      画布带 {cv.mean()*100:.3f}%  头部带 {hd.mean()*100:.3f}%  字幕带 {st.mean()*100:.3f}%")
    print(f"      首末差异 {res['progress']*100:.2f}%  (整片前进了多少)")

    # 逐秒表
    print("\n== 逐秒曲线（每 30 帧；c=全帧, cv=画布带, hd=头部带, st=字幕带, 单位 %）==")
    print(f"{'t':>5} {'frame':>7} {'c':>7} {'cv':>7} {'hd':>7} {'st':>7}  画布活动条")
    for s in range(0, n // 30 * 30, 30):
        c = ch[s:s + 30].mean() * 100
        c2 = cv[s:s + 30].mean() * 100
        h2 = hd[s:s + 30].mean() * 100
        s2 = st[s:s + 30].mean() * 100
        bar = "#" * int(min(50, c2 * 12))
        print(f"{s/30:5.1f} {s:7d} {c:7.2f} {c2:7.2f} {h2:7.2f} {s2:7.2f}  {bar}")

    # 跳变帧（STEP 切换/整块刷新）
    med = float(np.median(ch))
    jumps = [int(i) for i in np.where((ch > max(med * 4, 0.012)))[0]]
    # 合并相邻
    merged = []
    for i in jumps:
        if merged and i - merged[-1][-1] <= 3:
            merged[-1].append(i)
        else:
            merged.append([i])
    print(f"\n== 跳变帧（相邻帧改动 > max(4×中位数={med*100:.2f}%,1.2%)）==")
    for g in merged:
        print(f"  帧 {g[0]:4d}..{g[-1]:4d}  t={g[0]/FPS:5.2f}s  峰值 {max(ch[g])*100:5.2f}%"
              f"  画布带 {max(cv[g])*100:5.2f}%  头部 {max(hd[g])*100:5.2f}%")

    # 窗口搜索
    print("\n== 滑窗搜索（按画布带活动度排序，窗口互不重叠）==")
    search = {}
    for w in CANDIDATES:
        wins = best_windows(smc, w, top=3)
        search[str(w)] = []
        print(f"  窗口 {w} 帧 = {w/FPS:.1f}s 源（1.5x → {w/1.5:.0f} 帧 / {w/1.5/FPS:.1f}s 成片）")
        for i, sc in wins:
            s = stats_for(res, i, i + w)
            search[str(w)].append({**s, "score": round(sc, 5)})
            print(f"    [{i:4d},{i+w:4d})  canvas {s['bandChangedPct']['canvas']:6.2f}%"
                  f"  all {s['changedPct']:6.2f}%  moving {s['movingPct']:5.1f}%"
                  f"  frozenRun {s['frozenRun']:3d}  hd {s['bandChangedPct']['header']:5.2f}%")

    payload = {
        "source": SRC_REL, "fps": FPS, "frames": res["frames"],
        "changed": [round(float(v), 6) for v in ch],
        "canvas": [round(float(v), 6) for v in cv],
        "header": [round(float(v), 6) for v in hd],
        "subtitle": [round(float(v), 6) for v in st],
        "changedPct": round(float(ch.mean() * 100), 3),
        "canvasPct": round(float(cv.mean() * 100), 3),
        "progressPct": round(res["progress"] * 100, 2),
        "jumps": [{"start": g[0], "end": g[-1], "peakPct": round(max(ch[g]) * 100, 3)}
                  for g in merged],
        "windows": search,
    }
    (OUT / "motion-v9.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(f"\n写出 {OUT/'motion-v9.json'}")


if __name__ == "__main__":
    main()
