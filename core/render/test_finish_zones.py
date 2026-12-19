# -*- coding: utf-8 -*-
"""混合表面处理（finish_zones.py v2.2 / finish_render.py v1.3.0）的单元与集成测试。

运行（在 pcb-auto 根目录）：
  vendor/anime-pcb-charm/.venv/Scripts/python.exe -m unittest core/render/test_finish_zones.py -v

覆盖：分区策略（角色/兜底/平票/紧凑度/宽区域占比/空输入）、混合渲染 e2e（回执口径、水印、
确定性、先到优先、角色交集、被遮挡的第二工艺）、flat 来源清单、旧派生物清理、水印失败不发布。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SCRIPT = HERE / "finish_render.py"
FIXTURE = ROOT / "test" / "fixtures" / "finish" / "design.json"
sys.path.insert(0, str(HERE))
import finish_zones  # noqa: E402
import finish_render  # noqa: E402

RENDER_VERSION = "1.6.0"


def run_render(args, timeout=240):
    return subprocess.run([sys.executable, str(SCRIPT)] + [str(a) for a in args],
                          cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          text=True, encoding="utf-8", errors="replace", timeout=timeout)


def sha_of(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def rect(x0, y0, x1, y1):
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


def mini_design(gold_rect, silk_rect=None):
    """20x10 的小板：一块实心金 + 可选盖在金上方的白油。"""
    d = {"name": "mini", "scale": 1, "layers": 2, "size": [20, 10], "mask_hex": "#2c4e8a", "finish": "enig",
         "gold_front_only": False, "board": [{"ext": rect(0, 0, 20, 10), "holes": []}],
         "gold": [{"ext": gold_rect, "holes": []}],
         "copper": [{"ext": rect(0, 0, 20, 10), "holes": []}], "pale": [],
         "silk": ([{"ext": silk_rect, "holes": []}] if silk_rect else []),
         "tab": None}
    return d


class ZonesPolicyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="finish-zones-"))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    # ── 分区策略纯函数 ───────────────────────────────────────────────────
    def test_01_assign_roles_on_synthetic_layers(self):
        S = 10.0
        H = W = 120
        gold = np.zeros((H, W), np.float32)
        silk = np.zeros((H, W), np.float32)
        copper = np.zeros((H, W), np.float32)
        pale = np.zeros((H, W), np.float32)
        yy, xx = np.ogrid[0:H, 0:W]
        gold[((xx - 20) ** 2 + (yy - 20) ** 2) <= 16 * 16] = 1.0          # r=1.6mm 实心圆盘 → pad
        for y0, layer in ((50, silk), (70, copper), (90, pale)):
            gold[y0:y0 + 2, 10:110] = 1.0
            layer[y0 - 6:y0 + 8, 10:110] = 1.0
            layer[y0:y0 + 2, 10:110] = 0.0
        labels, rep, role_map = finish_zones.assign(gold, silk, copper, pale, S, base="enig", return_roles=True)
        idx = {f: i for i, f in enumerate(finish_zones.FINISH_IDS)}
        self.assertEqual(labels[20, 20], idx["hasl"], "大圆盘应为 HASL(pad)")
        self.assertEqual(labels[50, 60], idx["enig"], "贴白油的细线应为 ENIG(silk)")
        self.assertEqual(labels[70, 60], idx["hasl"], "贴深色阻焊的细线应为 HASL(copper)")
        self.assertEqual(labels[90, 60], idx["osp"], "贴浅色阻焊的细线应为 OSP(pale)")
        self.assertEqual(rep["policy"], finish_zones.POLICY_ID)
        self.assertEqual(rep["policyVersion"], "2.2.0")
        self.assertEqual(rep["goldComponents"], 4)
        self.assertIsNone(rep["mainComponent"], "最大块是大圆盘但先被判成 pad → 无 main")
        self.assertEqual(rep["tieBreakOrder"], ["silk", "pale", "copper"])
        self.assertIn("roleSemantics", rep)
        # 每个像素的 role 与 finish 对应：role_map 与 labels 的覆盖一致
        self.assertTrue(bool((labels >= 0).sum() == (gold > 0.5).sum()))
        self.assertEqual(int(((labels >= 0) != (role_map >= 0)).sum()), 0)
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

    def test_03_lone_island_falls_back_to_base(self):
        """无任何邻接图层的小孤岛 → base（v2.0 的 bug：永远选 silk→enig，base 失效）。"""
        H = W = 80
        gold = np.zeros((H, W), np.float32)
        gold[40:42, 20:60] = 1.0      # 4mm × 0.2mm，面积 0.8mm² < main 2mm²，粗 0.2mm < pad 1.2mm
        z = np.zeros_like(gold)
        labels, rep = finish_zones.assign(gold, z, z, z, 10.0, base="osp")
        self.assertEqual(labels[40, 30], finish_zones.FINISH_IDS.index("osp"), "无邻接应落 base=osp")
        self.assertEqual(rep["zones"][0]["roles"][0]["role"], "base")
        labels2, rep2 = finish_zones.assign(gold, z, z, z, 10.0)  # 默认 base=enig
        self.assertEqual(labels2[40, 30], finish_zones.FINISH_IDS.index("enig"))
        self.assertEqual(rep2["zones"][0]["roles"][0]["role"], "base")

    def test_04_thick_line_and_dot_on_line_are_not_pads(self):
        """F1：粗长线（2mm 宽）与「1.4mm 圆点连长细线」都不算 pad；真圆盘/矩形焊盘才算。"""
        H, W = 300, 400
        S = 10.0
        z = np.zeros((H, W), np.float32)
        # 粗长线 20px×250px = 2mm×25mm：thick=2mm ≥1.2，但 fill=4A/(πt²)≈15.9>3
        g1 = np.zeros((H, W), np.float32)
        g1[100:120, 50:300] = 1.0
        labels, rep = finish_zones.assign(g1, z, z, z, S)
        self.assertEqual(rep["zones"][0]["roles"][0]["role"], "main", "粗长线应是 main 而不是 pad")
        self.assertIsNotNone(rep["mainComponent"])
        # 圆点（r=0.7mm，直径 1.4mm）连一条长细线：thick 足够但宽区域占比很小
        g2 = np.zeros((H, W), np.float32)
        yy, xx = np.ogrid[0:H, 0:W]
        g2[((xx - 60) ** 2 + (yy - 150) ** 2) <= 8 * 8] = 1.0
        g2[149:151, 60:350] = 1.0
        labels, rep = finish_zones.assign(g2, z, z, z, S)
        self.assertEqual(rep["zones"][0]["roles"][0]["role"], "main", "圆点连长细线不应整条判成 pad")
        # 对照：真正的 2.4mm 圆盘仍是 pad
        g3 = np.zeros((H, W), np.float32)
        g3[((xx - 100) ** 2 + (yy - 100) ** 2) <= 12 * 12] = 1.0
        labels, rep = finish_zones.assign(g3, z, z, z, S)
        self.assertEqual(rep["zones"][0]["roles"][0]["role"], "pad")
        # wideShare 的独立门槛：半径 7px 圆点（直径 1.4mm）接两条 2px 细线（横 50px、竖 110px）。
        # thick=1.414mm≥1.2，fill=2.795≤3.0，但宽区域占比只有 0.339<0.35 → 默认不是 pad（落 main）；
        # 把 wide_share_min 设为 0 后只剩 thick+fill 两条件 → 变成 pad。删掉 wideShare 条件时这条会失败。
        g4 = np.zeros((H, W), np.float32)
        g4[((xx - 80) ** 2 + (yy - 80) ** 2) <= 7 * 7] = 1.0
        g4[79:81, 80:130] = 1.0
        g4[80:190, 79:81] = 1.0
        _, rep_def = finish_zones.assign(g4, z, z, z, S)
        st = rep_def["componentStats"][0]
        self.assertGreaterEqual(st["thickMm"], 1.2)
        self.assertLessEqual(st["fill"], 3.0)
        self.assertLess(st["wideShare"], 0.35)
        self.assertEqual(st["role"], "main", "wideShare<0.35 时不应判 pad")
        _, rep_open = finish_zones.assign(g4, z, z, z, S, wide_share_min=0.0)
        self.assertEqual(rep_open["componentStats"][0]["role"], "pad", "只剩 thick+fill 两条件时应判 pad（证明 wideShare 是独立门槛）")
        self.assertEqual(rep_open["componentStats"][0]["finish"], "hasl")

    def test_05_empty_gold_report_schema_consistent(self):
        H = W = 40
        z = np.zeros((H, W), np.float32)
        labels, rep, role_map = finish_zones.assign(z, z, z, z, 10.0, return_roles=True)
        self.assertEqual(int(labels.max()), -1)
        self.assertEqual(rep["goldComponents"], 0)
        self.assertIsNone(rep["mainComponent"])
        self.assertEqual(rep["zones"], [])
        self.assertEqual(rep["totalAreaMm2"], 0.0)
        for k in ("policy", "policyVersion", "rules", "thresholds", "tieBreakOrder", "roleSemantics"):
            self.assertIn(k, rep, "空金区报告也应有键 %s" % k)

    def test_06_tie_break_and_visible_priority(self):
        """silk 与 copper 平票 → 固定顺序 silk 优先；silk 盖住 copper 时只数可见的 silk。"""
        H, W = 100, 120
        S = 10.0
        g = np.zeros((H, W), np.float32)
        g[40:42, 10:50] = 1.0       # 0.2mm × 4mm = 0.8mm² < main 2mm²，既不是 pad 也不是 main
        c = np.zeros_like(g)
        s = np.zeros_like(g)
        c[30:40, 10:50] = 1.0       # 线上方 10px copper
        s[30:40, 10:50] = 1.0       # 同样 10px 被 silk 完全盖住 → 可见 copper=0、silk=10 → silk
        labels, rep = finish_zones.assign(g, s, c, np.zeros_like(g), S)
        self.assertEqual(labels[40, 30], finish_zones.FINISH_IDS.index("enig"))
        self.assertEqual(rep["zones"][0]["roles"][0]["role"], "silk")
        # 没有可见层叠时，silk/copper 各一半（各 5px）→ 平票走 TIE_BREAK 的 silk
        s2 = np.zeros_like(g); c2 = np.zeros_like(g)
        s2[42:45, 10:50] = 1.0; c2[37:40, 10:50] = 1.0   # 线上方 3px 丝印、下方 3px 铜 → 环内各 3px 平票
        labels, rep = finish_zones.assign(g, s2, c2, np.zeros_like(g), S)
        self.assertEqual(rep["zones"][0]["roles"][0]["role"], "silk")

    def test_07_invalid_thresholds_raise_value_error(self):
        g = np.ones((20, 20), np.float32)
        z = np.zeros_like(g)
        for kw in ({"S": 0}, {"S": -1}, {"S": float("nan")}, {"pad_min_mm": float("inf")},
                   {"ring_mm": -1}, {"wide_share_min": 2}):
            args = {"S": 10.0}
            args.update(kw)
            with self.assertRaises(ValueError, msg=str(kw)):
                finish_zones.assign(g, z, z, z, **args)

    # ── 渲染器集成 ───────────────────────────────────────────────────────
    def _mixed(self, out, design=FIXTURE, extra=()):
        out.mkdir(parents=True, exist_ok=True)
        return run_render(["--design", design, "--out-dir", out, "--finish", "enig",
                           "--finish-scheme", "mixed", "--ppmm", "14", "--render-ppmm", "14", "--quiet"] + list(extra))

    def test_08_mixed_fixture_receipt_and_artifacts(self):
        out = self.tmp / "mixed"
        r = self._mixed(out)
        self.assertEqual(r.returncode, 0, r.stderr)
        rec = json.loads((out / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(rec["version"], RENDER_VERSION)
        self.assertEqual(rec["scheme"], "auto", "mixed 是 auto 的别名")
        self.assertEqual(rec["policy"], "hypothetical")
        self.assertEqual(rec["finishPolicyConformance"], "pass")
        self.assertEqual(rec["manufacturerCapability"], "unverified")
        self.assertEqual(rec["baseFinish"], "enig")
        self.assertEqual(rec["feasibility"], "not_fabricable_jlc_standard")
        self.assertEqual(rec["previewRepresentation"], "mixed-preview")
        self.assertEqual(rec["appearance"], "mixed")
        self.assertEqual(rec["heightModel"], "continuous-candidate-per-finish")
        self.assertIsNone(rec.get("runId"), "未传 --run-id 时回执 runId 为 null（不进种子）")
        self.assertGreaterEqual(len(rec["finishesUsed"]), 2)
        self.assertIn("hasl", rec["finishesUsed"])
        self.assertTrue(set(rec["visibleFinishesUsed"]).issubset(set(rec["finishesUsed"])))
        self.assertEqual(rec["effectiveFinish"], None, "多种工艺时 effectiveFinish 必须为 null")
        ann = rec["annotation"]
        self.assertTrue(ann["required"] and ann["applied"])
        for key in ("front", "back", "real", "zones"):
            ent = rec["outputs"][key]
            self.assertEqual(ent["sha256"], sha_of(out / ent["file"]), key)
        self.assertEqual(rec["outputs"]["zonesJson"]["file"], "zones.json")
        self.assertEqual(rec["outputs"]["zonesJson"]["bytes"], (out / "zones.json").stat().st_size)
        for name in ("preview_front.png", "preview_back.png", "preview_real.png",
                     "preview_zones.png", "preview_zones_back.png", "zones.json", "finish.json"):
            self.assertTrue((out / name).is_file(), name)
        for pe in ("preview_front.png", "preview_back.png", "preview_real.png"):
            pf = ann["perFile"][pe]
            self.assertTrue(pf["applied"])
            self.assertEqual(pf["lines"], 1 if pe != "preview_real.png" else pf["lines"])
            from PIL import Image
            with Image.open(out / pe) as im:
                x0, y0, x1, y1 = pf["bbox"]
                self.assertTrue(0 <= x0 < x1 <= im.size[0] and 0 <= y0 < y1 <= im.size[1], pe)
                # 标注区确实是深色底条（不是只写了字段）：中心行平均亮度明显低于 128
                g = im.convert("L").crop((x0 + 2, y0 + 2, x1 - 2, y1 - 2))
                arr = np.asarray(g, dtype=np.float32)
                self.assertLess(float(arr.mean()), 128.0, "%s 的标注区不像有深色底条" % pe)
        zd = json.loads((out / "zones.json").read_text(encoding="utf-8"))
        self.assertEqual(zd["schema"], "finish-zones/2")
        self.assertEqual(zd["policy"], "hypothetical")
        self.assertEqual(zd["finishesUsed"], rec["finishesUsed"])
        self.assertEqual(zd["visibleFinishesUsed"], rec["visibleFinishesUsed"])
        self.assertEqual(zd["policyVersion"], "2.2.0")
        self.assertIn("front", zd["sides"])
        front = rec["zones"]["front"]
        tot = sum(z["areaMm2"] for z in front["zones"])
        self.assertAlmostEqual(tot, front["totalAreaMm2"], places=2)
        for zz in front["zones"]:
            self.assertLessEqual(zz["visibleAreaMm2"], zz["areaMm2"])
            if zz["roles"]:
                self.assertAlmostEqual(sum(x["areaMm2"] for x in zz["roles"]), zz["areaMm2"], places=2,
                                       msg="%s 的 roles 面积之和应等于工艺面积" % zz["finish"])
            self.assertIsInstance(zz["components"], int)
        self.assertIn("zoneLegend", rec)
        self.assertIn("componentStats", front, "没有显式覆盖时逐块诊断在顶层")
        self.assertGreaterEqual(len(front["componentStats"]), 1)
        self.assertNotIn("automatic", front)

    def test_09_mixed_deterministic(self):
        a, b = self.tmp / "a", self.tmp / "b"
        self.assertEqual(self._mixed(a).returncode, 0)
        self.assertEqual(self._mixed(b).returncode, 0)
        ra = json.loads((a / "finish.json").read_text(encoding="utf-8"))
        rb = json.loads((b / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(ra["seed"], rb["seed"])
        for k in ("front", "back", "real", "zones", "zonesJson"):
            self.assertEqual(ra["outputs"][k]["sha256"], rb["outputs"][k]["sha256"], k)

    def test_10_jlc_standard_rejects_mixed_exit_2(self):
        out = self.tmp / "reject"
        out.mkdir()
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig",
                        "--finish-scheme", "mixed", "--finish-policy", "jlc-standard",
                        "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
        self.assertEqual(r.returncode, 2, "jlc-standard 配混合应退 2")
        self.assertIn("jlc-standard", r.stderr)
        self.assertIn("下单页为准", r.stderr, "提示应说明本工具不核验工厂能力")
        self.assertFalse((out / "finish.json").exists(), "拒绝时不应留下回执")
        self.assertFalse((out / "preview_front.png").exists())
        # jlc-standard + solid + zones-file 也拒绝
        zf = self.tmp / "z.json"
        zf.write_text(json.dumps({"zones": [{"finish": "osp", "polygons": [rect(0, 0, 40, 30)]}]}), encoding="utf-8")
        r2 = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig", "--zones-file", zf,
                         "--finish-policy", "jlc-standard", "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
        self.assertEqual(r2.returncode, 2)

    def test_11_jlc_standard_allows_solid(self):
        out = self.tmp / "solid"
        out.mkdir()
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig",
                        "--finish-scheme", "solid", "--finish-policy", "jlc-standard",
                        "--ppmm", "14", "--render-ppmm", "14", "--quiet"])
        self.assertEqual(r.returncode, 0, r.stderr)
        rec = json.loads((out / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(rec["policy"], "jlc-standard")
        self.assertEqual(rec["feasibility"], "single_finish_preview")
        self.assertEqual(rec["previewRepresentation"], "single-finish-preview")
        self.assertEqual(rec["finishPolicyConformance"], "pass")
        self.assertEqual(rec["manufacturerCapability"], "unverified")
        self.assertIsNone(rec["watermark"])
        self.assertEqual(rec["annotation"], {"required": False, "applied": False})
        self.assertEqual(rec["finishesUsed"], ["enig"])
        self.assertEqual(rec["visibleFinishesUsed"], ["enig"])
        self.assertEqual(rec["effectiveFinish"], "enig")
        self.assertEqual(rec["baseFinish"], "enig")
        self.assertEqual(rec["appearance"], "single")
        self.assertFalse((out / "zones.json").exists())
        self.assertFalse((out / "preview_zones.png").exists())

    def test_12_solid_with_explicit_zones_overriding_all(self):
        """solid + zones 全改成 OSP：base=enig，effectiveFinish=osp，appearance=single，不打水印。"""
        zf = self.tmp / "zones.json"
        zf.write_text(json.dumps({"zones": [{"finish": "osp", "name": "all-gold",
                                             "polygons": [rect(-1, -1, 41, 31)]}]}), encoding="utf-8")
        out = self.tmp / "explicit"
        out.mkdir()
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig",
                        "--zones-file", zf, "--ppmm", "14", "--render-ppmm", "14", "--quiet"])
        self.assertEqual(r.returncode, 0, r.stderr)
        rec = json.loads((out / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(rec["finishesUsed"], ["osp"], "显式分区覆盖了所有开窗金属")
        self.assertEqual(rec["visibleFinishesUsed"], ["osp"])
        self.assertEqual(rec["baseFinish"], "enig")
        self.assertEqual(rec["effectiveFinish"], "osp")
        self.assertEqual(rec["appearance"], "single")
        self.assertIsNone(rec["watermark"])
        self.assertFalse(rec["annotation"]["required"])
        self.assertEqual(rec["feasibility"], "single_finish_preview")
        self.assertEqual(rec["zones"]["front"]["policy"], "explicit")
        self.assertEqual(rec["zones"]["front"]["policyVersion"], RENDER_VERSION, "纯显式报告的 policyVersion 应等于渲染器版本（v1.6 起为 1.6.0，不再写死 1.3.0）")
        self.assertTrue((out / "preview_zones.png").is_file())
        self.assertEqual(rec["outputs"]["zonesJson"]["file"], "zones.json")

    def test_13_explicit_first_zone_wins(self):
        """两个重叠显式分区：先出现的 HASL 优先，后出现的 OSP 只吃没被认领的金属。"""
        zf = self.tmp / "overlap.json"
        zf.write_text(json.dumps({"zones": [
            {"finish": "hasl", "name": "first", "polygons": [rect(-1, -1, 41, 31)]},
            {"finish": "osp", "name": "second", "polygons": [rect(-1, -1, 41, 31)]},
        ]}), encoding="utf-8")
        out = self.tmp / "firstwins"
        out.mkdir()
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig", "--zones-file", zf,
                        "--ppmm", "14", "--render-ppmm", "14", "--quiet"])
        self.assertEqual(r.returncode, 0, r.stderr)
        rec = json.loads((out / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(rec["finishesUsed"], ["hasl"], "先出现的分区应覆盖后出现的重叠分区")
        self.assertEqual(rec["zones"]["front"]["explicitZones"][0]["name"], "first")

    def test_14_auto_plus_explicit_effective_report_and_hidden_finish(self):
        """自动 + 显式叠加：报告按最终标签重算；第二工艺完全被丝印遮住时仍按保守口径算混合。"""
        # 20x10 小板：整块 18x8 金，其中中部 6x8 被白油盖住 → 可见金为两侧
        d = mini_design(rect(1, 1, 19, 9), silk_rect=rect(7, 1, 13, 9))
        dfile = self.tmp / "mini.json"
        dfile.write_text(json.dumps(d), encoding="utf-8")
        # 显式把「被白油盖住的中部」分给 OSP；其余保留自动决策（宽金属 → HASL）
        zf = self.tmp / "hidden.json"
        zf.write_text(json.dumps({"zones": [{"finish": "osp", "name": "under-silk", "polygons": [rect(7.5, 1.5, 12.5, 8.5)]}]}), encoding="utf-8")
        out = self.tmp / "hidden"
        out.mkdir()
        r = run_render(["--design", dfile, "--out-dir", out, "--finish", "enig", "--finish-scheme", "auto",
                        "--zones-file", zf, "--ppmm", "14", "--render-ppmm", "14", "--quiet"])
        self.assertEqual(r.returncode, 0, r.stderr)
        rec = json.loads((out / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(set(rec["finishesUsed"]), {"hasl", "osp"}, "分配集合包含被丝印遮住的 OSP")
        self.assertEqual(rec["visibleFinishesUsed"], ["hasl"], "可见集合不含被遮住的 OSP")
        self.assertEqual(rec["appearance"], "single")
        self.assertTrue(rec["annotation"]["required"] and rec["annotation"]["applied"],
                        "被遮住的第二工艺也按保守口径打水印")
        self.assertEqual(rec["feasibility"], "not_fabricable_jlc_standard")
        self.assertEqual(rec["previewRepresentation"], "mixed-preview")
        front = rec["zones"]["front"]
        self.assertEqual(front["policy"], finish_zones.POLICY_ID)
        self.assertTrue(front["overridden"])
        self.assertIn("automatic", front, "覆盖前的自动决策应原样保留在 automatic 里")
        # componentStats 是自动阶段的逐块诊断：有覆盖时不在顶层（避免冒充最终归属），只在 automatic 里
        self.assertNotIn("componentStats", front, "有显式覆盖时顶层不应再有 componentStats")
        self.assertTrue(front["automatic"].get("componentStats"), "automatic 里应保留覆盖前的逐块诊断")
        self.assertGreaterEqual(len(front["automatic"]["componentStats"]), 1)
        self.assertEqual({z["finish"] for z in front["automatic"]["zones"]}, {"hasl"})
        osp = next(z for z in front["zones"] if z["finish"] == "osp")
        self.assertGreater(osp["areaMm2"], 0)
        self.assertEqual(osp["visibleAreaMm2"], 0, "被全遮住的 OSP 可见面积应为 0")
        # 角色是「自动角色图 × 最终工艺标签」的交集：白油下的金在自动阶段是 pad，后来被显式改成 OSP，
        # 所以 OSP 带 pad 角色（面积 = 交集面积），而不是「显式区域没有角色」。
        self.assertTrue(osp["roles"], "OSP 覆盖的是自动阶段的 pad 区域 → 交集角色应为 pad")
        self.assertEqual(osp["roles"][0]["role"], "pad")
        self.assertAlmostEqual(sum(x["areaMm2"] for x in osp["roles"]), osp["areaMm2"], places=2)
        hasl = next(z for z in front["zones"] if z["finish"] == "hasl")
        self.assertGreater(hasl["visibleAreaMm2"], 0)
        # 角色交集重算：有角色的工艺其 roles 面积和 == 面积
        for zz in front["zones"]:
            if zz["roles"]:
                self.assertAlmostEqual(sum(x["areaMm2"] for x in zz["roles"]), zz["areaMm2"], places=2)

    def test_15_mixed_then_solid_cleans_stale_derived(self):
        out = self.tmp / "reuse"
        self.assertEqual(self._mixed(out).returncode, 0)
        for n in ("preview_zones.png", "preview_zones_back.png", "zones.json"):
            self.assertTrue((out / n).is_file(), n)
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "hasl",
                        "--ppmm", "14", "--render-ppmm", "14", "--quiet"])
        self.assertEqual(r.returncode, 0, r.stderr)
        rec = json.loads((out / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(rec["finishesUsed"], ["hasl"])
        self.assertNotIn("zones", rec["outputs"])
        for n in ("preview_zones.png", "preview_zones_back.png", "zones.json"):
            self.assertFalse((out / n).exists(), "切回 solid 后旧派生物 %s 应被清掉" % n)

    def test_16_flat_requires_trusted_provenance(self):
        names = ("preview_front.png", "preview_back.png", "preview_real.png")

        def prep(d, with_manifest=True, tamper=False):
            from PIL import Image
            d.mkdir()
            shutil.copyfile(FIXTURE, d / "design.json")
            for i, n in enumerate(names):
                Image.new("RGB", (48, 32), (240, 240, 236 - i * 10)).save(d / n, format="PNG")  # 真 PNG，可解码
            if with_manifest:
                prev = {k: {"file": n, "sha256": sha_of(d / n)} for k, n in zip(("front", "back", "real"), names)}
                if tamper:
                    prev["front"]["sha256"] = "0" * 64
                (d / "upstream_previews.json").write_text(json.dumps({
                    "schema": "charm-upstream-previews/1", "designSha256": sha_of(d / "design.json"),
                    "previews": prev}), encoding="utf-8")

        good = self.tmp / "flat-good"
        prep(good, True)
        before = {n: (good / n).read_bytes() for n in names}
        r = run_render(["--design", good / "design.json", "--out-dir", good, "--finish", "flat", "--quiet"])
        self.assertEqual(r.returncode, 0, r.stderr)
        for n in names:
            self.assertEqual((good / n).read_bytes(), before[n], "flat 不该改写图像字节")
        rec = json.loads((good / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(rec["legacySource"], "upstream-design-stage")
        self.assertIsNone(rec["legacyWarning"])
        self.assertEqual(rec["legacyDesignSha256"], sha_of(good / "design.json"))
        self.assertTrue(rec["legacy"])

        bad = self.tmp / "flat-tampered"
        prep(bad, True, tamper=True)
        r = run_render(["--design", bad / "design.json", "--out-dir", bad, "--finish", "flat", "--quiet"])
        self.assertEqual(r.returncode, 2, "清单哈希不符（例如拟真渲染改写过后）应拒绝 flat")
        self.assertIn("校验失败", r.stderr)
        self.assertFalse((bad / "finish.json").exists())

        nom = self.tmp / "flat-unverified"
        prep(nom, False)
        r = run_render(["--design", nom / "design.json", "--out-dir", nom, "--finish", "flat", "--quiet"])
        self.assertEqual(r.returncode, 0, r.stderr)
        rec = json.loads((nom / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(rec["legacySource"], "unverified")
        self.assertTrue(rec["legacyWarning"])

    def test_17_flat_with_mixed_exit_2_and_bad_inputs(self):
        out = self.tmp / "flat"
        out.mkdir()
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "flat",
                        "--finish-scheme", "mixed", "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
        self.assertEqual(r.returncode, 2)
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig",
                        "--finish-policy", "bogus", "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
        self.assertEqual(r.returncode, 2)
        zf = self.tmp / "badzones.json"
        zf.write_text(json.dumps({"zones": [{"finish": "gold-ish", "polygons": [[[0, 0], [1, 0], [1, 1]]]}]}), encoding="utf-8")
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig",
                        "--zones-file", zf, "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
        self.assertEqual(r.returncode, 2)
        self.assertIn("zones", r.stderr)
        # 坏坐标 / 坏 coordinateSystem / 空 zones
        for payload in ({"zones": [{"finish": "osp", "polygons": []}]},
                        {"zones": [{"finish": "osp", "coordinateSystem": "magic", "polygons": [rect(0, 0, 1, 1)]}]},
                        {"zones": [{"finish": "osp", "polygons": [[[0, 0], [1, "x"], [1, 1]]]}]}):
            zf.write_text(json.dumps(payload), encoding="utf-8")
            r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig",
                            "--zones-file", zf, "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
            self.assertEqual(r.returncode, 2, payload)

    def test_18_board_local_coordinate_system_and_holes(self):
        """board-local → design 平移方向：整板平移到 (10,20) 后，局部多边形应与等价的 design 多边形给相同标签；
        非空 holes 内的金属不被覆盖；区域外保持基准工艺。"""
        # 20x10 小板整体平移 (+10,+20)：board 10..30 × 20..30，金块 11..29 × 21..29
        dx, dy = 10.0, 20.0
        def shift(rect_, dx_=dx, dy_=dy):
            return [[x + dx_, y + dy_] for x, y in rect_]
        d = {"name": "mini-shifted", "scale": 1, "layers": 2, "size": [20, 10], "mask_hex": "#2c4e8a", "finish": "enig",
             "gold_front_only": False, "board": [{"ext": shift(rect(0, 0, 20, 10)), "holes": []}],
             "gold": [{"ext": shift(rect(1, 1, 19, 9)), "holes": []}],
             "copper": [], "pale": [], "silk": [], "tab": None}
        # board-local：外框 [4,2]-[16,8]（→ design [14,22]-[26,28]），洞 [8,4]-[12,6]（→ design [18,24]-[22,26]）
        zonelocal = [{"finish": "tin", "name": "local", "coordinateSystem": "board-local",
                      "polygons": [{"ext": rect(4, 2, 16, 8), "holes": [rect(8, 4, 12, 6)]}]}]
        zonedesign = [{"finish": "tin", "name": "design", "coordinateSystem": "design",
                       "polygons": [{"ext": shift(rect(4, 2, 16, 8)), "holes": [shift(rect(8, 4, 12, 6))]}]}]
        S = 10.0
        minx, maxx, miny, maxy = 10.0, 30.0, 20.0, 30.0
        W = int(round((maxx - minx + 4.0) * S)); H = int(round((maxy - miny + 4.0) * S))
        def tp(x, y):
            return ((x - minx + 2.0) * S, (maxy - y + 2.0) * S)
        def run(zones):
            zmap = {}
            finish_render.render_side(d, "front", W, H, S, tp, "enig", "#2c4e8a",
                                      np.random.default_rng(1), scheme="solid", zones=zones, report={},
                                      zone_maps=zmap)
            return zmap["front"]
        lab_local = run(zonelocal)
        lab_design = run(zonedesign)
        np.testing.assert_array_equal(lab_local, lab_design, "board-local 与等价 design 坐标分区应完全一致")
        tin = finish_render.METAL_IDS.index("tin")
        enig = finish_render.METAL_IDS.index("enig")
        def at(labels, x, y):
            px, py = tp(x, y)
            return int(labels[int(round(py)), int(round(px))])
        # 在区域内、不在洞里：design (15,23)（local (5,3)）
        self.assertEqual(at(lab_local, 15.0, 23.0), tin, "区域内的金属应分给 tin")
        # 洞里：design (20,25)（local (10,5)）
        self.assertEqual(at(lab_local, 20.0, 25.0), enig, "holes 内的金属不应被覆盖，应保持 base enig")
        # 洞边界外一点：design (16,25)（local (6,5)）
        self.assertEqual(at(lab_local, 16.0, 25.0), tin)
        # 区域外的金属：design (12,25)（local (2,5)）
        self.assertEqual(at(lab_local, 12.0, 25.0), enig, "区域外的金属应保持 base enig")
        # 区域外右侧：design (28,25)（local (18,5)）
        self.assertEqual(at(lab_local, 28.0, 25.0), enig)
        # 旧错误方向（-_bx[0], -_bx[2]）会把区域移到 design (-4..8, 2..8)：区域内采样点将全是 enig
        wrong = finish_render._shift_polys(zonelocal[0]["polygons"], -dx, -dy)
        lab_wrong = run([{"finish": "tin", "name": "local", "coordinateSystem": "design", "polygons": wrong}])
        self.assertEqual(at(lab_wrong, 15.0, 23.0), enig, "对照：平移方向反了时区域不会命中")

    def test_19_watermark_failure_never_publishes_unmarked(self):
        """字体不可用且 ASCII 也失败：混合渲染退 2、不写任何图、不提交回执、不残留临时文件。"""
        out = self.tmp / "nofont"
        out.mkdir()
        ns = argparse.Namespace(design=str(FIXTURE), out_dir=str(out), finish="enig", finish_scheme="mixed",
                                finish_policy="hypothetical", zones_file=None, mask_color=None, seed=None,
                                ppmm=14.0, render_ppmm=14.0, quiet=True)
        old = finish_render._FONT_OVERRIDE
        finish_render._FONT_OVERRIDE = (False, None)
        try:
            rc = finish_render.run_render(ns)
        finally:
            finish_render._FONT_OVERRIDE = old
        self.assertEqual(rc, 2)
        self.assertEqual(list(out.iterdir()), [], "失败时不应发布任何产物或临时文件")

    def test_20_watermark_meta_bbox_and_ascii_fallback(self):
        """水印不依赖宿主机是否装了中文字体：三条路径都显式 mock。"""
        from PIL import Image, ImageFont
        img = Image.new("RGB", (616, 476), (200, 200, 200))
        real_load = finish_render._load_font

        def fake_font(px, cjk=True, paths=None):
            if cjk:
                return ImageFont.load_default(size=max(6, int(px))), True
            return real_load(px, False, paths)

        # 路径 1：CJK 可用（mock 成任意可用字体）→ 中文文案、language zh-CN、像素真的变了
        with mock.patch.object(finish_render, "_load_font", side_effect=fake_font):
            out, meta = finish_render._add_watermark(img)
        self.assertTrue(meta["applied"] and meta["required"])
        self.assertEqual(meta["language"], "zh-CN")
        self.assertEqual(meta["text"], finish_render.WATERMARK_TEXT)
        x0, y0, x1, y1 = meta["bbox"]
        self.assertTrue(0 <= x0 < x1 <= 616 and 0 <= y0 < y1 <= 476)
        self.assertNotEqual(out.tobytes(), img.tobytes(), "水印应真的改了像素")
        self.assertGreaterEqual(meta["lines"], 1)
        # 小图（如 preview_real 151x117）缩字号/折行后仍能放下
        small = Image.new("RGB", (151, 117), (247, 246, 242))
        with mock.patch.object(finish_render, "_load_font", side_effect=fake_font):
            out_s, meta_s = finish_render._add_watermark(small)
        self.assertTrue(meta_s["applied"])
        self.assertLessEqual(meta_s["bbox"][2], 151)
        self.assertLessEqual(meta_s["bbox"][3], 117)
        self.assertNotEqual(out_s.tobytes(), small.tobytes())

        # 路径 2：CJK 不可用 → ASCII 文案 + language en；non-cjk 用真实加载器（或内置默认字体）
        def no_cjk(px, cjk=True, paths=None):
            if cjk:
                return None, False
            return real_load(px, False, paths)
        with mock.patch.object(finish_render, "_load_font", side_effect=no_cjk):
            out_a, meta_a = finish_render._add_watermark(img)
        self.assertEqual(meta_a["language"], "en")
        self.assertEqual(meta_a["text"], finish_render.WATERMARK_TEXT_ASCII)
        self.assertIn("NOT FABRICABLE ON JLC STANDARD", meta_a["text"])
        self.assertNotEqual(out_a.tobytes(), img.tobytes())

        # 路径 3：全部字体不可用 → 抛异常（不返回原图）——由 test_19 以 _FONT_OVERRIDE 注入验证
        with mock.patch.object(finish_render, "_FONT_OVERRIDE", (False, None)):
            with self.assertRaises(RuntimeError):
                finish_render._add_watermark(img)

        # 宽矮画幅：初始字号下 padding 过大，但缩到小字号后应放得下（布局循环与最终绘制用同一套 pad/gap）
        wide = Image.new("RGB", (900, 96), (250, 250, 250))
        with mock.patch.object(finish_render, "_load_font", side_effect=fake_font):
            out_w, meta_w = finish_render._add_watermark(wide)
        self.assertTrue(meta_w["applied"])
        self.assertLessEqual(meta_w["bbox"][3], 96)
        self.assertLessEqual(meta_w["bbox"][2], 900)
        self.assertNotEqual(out_w.tobytes(), wide.tobytes())


    def test_21_material_boundary_has_no_geometric_groove(self):
        """连续金属被显式分区切成 ENIG|HASL：材质标签不得制造几何沟槽（逐工艺连续候选表面）。

        做法：把 _metal_height 换成「每种工艺一个常数高度」（ENIG=0，HASL=0.25mm），
        在 20x10mm 的连续金属条上左半 ENIG、右半 HASL 调 render_side。
        每侧候选表面都是常数 → 法线应处处 (0,0,1)；若实现仍按材质标签各自求 EDT 再拼接求导，
        内部边界会出现 0.25mm 的阶跃 → 法线倾斜。用 _shade_metal 的包装捕获 nz。
        """
        from PIL import Image as _Image  # noqa: F401  (确认 Pillow 可用)
        d = mini_design(rect(1, 1, 19, 9), silk_rect=None)
        S = 10.0
        W, H = 240, 140
        def tp(x, y):
            return ((x - 0.0 + 2.0) * S, (10.0 - y + 2.0) * S)
        zones = [{"finish": "hasl", "name": "right-half", "coordinateSystem": "design",
                  "polygons": [rect(10.0, 0.0, 20.0, 10.0)]}]
        seen = []
        zmap = {}

        def fake_height(finish_id, d_mm, S_, noise):
            return np.full(d_mm.shape, 0.25 if finish_id == "hasl" else 0.0, dtype=np.float32)

        real_shade = finish_render._shade_metal
        def spy_shade(nx, ny, nz, fin, ao):
            seen.append((fin["id"], nz.reshape(-1).copy(), np.abs(nx).reshape(-1).copy(), np.abs(ny).reshape(-1).copy()))
            return real_shade(nx, ny, nz, fin, ao)

        with mock.patch.object(finish_render, "_metal_height", side_effect=fake_height), \
             mock.patch.object(finish_render, "_shade_metal", side_effect=spy_shade):
            out = finish_render.render_side(d, "front", W, H, S, tp, "enig", "#2c4e8a",
                                            np.random.default_rng(1), scheme="solid", zones=zones, report={},
                                            zone_maps=zmap)
        labels = zmap["front"]
        # 只看远离真实金属外缘的内部区域（金块 px：列 30..210，行 30..110；取 cols 50..190, rows 50..90）
        interior = np.zeros((H, W), bool)
        interior[50:90, 50:190] = True
        self.assertTrue(bool((labels[interior] >= 0).all()), "内部区域应全在金属内")
        self.assertEqual({x[0] for x in seen}, {"enig", "hasl"}, "两种工艺都应被着色")
        for fid, nzflat, nxflat, nyflat in seen:
            fi = finish_render.METAL_IDS.index(fid)
            full_nz = np.full((H, W), np.nan, np.float32)
            full_nx = np.full((H, W), np.nan, np.float32)
            full_ny = np.full((H, W), np.nan, np.float32)
            full_nz[labels == fi] = nzflat
            full_nx[labels == fi] = nxflat
            full_ny[labels == fi] = nyflat
            nzmin = float(np.nanmin(full_nz[interior]))
            nxmax = float(np.nanmax(full_nx[interior]))
            nymax = float(np.nanmax(full_ny[interior]))
            self.assertGreater(nzmin, 0.999, "工艺 %s 的法线在内部材质边界被阶跃污染：nz_min=%.4f" % (fid, nzmin))
            self.assertLess(nxmax, 0.01, "工艺 %s 出现非零 x 法线 %.4f" % (fid, nxmax))
            self.assertLess(nymax, 0.01, "工艺 %s 出现非零 y 法线 %.4f" % (fid, nymax))
        self.assertEqual(out.shape, (H, W, 3))
        self.assertTrue(np.isfinite(out).all())
        # 对照：把两种常数高度直接拼成一张高度图再求导（旧做法）会在边界产生明显坡度
        concat = np.zeros((H, W), np.float32)
        concat[:, 120:] = 0.25
        gx = np.gradient(finish_render._gauss(concat, 0.6), axis=1)
        self.assertGreater(float(np.abs(gx).max()), 1e-5, "对照应显示拼接求导的阶跃坡度")

    # ── Round 2 采纳项：发布回滚 / 输入保护 / 零金属 / 微小可见 / Voronoi ──
    def _solid_args(self, out, design=FIXTURE, extra=()):
        return argparse.Namespace(design=str(design), out_dir=str(out), finish="enig", finish_scheme="solid",
                                  finish_policy="hypothetical", zones_file=None, mask_color=None, seed=None,
                                  ppmm=14.0, render_ppmm=14.0, quiet=True, **dict(extra))

    def test_22_publish_rollback_on_replace_failure(self):
        """已有有效旧结果：替换第 2 个文件失败（或回执失败）→ 回滚到旧字节，不残留临时文件，退 2。"""
        out = self.tmp / "rollback"
        out.mkdir()
        self.assertEqual(self._mixed(out).returncode, 0)
        old_bytes = {n: (out / n).read_bytes() for n in
                     ("finish.json", "preview_front.png", "preview_back.png", "preview_real.png",
                      "preview_zones.png", "preview_zones_back.png", "zones.json")}
        ns = argparse.Namespace(design=str(FIXTURE), out_dir=str(out), finish="hasl", finish_scheme="mixed",
                                finish_policy="hypothetical", zones_file=None, mask_color=None, seed=None,
                                ppmm=14.0, render_ppmm=14.0, quiet=True)
        real_replace = os.replace
        for fail_at in (2, 7):  # 7 = 最后提交的回执（items 顺序：front,back,real,zones,zones_back,zones.json,finish.json）
            calls = {"n": 0}
            def flaky(src, dst, _fail=fail_at, _calls=calls):
                if os.path.dirname(os.path.abspath(dst)) == str(out):
                    _calls["n"] += 1
                    if _calls["n"] == _fail:
                        raise PermissionError("injected replace failure")
                return real_replace(src, dst)
            with mock.patch.object(finish_render.os, "replace", side_effect=flaky):
                rc = finish_render.run_render(ns)
            self.assertEqual(rc, 2, "替换失败应退 2（fail_at=%d）" % fail_at)
            for n, b in old_bytes.items():
                self.assertEqual((out / n).read_bytes(), b, "替换失败（fail_at=%d）后 %s 应回滚到旧字节" % (fail_at, n))
            leftovers = [x.name for x in out.iterdir() if x.name.startswith(".finish_") or x.name.startswith(".upstream_")]
            self.assertEqual(leftovers, [], "不应残留临时文件")
            self.assertGreaterEqual(calls["n"], fail_at)

    def test_23_input_output_collision_rejected_before_any_write(self):
        """输入与写入/清理目标重名：退 2，且输入字节不被改动。"""
        out = self.tmp / "collide"
        out.mkdir()
        # 1) --zones-file OUT/zones.json
        zf = out / "zones.json"
        zdata = json.dumps({"zones": [{"finish": "tin", "polygons": [rect(0, 0, 40, 30)]}]}).encode()
        zf.write_bytes(zdata)
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig", "--zones-file", zf,
                        "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
        self.assertEqual(r.returncode, 2)
        self.assertIn("重名", r.stderr)
        self.assertEqual(zf.read_bytes(), zdata, "zones 输入文件不应被覆盖")
        self.assertFalse((out / "finish.json").exists())
        zf.unlink()
        # 2) --design OUT/finish.json
        d1 = out / "finish.json"
        shutil.copyfile(FIXTURE, d1)
        b1 = d1.read_bytes()
        r = run_render(["--design", d1, "--out-dir", out, "--finish", "enig", "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
        self.assertEqual(r.returncode, 2)
        self.assertEqual(d1.read_bytes(), b1)
        d1.unlink()
        # 3) --design OUT/zones.json（solid 会被尾部清理删掉的那类目标）
        d2 = out / "zones.json"
        shutil.copyfile(FIXTURE, d2)
        b2 = d2.read_bytes()
        r = run_render(["--design", d2, "--out-dir", out, "--finish", "enig", "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
        self.assertEqual(r.returncode, 2)
        self.assertEqual(d2.read_bytes(), b2)
        self.assertFalse((out / "finish.json").exists())
        d2.unlink()
        # 对照：design 位于 out-dir 但文件名不同（OUT/design.json）是安全且应允许的
        d3 = out / "design.json"
        shutil.copyfile(FIXTURE, d3)
        r = run_render(["--design", d3, "--out-dir", out, "--finish", "enig", "--ppmm", "7", "--render-ppmm", "7", "--quiet"])
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue((out / "finish.json").is_file())

    def test_24_zero_metal_and_fully_hidden_solid_sets(self):
        """solid：空金属 → 集合为空、appearance none；全被丝印遮住 → 分配 [enig] 但可见集合为空。"""
        # 空金
        d0 = mini_design(rect(1, 1, 19, 9)); d0["gold"] = []
        f0 = self.tmp / "zero-metal.json"; f0.write_text(json.dumps(d0), encoding="utf-8")
        o0 = self.tmp / "zero-metal"
        self.assertEqual(finish_render.run_render(self._solid_args(o0, f0)), 0)
        r0 = json.loads((o0 / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(r0["finishesUsed"], [])
        self.assertEqual(r0["visibleFinishesUsed"], [])
        self.assertIsNone(r0["effectiveFinish"])
        self.assertEqual(r0["appearance"], "none")
        self.assertIsNone(r0["watermark"])
        self.assertFalse(r0["annotation"]["required"])
        self.assertEqual(r0["baseFinish"], "enig")
        # 金全部被白油盖住
        d1 = mini_design(rect(1, 1, 19, 9), silk_rect=rect(1, 1, 19, 9))
        f1 = self.tmp / "hidden-metal.json"; f1.write_text(json.dumps(d1), encoding="utf-8")
        o1 = self.tmp / "hidden-metal"
        self.assertEqual(finish_render.run_render(self._solid_args(o1, f1)), 0)
        r1 = json.loads((o1 / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(r1["finishesUsed"], ["enig"], "金属几何仍分配到 enig")
        self.assertEqual(r1["visibleFinishesUsed"], [], "但画面没有可见金属")
        self.assertEqual(r1["effectiveFinish"], "enig")
        self.assertEqual(r1["appearance"], "none")
        self.assertIsNone(r1["watermark"])

    def test_25_tiny_visible_area_still_counts(self):
        """可见集合由整数像素数决定，不受面积舍入影响：S=56 时 1 像素 ≈0.000319mm² → 显示 0.000 仍应计入。"""
        H = W = 8
        labels = np.full((H, W), -1, dtype=np.int8)
        labels[2:6, 2:6] = finish_render.METAL_IDS.index("enig")
        labels[2, 2] = finish_render.METAL_IDS.index("osp")
        vis = np.zeros((H, W), bool)
        vis[2, 2] = True
        rep = finish_render._effective_report(labels, None, 56.0, None, None, vis)
        osp = next(z for z in rep["zones"] if z["finish"] == "osp")
        self.assertEqual(osp["visibleAreaMm2"], 0.0, "0.000319 舍入为 0.000")
        self.assertIn("osp", rep["visibleFinishesUsed"], "但该像素可见 → OSP 必须计入可见集合")
        self.assertEqual(rep["visibleFinishesUsed"], ["osp"])
        self.assertEqual(rep["finishesUsed"], ["enig", "osp"])

    def test_26_voronoi_ring_semantics(self):
        """邻接环用「最近金属块」归属（非等距）：左线 cols 10..11，右线 cols 14..15，中间丝印 col 13。
        丝印到右线 1px、到左线 2px → 只计给更近的右线：右线=silk→ENIG；左线无邻接→base=OSP。"""
        H = W = 100
        g = np.zeros((H, W), np.float32)
        s = np.zeros((H, W), np.float32)
        g[10:30, 10:12] = 1.0      # 左线：2px 宽
        g[10:30, 14:16] = 1.0      # 右线：2px 宽，离丝印更近
        s[10:30, 13:14] = 1.0      # 丝印：1px，到左线 2px，到右线 1px
        labels, rep = finish_zones.assign(g, s, np.zeros_like(g), np.zeros_like(g), 10.0, base="osp")
        stats = {c["index"]: c for c in rep["componentStats"]}
        # ndi.label 行优先：index 1 = 先遇到的左线（top-left），index 2 = 右线
        self.assertEqual(stats[1]["role"], "base", "左线离丝印更远（2px）→ 没有丝印计入 → base")
        self.assertEqual(stats[1]["finish"], "osp")
        self.assertEqual(stats[2]["role"], "silk", "右线离丝印更近（1px）→ silk")
        self.assertEqual(stats[2]["finish"], "enig")
        self.assertEqual(labels[20, 10], finish_zones.FINISH_IDS.index("osp"), "左线最终工艺 = base=osp")
        self.assertEqual(labels[20, 11], finish_zones.FINISH_IDS.index("osp"))
        self.assertEqual(labels[20, 14], finish_zones.FINISH_IDS.index("enig"), "右线最终工艺 = silk→enig")
        self.assertEqual(labels[20, 15], finish_zones.FINISH_IDS.index("enig"))
        used = {z["finish"] for z in rep["zones"]}
        self.assertEqual(used, {"enig", "osp"})
        for c in stats.values():
            for k in ("thickMm", "fill", "wideShare"):
                self.assertIn(k, c)

    # ── Round 3 采纳项：发布状态机 / 单候选等价 / 清理失败警告 ──
    def test_27_publish_state_machine_matrix(self):
        """直接给 _publish_group 做故障矩阵：状态、失败目标名、字节/存在性、临时文件清理。"""
        from finish_render import _publish_group, _PublishError
        real_replace = os.replace

        def run_ok():
            pass
        # (a) 空目录，替换第 2 个目标失败 → rolled_back；先前新建的目标被删除；报错目标是 b.png 不是 a.png
        oa = self.tmp / "pubA"; oa.mkdir()
        def flakyB(src, dst):
            if os.path.basename(dst) == "b.png":
                raise PermissionError("injected b")
            return real_replace(src, dst)
        with mock.patch.object(finish_render.os, "replace", side_effect=flakyB):
            with self.assertRaises(_PublishError) as cm:
                _publish_group(str(oa), [("a.png", b"A"), ("b.png", b"B")], {"ok": True}, "finish.json")
        self.assertEqual(cm.exception.state, "rolled_back")
        self.assertTrue(cm.exception.rolled_back)
        self.assertIn("b.png", str(cm.exception))
        self.assertNotIn("a.png 失败", str(cm.exception))
        self.assertEqual(sorted(x.name for x in oa.iterdir()), [], "空目录回滚后不应留下任何文件")

        # (b) 旧结果存在，回执（最后一项）替换失败 → rolled_back；全部旧字节恢复；报错目标 finish.json
        ob = self.tmp / "pubB"; ob.mkdir()
        (ob / "a.png").write_bytes(b"oldA"); (ob / "b.png").write_bytes(b"oldB"); (ob / "finish.json").write_bytes(b"oldF")
        def flakyC(src, dst):
            if os.path.basename(dst) == "finish.json" and os.path.basename(src).startswith(".finish_tmp_"):
                raise PermissionError("injected receipt")
            return real_replace(src, dst)
        with mock.patch.object(finish_render.os, "replace", side_effect=flakyC):
            with self.assertRaises(_PublishError) as cm:
                _publish_group(str(ob), [("a.png", b"newA"), ("b.png", b"newB")], {"ok": True}, "finish.json")
        self.assertEqual(cm.exception.state, "rolled_back")
        self.assertIn("finish.json", str(cm.exception))
        self.assertEqual((ob / "a.png").read_bytes(), b"oldA")
        self.assertEqual((ob / "b.png").read_bytes(), b"oldB")
        self.assertEqual((ob / "finish.json").read_bytes(), b"oldF")
        self.assertEqual(sorted(x.name for x in ob.iterdir()), ["a.png", "b.png", "finish.json"])

        # (c) 快照读取失败（目标 b.png 是目录）→ snapshot_failed；未做任何替换、未创建临时文件
        oc = self.tmp / "pubC"; oc.mkdir()
        (oc / "b.png").mkdir()
        with mock.patch.object(finish_render.os, "replace", side_effect=real_replace) as sp:
            with self.assertRaises(_PublishError) as cm:
                _publish_group(str(oc), [("a.png", b"A"), ("b.png", b"B")], {"ok": True}, "finish.json")
        self.assertEqual(cm.exception.state, "snapshot_failed")
        self.assertEqual(sp.call_count, 0, "快照失败时不应发生任何 os.replace")
        self.assertEqual([x.name for x in oc.iterdir()], ["b.png"], "只保留原有目录，不新建 a.png/finish.json/临时文件")

        # (d) 替换 b.png 失败、回滚 a.png 也失败 → rollback_failed；报错目标 b.png 且列出回滚失败项 a.png；目录可能混杂
        od = self.tmp / "pubD"; od.mkdir()
        (od / "a.png").write_bytes(b"oldA"); (od / "b.png").write_bytes(b"oldB"); (od / "finish.json").write_bytes(b"oldF")
        counts = {"a": 0}
        def flakyD(src, dst):
            base = os.path.basename(dst)
            if base == "b.png":
                raise PermissionError("injected b")
            if base == "a.png":
                counts["a"] += 1
                if counts["a"] >= 2:  # 第 1 次是正常发布，第 2 次是回滚
                    raise PermissionError("injected rollback a")
            return real_replace(src, dst)
        with mock.patch.object(finish_render.os, "replace", side_effect=flakyD):
            with self.assertRaises(_PublishError) as cm:
                _publish_group(str(od), [("a.png", b"newA"), ("b.png", b"newB")], {"ok": True}, "finish.json")
        self.assertEqual(cm.exception.state, "rollback_failed")
        self.assertFalse(cm.exception.rolled_back)
        msg = str(cm.exception)
        self.assertIn("替换 b.png 失败", msg)
        self.assertIn("回滚失败", msg)
        self.assertIn("a.png", msg)
        self.assertIn("可能新旧混杂", msg)
        self.assertEqual((od / "a.png").read_bytes(), b"newA", "回滚失败的 a.png 停在新内容（所以必须报可能混杂）")
        self.assertEqual((od / "b.png").read_bytes(), b"oldB")
        self.assertEqual((od / "finish.json").read_bytes(), b"oldF")
        self.assertEqual(sorted(x.name for x in od.iterdir()), ["a.png", "b.png", "finish.json"], "临时文件已清理")

        # (e) 写临时文件失败（回执对象不可 JSON 序列化）→ tmp_failed；未做任何替换；旧字节不变、无临时文件
        oe = self.tmp / "pubE"; oe.mkdir()
        (oe / "a.png").write_bytes(b"oldA"); (oe / "b.png").write_bytes(b"oldB"); (oe / "finish.json").write_bytes(b"oldF")
        with mock.patch.object(finish_render.os, "replace", side_effect=real_replace) as sp:
            with self.assertRaises(_PublishError) as cm:
                _publish_group(str(oe), [("a.png", b"newA"), ("b.png", b"newB")], {"bad": object()}, "finish.json")
        self.assertEqual(cm.exception.state, "tmp_failed")
        self.assertEqual(sp.call_count, 0)
        self.assertEqual((oe / "a.png").read_bytes(), b"oldA")
        self.assertEqual((oe / "finish.json").read_bytes(), b"oldF")
        self.assertEqual(sorted(x.name for x in oe.iterdir()), ["a.png", "b.png", "finish.json"])

    def test_28_single_candidate_matches_solid(self):
        """F==1（solid + zones 全覆成同一种工艺）与无 zones 的 solid 用同一 rng 种子：输出在 atol=1e-6 内数值等价。
        注意：这只证明数值等价，不证明「_fields 只算了一次」（重复计算同样会过）；复用优化本身是代码审查项。"""
        d = mini_design(rect(1, 1, 19, 9))
        S = 10.0
        W, H = 240, 140
        def tp(x, y):
            return ((x + 2.0) * S, (10.0 - y + 2.0) * S)
        r_solid = finish_render.render_side(d, "front", W, H, S, tp, "tin", "#2c4e8a",
                                            np.random.default_rng(7), scheme="solid", report={})
        zones = [{"finish": "tin", "name": "all", "coordinateSystem": "design",
                  "polygons": [rect(-1, -1, 21, 11)]}]
        r_one = finish_render.render_side(d, "front", W, H, S, tp, "tin", "#2c4e8a",
                                          np.random.default_rng(7), scheme="solid", zones=zones, report={})
        np.testing.assert_allclose(r_one, r_solid, rtol=0, atol=1e-6,
                                   err_msg="单候选混合路径应复用/等价于 solid 的高度场与着色")

    def test_29_cleanup_failure_is_warned_not_silent(self):
        """mixed → solid 时旧 zones.json 删除失败：新结果仍提交（rc 0），但 stderr 明确警告，旧文件仍在，回执不引用它。"""
        import contextlib, io as _io
        out = self.tmp / "cleanwarn"
        self.assertEqual(self._mixed(out).returncode, 0)
        ns = argparse.Namespace(design=str(FIXTURE), out_dir=str(out), finish="hasl", finish_scheme="solid",
                                finish_policy="hypothetical", zones_file=None, mask_color=None, seed=None,
                                ppmm=14.0, render_ppmm=14.0, quiet=True)
        real_unlink = os.unlink
        def flaky_unlink(p, *a, **k):
            if os.path.basename(str(p)) == "zones.json":
                raise PermissionError("injected unlink failure")
            return real_unlink(p, *a, **k)
        err = _io.StringIO()
        with mock.patch.object(finish_render.os, "unlink", side_effect=flaky_unlink):
            with contextlib.redirect_stderr(err):
                rc = finish_render.run_render(ns)
        self.assertEqual(rc, 0, "新结果已提交，清理旧派生物属于 best-effort")
        text = err.getvalue()
        self.assertIn("清理失败", text)
        self.assertIn("zones.json", text)
        self.assertIn("finish.json 是唯一有效凭据", text)
        rec = json.loads((out / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(rec["finishesUsed"], ["hasl"])
        self.assertNotIn("zonesJson", rec["outputs"])
        self.assertTrue((out / "zones.json").exists(), "注入的 unlink 失败使旧 zones.json 仍在（目录卫生问题）")
        self.assertFalse((out / "preview_zones.png").exists(), "其他旧派生物仍被清掉")


if __name__ == "__main__":
    unittest.main(verbosity=2)
