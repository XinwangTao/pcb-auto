"""量画布区域 + 板子实质内容边界，给 crop 参数找依据（不靠眼睛猜）。

做法：
  - 画布矩形：全片逐行活动度已给 y 范围（eda_bounds.py）；这里再量一次
    「画布块的深色外框」：在抽帧上找连续的低亮度带。
  - 板子 bbox：抽 N 帧转 HSV，取「高饱和 + 非暗」像素（走线黄、铺铜红、丝印白）
    的 bbox，跨帧取并集 —— 这就是「不能被裁掉」的硬边界。
输出 seg/motion/crop.json + 人读表。
"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

import numpy as np

import eda_metrics as M

HERE = Path(__file__).resolve().parent
SRC = HERE.parents[1] / "out" / "v9-074907.mp4"
OUT = HERE / "motion"
SRC_REL = "pcb-auto/video/out/v9-074907.mp4"
FULL_W, FULL_H = 1080, 1920

# 候选 window 内抽样帧（源帧号）
SAMPLES = [110, 150, 190, 230, 270, 310, 350, 390, 430, 470, 500]


def rgb_frame(t: float) -> np.ndarray:
    cmd = [M.FFMPEG, "-v", "error", "-ss", f"{t}", "-i", str(SRC),
           "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    return np.frombuffer(raw[: FULL_W * FULL_H * 3], dtype=np.uint8).reshape(FULL_H, FULL_W, 3)


def board_bbox(rgb: np.ndarray):
    """板子实质内容 bbox：只在画布矩形内部找亮/彩色像素。

    为什么限定画布矩形：画布外的模糊背景是高饱和红/紫光晕，全帧找饱和像素会被
    背景吞掉（实测并集会变成整幅画面）。画布内部背景是近黑网格，板子内容（黄走线、
    红铺铜、白丝印、品红板框）亮度显著更高。
    """
    y0, y1, x0, x1 = 630, 1196, 120, 1000   # 画布内部工作区（避开左右标尺）
    sub = rgb[y0:y1, x0:x1].astype(np.int32)   # int16 会溢出：255*299 超过 int16
    luma = (sub[:, :, 0] * 299 + sub[:, :, 1] * 587 + sub[:, :, 2] * 114) // 1000
    mask = luma > 60
    # 单像素噪点/细网格不算：一行/一列至少要有 min_cnt 个亮像素才算「内容行/列」
    min_cnt = 6
    rows = np.where(mask.sum(axis=1) >= min_cnt)[0]
    cols = np.where(mask.sum(axis=0) >= min_cnt)[0]
    if len(rows) == 0 or len(cols) == 0:
        return None
    return {"x0": int(cols.min() + x0), "x1": int(cols.max() + 1 + x0),
            "y0": int(rows.min() + y0), "y1": int(rows.max() + 1 + y0),
            "px": int(mask.sum())}


def canvas_dark_band(rgb: np.ndarray):
    """画布块 = 横跨画面宽度的一条深色矩形（外框比背景暗得多）。"""
    g = rgb.mean(axis=2)
    row = np.median(g[:, 60:1020], axis=1)     # 避开左右边缘
    dark = row < 26
    # 取最长的连续段
    best = (0, 0, 0)
    start = None
    for i, v in enumerate(dark):
        if v and start is None:
            start = i
        elif not v and start is not None:
            if i - start > best[2]:
                best = (start, i, i - start)
            start = None
    if start is not None and len(dark) - start > best[2]:
        best = (start, len(dark), len(dark) - start)
    return {"y0": best[0], "y1": best[1], "h": best[2]}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    boxes, bands = [], []
    for f in SAMPLES:
        rgb = rgb_frame(f / 30.0)
        bb = board_bbox(rgb)
        cb = canvas_dark_band(rgb)
        boxes.append({"frame": f, **bb} if bb else {"frame": f, "error": "no board px"})
        bands.append({"frame": f, **cb})
    xs0 = min(b["x0"] for b in boxes if "x0" in b)
    xs1 = max(b["x1"] for b in boxes if "x1" in b)
    ys0 = min(b["y0"] for b in boxes if "y0" in b)
    ys1 = max(b["y1"] for b in boxes if "y1" in b)
    print("== 板子实质内容 bbox（高饱和像素并集，跨 %d 帧）==" % len(SAMPLES))
    for b in boxes:
        print(f"  帧 {b['frame']:4d}: " + (f"x {b['x0']:4d}..{b['x1']:4d}  y {b['y0']:4d}..{b['y1']:4d}"
                                          if "x0" in b else b.get("error", "")))
    print(f"  并集: x {xs0}..{xs1} (w={xs1-xs0})  y {ys0}..{ys1} (h={ys1-ys0})")

    print("\n== 画布深色块（中位亮度 < 26 的最长连续行带）==")
    for b in bands:
        print(f"  帧 {b['frame']:4d}: y {b['y0']:4d}..{b['y1']:4d}  h={b['h']}")

    # 选 crop：包含板子并集 + 留白，取 16:9 以外的自由比例，scale 到 1080 宽
    pad_l, pad_r, pad_t, pad_b = 80, 65, 45, 30
    cx0, cx1 = xs0 - pad_l, xs1 + pad_r
    cy0, cy1 = ys0 - pad_t, ys1 + pad_b
    cw, chh = cx1 - cx0, cy1 - cy0
    print(f"\n== 选定 canvas crop: {cw}x{chh}+{cx0}+{cy0}  → scale 1080 宽，放大 {1080/cw:.3f}x")
    print(f"   留白: 左 {pad_l} 右 {pad_r} 上 {pad_t} 下 {pad_b}")
    payload = {
        "source": SRC_REL, "samples": SAMPLES,
        "board_bbox_union": {"x0": xs0, "x1": xs1, "y0": ys0, "y1": ys1},
        "canvas_dark_bands": bands,
        "crop": {"w": cw, "h": chh, "x": cx0, "y": cy0,
                 "scale_w": 1080, "scale_h": round(1080 * chh / cw),
                 "zoom": round(1080 / cw, 4)},
        "overlay_y": 556,
    }
    (OUT / "crop.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(f"写出 {OUT/'crop.json'}")


if __name__ == "__main__":
    main()
