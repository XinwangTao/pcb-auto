"""_regen-covers.py — 只重出封面（改封面文案/压暗参数后不必重渲整片）。

用法（在 video\\ 目录下）：
    <python> scripts\\_regen-covers.py out\\pts-final-XXXX.mp4

为什么要有这个：封面文案或压暗参数调一次就得等 5 分钟重渲整片，太浪费；
封面只依赖成片里的一帧，单独重跑就够了。
"""
import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
src = Path(sys.argv[1]) if len(sys.argv) > 1 else None
if not src or not src.is_file():
    print("用法：<python> scripts\\_regen-covers.py <成片.mp4>", file=sys.stderr)
    raise SystemExit(2)

spec = importlib.util.spec_from_file_location("pts_mix", HERE / "pts-mix.py")
mod = importlib.util.module_from_spec(spec)
sys.argv = ["pts-mix.py"]  # 防止被 import 时 argparse 吃掉调用方的参数
spec.loader.exec_module(mod)

mod.make_covers(src.resolve())
