# -*- coding: utf-8 -*-
"""pcb-auto · 混合表面处理分区策略（finish_zones.py）

回答一个通用问题：同一块装饰 PCB 的开窗金属（``gold`` 层）里，哪些地方用哪种表面处理？
只读 ``design.json`` 的几何（board / gold / silk / copper / pale / tab），不依赖原图颜色，
换任何一张图都按同一套规则推导。角色是**视觉启发式**（贴着哪个可见图层、是否宽金属、
是否挂环区），不是 DFM 焊盘识别，也不代表电气功能。

策略 ``component-adjacency`` v2.2.0（按**连通金属块**给一个工艺，不在一条线上切碎）：

1. **挂环 → HASL 喷锡**：整块金属基本落在挂孔焊盘半径 + ``tab_ring_extra_mm`` 圆内。
   （角色是视觉启发式，不声称焊环受力/电气功能。）
2. **宽金属区域 → HASL 喷锡**：该块最大内切圆直径 ``thick`` ≥ ``pad_min_mm``（默认 1.2mm），
   且紧凑度 ``fill = 4A/(π·thick²)`` ≤ ``pad_max_fill``（默认 3.0，圆盘≈1、矩形焊盘≈1.3–2.6、
   长粗线≈4L/(πw)），且宽区域占比 ``wideShare`` ≥ ``wide_share_min``（默认 0.35；宽区域 =
   以内切圆半径达标的像素为核、向外恢复同样半径的形态学开运算近似）。
   三个条件一起把「实心焊盘」和「粗网格线 / 粗节点连细线」分开：centerline 模式的 gold 是
   大片粗实心网格，只看厚度会 98% 被判成宽金属；长粗线 fill 很大，1.4mm 圆点连长细线时
   wideShare 很小，都不命中。
3. **主轮廓 → ENIG 沉金**（可用 ``rules["main"]`` 改）：面积最大且 ≥ ``main_min_mm2`` 的连通块；
   若最大块已经是挂环/宽金属，则不再另设主轮廓（``mainComponent: null``）。
4. **其余细线按「贴着哪种可见图层」分工**（把不属任何金属、且**最近金属块就是本块**的背景像素里、
   距离 ≤ ``ring_mm`` 的那些称为本块的「环内像素」，统计其中可见图层数；这是对「每块外扩环」的
   Voronoi 近似：同一背景像素若同时在两块金属的环内，只计给更近的那块，不重复计数。**可见层优先序
   silk > copper > pale**：被白油盖住的 copper 不算深底；平票按 ``TIE_BREAK``）：
   - 白油丝印 ``silk``（脸、毛、蕾丝等白色区）→ ENIG 沉金；
   - 无铜浅色阻焊 ``pale``（浅蓝高光块）→ OSP 裸铜（暖铜在浅底上做点缀）；
   - 有铜深色阻焊 ``copper``（深蓝底）→ HASL 喷锡（银白在深底上对比最强）。
   这三条可由 ``rules`` 覆盖（值必须是 enig / hasl / osp / silver / tin）。
5. **兜底**：环内没有任何可见图层（``raw_total == 0``）→ 基准工艺 ``base``（默认 enig）。

``labels`` 是 H×W 的 int8：-1 = 非金属；0..4 = ``FINISH_IDS`` 下标。
``assign(..., return_roles=True)`` 额外返回 ``role_map``（同形 int8：-1 = 非金属；0..6 = ``ROLE_ORDER`` 下标），
供渲染器在显式分区覆盖后重新按 (工艺 × 角色) 统计面积。
"""
from __future__ import annotations

import math

import numpy as np

try:  # 需要 scipy.ndimage 做距离变换 / 连通域
    from scipy import ndimage as _ndi
except Exception:  # pragma: no cover
    _ndi = None

POLICY_ID = "component-adjacency"
POLICY_VERSION = "2.2.0"

FINISH_IDS = ["enig", "hasl", "osp", "silver", "tin"]
DEFAULT_RULES = {
    "silk": "enig",
    "copper": "hasl",
    "pale": "osp",
    "pad": "hasl",
    "ring": "hasl",
    "main": "enig",
    "base": "enig",
}
# 平票顺序显式写死（不依赖 dict 构造顺序）
TIE_BREAK = ("silk", "pale", "copper")
ROLE_LABELS = {
    "silk": "贴着白油丝印（白底）",
    "copper": "贴着有铜深色阻焊（深底）",
    "pale": "贴着无铜浅色阻焊（浅底）",
    "pad": "宽金属区域（内切圆直径、紧凑度、宽区域占比同时达标）",
    "ring": "挂环 / 安装孔焊环区",
    "main": "主轮廓（面积最大的连通金属块）",
    "base": "兜底（基准工艺）",
}
ROLE_ORDER = ["ring", "pad", "main", "silk", "pale", "copper", "base"]
_ROLE_INDEX = {r: i for i, r in enumerate(ROLE_ORDER)}
ROLE_SEMANTICS = "视觉启发式角色（贴哪个可见图层/宽金属区域/挂环区），不是 DFM 焊盘识别或电气约束"


def available():
    return _ndi is not None


def normalize_rules(rules=None, base="enig"):
    r = dict(DEFAULT_RULES)
    r["base"] = base if base in FINISH_IDS else "enig"
    if isinstance(rules, dict):
        for k, v in rules.items():
            if k in r and isinstance(v, str) and v in FINISH_IDS:
                r[k] = v
    return r


def _num(name, value, lo=None, hi=None):
    try:
        v = float(value)
    except Exception:
        raise ValueError("%s 必须是数字：%r" % (name, value))
    if not math.isfinite(v):
        raise ValueError("%s 必须是有限数字：%r" % (name, value))
    if lo is not None and v < lo:
        raise ValueError("%s 不能小于 %g：%r" % (name, lo, value))
    if hi is not None and v > hi:
        raise ValueError("%s 不能大于 %g：%r" % (name, hi, value))
    return v


def assign(gold, silk, copper, pale, S, base="enig", tab=None, tp=None, rules=None,
           pad_min_mm=1.2, ring_mm=0.30, main_min_mm2=2.0, tab_ring_extra_mm=0.35,
           pad_max_fill=3.0, wide_share_min=0.35, return_roles=False):
    """计算混合工艺标签图（按连通金属块分配）。

    返回 ``(labels, report)``；``return_roles=True`` 时返回 ``(labels, report, role_map)``。
    ``silk/copper/pale`` 传可见覆盖率即可（内部再按 silk > copper > pale 去重叠）。
    """
    if _ndi is None:
        raise RuntimeError("混合工艺分区需要 scipy（vendor venv 已带 scipy）")
    S = _num("S", S, lo=1e-3)
    pad_min_mm = _num("pad_min_mm", pad_min_mm, lo=0.0)
    pad_max_fill = _num("pad_max_fill", pad_max_fill, lo=1e-3)
    wide_share_min = _num("wide_share_min", wide_share_min, lo=0.0, hi=1.0)
    ring_mm = _num("ring_mm", ring_mm, lo=0.0)
    main_min_mm2 = _num("main_min_mm2", main_min_mm2, lo=0.0)
    tab_ring_extra_mm = _num("tab_ring_extra_mm", tab_ring_extra_mm, lo=0.0)
    rules = normalize_rules(rules, base)
    H, W = gold.shape
    gmask = gold > 0.5
    labels = np.full((H, W), -1, dtype=np.int8)
    role_map = np.full((H, W), -1, dtype=np.int8)
    thresholds = {"padMinMm": pad_min_mm, "padMaxFill": pad_max_fill, "wideShareMin": wide_share_min,
                  "ringMm": ring_mm, "mainMinMm2": main_min_mm2}
    base_report = {"policy": POLICY_ID, "policyVersion": POLICY_VERSION, "rules": rules,
                   "thresholds": thresholds, "tieBreakOrder": list(TIE_BREAK),
                   "roleSemantics": ROLE_SEMANTICS}
    if not gmask.any():
        rep = dict(base_report)
        rep.update({"goldComponents": 0, "mainComponent": None, "zones": [], "totalAreaMm2": 0.0})
        return (labels, rep, role_map) if return_roles else (labels, rep)
    idx_of = {f: i for i, f in enumerate(FINISH_IDS)}

    # ── 可见图层：与渲染一致，silk 盖住 copper，copper 盖住 pale ─────────────
    silk_b = (silk > 0.5) & (~gmask)
    copper_b = (copper > 0.5) & (~silk_b) & (~gmask)
    pale_b = (pale > 0.5) & (~silk_b) & (~copper_b) & (~gmask)

    cc, n = _ndi.label(gmask, structure=np.ones((3, 3), dtype=int))
    idxs = np.arange(1, n + 1)
    comp_px = _ndi.sum(gmask, cc, index=idxs).astype(np.float64)
    areas = comp_px / (S * S)
    d_in = _ndi.distance_transform_edt(gmask).astype(np.float32) / S
    thick_max = _ndi.maximum(d_in, cc, index=idxs) * 2.0  # 每块的最大内切圆直径 mm
    # 紧凑度：fill = 4A/(π t²)。圆盘=1；a×b 矩形（a≥b）≈4a/(πb)；长粗线 ≈4L/(πw)。
    with np.errstate(divide="ignore", invalid="ignore"):
        fill = np.where(thick_max > 1e-9, 4.0 * areas / (math.pi * thick_max * thick_max), 0.0)

    # ── 宽区域占比：核 = 内切圆半径达标的像素；开运算 = 从核向外恢复一个半径 ──
    wide_share = np.zeros(n, dtype=np.float64)
    if pad_min_mm > 0:
        half_px = pad_min_mm / 2.0 * S
        core = d_in >= pad_min_mm / 2.0
        if bool(core.any()):
            opened = gmask & (_ndi.distance_transform_edt(~core) <= half_px)
            opened_px = np.bincount(cc[opened], minlength=n + 1)[1:].astype(np.float64)
            wide_share = opened_px / np.maximum(comp_px, 1.0)

    # ── 挂环命中 ────────────────────────────────────────────────────────────
    ring_hit = np.zeros(n, bool)
    if isinstance(tab, dict) and tp is not None and tab.get("cx") is not None and tab.get("cy") is not None:
        try:
            cx, cy = tp(float(tab["cx"]), float(tab["cy"]))
            rad = (float(tab.get("pad_dia") or tab.get("dia") or 4.5) / 2.0 + tab_ring_extra_mm) * S
            yy, xx = np.ogrid[0:H, 0:W]
            rm = ((xx - cx) ** 2 + (yy - cy) ** 2) <= rad * rad
            hit = np.bincount(cc[gmask & rm], minlength=n + 1)[1:].astype(np.float64)
            # 只有「整块基本都落在挂环圆内」的金属块才算挂环区；横跨全板的轮廓擦过不算。
            ring_hit = (hit / np.maximum(comp_px, 1.0)) >= 0.5
        except Exception:
            pass

    # ── 邻接环：EDT 一次得到「离最近金像素的距离」与「最近的是哪块金」──────────
    counts = {k: np.zeros(n, dtype=np.float64) for k in ("silk", "copper", "pale")}
    if ring_mm > 0:
        dist, inds = _ndi.distance_transform_edt(~gmask, return_indices=True)
        ring_mask = (~gmask) & (dist <= ring_mm * S)
        if bool(ring_mask.any()):
            nearest = cc[inds[0][ring_mask], inds[1][ring_mask]].astype(np.int64)
            for key, layer_b in (("silk", silk_b), ("copper", copper_b), ("pale", pale_b)):
                sel = layer_b[ring_mask]
                if bool(sel.any()):
                    counts[key] = np.bincount(nearest[sel], minlength=n + 1)[1:].astype(np.float64)
    raw_total = counts["silk"] + counts["copper"] + counts["pale"]

    main_idx = -1
    if main_min_mm2 > 0 and float(areas.max()) >= main_min_mm2:
        main_idx = int(np.argmax(areas)) + 1  # 1-based

    # ── 逐块定角色 → LUT 一次性上色（避免 O(K·N) 的整图重复扫描）──────────────
    finish_lut = np.full(n + 1, -1, dtype=np.int8)
    role_lut = np.full(n + 1, -1, dtype=np.int8)
    comp_rows = []
    comp_diag = []
    for i in idxs:
        k = i - 1
        if ring_hit[k]:
            role = "ring"
        elif (pad_min_mm > 0 and thick_max[k] >= pad_min_mm and fill[k] <= pad_max_fill
              and wide_share[k] >= wide_share_min):
            role = "pad"
        elif i == main_idx:
            role = "main"
        elif raw_total[k] <= 0:
            role = "base"  # 没有任何可见邻接图层 → 基准工艺
        else:
            role = TIE_BREAK[0]
            best = counts[TIE_BREAK[0]][k]
            for key in TIE_BREAK[1:]:
                if counts[key][k] > best:
                    best = counts[key][k]
                    role = key
        fid = rules[role]
        finish_lut[i] = idx_of[fid]
        role_lut[i] = _ROLE_INDEX[role]
        comp_rows.append((i, float(areas[k]), float(thick_max[k]), role, fid))
        comp_diag.append({"index": int(i), "areaMm2": round(float(areas[k]), 3), "role": role, "finish": fid,
                          "thickMm": round(float(thick_max[k]), 3), "fill": round(float(fill[k]), 3),
                          "wideShare": round(float(wide_share[k]), 3)})
    labels = finish_lut[cc]
    role_map = role_lut[cc]

    # ── 报告 ────────────────────────────────────────────────────────────────
    total_px = int(gmask.sum())
    zones = []
    for fi, fid in enumerate(FINISH_IDS):
        m = labels == fi
        cnt = int(m.sum())
        if cnt == 0:
            continue
        _cc2, n2 = _ndi.label(m, structure=np.ones((3, 3), dtype=int))
        roles_here = []
        for role in ROLE_ORDER:
            a = sum(r[1] for r in comp_rows if r[4] == fid and r[3] == role)
            if a > 0:
                roles_here.append({"role": role, "roleZh": ROLE_LABELS[role], "areaMm2": round(a, 3)})
        zones.append({"finish": fid, "areaMm2": round(cnt / (S * S), 3),
                      "share": round(cnt / max(1, total_px), 4), "components": int(n2), "roles": roles_here})
    main = next((r for r in comp_rows if r[3] == "main"), None)
    report = dict(base_report)
    report.update({
        "totalAreaMm2": round(total_px / (S * S), 3),
        "goldComponents": int(n),
        "mainComponent": ({"index": int(main[0]), "areaMm2": round(main[1], 3), "finish": main[4]} if main else None),
        "zones": zones,
        # 逐块展示指标（thickMm/fill/wideShare 保留 3 位小数，仅作诊断；角色判定用的是未舍入的原始值）。
        # 注意：这是**自动分配阶段**的决策（受显式覆盖前的自动标签/角色决定）；被 --zones-file 改写后的最终归属见
        # _effective_report 按最终标签重算的 zones；覆盖时本字段只保留在报告的 automatic 里。
        "componentStats": comp_diag,
    })
    return (labels, report, role_map) if return_roles else (labels, report)
