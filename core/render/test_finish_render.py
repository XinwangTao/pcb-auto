#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""pcb-auto - finish_render.py 的独立 unittest 验收（纯 Python：numpy + Pillow）。

被测对象：core/render/finish_render.py（本文件不修改它，只经 sys.executable 起子进程）。
夹具：test/fixtures/finish/design.json（40x30 mm 合成板；y 轴向上，原点左下）。
临时输出：_tmp/finish-tests/py/run-*/。

运行（用 vendor venv 的 python，numpy / Pillow 已装）：
    vendor/anime-pcb-charm/.venv/Scripts/python.exe core/render/test_finish_render.py -v
或
    uv run --directory vendor/anime-pcb-charm python ../../core/render/test_finish_render.py -v

退出码：0 全过；1 有断言失败；2 没能测（缺渲染器 / 缺 numpy 或 Pillow / 夹具缺失）。

## 颜色度量（CIE76）
sRGB 8-bit -> [0,1] -> 分段线性化：
    lin = c/12.92                      (c <= 0.04045)
    lin = ((c+0.055)/1.055) ** 2.4     (否则)
线性 RGB -> CIE XYZ（D65，sRGB 矩阵）：
    X = 0.4124564 R + 0.3575761 G + 0.1804375 B
    Y = 0.2126729 R + 0.7151522 G + 0.0721750 B
    Z = 0.0193339 R + 0.1191920 G + 0.9503041 B
XYZ -> Lab（参考白 D65：Xn=0.95047, Yn=1.0, Zn=1.08883；d=6/29）：
    f(t) = t**(1/3) 若 t > d**3，否则 t/(3*d*d) + 4/29
    L = 116 f(Y/Yn) - 16
    a = 500 (f(X/Xn) - f(Y/Yn))
    b = 200 (f(Y/Yn) - f(Z/Zn))
    deltaE76 = sqrt(dL^2 + da^2 + db^2)（逐像素）
ROI 内“平均 deltaE” = 该 ROI 掩膜内所有像素的 deltaE76 的算术平均。

## 几何 -> 像素映射
渲染器契约：front/back 取 board 外接框 + 每边 pad=2.0 mm，ppmm=14，y 翻转：
    image_x = (x - minx + pad) * ppmm
    image_y = (maxy - y + pad) * ppmm
像素中心在 (col + 0.5, row + 0.5)。夹具 bbox = [0,40] x [0,30]。
ROI（mm，y-up）都远离图层边界 / 板边至少 0.4 mm，避免抗锯齿与倒角混入样本：
    焊盘 ROI（三块 8x6 大焊盘各向内收 0.8 mm）：
        [4.8, 11.2] x [20.6, 25.4]
        [16.8, 23.2] x [20.6, 25.4]
        [28.8, 35.2] x [20.6, 25.4]
    阻焊 ROI（板内、非 gold/silk/hole，也不压 copper/pale/tab，纯阻焊底色）：
        [4.5, 11.5] x [17.0, 19.0]
        [25.0, 31.0] x [12.0, 18.0]
        [13.0, 19.0] x [9.0, 11.5]
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

try:
    import numpy as np
    from PIL import Image, ImageDraw
except Exception as exc:  # pragma: no cover - env failure path
    sys.stderr.write(
        "ENV MISSING: finish tests need numpy + Pillow (vendor venv python). import error: %s\n" % exc
    )
    raise SystemExit(2)

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SCRIPT = HERE / "finish_render.py"
FIXTURE = ROOT / "test" / "fixtures" / "finish" / "design.json"
TMP_ROOT = ROOT / "_tmp" / "finish-tests" / "py"

if not SCRIPT.is_file():
    sys.stderr.write("ENV MISSING: renderer not found: %s\n" % SCRIPT)
    raise SystemExit(2)
if not FIXTURE.is_file():
    sys.stderr.write("ENV MISSING: fixture not found: %s\n" % FIXTURE)
    raise SystemExit(2)

FINISH_IDS = ("enig", "hasl", "osp", "silver", "tin", "flat")
OUTPUT_FILES = {
    "front": "preview_front.png",
    "back": "preview_back.png",
    "real": "preview_real.png",
}
REGISTRY_FIELDS = (
    "id", "name", "nameZh", "metal", "f0", "roughness", "metalness", "thickness", "notes",
)
RECEIPT_FIELDS = (
    "finish", "renderer", "version", "seed", "maskColor", "ppmm", "renderPpmm",
    "inputSha256", "outputs", "vendorDesignFinish",
)
BG = (247, 246, 242)

# 夹具几何常量（mm，y-up）。与 test/fixtures/finish/design.json 及 scripts/check-finish-gates.js 一致。
PPMM = 14.0
PAD_MM = 2.0
FIXTURE_BBOX = (0.0, 40.0, 0.0, 30.0)
GOLD_ROIS = (
    (4.8, 11.2, 20.6, 25.4),
    (16.8, 23.2, 20.6, 25.4),
    (28.8, 35.2, 20.6, 25.4),
)
MASK_ROIS = (
    (4.5, 11.5, 17.0, 19.0),
    (25.0, 31.0, 12.0, 18.0),
    (13.0, 19.0, 9.0, 11.5),
)
# 焊盘“非平色”纹理统计用整块大焊盘（只内收 0.1mm 躲开抗锯齿边），含圆顶/倒角边缘的明暗变化；
# ΔE 则用上面的内收 ROI（纯焊盘面，不含边缘斜坡）。
TEXTURE_ROIS = (
    (4.1, 11.9, 20.1, 25.9),
    (16.1, 23.9, 20.1, 25.9),
    (28.1, 35.9, 20.1, 25.9),
)
GOLD_MIN_DE = 12.0        # enig/hasl/osp 两两在焊盘 ROI 的平均 deltaE 下限
MASK_MAX_DE = 2.0         # 同一 mask 色下阻焊 ROI 的平均 deltaE 上限
PAD_LSTD_MIN = 0.5        # 焊盘不得是平色：L* 标准差下限
PAD_MIN_UNIQUE = 6        # 焊盘 ROI 内不同 sRGB 颜色数下限


# ───────────────────────────── 基础工具 ─────────────────────────────
def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path) -> str:
    return sha256_bytes(Path(path).read_bytes())


def parse_json_output(stdout: str, what: str):
    text = (stdout or "").strip()
    if not text:
        raise AssertionError("%s: stdout is empty" % what)
    try:
        return json.loads(text)
    except Exception:
        pass
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    for ln in reversed(lines):
        try:
            return json.loads(ln)
        except Exception:
            continue
    start, end = text.find("{"), text.rfind("}")
    if start >= 0 and end > start:
        try:
            return json.loads(text[start:end + 1])
        except Exception:
            pass
    raise AssertionError("%s: stdout is not valid JSON: %r" % (what, text[:200]))


def run_render(args, timeout=600):
    """起 finish_render.py 子进程（用当前解释器 sys.executable）。不抛非零退出码。"""
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    return subprocess.run(
        [sys.executable, str(SCRIPT)] + [str(a) for a in args],
        cwd=str(ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        env=env,
    )


def run_finish(finish, out_dir, *extra, design=FIXTURE):
    args = ["--design", str(design), "--out-dir", str(out_dir), "--finish", finish, "--quiet"]
    args.extend(str(a) for a in extra)
    return run_render(args)


def registry_items(registry):
    """把 --list-finishes 的 JSON 归一成条目列表：list / {finishes:[...]} / {id: spec} 三种都接受。"""
    if isinstance(registry, list):
        return registry
    if isinstance(registry, dict):
        if isinstance(registry.get("finishes"), list):
            return registry["finishes"]
        items = []
        for key, value in registry.items():
            if isinstance(value, dict):
                item = dict(value)
                item.setdefault("id", key)
                items.append(item)
        return items
    return []


# ───────────────────────────── 颜色换算 ─────────────────────────────
def srgb_to_lab(rgb_u8: np.ndarray) -> np.ndarray:
    """sRGB uint8 HxWx3 -> CIELAB (D65) HxWx3，浮点。公式见模块头注。"""
    c = rgb_u8.astype(np.float64) / 255.0
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]
    x = 0.4124564 * r + 0.3575761 * g + 0.1804375 * b
    y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b
    z = 0.0193339 * r + 0.1191920 * g + 0.9503041 * b
    xn, yn, zn = 0.95047, 1.0, 1.08883
    d = 6.0 / 29.0

    def f(t):
        return np.where(t > d ** 3, np.cbrt(t), t / (3.0 * d * d) + 4.0 / 29.0)

    fx, fy, fz = f(x / xn), f(y / yn), f(z / zn)
    return np.stack([116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)], axis=-1)


def roi_mask(shape, rois, bbox=FIXTURE_BBOX, ppmm=PPMM, pad=PAD_MM) -> np.ndarray:
    """按像素中心是否落在任一 mm ROI 内生成 HxW bool 掩膜。shape=(H,W)，bbox=(minx,maxx,miny,maxy)。"""
    h, w = shape
    minx, maxx, miny, maxy = bbox
    xs = (np.arange(w, dtype=np.float64) + 0.5) / ppmm - pad + minx
    ys = maxy + pad - (np.arange(h, dtype=np.float64) + 0.5) / ppmm
    mask = np.zeros((h, w), dtype=bool)
    for (x0, x1, y0, y1) in rois:
        mask |= ((xs >= x0) & (xs <= x1))[None, :] & ((ys >= y0) & (ys <= y1))[:, None]
    return mask


def mean_delta_e(lab_a: np.ndarray, lab_b: np.ndarray, mask: np.ndarray) -> float:
    diff = lab_a - lab_b
    de = np.sqrt((diff * diff).sum(axis=-1))
    return float(de[mask].mean())


def load_rgb(path) -> np.ndarray:
    with Image.open(path) as im:
        return np.asarray(im.convert("RGB"), dtype=np.uint8)


# ───────────────────────────── 测试类 ─────────────────────────────
class FinishRenderTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        TMP_ROOT.mkdir(parents=True, exist_ok=True)
        cls.workdir = Path(tempfile.mkdtemp(prefix="run-", dir=str(TMP_ROOT)))
        cls.fixture_bytes = FIXTURE.read_bytes()
        cls.fixture_sha = sha256_bytes(cls.fixture_bytes)
        cls.design = json.loads(cls.fixture_bytes.decode("utf-8"))
        # 夹具必须是 40x30 的整块板，ROI 常量才成立。
        pts = []
        for ring in cls.design.get("board", []):
            pts.extend(ring.get("ext", []))
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        cls.bbox = (float(min(xs)), float(max(xs)), float(min(ys)), float(max(ys)))
        # 先渲染 enig / hasl / osp 各一次，后续多个用例复用（失败在用例里显式断言）。
        cls.runs = {}
        for fin in ("enig", "hasl", "osp"):
            out = cls.workdir / fin
            cls.runs[fin] = {"proc": run_finish(fin, out), "out": out}

    def _require_run(self, fin):
        run = self.runs[fin]
        proc = run["proc"]
        self.assertEqual(
            proc.returncode, 0,
            msg="renderer --finish %s exited %s; stderr=%s" % (fin, proc.returncode, (proc.stderr or "")[:600]),
        )
        out = run["out"]
        for name in list(OUTPUT_FILES.values()) + ["finish.json"]:
            self.assertTrue((out / name).is_file(), "missing output %s for finish %s" % (name, fin))
        return out

    def _read_receipt(self, out):
        return json.loads((out / "finish.json").read_text(encoding="utf-8"))

    # 1 ── 注册表与环境
    def test_01_list_finishes_json_and_fields(self):
        proc = run_render(["--list-finishes"])
        self.assertEqual(proc.returncode, 0, msg="--list-finishes exit %s: %s" % (proc.returncode, (proc.stderr or "")[:400]))
        registry = parse_json_output(proc.stdout, "--list-finishes")
        items = registry_items(registry)
        self.assertTrue(items, "registry is empty: %r" % (registry,))
        ids = [it.get("id") for it in items if isinstance(it, dict)]
        for fid in FINISH_IDS:
            self.assertIn(fid, ids, "registry missing finish id %r (got %r)" % (fid, ids))
        self.assertEqual(len(ids), len(set(ids)), "registry has duplicate ids: %r" % (ids,))
        for it in items:
            fid = it.get("id")
            for key in REGISTRY_FIELDS:
                self.assertIn(key, it, "finish %r missing field %r" % (fid, key))
            self.assertIsInstance(it["metal"], bool, "finish %r: metal must be bool" % fid)
            f0 = it["f0"]
            self.assertIsInstance(f0, (list, tuple), "finish %r: f0 must be a 3-list" % fid)
            self.assertEqual(len(f0), 3, "finish %r: f0 must have 3 components" % fid)
            for v in f0:
                self.assertIsInstance(v, (int, float), "finish %r: f0 component not numeric" % fid)
                self.assertFalse(isinstance(v, bool), "finish %r: f0 component is bool" % fid)
                self.assertTrue(0.0 <= float(v) <= 1.0, "finish %r: f0 component %r out of [0,1]" % (fid, v))
            for key in ("roughness", "metalness"):
                v = it[key]
                self.assertIsInstance(v, (int, float), "finish %r: %s not numeric" % (fid, key))
                self.assertFalse(isinstance(v, bool), "finish %r: %s is bool" % (fid, key))
                self.assertTrue(0.0 <= float(v) <= 1.0, "finish %r: %s=%r out of [0,1]" % (fid, key, v))
            self.assertGreater(float(it["roughness"]), 0.0, "finish %r: roughness must be > 0" % fid)
            th = it["thickness"]
            self.assertTrue(
                isinstance(th, (int, float)) and not isinstance(th, bool) or (isinstance(th, str) and th.strip()),
                "finish %r: thickness must be numeric or non-empty string, got %r" % (fid, th),
            )
            for key in ("name", "nameZh"):
                self.assertIsInstance(it[key], str, "finish %r: %s must be string" % (fid, key))
                self.assertTrue(it[key].strip(), "finish %r: %s is empty" % (fid, key))
            self.assertIsInstance(it["notes"], str, "finish %r: notes must be string" % fid)

    def test_02_check_env_json(self):
        proc = run_render(["--check-env"])
        self.assertEqual(proc.returncode, 0, msg="--check-env exit %s: %s" % (proc.returncode, (proc.stderr or "")[:400]))
        env = parse_json_output(proc.stdout, "--check-env")
        self.assertIsInstance(env, dict)
        self.assertIs(env.get("ok"), True, "check-env ok must be true: %r" % (env,))
        for key in ("numpy", "pillow"):
            self.assertIn(key, env, "check-env missing %r" % key)
            self.assertIsInstance(env[key], str, "check-env %r must be a version string" % key)
            self.assertTrue(env[key].strip(), "check-env %r is empty" % key)

    # 2 ── 三张 PNG 与尺寸 / 背景
    def test_03_png_outputs_dimensions_and_background(self):
        self.assertEqual(self.bbox, FIXTURE_BBOX, "fixture bbox changed: %r" % (self.bbox,))
        minx, maxx, miny, maxy = self.bbox
        exp_front_w = int(round((maxx - minx + 2 * PAD_MM) * PPMM))
        exp_front_h = int(round((maxy - miny + 2 * PAD_MM) * PPMM))
        size = self.design.get("size") or [maxx - minx, maxy - miny]
        exp_real_w = max(80, int(round(float(size[0]) / 25.4 * 96.0)))
        exp_real_h = int(round(exp_real_w * exp_front_h / float(exp_front_w)))
        self.assertEqual((exp_front_w, exp_front_h), (616, 476))
        self.assertEqual(exp_real_w, 151)

        for fin in ("enig", "hasl", "osp"):
            out = self._require_run(fin)
            for key, name in OUTPUT_FILES.items():
                path = out / name
                raw = path.read_bytes()
                self.assertEqual(raw[:8], b"\x89PNG\r\n\x1a\n", "%s/%s is not a PNG" % (fin, name))
                with Image.open(path) as im:
                    self.assertEqual(im.mode, "RGB", "%s/%s mode=%s (expect RGB)" % (fin, name, im.mode))
                    w, h = im.size
                    if key in ("front", "back"):
                        self.assertEqual((w, h), (exp_front_w, exp_front_h), "%s/%s size %s != expected %s" % (fin, name, (w, h), (exp_front_w, exp_front_h)))
                    else:
                        self.assertEqual(w, exp_real_w, "%s/%s width %s != expected %s" % (fin, name, w, exp_real_w))
                        self.assertLessEqual(abs(h - exp_real_h), 1, "%s/%s height %s != expected ~%s (round(real_w*front_h/front_w))" % (fin, name, h, exp_real_h))
                    rgb = im.convert("RGB")
                    for (cx, cy) in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
                        self.assertEqual(rgb.getpixel((cx, cy)), BG, "%s/%s corner (%d,%d) != %s" % (fin, name, cx, cy, BG))
                        # "或近白"：这里契约要求精确 (247,246,242)，所以同时打印实际值便于排查
                    colors = rgb.getcolors(maxcolors=1 << 20)
                    self.assertTrue(colors is not None and len(colors) > 5, "%s/%s looks like a flat fill (%s colors)" % (fin, name, None if colors is None else len(colors)))

    # 3 ── finish.json 契约
    def test_04_finish_json_fields_and_hashes(self):
        for fin in ("enig", "hasl", "osp"):
            out = self._require_run(fin)
            rec = self._read_receipt(out)
            self.assertIsInstance(rec, dict)
            for key in RECEIPT_FIELDS:
                self.assertIn(key, rec, "%s finish.json missing field %r" % (fin, key))
            self.assertEqual(rec["finish"], fin, "finish.json finish=%r expected %r" % (rec["finish"], fin))
            self.assertIsInstance(rec["renderer"], str)
            self.assertTrue(rec["renderer"].strip(), "renderer is empty")
            self.assertIsInstance(rec["version"], str)
            self.assertTrue(rec["version"].strip(), "version is empty")
            self.assertRegex(str(rec["seed"]), r"^[0-9a-fA-F]{16,}$", "seed must be a long hex string: %r" % (rec["seed"],))
            self.assertRegex(str(rec["maskColor"]), r"^#[0-9a-fA-F]{6}$", "maskColor not #RRGGBB: %r" % (rec["maskColor"],))
            self.assertEqual(str(rec["maskColor"]).lower(), "#2c4e8a", "maskColor should follow fixture mask_hex #2c4e8a")
            self.assertEqual(float(rec["ppmm"]), 14.0, "ppmm should default to 14, got %r" % (rec["ppmm"],))
            self.assertEqual(float(rec["renderPpmm"]), 28.0, "renderPpmm should default to 28, got %r" % (rec["renderPpmm"],))
            self.assertEqual(str(rec["inputSha256"]).lower(), self.fixture_sha, "inputSha256 != sha256(design.json bytes)")
            self.assertEqual(rec["vendorDesignFinish"], "enig", "vendorDesignFinish should echo design.json finish 'enig', got %r" % (rec["vendorDesignFinish"],))
            outputs = rec["outputs"]
            self.assertIsInstance(outputs, dict, "outputs not an object")
            for key, name in OUTPUT_FILES.items():
                self.assertIn(key, outputs, "outputs missing %r" % key)
                ent = outputs[key]
                self.assertIsInstance(ent, dict, "outputs.%s not an object" % key)
                for sub in ("file", "sha256", "width", "height"):
                    self.assertIn(sub, ent, "outputs.%s missing %r" % (key, sub))
                self.assertEqual(ent["file"], name, "outputs.%s.file=%r expected %r" % (key, ent["file"], name))
                path = out / name
                actual_sha = sha256_file(path)
                self.assertEqual(str(ent["sha256"]).lower(), actual_sha, "outputs.%s.sha256 mismatch with actual file" % key)
                with Image.open(path) as im:
                    aw, ah = im.size
                self.assertEqual((int(ent["width"]), int(ent["height"])), (aw, ah), "outputs.%s dimensions mismatch with PNG %s" % (key, (aw, ah)))

    # 4 ── 确定性
    def test_05_determinism_same_inputs_same_bytes(self):
        first = self._require_run("enig")
        rec_first = self._read_receipt(first)
        out2 = self.workdir / "enig-repeat"
        proc = run_finish("enig", out2)
        self.assertEqual(proc.returncode, 0, msg="repeat enig exit %s: %s" % (proc.returncode, (proc.stderr or "")[:400]))
        for key, name in OUTPUT_FILES.items():
            self.assertEqual(
                sha256_file(first / name), sha256_file(out2 / name),
                "non-deterministic bytes for %s across two identical enig runs" % name,
            )
        rec2 = self._read_receipt(out2)
        self.assertEqual(rec_first["seed"], rec2["seed"], "seed changed across identical runs")
        self.assertEqual(rec_first["outputs"], rec2["outputs"], "outputs receipt changed across identical runs")

    # 5 ── deltaE 阈值 + 焊盘非平色
    def test_06_delta_e_thresholds(self):
        outs = {fin: self._require_run(fin) for fin in ("enig", "hasl", "osp")}
        rgbs = {fin: load_rgb(outs[fin] / OUTPUT_FILES["front"]) for fin in outs}
        shapes = {fin: rgbs[fin].shape[:2] for fin in rgbs}
        self.assertEqual(len(set(shapes.values())), 1, "front image shapes differ between finishes: %r" % (shapes,))
        shape = shapes["enig"]
        gold_mask = roi_mask(shape, GOLD_ROIS)
        mask_mask = roi_mask(shape, MASK_ROIS)
        tex_mask = roi_mask(shape, TEXTURE_ROIS)
        self.assertEqual(int((gold_mask & mask_mask).sum()), 0, "gold ROI and solder-mask ROI overlap")
        gold_px, mask_px, tex_px = int(gold_mask.sum()), int(mask_mask.sum()), int(tex_mask.sum())
        self.assertGreater(gold_px, 5000, "gold ROI too small: %d px" % gold_px)
        self.assertGreater(mask_px, 5000, "solder mask ROI too small: %d px" % mask_px)
        self.assertGreater(tex_px, 5000, "pad texture ROI too small: %d px" % tex_px)
        print("[deltaE] front shape=%s gold_roi_px=%d mask_roi_px=%d pad_texture_px=%d" % (shape, gold_px, mask_px, tex_px), flush=True)

        labs = {fin: srgb_to_lab(rgbs[fin]) for fin in ("enig", "hasl", "osp")}
        pairs = (("enig", "hasl"), ("enig", "osp"), ("hasl", "osp"))
        for a, b in pairs:
            de_gold = mean_delta_e(labs[a], labs[b], gold_mask)
            de_mask = mean_delta_e(labs[a], labs[b], mask_mask)
            print("[deltaE] %s vs %s: gold=%.3f (min %.1f)  mask=%.3f (max %.1f)" % (a, b, de_gold, GOLD_MIN_DE, de_mask, MASK_MAX_DE), flush=True)
            self.assertGreaterEqual(de_gold, GOLD_MIN_DE, "pad mean deltaE %s vs %s = %.3f < %.1f (n=%d px)" % (a, b, de_gold, GOLD_MIN_DE, gold_px))
            self.assertLessEqual(de_mask, MASK_MAX_DE, "solder-mask mean deltaE %s vs %s = %.3f > %.1f (n=%d px)" % (a, b, de_mask, MASK_MAX_DE, mask_px))
            self.assertGreaterEqual(de_mask, 0.0)

        for fin in ("enig", "hasl", "osp"):
            lvals = labs[fin][..., 0][tex_mask]
            l_std = float(lvals.std())
            cols = rgbs[fin][tex_mask]
            packed = (cols[:, 0].astype(np.int32) << 16) | (cols[:, 1].astype(np.int32) << 8) | cols[:, 2].astype(np.int32)
            n_unique = int(np.unique(packed).size)
            print("[pad] %s: L* std=%.3f range=%.3f unique_colors=%d (n=%d px)" % (fin, l_std, float(lvals.max() - lvals.min()), n_unique, tex_px), flush=True)
            self.assertGreaterEqual(l_std, PAD_LSTD_MIN, "pad region for %s looks flat: L* std=%.3f < %.2f (n=%d px)" % (fin, l_std, PAD_LSTD_MIN, tex_px))
            self.assertGreaterEqual(n_unique, PAD_MIN_UNIQUE, "pad region for %s has only %d unique colors (n=%d px)" % (fin, n_unique, tex_px))

    # 6 ── 错误输入退 2
    def test_07_invalid_finish_exits_2(self):
        out = self.workdir / "invalid-finish"
        proc = run_finish("bogus", out)
        self.assertEqual(proc.returncode, 2, "unknown --finish must exit 2, got %s; stderr=%s" % (proc.returncode, (proc.stderr or "")[:400]))
        self.assertTrue((proc.stderr or proc.stdout or "").strip(), "unknown --finish should explain itself on stderr/stdout")

    def test_08_missing_design_exits_2(self):
        out = self.workdir / "missing-design"
        missing = self.workdir / "no-such-design.json"
        proc = run_finish("enig", out, design=missing)
        self.assertEqual(proc.returncode, 2, "nonexistent --design must exit 2, got %s; stderr=%s" % (proc.returncode, (proc.stderr or "")[:400]))
        proc2 = run_render(["--out-dir", str(out), "--finish", "enig", "--quiet"])
        self.assertEqual(proc2.returncode, 2, "omitted --design must exit 2, got %s; stderr=%s" % (proc2.returncode, (proc2.stderr or "")[:400]))

    # 7 ── flat：原样保留三张已有平涂图
    def _make_flat_presets(self, out: Path):
        out.mkdir(parents=True, exist_ok=True)
        specs = [
            ("preview_front.png", (64, 40), (44, 78, 138), (201, 161, 66)),
            ("preview_back.png", (64, 40), (34, 60, 108), (228, 215, 186)),
            ("preview_real.png", (40, 25), (210, 200, 180), (150, 60, 50)),
        ]
        for name, (w, h), bg, fg in specs:
            im = Image.new("RGB", (w, h), bg)
            d = ImageDraw.Draw(im)
            d.rectangle([w // 4, h // 4, w // 2, h // 2], fill=fg)
            d.point((0, 0), fill=(247, 246, 242))
            im.save(out / name, format="PNG")

    def test_09_flat_preserves_existing_png_bytes(self):
        out = self.workdir / "flat-keep"
        self._make_flat_presets(out)
        before_bytes = {key: (out / name).read_bytes() for key, name in OUTPUT_FILES.items()}
        before_sha = {key: sha256_bytes(b) for key, b in before_bytes.items()}
        proc = run_finish("flat", out)
        self.assertEqual(proc.returncode, 0, msg="--finish flat exit %s: %s" % (proc.returncode, (proc.stderr or "")[:500]))
        for key, name in OUTPUT_FILES.items():
            after = (out / name).read_bytes()
            self.assertEqual(after, before_bytes[key], "flat must keep %s byte-for-byte identical" % name)
            self.assertEqual(sha256_bytes(after), before_sha[key])
        rec = self._read_receipt(out)
        self.assertEqual(rec.get("finish"), "flat", "finish.json finish should be 'flat', got %r" % (rec.get("finish"),))
        self.assertEqual(str(rec.get("inputSha256", "")).lower(), self.fixture_sha, "flat finish.json inputSha256 mismatch")
        for key, name in OUTPUT_FILES.items():
            ent = rec["outputs"][key]
            self.assertEqual(ent["file"], name)
            self.assertEqual(str(ent["sha256"]).lower(), before_sha[key], "flat outputs.%s.sha256 should record existing bytes" % key)
            with Image.open(out / name) as im:
                existing_size = im.size
            self.assertEqual((int(ent["width"]), int(ent["height"])), existing_size)

    def test_10_flat_without_existing_previews_exits_2(self):
        out = self.workdir / "flat-empty"
        out.mkdir(parents=True, exist_ok=True)
        proc = run_finish("flat", out)
        self.assertEqual(proc.returncode, 2, "--finish flat with no pre-existing previews must exit 2, got %s; stderr=%s" % (proc.returncode, (proc.stderr or "")[:400]))

    # 额外：--mask-color 覆盖确实生效且得到规范化记录
    def test_11_mask_color_override(self):
        out = self.workdir / "enig-red-mask"
        proc = run_finish("enig", out, "--mask-color", "#9E2B26")
        self.assertEqual(proc.returncode, 0, msg="--mask-color run exit %s: %s" % (proc.returncode, (proc.stderr or "")[:400]))
        rec = self._read_receipt(out)
        self.assertEqual(str(rec.get("maskColor", "")).lower(), "#9e2b26", "finish.json maskColor should echo override, got %r" % (rec.get("maskColor"),))
        blue_out = self._require_run("enig")
        rgb_blue = load_rgb(blue_out / OUTPUT_FILES["front"])
        rgb_red = load_rgb(out / OUTPUT_FILES["front"])
        self.assertEqual(rgb_blue.shape, rgb_red.shape)
        shape = rgb_blue.shape[:2]
        mask = roi_mask(shape, MASK_ROIS)
        de = mean_delta_e(srgb_to_lab(rgb_blue), srgb_to_lab(rgb_red), mask)
        print("[mask-color] blue vs red solder-mask ROI mean dE = %.3f (n=%d px)" % (de, int(mask.sum())), flush=True)
        self.assertGreater(de, 8.0, "solder-mask ROI barely changed with --mask-color (dE=%.3f)" % de)


if __name__ == "__main__":
    unittest.main(verbosity=2)
