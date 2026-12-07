"""验收 eda.mp4：真跑断言，退出码 0=全过 / 1=有判据没过 / 2=环境跑不起来。

判据（对应任务书「验收」四条）：
  A 交付规格：存在、1080x1920、30fps、帧数 360..480、h264/yuv420p/tv、无音轨
  B 真运动：变化帧占比 > 60%（movingPct）、首末差异 > 20%（progressPct），
    度量与 reel/tools/measure_motion2.py 同一套（相邻帧灰度差 >8 的像素占比）
  C 无全黑段：中间帧连续全黑 > 3 帧即失败（首尾淡入淡出各 8 帧豁免），
    另外断言首帧/末帧确实接近全黑（说明淡入淡出真的做了）
  D 画面结构没裁坏：顶部 STEP 条有字、画布区有内容、字幕白条完整且左右留边
另外把 6 张抽帧写到 seg/frames/，供人工 read_image 复核。
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import numpy as np

import eda_metrics as M

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / "public" / "reel" / "seg" / "eda.mp4"
FRAMES = HERE / "frames"
SRC = HERE.parents[1] / "out" / "v9-074907.mp4"

W, H = 1080, 1920
MIN_FRAMES, MAX_FRAMES = 360, 480
FADE = 8                      # 首尾各豁免 8 帧（实际淡入淡出 7 帧）
BLACK_LUMA = 12.0             # 帧均亮度 < 12 视为「暗」
CANVAS_Y = (560, 1302)        # 放大后画布块的屏幕位置
HEADER_Y = (0, 307)
SUB_Y = (1600, 1800)

results: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str) -> None:
    results.append((name, bool(ok), detail))
    print(f"[{'PASS' if ok else 'FAIL'}] {name}: {detail}")


def probe(path: Path) -> dict:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)],
        capture_output=True, text=True, check=True).stdout
    d = json.loads(out)
    v = [s for s in d["streams"] if s.get("codec_type") == "video"]
    a = [s for s in d["streams"] if s.get("codec_type") == "audio"]
    s = v[0] if v else {}
    num, den = (s.get("r_frame_rate") or "0/1").split("/")
    return {"video": s, "audio": a,
            "w": int(s.get("width") or 0), "h": int(s.get("height") or 0),
            "fps": round(int(num) / max(1, int(den)), 3),
            "frames": int(s.get("nb_frames") or 0),
            "dur": round(float(d["format"].get("duration") or 0), 3),
            "nstreams": len(d["streams"])}


def extract_fullres(indices: list[int]) -> dict[int, np.ndarray]:
    """一次性抽出若干全分辨率灰度帧（用于结构检查，不用把整片读进内存）。"""
    expr = "+".join(f"eq(n\\,{i})" for i in indices)
    cmd = ["ffmpeg", "-v", "error", "-i", str(OUT),
           "-vf", f"select='{expr}'", "-vsync", "0", "-pix_fmt", "gray",
           "-f", "rawvideo", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    n = W * H
    frames = []
    for k in range(len(raw) // n):
        frames.append(np.frombuffer(raw[k * n:(k + 1) * n], dtype=np.uint8).reshape(H, W))
    return {i: f for i, f in zip(indices, frames)}


def white_bar_geometry(band: np.ndarray) -> tuple[int, int, int]:
    """字幕白条的横向范围 (left, right, width)。

    用**逐列最大值**判白，不用单行切片：字幕行里是深色中文字，单行切片会被笔画切
    成很多短白段（实测最长只剩 186px）。逐列取 max 后，「有白条的列」是连续的，
    量到的就是白条真实左右边界，从而能判有没有被裁掉。
    """
    colmax = band.max(axis=0)
    white = colmax > 200
    best = (0, 0, 0)
    start = None
    for i, v in enumerate(white):
        if v and start is None:
            start = i
        elif not v and start is not None:
            if i - start > best[2]:
                best = (start, i, i - start)
            start = None
    if start is not None and len(white) - start > best[2]:
        best = (start, len(white), len(white) - start)
    return best


def main() -> int:
    print("=" * 78)
    print("验收 eda.mp4（AI 操控 EDA 画 PCB · 真实运动片段）")
    print("=" * 78)

    if not OUT.exists():
        check("A1 输出存在", False, f"缺文件 {OUT}")
        return 1
    check("A1 输出存在", True, f"{OUT.name} {OUT.stat().st_size/1e6:.2f} MB")

    info = probe(OUT)
    v = info["video"]
    check("A2 分辨率", info["w"] == W and info["h"] == H, f"{info['w']}x{info['h']}")
    check("A3 帧率", abs(info["fps"] - 30.0) < 0.01, f"{v.get('r_frame_rate')} (avg {v.get('avg_frame_rate')})")
    ok_frames = MIN_FRAMES <= info["frames"] <= MAX_FRAMES
    check("A4 帧数 360..480", ok_frames, f"{info['frames']} 帧 / {info['dur']}s")
    check("A5 pix_fmt yuv420p", v.get("pix_fmt") == "yuv420p", str(v.get("pix_fmt")))
    check("A6 色彩范围 tv", v.get("color_range") == "tv", str(v.get("color_range")))
    check("A7 编码 h264", v.get("codec_name") == "h264", f"{v.get('codec_name')} {v.get('profile')} L{v.get('level')}")
    check("A8 无音轨", len(info["audio"]) == 0 and info["nstreams"] == 1,
          f"{info['nstreams']} 条流，audio={len(info['audio'])}")

    # ---- B 真运动 ----
    res = M.scan(OUT, w=270, h=480, bands=M.BANDS)
    summ = M.summarise(res)
    check("B1 变化帧占比 > 60%", summ["movingPct"] > 60,
          f"movingPct={summ['movingPct']}% (阈 >60)  changedPct均值={summ['changedPct']}% 最大={summ['changedMax']}%")
    check("B2 首末差异 > 20%", summ["progressPct"] > 20,
          f"progressPct={summ['progressPct']}% (阈 >20)")
    check("B3 最长冻结段 <= 3 帧", summ["frozenRun"] <= 3,
          f"frozenRun={summ['frozenRun']} (相邻帧改动 <0.05% 视为冻结)")
    print(f"    分带变化占比: " + ", ".join(f"{k}={v2}%" for k, v2 in summ["bandChangedPct"].items()))

    # ---- C 全黑 / 淡入淡出 ----
    # 「全黑」= 整帧既暗又没有任何亮内容：均值 < 12 且 99.9 分位 < 60。
    # 只看均值会把 STEP 转场的「渐暗」误判成黑屏（实测源片 02→03 转场有 9 帧均值
    # 只有 12.8，但 p99.9=146、max=175，画面里字幕条和标题都还在）。
    luma = np.array(res["luma"], dtype=np.float64) * 255.0
    p999 = np.array([np.percentile(f, 99.9) for f in M.iter_gray(OUT, 270, 480)], dtype=np.float64)
    black = (luma < BLACK_LUMA) & (p999 < 60)
    inner = black[FADE:len(black) - FADE]
    run = M.runs(inner)
    check("C1 中间无连续全黑 >3 帧", run <= 3,
          f"最长连续全黑帧={run}（豁免首尾各 {FADE} 帧；全黑=均亮度<{BLACK_LUMA:.0f} 且 p99.9<60）")
    inner_slice = slice(FADE, len(luma) - FADE)
    check("C2 中间每帧都有可见内容", (not inner[inner].any()) and luma[inner_slice].min() > 10,
          f"中间帧最低均亮度={luma[inner_slice].min():.1f}（阈 >10，最低几帧是 STEP 02→03 渐暗转场）、"
          f"最低 max 亮度={p999[inner_slice].min():.0f}")
    check("C3 首帧淡入（近全黑）", luma[0] < 2, f"首帧亮度={luma[0]:.1f}")
    check("C4 末帧淡出（近全黑）", luma[-1] < 12, f"末帧亮度={luma[-1]:.1f}")
    ramp_in = luma[:FADE]
    ramp_out = luma[-7:]
    ok_ramp = (np.all(np.diff(ramp_in) >= -0.5) and np.all(np.diff(ramp_out) <= 0.5))
    check("C5 淡入淡出是渐变不是硬切", ok_ramp,
          f"淡入 7 帧亮度 {ramp_in[0]:.1f}→{ramp_in[6]:.1f} 单调升；"
          f"淡出 7 帧 {ramp_out[0]:.1f}→{ramp_out[-1]:.1f} 单调降")

    # ---- F 运动来自画布，不是标题/字幕在动 ----
    bb = summ["bandChangedPct"]
    check("F1 画布带变化 >> 头部带", bb["canvas"] > bb["header"] * 2,
          f"canvas={bb['canvas']}% vs header={bb['header']}%（走线在画，不是 STEP 标题在刷）")
    mv = HERE / "motion" / "motion-v9.json"
    if mv.exists():
        src = json.loads(mv.read_text(encoding="utf-8"))
        seg_canvas = float(np.mean(src["canvas"][106:510]) * 100)
        check("F2 与源窗口交叉核对", seg_canvas > 3.0 and summ["movingPct"] > 60,
              f"源窗口 [106,510) 画布带变化 {seg_canvas:.2f}%（源片实测），成片 movingPct="
              f"{summ['movingPct']}% —— 运动是切出来带过去的，不是后加的")
    else:
        check("F2 与源窗口交叉核对", False, "缺 motion/motion-v9.json，无法交叉核对")

    # ---- D 结构 ----
    idx = [int(round(24 + i * (info["frames"] - 48) / 12)) for i in range(13)]
    full = extract_fullres(idx)
    if len(full) < 10:
        check("D0 抽帧", False, f"只抽到 {len(full)} 帧")
        return 1
    hdr, cvs, sub, bar = [], [], [], []
    for i, f in full.items():
        h = f[HEADER_Y[0]:HEADER_Y[1]]
        c = f[CANVAS_Y[0]:CANVAS_Y[1]]
        s = f[SUB_Y[0]:SUB_Y[1]]
        hdr.append(float((h > 180).mean()))
        cvs.append(float((c > 50).mean()))
        bar_w = white_bar_geometry(s)
        sub.append(bar_w[2] / W)          # 白条横向占宽比
        if bar_w[2] > W * 0.5:            # 该帧字幕白条在位（>50% 宽度）
            bar.append(bar_w)
    hdr_ok = sum(1 for x in hdr if x > 0.0015)
    check("D1 顶部 STEP 条有内容", hdr_ok >= len(hdr) * 0.6,
          f"{hdr_ok}/{len(hdr)} 抽帧在 y0..307 有亮像素（STEP 文字/标题），占比 {min(hdr)*100:.2f}%~{max(hdr)*100:.2f}%")
    cvs_ok = sum(1 for x in cvs if x > 0.05)
    check("D2 画布区有内容（放大后）", cvs_ok >= len(cvs) * 0.85,
          f"{cvs_ok}/{len(cvs)} 抽帧在 y560..1302 亮像素占比 >5%，实测 {min(cvs)*100:.1f}%~{max(cvs)*100:.1f}%")
    sub_ok = sum(1 for x in sub if x > 0.5)
    check("D3 字幕白条在位", sub_ok >= len(sub) * 0.6,
          f"{sub_ok}/{len(sub)} 抽帧白条宽度 >50% 画面（其余帧正逢字幕切换）")
    if bar:
        lefts = [b[0] for b in bar]
        rights = [b[1] for b in bar]
        widths = [b[2] for b in bar]
        ok_geo = min(lefts) >= 20 and max(rights) <= W - 20 and min(widths) >= 900
        check("D4 字幕条未被裁（左右留边 + 宽度）", ok_geo,
              f"白条 x {min(lefts)}..{max(rights)}，宽度 {min(widths)}..{max(widths)}/{W}")
    else:
        check("D4 字幕条未被裁", False, "抽帧里没有一帧检测到白条")

    # ---- 抽 6 帧供人眼复核 ----
    FRAMES.mkdir(parents=True, exist_ok=True)
    picks = [18, 78, 140, 202, 268, 344]
    for k, p in enumerate(picks):
        subprocess.run(["ffmpeg", "-v", "error", "-i", str(OUT), "-vf", f"select='eq(n\\,{p})'",
                        "-vsync", "0", "-frames:v", "1", "-y", str(FRAMES / f"eda-{k+1}-f{p:03d}.png")],
                       check=True)
    check("E1 抽 6 帧供 read_image 复核", True,
          ", ".join(f"f{p}" for p in picks))

    n_fail = sum(1 for _, ok, _ in results if not ok)
    print("-" * 78)
    print(f"合计 {len(results)} 条判据：通过 {len(results)-n_fail}，失败 {n_fail}")
    (HERE / "frames" / "verify.json").write_text(json.dumps(
        {"file": OUT.name, "passed": len(results) - n_fail, "failed": n_fail,
         "results": [{"name": n, "ok": o, "detail": d} for n, o, d in results]},
        ensure_ascii=False, indent=1), encoding="utf-8")
    return 0 if n_fail == 0 else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except FileNotFoundError as e:            # ffmpeg/ffprobe 不在 PATH
        print(f"[ENV] 跑不起来：{e}", file=sys.stderr)
        sys.exit(2)
    except subprocess.CalledProcessError as e:
        print(f"[ENV] 外部命令失败（rc={e.returncode}）：{e.cmd}", file=sys.stderr)
        sys.exit(2)
