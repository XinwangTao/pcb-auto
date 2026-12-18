# -*- coding: utf-8 -*-
"""pcb-auto · 混合表面处理分区策略（finish_zones.py）

回答一个通用问题：同一块装饰 PCB 的开窗金属（``gold`` 层）里，哪些地方用哪种表面处理？
只读 ``design.json`` 的几何（board / gold / silk / copper / pale / tab），不依赖原图颜色，
换任何一张图都按同一套规则推导。

策略 ``component-adjacency-v2``（按**连通金属块**给一个工艺，不在一条线上切碎）：

1. **挂环 / 安装孔焊环 → HASL 喷锡**：挂孔周围的金属环是真实要受力/上锡的焊盘，
   厚锡圆顶在视觉上也最像「一圈焊锡」。
2. **大焊盘（内切圆直径 ≥ ``pad_min_mm``，默认 1.2mm）→ HASL 喷锡**：大片实心金属
   用喷锡，厚锡圆顶 + 橘皮团块在大面积上最出效果；0.15–0.5mm 的细线不会被误判。
3. **主轮廓：面积最大且 ≥ ``main_min_mm2`` 的连通网络 → ENIG 沉金**（可用
   ``main="hasl"`` 等改）：细线稿（boundary 模式）的最大连通域就是角色外轮廓 +
   主结构线，给最贵的沉金最出彩。
4. **其余细线按「贴着哪一层」分工**（在金属块外扩 ``ring_mm`` 的环内统计占比，取多数）：
   - 贴着白油丝印 ``silk``（脸、毛、蕾丝等白色区）→ ENIG 沉金；
   - 贴着无铜浅色阻焊 ``pale``（浅蓝高光块）→ OSP 裸铜（暖铜在浅底上做点缀）；
   - 贴着有铜深色阻焊 ``copper``（深蓝底）→ HASL 喷锡（银白在深底上对比最强）。
   这三条可由 ``rules`` 覆盖（值必须是 enig / hasl / osp / silver / tin）。
5. **兜底**：没有相邻图层可判的块 → 基准工艺 ``base``（默认 enig）。

返回的 ``labels`` 是 H×W 的 int8：-1 = 非金属；0..4 = ``FINISH_IDS`` 下标。
"""
from __future__ import annotations

import numpy as np

try:  # 需要 scipy.ndimage 做距离变换 / 连通域
    from scipy import ndimage as _ndi
except Exception:  # pragma: no cover
    _ndi = None

POLICY_ID = "component-adjacency"
POLICY_VERSION = "2.0.0"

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
ROLE_LABELS = {
    "silk": "贴着白油丝印（白底）",
    "copper": "贴着有铜深色阻焊（深底）",
    "pale": "贴着无铜浅色阻焊（浅底）",
    "pad": "大焊盘（内切圆直径 ≥ 阈值）",
    "ring": "挂环 / 安装孔焊环",
    "main": "主轮廓（面积最大的连通金线网络）",
    "base": "兜底（基准工艺）",
}
ROLE_ORDER = ["ring", "pad", "main", "silk", "pale", "copper", "base"]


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


def _disk(radius_px):
    r = int(max(1, radius_px))
    yy, xx = np.ogrid[-r:r + 1, -r:r + 1]
    return (xx * xx + yy * yy) <= r * r


def assign(gold, silk, copper, pale, S, base="enig", tab=None, tp=None, rules=None,
           pad_min_mm=1.2, ring_mm=0.30, main_min_mm2=2.0, tab_ring_extra_mm=0.35):
    """计算混合工艺标签图（按连通金属块分配）。返回 (labels, report)。"""
    if _ndi is None:
        raise RuntimeError("混合工艺分区需要 scipy（vendor venv 已带 scipy）")
    rules = normalize_rules(rules, base)
    H, W = gold.shape
    S = float(S)
    gmask = gold > 0.5
    labels = np.full((H, W), -1, dtype=np.int8)
    if not gmask.any():
        return labels, {"policy": POLICY_ID, "policyVersion": POLICY_VERSION, "rules": rules,
                        "thresholds": {"padMinMm": pad_min_mm, "ringMm": ring_mm, "mainMinMm2": main_min_mm2},
                        "components": [], "zones": [], "totalAreaMm2": 0.0}
    idx_of = {f: i for i, f in enumerate(FINISH_IDS)}

    cc, n = _ndi.label(gmask, structure=np.ones((3, 3), dtype=int))
    idxs = np.arange(1, n + 1)
    areas = _ndi.sum(gmask, cc, index=idxs) / (S * S)
    d_in = _ndi.distance_transform_edt(gmask).astype(np.float32) / S
    thick_max = _ndi.maximum(d_in, cc, index=idxs) * 2.0  # 每块的最大内切圆直径 mm
    # 每块外扩 ring_mm 的环内，各图层占比
    ring_disk = _disk(round(ring_mm * S))
    fro = {}
    for key, layer in (("silk", silk), ("copper", copper), ("pale", pale)):
        lb = (layer > 0.5) & (~gmask)
        fro[key] = lb.astype(np.float32)
    ring_sum = _ndi.convolve(gmask.astype(np.float32), ring_disk.astype(np.float32), mode="constant", cval=0.0)
    ring_mask = (ring_sum > 0.5) & (~gmask)
    # 对每个环内像素：它属于哪块金？用最近金像素的标签（距离变换带索引）
    if ring_mask.any():
        dist, inds = _ndi.distance_transform_edt(~gmask, return_indices=True)
        nearest = cc[inds[0], inds[1]]
        near_label = np.where(ring_mask, nearest, 0)
    else:
        near_label = np.zeros((H, W), dtype=np.int32)
    # 各块环内各图层像素数
    def _ring_counts(layer_bool):
        m = near_label > 0
        vals = near_label[m]
        sel = layer_bool[m]
        return np.bincount(vals[sel], minlength=n + 1)[1:]
    counts = {k: _ring_counts((layer > 0.5) & (~gmask)) for k, layer in (("silk", silk), ("copper", copper), ("pale", pale))}
    tot_ring = sum(counts.values())
    tot_ring = np.maximum(tot_ring, 1)

    # 挂环命中
    ring_hit = np.zeros(n, bool)
    if isinstance(tab, dict) and tp is not None and tab.get("cx") is not None and tab.get("cy") is not None:
        try:
            cx, cy = tp(float(tab["cx"]), float(tab["cy"]))
            rad = (float(tab.get("pad_dia") or tab.get("dia") or 4.5) / 2.0 + tab_ring_extra_mm) * S
            yy, xx = np.ogrid[0:H, 0:W]
            rm = ((xx - cx) ** 2 + (yy - cy) ** 2) <= rad * rad
            hit = np.bincount(cc[gmask & rm], minlength=n + 1)[1:].astype(np.float64)
            comp_px = _ndi.sum(gmask, cc, index=idxs).astype(np.float64)
            # 只有「整块基本都落在挂环圆内」的金属块才算挂环焊环；
            # 横跨全板的轮廓网络哪怕擦过挂环区也不算。
            ring_hit = (hit / np.maximum(comp_px, 1.0)) >= 0.5
        except Exception:
            pass

    main_idx = -1
    if main_min_mm2 > 0 and areas.max() >= main_min_mm2:
        main_idx = int(np.argmax(areas)) + 1

    comp_rows = []
    role_of = {}
    for i in idxs:
        k = i - 1
        if ring_hit[k]:
            role = "ring"
        elif thick_max[k] >= pad_min_mm:
            role = "pad"
        elif i == main_idx:
            role = "main"
        else:
            fr = {key: counts[key][k] / tot_ring[k] for key in ("silk", "copper", "pale")}
            if tot_ring[k] <= 0:
                role = "base"
            else:
                role = max(fr, key=fr.get)
        role_of[i] = role
        fid = rules[role]
        labels[cc == i] = idx_of[fid]
        comp_rows.append((i, float(areas[k]), float(thick_max[k]), role, fid))

    # ── 报告 ───────────────────────────────────────────────────────────────
    total_px = int(gmask.sum())
    role_area = {r: 0.0 for r in ROLE_ORDER}
    for i, a, _t, role, _fid in comp_rows:
        role_area[role] += a
    zones = []
    for fi, fid in enumerate(FINISH_IDS):
        m = labels == fi
        cnt = int(m.sum())
        if cnt == 0:
            continue
        cc2, n2 = _ndi.label(m, structure=np.ones((3, 3), dtype=int))
        roles_here = []
        for role in ROLE_ORDER:
            a = sum(r[1] for r in comp_rows if r[4] == fid and r[3] == role)
            if a > 0:
                roles_here.append({"role": role, "roleZh": ROLE_LABELS[role], "areaMm2": round(a, 3)})
        zones.append({"finish": fid, "areaMm2": round(cnt / (S * S), 3),
                      "share": round(cnt / max(1, total_px), 4), "components": int(n2), "roles": roles_here})
    main = next((r for r in comp_rows if r[3] == "main"), None)
    report = {
        "policy": POLICY_ID,
        "policyVersion": POLICY_VERSION,
        "rules": rules,
        "thresholds": {"padMinMm": pad_min_mm, "ringMm": ring_mm, "mainMinMm2": main_min_mm2},
        "totalAreaMm2": round(total_px / (S * S), 3),
        "goldComponents": int(n),
        "mainComponent": ({"index": int(main[0]), "areaMm2": round(main[1], 3), "finish": main[4]} if main else None),
        "zones": zones,
    }
    return labels, report
