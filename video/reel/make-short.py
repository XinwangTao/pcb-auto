#!/usr/bin/env python
"""抖音短视频总装：把各段素材帧数算成 Remotion props，渲成片。

为什么用「先算 props 再渲染」而不是在 JSX 里读视频时长：
Remotion 渲染是逐帧确定性的，运行时读不到 mp4 时长（也不该读）。所以每段的帧数
在这里用 ffprobe 实测，写进 props，JSX 只按这个表排时间线。缺段就跳过并记账，
不拿默认值假装有画面。
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent        # pcb-auto/video/reel
VIDEO = HERE.parent                          # pcb-auto/video
REPO = VIDEO.parent                          # pcb-auto
PUB = VIDEO / "public"
PROPS = PUB / "reel" / "short-props.json"


def probe_dur(path: Path) -> float:
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=nw=1:nk=1", str(path)],
        capture_output=True, text=True, check=True).stdout.strip()
    return float(out)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=str(PROPS))
    ap.add_argument("--check", action="store_true", help="只打印计划")
    args = ap.parse_args()

    fps = 30
    # 顺序就是片子的顺序：开场 3D 转场 → AI 画 EDA → 嵌入式仿真 → SW 建模 → 片尾卡
    # dur 由素材真实帧数算；开场是 PNG 序列（342 张），其余是 mp4。
    open_dir = PUB / "reel" / "3d" / "open"
    open_frames = len(list(open_dir.glob("f*.png"))) if open_dir.exists() else 0

    plan = []
    if open_frames:
        plan.append({"name": "open", "kind": "image-sequence",
                     "file": "reel/3d/open/f0000.png", "frames": open_frames,
                     "note": "开场 3D 转场（PCB 点亮→检视→EDA 3D→外壳三件→装配半透明）"})
    else:
        print("[warn] 开场帧缺失：video/public/reel/3d/open/f*.png 一张都没有", file=sys.stderr)

    for name, rel, note in [
        ("eda", "reel/seg/eda.mp4", "AI 操控嘉立创 EDA 画 PCB（真实画布运动）"),
        ("sim", "reel/seg/sim.mp4", "嵌入式仿真前三个命令（开灯/关灯/开始）"),
        ("sw", "reel/seg/sw.mp4", "AI 操控 SolidWorks 建模（去冻结帧+加速）"),
    ]:
        p = PUB / rel
        if not p.exists():
            print(f"[warn] 缺段 {name}: {p}", file=sys.stderr)
            continue
        d = probe_dur(p)
        # SW 段是亮白 SolidWorks 界面（mean 213），前一段仿真只有 33 —— 亮度断崖。
        # 给它 60 帧（2s）的暗场入场，把断崖藏进黑里，其余段用默认长度。
        entry = {"name": name, "kind": "video", "file": rel,
                 "frames": max(1, round(d * fps)), "seconds": round(d, 3), "note": note}
        if name == "sw":
            entry["inScrim"] = 60
        plan.append(entry)

    if not plan:
        print("[fail] 一段素材都没有，拒绝生成 props", file=sys.stderr)
        return 2

    board_path = PUB / "reel" / "esp32s3-wireless-mic-v5.json"
    board = json.loads(board_path.read_text(encoding="utf-8")) if board_path.exists() else None
    if board is None:
        print(f"[warn] 板数据缺失：{board_path}", file=sys.stderr)

    props = {
        "segments": [
            {k: v for k, v in (("file", s["file"]), ("dur", s["frames"]),
                               ("kind", s["kind"]), ("inScrim", s.get("inScrim")))
             if v is not None}
            for s in plan
        ],
        "board": board.get("board") if board else None,
        "plan": plan,
    }

    total = 0
    for s in plan:
        total = total + s["frames"] - 28 if total else s["frames"]   # XFADE=28（与 Short.jsx 同步）
    total += 96  # 片尾卡
    print(f"[plan] {len(plan)} 段 → {total} 帧 / {total / fps:.2f}s @ {fps}fps")
    for s in plan:
        print(f"   {s['name']:6s} {s['frames']:4d}f  {s.get('seconds', s['frames'] / fps):6.2f}s  {s['note']}")

    if args.check:
        return 0
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps(props, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[ok] props -> {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
