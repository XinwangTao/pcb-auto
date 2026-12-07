"""把源片的一个运动窗口做成 1080x1920 / 30fps 的成片片段。

做的事情（每一步都能在 REPORT-eda.md 里对上）：
  1. 按**帧号**切片（不是按秒瞎切）：trim=start_frame:end_frame
  2. 倍速：setpts=(PTS-STARTPTS)/SPEED（不手动 select 丢帧），再由 fps=30 均匀重采样
  3. 画布放大：crop 出画布工作区 → 等比 scale 到 1080 宽 → overlay 回原位（不拉伸）
  4. 轻微推近：zoompan 1.00 → 1.04
  5. 首尾淡入/淡出各 7 帧（0.233s）
  6. h264 yuv420p tv / 无音轨

几何参数来源：motion/bounds-v9.json（逐行活动度）+ motion/crop.json（板子 bbox）。
用法：
  python render_eda.py --speed 1.5 --out tmp/preview-1.5x.mp4
  python render_eda.py --speed 1.1 --out ../../public/reel/seg/eda.mp4
"""
from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE.parents[1] / "out" / "v9-074907.mp4"

# —— 切片与倍速（见 motion_scan.py 的窗口搜索）——
START_FRAME = 106          # STEP 02「导入 PCB」稳定后（帧 85..103 是 STEP01→02 转场）
END_FRAME = 510            # STEP 06 结束前（帧 510..528 是 STEP06→07 转场，含进会变成蓝底）
SPEED = 1.10               # 404 帧 → 367 帧 / 12.23s

# —— 画布几何（源帧 1080x1920）——
# 依据 motion/crop.json：窗口内板子实质内容并集 x 189..1009 / y 627..1167；
# 画布块顶端标尺带 y≈600..630、底边 y≈1180..1204 都保留，所以 crop 取
# x 145..1025（w=880，左右各留 ≥16px 余量）、y 600..1204（h=604）。
CROP_W, CROP_H = 880, 604
CROP_X, CROP_Y = 145, 600
SCALE_W, SCALE_H = 1080, 742     # 等比：1080/880 = 1.227x，742 = round(604*1.227) 取偶
OVERLAY_Y = 560                  # 放大后的画布块竖直位置（避开顶部 STEP 条 0..307 与底部字幕 1600..1800）
BORDER = "0x3a3a44@0.72"

FADE_FRAMES = 7                  # 首尾各 7 帧淡入/淡出
ZOOM_FROM, ZOOM_TO = 1.00, 1.04


def build_filter(n_out: int) -> str:
    fade_d = FADE_FRAMES / 30.0
    fade_out_st = max(0.0, (n_out - FADE_FRAMES) / 30.0)
    zden = max(1, n_out - 1)
    return (
        f"[0:v]trim=start_frame={START_FRAME}:end_frame={END_FRAME},"
        f"setpts=(PTS-STARTPTS)/{SPEED},split=2[base][cvc];"
        f"[cvc]crop={CROP_W}:{CROP_H}:{CROP_X}:{CROP_Y},"
        f"scale={SCALE_W}:{SCALE_H}:flags=lanczos,"
        f"drawbox=x=0:y=0:w=iw:h=ih:t=2:color={BORDER}[big];"
        f"[base][big]overlay=x=0:y={OVERLAY_Y}:shortest=0,"
        f"fps=30,"
        f"zoompan=z='{ZOOM_FROM}+{ZOOM_TO - ZOOM_FROM:.4f}*min(1\\,on/{zden})'"
        f":x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1080x1920:fps=30,"
        f"fade=t=in:st=0:d={fade_d:.4f},"
        f"fade=t=out:st={fade_out_st:.4f}:d={fade_d:.4f},"
        f"format=yuv420p[v]"
    )


def main() -> None:
    global START_FRAME, END_FRAME, SPEED
    ap = argparse.ArgumentParser()
    ap.add_argument("--speed", type=float, default=SPEED)
    ap.add_argument("--start", type=int, default=START_FRAME)
    ap.add_argument("--end", type=int, default=END_FRAME)
    ap.add_argument("--out", required=True)
    ap.add_argument("--crf", type=int, default=18)
    ap.add_argument("--preset", default="slow")
    args = ap.parse_args()

    START_FRAME, END_FRAME, SPEED = args.start, args.end, args.speed
    n_src = END_FRAME - START_FRAME
    n_out = round(n_src / SPEED)
    out = Path(args.out)
    if not out.is_absolute():
        out = HERE / out
    out.parent.mkdir(parents=True, exist_ok=True)

    fc = build_filter(n_out)
    cmd = [
        "ffmpeg", "-v", "error", "-stats",
        "-i", str(SRC),
        "-filter_complex", fc,
        "-map", "[v]", "-an",
        "-c:v", "libx264", "-preset", args.preset, "-crf", str(args.crf),
        "-profile:v", "high", "-level", "4.1",
        "-pix_fmt", "yuv420p", "-color_range", "tv",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        "-r", "30", "-frames:v", str(n_out),
        "-movflags", "+faststart", "-y", str(out),
    ]
    print(f"窗口 源帧 [{START_FRAME},{END_FRAME}) = {n_src} 帧 / {n_src/30:.2f}s"
          f"  倍速 {SPEED}x → 预期 {n_out} 帧 / {n_out/30:.2f}s")
    print("ffmpeg " + " ".join(cmd[1:]))
    r = subprocess.run(cmd)
    if r.returncode != 0:
        print("ffmpeg 失败", file=sys.stderr)
        sys.exit(r.returncode)
    size = out.stat().st_size
    print(f"写出 {out}  {size/1e6:.2f} MB")


if __name__ == "__main__":
    main()
