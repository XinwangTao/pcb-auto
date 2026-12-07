"""通用逐段自检：把成片每段的首帧/尾帧拼成带标注的总览。

用法：python selfcheck-any.py <build-script.mjs> <master.mp4>
从构建脚本里解析段定义（id / from / to），按顺序累加算出每段在成片里的位置。

为什么每次都做这一步：这条片子改了三版，每一版都有「时间窗猜错」的问题
（裁到空白段、字幕说 880 画面还是 440、代码页静止）。只看整片"感觉还行"检不出来，
必须逐段看边界帧。
"""
import re
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(sys.argv[1])
VID = Path(sys.argv[2])
OUT = VID.parent / "_selfcheck"
OUT.mkdir(parents=True, exist_ok=True)


def segments():
    """段清单：优先用 `_seg/` 里**实际分段文件**的时长。

    为什么不用脚本里的 from/to：加了 zoompan 推近之后，每段实际输出的帧数会与
    `to-from` 略有出入（实测累计差 1.93s），于是按脚本估算的时间轴到后面就整体偏移，
    自检会在错误的位置抽帧 —— 那样这张总览图本身就是错的。
    """
    text = SCRIPT.read_text(encoding="utf-8")
    # 必须容忍 `to: null`（整段用源文件时长），否则该段被跳过、后面段名整体错位 —— 同 segment-motion.py
    spans = re.findall(r"id: '([\w-]+)'[^}]*?from: ([\d.]+), to: ([\d.]+|null)", text, re.S)
    segdir = VID.parent / "_seg"
    files = sorted(segdir.glob("*.mp4")) if segdir.exists() else []

    marks, t = [], 0.0
    for i, (sid, a, b) in enumerate(spans):
        if i < len(files):
            d = float(subprocess.run(
                ["ffprobe", "-v", "error", "-show_entries", "format=duration",
                 "-of", "csv=p=0", str(files[i])],
                capture_output=True, text=True, check=True).stdout.strip())
        else:
            d = round(float(b) - float(a), 3)
        marks.append((sid, round(t, 3), round(t + d, 3)))
        t += d
    return marks, round(t, 3)


def main():
    marks, total = segments()
    real = float(subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(VID)],
        capture_output=True, text=True, check=True).stdout.strip())
    print(f"段数 {len(marks)}，脚本累计 {total}s，成片实际 {real}s，差 {abs(real-total):.2f}s")

    cells = []
    for sid, a, b in marks:
        for kind, t in (("head", a + 0.12), ("tail", max(a + 0.13, b - 0.12))):
            # 每段实际时长由 ffmpeg 按整数帧取整，累计到最后一两段会超出成片末尾；
            # 越界时抽不到帧，ffmpeg 会生成 0 字节文件并在下一步炸掉。
            # 所以先夹到 [0, real-0.15]。
            t = min(t, real - 0.15)
            raw = OUT / f"{sid}-{kind}-raw.png"
            subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.2f}", "-i", str(VID),
                            "-frames:v", "1", "-vf", "scale=240:427", "-y", str(raw)], check=True)
            lab = OUT / f"{sid}-{kind}.png"
            subprocess.run(["ffmpeg", "-v", "error", "-i", str(raw), "-vf",
                            f"drawtext=fontfile='C\\:/Windows/Fonts/consola.ttf':"
                            f"text='{sid} {kind} {t:.1f}s':fontcolor=yellow:fontsize=17:"
                            f"box=1:boxcolor=black@0.82:x=3:y=3",
                            "-frames:v", "1", "-y", str(lab)], check=True)
            raw.unlink()
            cells.append(lab)

    n = len(cells)
    cols = 4
    inputs = []
    for c in cells:
        inputs += ["-i", str(c)]
    layout = "|".join(f"{(i % cols) * 240}_{(i // cols) * 427}" for i in range(n))
    filt = "".join(f"[{i}:v]" for i in range(n)) + f"xstack=inputs={n}:layout={layout}:fill=black[out]"
    sheet = OUT / "_selfcheck.png"
    subprocess.run(["ffmpeg", "-v", "error", *inputs, "-filter_complex", filt,
                    "-map", "[out]", "-frames:v", "1", "-y", str(sheet)], check=True)
    print(f"总览: {sheet}  ({sheet.stat().st_size / 1024:.0f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
