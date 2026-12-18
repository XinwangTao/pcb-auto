# -*- coding: utf-8 -*-
"""混合表面处理（finish_zones.py v2 / finish_render.py v1.2.0）的单元与集成测试。

运行（在 pcb-auto 根目录）：
  vendor/anime-pcb-charm/.venv/Scripts/python.exe -m unittest core/render/test_finish_zones.py -v
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SCRIPT = HERE / "finish_render.py"
FIXTURE = ROOT / "test" / "fixtures" / "finish" / "design.json"
sys.path.insert(0, str(HERE))
import finish_zones  # noqa: E402


def run_render(args, timeout=180):
    return subprocess.run([sys.executable, str(SCRIPT)] + [str(a) for a in args],
                          cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          text=True, encoding="utf-8", errors="replace", timeout=timeout)


class ZonesPolicyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="finish-zones-"))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_01_assign_roles_on_synthetic_layers(self):
        """大圆盘→pad(HASL)；贴白油/深底/浅底的细线分别→ENIG / HASL / OSP。"""
        S = 10.0
        H = W = 120
        gold = np.zeros((H, W), np.float32)
        silk = np.zeros((H, W), np.float32)
        copper = np.zeros((H, W), np.float32)
        pale = np.zeros((H, W), np.float32)
        yy, xx = np.ogrid[0:H, 0:W]
        # 大圆盘：半径 1.6mm → 内切圆直径 3.2mm ≥ 1.2mm → pad
        gold[((xx - 20) ** 2 + (yy - 20) ** 2) <= 16 * 16] = 1.0
        # 三条 2px 细线（0.2mm），上下贴不同图层
        for y0, layer in ((50, silk), (70, copper), (90, pale)):
            gold[y0:y0 + 2, 10:110] = 1.0
            layer[y0 - 6:y0 + 8, 10:110] = 1.0
            layer[y0:y0 + 2, 10:110] = 0.0
        labels, rep = finish_zones.assign(gold, silk, copper, pale, S, base="enig")
        idx = {f: i for i, f in enumerate(finish_zones.FINISH_IDS)}
        self.assertEqual(labels[20, 20], idx["hasl"], "大圆盘应为 HASL(pad)")
        self.assertEqual(labels[50, 60], idx["enig"], "贴白油的细线应为 ENIG")
        self.assertEqual(labels[70, 60], idx["hasl"], "贴深色阻焊的细线应为 HASL")
        self.assertEqual(labels[90, 60], idx["osp"], "贴浅色阻焊的细线应为 OSP")
        self.assertEqual(rep["policy"], finish_zones.POLICY_ID)
        self.assertEqual(rep["goldComponents"], 4)
        # 最大块是大圆盘，但它先被判成 pad（优先级高于 main），所以没有 mainComponent
        self.assertIsNone(rep["mainComponent"])
        used = {z["finish"] for z in rep["zones"]}
        self.assertEqual(used, {"enig", "hasl", "osp"})

    def test_02_rules_override(self):
        S = 10.0
        H = W = 60
        gold = np.zeros((H, W), np.float32)
        copper = np.zeros((H, W), np.float32)
        gold[20:22, 5:55] = 1.0
        copper[14:28, 5:55] = 1.0
        copper[20:22, 5:55] = 0.0
        labels, rep = finish_zones.assign(gold, np.zeros_like(gold), copper, np.zeros_like(gold), S,
                                          rules={"copper": "silver"})
        self.assertEqual(labels[20, 30], finish_zones.FINISH_IDS.index("silver"))
        self.assertEqual(rep["rules"]["copper"], "silver")

    def test_03_mixed_fixture_receipt_and_artifacts(self):
        out = self.tmp / "mixed"
        out.mkdir()
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig",
                        "--finish-scheme", "mixed", "--ppmm", "14", "--render-ppmm", "14", "--quiet"])
        self.assertEqual(r.returncode, 0, r.stderr)
        rec = json.loads((out / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(rec["version"], "1.2.0")
        self.assertEqual(rec["scheme"], "auto", "mixed 是 auto 的别名")
        self.assertEqual(rec["policy"], "hypothetical")
        self.assertEqual(rec["feasibility"], "not_fabricable_jlc_standard")
        self.assertTrue(rec["watermark"])
        self.assertGreaterEqual(len(rec["finishesUsed"]), 2)
        self.assertIn("hasl", rec["finishesUsed"])
        for name in ("preview_front.png", "preview_back.png", "preview_real.png",
                     "preview_zones.png", "preview_zones_back.png", "zones.json", "finish.json"):
            self.assertTrue((out / name).is_file(), name)
        for key in ("front", "back", "real", "zones"):
            ent = rec["outputs"][key]
            import hashlib
            actual = hashlib.sha256((out / ent["file"]).read_bytes()).hexdigest()
            self.assertEqual(ent["sha256"], actual, key)
        self.assertEqual(rec["outputs"]["zonesJson"]["file"], "zones.json")
        zd = json.loads((out / "zones.json").read_text(encoding="utf-8"))
        self.assertEqual(zd["schema"], "finish-zones/1")
        self.assertEqual(zd["policy"], "hypothetical")
        self.assertEqual(zd["feasibility"], "not_fabricable_jlc_standard")
        self.assertEqual(zd["finishesUsed"], rec["finishesUsed"])
        self.assertIn("front", zd["sides"])
        self.assertTrue(zd["sides"]["front"]["zones"])
        self.assertIn("zoneLegend", rec)

    def test_04_jlc_standard_rejects_mixed_exit_2(self):
        out = self.tmp / "reject"
        out.mkdir()
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig",
                        "--finish-scheme", "mixed", "--finish-policy", "jlc-standard",
                        "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
        self.assertEqual(r.returncode, 2, "jlc-standard 配混合应退 2")
        self.assertIn("jlc-standard", r.stderr)
        self.assertFalse((out / "finish.json").exists(), "拒绝时不应留下回执")
        self.assertFalse((out / "preview_front.png").exists())

    def test_05_jlc_standard_allows_solid(self):
        out = self.tmp / "solid"
        out.mkdir()
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig",
                        "--finish-scheme", "solid", "--finish-policy", "jlc-standard",
                        "--ppmm", "14", "--render-ppmm", "14", "--quiet"])
        self.assertEqual(r.returncode, 0, r.stderr)
        rec = json.loads((out / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(rec["policy"], "jlc-standard")
        self.assertEqual(rec["feasibility"], "single_finish_preview")
        self.assertIsNone(rec["watermark"])
        self.assertEqual(rec["finishesUsed"], ["enig"])
        self.assertFalse((out / "zones.json").exists())
        self.assertFalse((out / "preview_zones.png").exists())

    def test_06_explicit_zones_file_overrides_all_gold(self):
        d = json.loads(FIXTURE.read_text(encoding="utf-8"))
        xs, ys = [], []
        for p in d["board"]:
            for x, y in p["ext"]:
                xs.append(x); ys.append(y)
        poly = [[min(xs) - 1, min(ys) - 1], [max(xs) + 1, min(ys) - 1],
                [max(xs) + 1, max(ys) + 1], [min(xs) - 1, max(ys) + 1]]
        zf = self.tmp / "zones.json"
        zf.write_text(json.dumps({"zones": [{"finish": "osp", "name": "all-gold", "polygons": [poly]}]}), encoding="utf-8")
        out = self.tmp / "explicit"
        out.mkdir()
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig",
                        "--zones-file", zf, "--ppmm", "14", "--render-ppmm", "14", "--quiet"])
        self.assertEqual(r.returncode, 0, r.stderr)
        rec = json.loads((out / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(rec["finishesUsed"], ["osp"], "显式分区覆盖了所有开窗金属")
        self.assertEqual(rec["zones"]["front"]["policy"], "explicit")
        # 所有金属都改成 OSP 后画面只有一种工艺 → 仍是单工艺预览（不水印、不标不可制造）
        self.assertEqual(rec["feasibility"], "single_finish_preview")
        self.assertIsNone(rec["watermark"])
        self.assertTrue((out / "preview_zones.png").is_file())

    def test_07_bad_policy_and_bad_zones_exit_2(self):
        out = self.tmp / "bad"
        out.mkdir()
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig",
                        "--finish-policy", "bogus", "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
        self.assertEqual(r.returncode, 2)
        zf = self.tmp / "badzones.json"
        zf.write_text(json.dumps({"zones": [{"finish": "gold-ish", "polygons": [[[0, 0], [1, 0], [1, 1]]]}]}), encoding="utf-8")
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig",
                        "--zones-file", zf, "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
        self.assertEqual(r.returncode, 2)
        self.assertIn("zones", r.stderr)

    def test_08_flat_with_mixed_exit_2(self):
        out = self.tmp / "flat"
        out.mkdir()
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "flat",
                        "--finish-scheme", "mixed", "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
        self.assertEqual(r.returncode, 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
