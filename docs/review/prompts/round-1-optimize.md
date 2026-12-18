# Round 1 · 请 GPT-6.1 Sol 做「对抗性审查 + 优化设计」

你是一位同时精通 **PCB 可制造性（DFM）**、**Python 数值渲染**、**Node CLI 契约设计** 与 **测试/诚实性审计** 的资深评审。下面是我们刚完成的工作快照（commit `51b983c`，分支 `feat/finish-mixed-rendering`）。请**先对抗性审查、再给出可落地的优化方案**。你没有文件系统工具，全部上下文都在本 prompt 里；需要看某段代码就以给出的全文为准，不要臆造行号。

## 用户原始诉求（中文，口语转写）

> 然后你再查一下嘉立创官方。看有没有，就是一块板上同时做喷漆、沉金、阻焊，就是不同的配置、不同的工艺加在同一张 PCB 上。如果有，那你就去在同一张板上尝试不同的工艺，来看一下渲染的效果。然后并且把这种做成一个就是通用点，就以后换别的图片来，你也知道怎么去搭配，就是哪些地方该沉金，哪些地方就是喷漆，哪些地方就阻焊这种类似的。然后你改完之后交给 GPT 6.1So 审查，然后根据对抗性审查的结果，然后再来优化。然后你再让，不对，就是审查优化是让 GPT 6.1So 来优化，然后它优化完你再来对抗性审查，然后审查完你再优化，然后就是以此交替，就是发现问题、解决问题，不断迭代。然后迭代过程可以推送 GitHub。

（说明：「喷漆」按上下文理解为表面处理里的**喷锡 HASL**；阻焊油是整板底色，不是表面处理金属。用户想看到「同一张板不同区域不同工艺」的渲染效果，并把这套搭配做成换图也能用的通用规则。）

## 我们已完成的（请核查是否真的成立）

1. **查证**（`docs/research/jlc-finish-mixing.md`）：嘉立创标准打样整板只接一种表面处理。证据：JLCPCB 官方帮助《Gold fingers》（更新 2026-11-10）写明 only when ENIG is chosen, the fingers will be with gold; if HASL, they will be covered with tin；嘉立创官方问答（2021-09-07）官方工作人员回复「嘉立创满足不了以上您说的工艺」（用户设想局部胶带保护后金手指镀金）；并称生产是「N 款合拼作业」，外露铜要么喷锡要么沉金。**因此混合工艺只能做「示意」**，真实可下单只有整板单一 finish。
2. **渲染器** `core/render/finish_render.py` v1.2.0：读 `design.json` 几何栅格化（board/gold/silk/copper/pale/tab，可带 back），线性 RGB + GGX + 解析影棚环境 + ACES。v1.2 新增 `--finish-scheme solid|auto|mixed`（mixed 是 auto 别名）、`--zones-file` 显式分区、`--finish-policy hypothetical|jlc-standard`。混合（画面实际 >1 种金属工艺）时三张拟真预览右下角打水印、`finish.json` 写 `feasibility: not_fabricable_jlc_standard`、`policy`、`watermark`、`finishesUsed`、`materials`、`zones`，并多写 `preview_zones.png` / `preview_zones_back.png` / `zones.json`（schema `finish-zones/1`）。`jlc-standard` 配混合/分区直接退 2。`solid` 路径与 v1.0 算法相同（但 VERSION 参与种子，所以字节不同）。
3. **通用分区策略** `core/render/finish_zones.py`（`component-adjacency` v2.0.0）：只看几何，不看原图颜色；按**连通金属块**整块分配一种工艺：
   - `ring`（金属块 ≥50% 面积落在挂孔焊盘半径 + 0.35mm 圆内）→ HASL；
   - `pad`（该块最大内切圆直径 ≥ 1.2mm）→ HASL；
   - `main`（面积最大且 ≥ 2.0mm² 的连通网络，且不是 ring/pad）→ ENIG；
   - 其余细线：在金属块外扩 0.30mm 的环内统计 silk / pale / copper 占比，最多者分别 → ENIG / OSP / HASL；
   - 无邻接图层 → base（`--finish`，默认 enig）。
4. **集成** `core/charm.mjs` / `core/ops.mjs`：新增 `--finish-scheme`、`--finish-policy`、`--zones-file`（还有上一轮的 `--finish`、`--mask-color`）；render 阶段透传；`charm.json` 的 `args` / `outputs` / `finish` 带新字段。`jlc-standard` 配混合在 parse 阶段就 `BAD_ARGS` 退 2；渲染器退 2 映射 `MEASUREMENT_FAILED`。
5. **测试**：`core/render/test_finish_render.py`（11 项，旧）、`core/render/test_finish_zones.py`（8 项，新）、`test/finish-render.test.mjs`（3 项）、`scripts/check-finish-gates.js`（旧，v1.2 下已跑过 17/17 PASS）、`test/charm-gate.mjs` 21/21、`test/cli-contract.mjs` 25/25。
6. **真实挂件实测**（用户上一轮给的舞狮女孩图，已抠成透明底 `out/lion-girl-cutout.png`，55 mm、2 层、mask `#2C4E8A`、`--line-mode boundary --gold-dense 0.75 --preprocess=false`）：自动分区结果 ENIG 103.61 mm²（main 98.10 + silk 5.51）、HASL 303.00 mm²（ring 2.10 + copper 300.90）、OSP 36.96 mm²（pale 36.96），合计 443.58 mm²；渲染约 37–39 s（整板单工艺约 13 s）。`out/charm-lion-girl-mixed/` 已跑通 e2e（exit 0、fabcheck orderable=true）。

## 已知的取舍 / 可能有问题的地方（请重点攻击，但也可以推翻我们）

- **P1 通用性**：`finish_zones.py` 对任意图是否稳健？例如：gold 为空 / 只有 1 个极小连通域；整块板几乎都是金（大焊盘 + 细线混合，`pad` 阈值 1.2mm 是否合理）；中心线模式（`centerline`）生成的密集粗线会不会整块被判成 pad；`back` 有独立图案时 `ring` 检测用的是正面 `tab` 坐标，背面是否该也套用挂环；`tp`/`tab` 为 None；`S` 极大/极小；`main_min_mm2` 或 `pad_min_mm` 被改小；3 条以上细线紧贴不同图层时 `ring_mm=0.30` 是否够；`near_label` 用最近金像素归属环内像素是否会在相距 <0.3mm 的平行细线之间串味。
- **P2 性能**：`finish_render.py` 混合模式对每个用到的工艺都调用一次 `_metal_height`（内部多次全幅高斯噪声），且前/背面各算一遍；实测 55mm 从 13s → 38s。是否有既不改画面又明显省时的做法（例如只为实际出现的工艺生成其所需的噪声；但要注意 solid 路径必须保持相同噪声抽取顺序，否则破坏与 v1.0 算法的一致性/确定性）。
- **P3 策略/诚实性**：`mixed_preview` 现在按「最终画面里真的出现 >1 种金属工艺」判定；那么 `--finish-scheme solid --zones-file` 若只改出一块区域为另一种工艺，是否也正确打水印？`--finish-scheme mixed` 但自动分区只判出一种工艺（例如全板只有一个 pad）时不出水印，是否合理？`jlc-standard` 拒绝的边界（`--finish-scheme solid --zones-file` 单一工艺允许）是否足够诚实？`finish` 字段在混合时仍是基准工艺，会不会误导读回执的人？
- **P4 回执/契约**：`finish.json` 新增字段是否自洽（`finish` vs `requested` vs `finishesUsed`；`outputs.zonesJson` 没有 width/height 只有 bytes；`charm.json.outputs` 新键 `previewZones` / `zonesJson` 是否破坏旧测试/消费者）；`--finish flat` + `--finish-policy`；`--zones-file` 相对路径解析（charm 用 `absFrom(root, ...)`）；zones 文件坐标原点/单位是否文档一致；显式分区 polygons 只支持实心多边形不支持 holes；`zones.json` 里 `sides.back` 与正面完全相同时重复体积。
- **P5 渲染正确性**：`render_side` 里混合路径 `h_gold_total += m * _metal_height(fid, d_mm, S, noise)` 的 `d_mm` 用的是「该工艺自己的 mask」的距离变换；不同工艺交界处距离场会不会让 ENIG 细线在靠近 HASL 区时圆顶/拉丝纹理出现接缝？`_shade_metal` 按标签逐工艺着色，但法线 `nx,ny,nz` 是全幅高度场统一求导，交界处是否有非物理台阶高光？HASL 圆顶高度（0.24mm×scale）与 ENIG（0.032×cap）在同一幅高度场里相差近 10 倍，交界处法线是否会炸？水印是否会盖住板体/影响 `preview_real.png` 可读性？`_add_watermark` 的字体回退、跨平台、CJK 字体缺失时显示方框的问题。
- **P6 文档/测试缺口**：`docs/finish-rendering.md §11`、`docs/research/jlc-finish-mixing.md` 是否有过度声称（例如「嘉立创标准打样常规开放沉银/沉锡」没有官方依据？我们写的是「渲染器支持但下单前需确认工厂是否开放」）；`test_finish_zones.py` 是否覆盖 `ring`、`main`、`--zones-file` 与 auto 叠加、`jlc-standard` + `--zones-file`、flat+mixed；`scripts/check-finish-gates.js` 还没覆盖混合模式；v1.2.0 的 `version` 进种子导致 solid 与 v1.0 字节不同，文档已写明，但会不会让旧回执/旧测试误判？

## 你要交付的东西（严格按此结构，中文）

### A. 对抗性审查发现（按严重度排序）
每条给：`[严重度 P0/P1/P2] 文件:函数（或行为）` → **反例/触发条件** → **为什么是问题（后果）** → **建议修法（具体到代码/伪代码/参数值）**。至少 8 条；只写你真有把握的，不要把「可以更好」写成「有 bug」。如果某条其实没问题，也请明说「核查通过」。

### B. 优化方案（可落地）
按优先级给出**具体改动清单**：每项写清改哪个文件、改成什么（代码块或精确 diff 描述）、预期收益、回归风险、需要的测试。重点优化 P1 通用性、P2 性能、P3 诚实性、P5 渲染接缝这四块中你认为最值得做的 3–5 项。不要重写整个项目。

### C. 你希望 Lead 在下一轮对抗性审查里核验的 3 个断言
列出你认为改完后最容易出假阳性/假阴性的地方。

---

## 附件：代码与文档快照

### 文件 1/6：`core/render/finish_zones.py`（全文）

```python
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

```


### 文件 2/6：`core/render/finish_render.py`（全文，v1.2.0）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""pcb-auto · 拟真表面处理渲染器（finish_render.py）

把 charm 的 ``design.json`` 几何渲染成接近实物的预览图：同一种阻焊油颜色，
在沉金 ENIG / 喷锡 HASL / OSP 裸铜 / 沉银 / 沉锡 下呈现明显不同的观感。

设计要点
--------
* 不改上游 GPL 技能（vendor/anime-pcb-charm）：只读它写出的 design.json 几何
  （board / gold / copper / pale / silk / tab / 可选 back），自己栅格化。
* 线性 RGB、2x 超采样（默认 28 px/mm → 14 px/mm）：高度场 → 法线 → GGX + 菲涅尔
  + 解析影棚环境反射 → ACES 近似色调映射 → sRGB。
* 阻焊：介质漫反射 + 清漆高光；有铜区（copper）压暗加饱和、无铜区（pale）提亮降饱和。
* 金属：各工艺独立 F0 / roughness / metalness；HASL 额外做厚锡圆顶（距离变换）+ 橘皮团块。
* 确定性：噪声由 sha256(design.json 字节 + finish + 版本 + maskColor [+ --seed]) 播种；
  同输入两次运行输出 PNG 字节完全一致。
* 原子写：先写临时文件再 os.replace；失败不覆盖旧预览。

CLI
---
  python core/render/finish_render.py --list-finishes
  python core/render/finish_render.py --check-env
  python core/render/finish_render.py --design D.json --out-dir OUT \
      --finish enig|hasl|osp|silver|tin|flat [--mask-color "#RRGGBB"] \
      [--finish-scheme solid|auto] [--zones-file zones.json] \
      [--seed N] [--ppmm 14] [--render-ppmm 28] [--quiet]

混合工艺（v1.1.0）
-----------------
* ``--finish-scheme solid``（默认）：整板开窗金属用同一种工艺，行为与 v1.0 相同。
* ``--finish-scheme auto``：由 ``finish_zones.py`` 的通用策略按几何自动分区
  （大焊盘/挂环→HASL，贴白油的细线→ENIG，贴深色阻焊→HASL，贴浅色阻焊→OSP）。
* ``--zones-file z.json``：显式分区（``{"zones":[{"finish":"hasl","polygons":[[[x,y],...]]}]}``），
  先出现的优先；可与 auto 叠加（显式覆盖自动）。只作用于开窗金属（gold）层。
* ``mixed`` 是 ``auto`` 的别名（同一套 finish_zones.py 策略）。
* ``--finish-policy hypothetical|jlc-standard``（v1.2.0）：嘉立创标准打样整板只接一种表面处理，
  ``mixed``/``auto`` 只能配 ``hypothetical``（默认）→ 预览图右下角打水印、回执 feasibility 标
  ``not_fabricable_jlc_standard``；配 ``jlc-standard`` 会直接退 2（要可下单就用 solid）。

退出码：0 成功；2 参数/输入/依赖问题（stderr 给一句人话原因）。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import sys
import tempfile
import time
from pathlib import Path

VERSION = "1.2.0"
RENDERER = "finish_render.py"
DEFAULT_MASK = "#2C4E8A"
BG_SRGB = (247, 246, 242)
PAD_MM = 2.0
PPMM = 14.0
RENDER_PPMM = 28.0
REAL_DPI = 96.0
EXPOSURE = 1.0

FINISH_ORDER = ["enig", "hasl", "osp", "silver", "tin", "flat"]

# 唯一工艺注册表：f0 为线性 RGB，roughness 为 GGX 感知粗糙度，thickness 为示意增厚（mm）。
REGISTRY = {
    "enig": {
        "id": "enig", "name": "ENIG", "nameZh": "沉金", "metal": True,
        "f0": [0.95, 0.72, 0.25], "roughness": 0.18, "metalness": 1.0,
        "thickness": 0.005,
        "notes": "暖金镜面：平滑反射渐变 + 细拉丝高光；不能只是平黄",
    },
    "hasl": {
        "id": "hasl", "name": "HASL", "nameZh": "喷锡", "metal": True,
        "f0": [0.74, 0.75, 0.76], "roughness": 0.42, "metalness": 1.0,
        "thickness": 0.10,
        "notes": "银灰亮锡：厚锡圆顶 + 橘皮团块，高光圆润发散、明显不均匀",
    },
    "osp": {
        "id": "osp", "name": "OSP", "nameZh": "OSP 裸铜", "metal": True,
        "f0": [0.62, 0.27, 0.10], "roughness": 0.58, "metalness": 0.85,
        "thickness": 0.0,
        "notes": "哑光红棕裸铜：细晶粒、柔和漫反射光泽，无明显镜面高光",
    },
    "silver": {
        "id": "silver", "name": "Immersion Silver", "nameZh": "沉银", "metal": True,
        "f0": [0.87, 0.88, 0.87], "roughness": 0.28, "metalness": 1.0,
        "thickness": 0.004,
        "notes": "缎面亮银白：干净柔和的反射",
    },
    "tin": {
        "id": "tin", "name": "Immersion Tin", "nameZh": "沉锡", "metal": True,
        "f0": [0.72, 0.74, 0.76], "roughness": 0.40, "metalness": 1.0,
        "thickness": 0.004,
        "notes": "偏冷哑光浅灰：细颗粒、比沉银更暗更哑",
    },
    "flat": {
        "id": "flat", "name": "Flat (legacy)", "nameZh": "旧平涂", "metal": False,
        "f0": [0.0, 0.0, 0.0], "roughness": 1.0, "metalness": 0.0,
        "thickness": 0.0,
        "notes": "不重绘：原样保留上游三张平涂预览（逐字节不变）",
    },
}

# 光源（图像坐标：x 右、y 下、z 朝向观察者）：主光左上偏前 + 右侧补光 + 底部轮廓光
LIGHTS = [
    ((-0.50, -0.60, 0.75), (1.00, 0.96, 0.88), 2.6),
    ((0.72, 0.18, 0.55), (0.86, 0.92, 1.00), 1.1),
    ((0.10, 0.85, 0.35), (1.00, 0.95, 0.90), 0.7),
]

try:  # 延迟到运行时检查；--check-env 需要如实报告
    import numpy as np  # type: ignore
except Exception:  # pragma: no cover
    np = None  # type: ignore
try:
    from PIL import Image, ImageDraw, ImageChops  # type: ignore
except Exception:  # pragma: no cover
    Image = ImageDraw = ImageChops = None  # type: ignore
try:
    from scipy.ndimage import (
        gaussian_filter as _gf, distance_transform_edt as _edt, maximum_filter as _mf,
    )
    HAVE_SCIPY = True
except Exception:  # pragma: no cover
    _gf = _edt = _mf = None
    HAVE_SCIPY = False

try:  # 混合工艺分区策略（同目录；缺失时 --finish-scheme auto 会明确报错）
    import finish_zones as _zones_mod  # type: ignore
except Exception:  # pragma: no cover
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import finish_zones as _zones_mod  # type: ignore
    except Exception:
        _zones_mod = None  # type: ignore

METAL_IDS = ["enig", "hasl", "osp", "silver", "tin"]
SCHEME_ALIASES = {"mixed": "auto"}
WATERMARK_TEXT = "MIXED-FINISH PREVIEW · 混合工艺示意 · 非嘉立创标准工艺"
FEASIBILITY_MIXED = "not_fabricable_jlc_standard"
POLICIES = ("hypothetical", "jlc-standard")


def _font(size):
    """水印字体：优先系统中文黑体，失败退回 PIL 默认字体。"""
    for fp in (r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf",
               "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
               "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"):
        try:
            from PIL import ImageFont
            return ImageFont.truetype(fp, size)
        except Exception:
            continue
    try:
        from PIL import ImageFont
        return ImageFont.load_default()
    except Exception:
        return None


def _add_watermark(img, text):
    """在图像右下角加一条半透明水印条（只用于 mixed/auto 的示意预览）。"""
    try:
        from PIL import ImageDraw
        im = img.convert("RGBA")
        W, H = im.size
        fs = max(9, int(round(W * 0.021)))
        layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
        dr = ImageDraw.Draw(layer)
        font = _font(fs)
        box = (0, 0, int(W * 0.6), fs)
        tw, th = int(W * 0.6), fs
        for _ in range(8):
            try:
                box = dr.textbbox((0, 0), text, font=font)
                tw, th = box[2] - box[0], box[3] - box[1]
            except Exception:
                tw, th = int(len(text) * fs * 0.7), fs
            if tw <= W * 0.92 or fs <= 7:
                break
            fs -= 1
            font = _font(fs)
        pad = max(4, fs // 2)
        x1 = W - pad
        x0 = max(0, x1 - tw - 2 * pad)
        y1 = H - pad
        y0 = max(0, y1 - th - 2 * pad)
        dr.rectangle([x0, y0, x1, y1], fill=(20, 24, 34, 165))
        dr.text((x0 + pad, y0 + pad - box[1]), text, font=font, fill=(255, 255, 255, 235))
        im = Image.alpha_composite(im, layer).convert("RGB")
        return im
    except Exception:
        return img


# ─────────────────────────────────────────────────────────────────────────────
# 小工具
# ─────────────────────────────────────────────────────────────────────────────
def _die(msg, code=2):
    sys.stderr.write("[finish_render] %s\n" % msg)
    return code


def _hex_to_rgb(hexstr):
    h = str(hexstr).strip().lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def _norm_hex(value, default=None):
    """校验并规范化 6 位 hex；非法返回 None。"""
    if value is None:
        return default
    s = str(value).strip()
    if not s:
        return default
    if s.startswith("#"):
        s = s[1:]
    if len(s) != 6 or any(c not in "0123456789abcdefABCDEF" for c in s):
        return None
    return "#" + s.lower()


def _srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def _linear_to_srgb(c):
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * (c ** (1.0 / 2.4)) - 0.055).astype(np.float32)


def _aces(x):
    a, b, c, d, e = 2.51, 0.03, 2.43, 0.59, 0.14
    return np.clip((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0).astype(np.float32)


def _norm3(x, y, z):
    inv = 1.0 / math.sqrt(x * x + y * y + z * z)
    return x * inv, y * inv, z * inv


def _gauss(arr, sigma):
    """二维高斯模糊（scipy 优先；无 scipy 时用可分离 numpy 卷积回退）。"""
    if HAVE_SCIPY:
        return _gf(arr, sigma=sigma, mode="nearest").astype(np.float32)
    if isinstance(sigma, (tuple, list)):
        sy, sx = float(sigma[0]), float(sigma[1])
    else:
        sy = sx = float(sigma)
    out = arr.astype(np.float32)
    for axis, sg in ((0, sy), (1, sx)):
        if sg <= 1e-6:
            continue
        r = max(1, int(math.ceil(sg * 3.0)))
        x = np.arange(-r, r + 1, dtype=np.float32)
        k = np.exp(-0.5 * (x / sg) ** 2)
        k /= k.sum()
        pad = [(0, 0)] * out.ndim
        pad[axis] = (r, r)
        p = np.pad(out, pad, mode="edge")
        acc = np.zeros_like(out)
        for i, kv in enumerate(k):
            sl = [slice(None)] * out.ndim
            sl[axis] = slice(i, i + out.shape[axis])
            acc += kv * p[tuple(sl)]
        out = acc
    return out


def _dist_mm(mask_bool, S):
    """到最近 False 像素的欧氏距离（mm）。scipy 优先；无 scipy 时用两遍 chamfer 回退。"""
    m = mask_bool.astype(bool)
    if HAVE_SCIPY:
        return _edt(m).astype(np.float32) / float(S)
    INF = 1.0e9
    d = np.where(m, INF, 0.0).astype(np.float32)
    h, w = d.shape
    for y in range(h):
        row = d[y]
        up = d[y - 1] if y > 0 else None
        for x in range(w):
            if not m[y, x]:
                continue
            v = row[x]
            if x > 0 and row[x - 1] + 1.0 < v:
                v = row[x - 1] + 1.0
            if up is not None:
                if up[x] + 1.0 < v:
                    v = up[x] + 1.0
                if x > 0 and up[x - 1] + 1.41421356 < v:
                    v = up[x - 1] + 1.41421356
                if x + 1 < w and up[x + 1] + 1.41421356 < v:
                    v = up[x + 1] + 1.41421356
            row[x] = v
    for y in range(h - 1, -1, -1):
        row = d[y]
        dn = d[y + 1] if y + 1 < h else None
        for x in range(w - 1, -1, -1):
            if not m[y, x]:
                continue
            v = row[x]
            if x + 1 < w and row[x + 1] + 1.0 < v:
                v = row[x + 1] + 1.0
            if dn is not None:
                if dn[x] + 1.0 < v:
                    v = dn[x] + 1.0
                if x > 0 and dn[x - 1] + 1.41421356 < v:
                    v = dn[x - 1] + 1.41421356
                if x + 1 < w and dn[x + 1] + 1.41421356 < v:
                    v = dn[x + 1] + 1.41421356
            row[x] = v
    return d / float(S)


def _max_filter(arr, size):
    if HAVE_SCIPY:
        return _mf(arr, size=size, mode="nearest").astype(np.float32)
    return arr


def _rasterize(polys, W, H, tp):
    """多边形（可带 holes）→ 0..1 覆盖率；用 ImageChops.lighter 合并多个多边形。"""
    im = Image.new("L", (W, H), 0)
    for p in polys or []:
        if isinstance(p, dict):
            ext = p.get("ext")
            holes = p.get("holes") or []
        else:
            ext, holes = p, []
        if not ext:
            continue
        tmp = Image.new("L", (W, H), 0)
        d = ImageDraw.Draw(tmp)
        d.polygon([tp(float(x), float(y)) for x, y in ext], fill=255)
        for hole in holes:
            if hole:
                d.polygon([tp(float(x), float(y)) for x, y in hole], fill=0)
        im = ImageChops.lighter(im, tmp)
    return np.asarray(im, dtype=np.float32) / 255.0


def _hole_mask(tab, W, H, S, tp):
    out = np.zeros((H, W), np.float32)
    if not tab or not tab.get("hole"):
        return out
    try:
        cx, cy = tp(float(tab["cx"]), float(tab["cy"]))
        r = float(tab["hole"]) / 2.0 * S
    except Exception:
        return out
    im = Image.new("L", (W, H), 0)
    dr = ImageDraw.Draw(im)
    dr.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    return np.asarray(im, dtype=np.float32) / 255.0


def _effective_design(d, side):
    """按上游 render_preview 的口径返回该面的几何覆盖视图。"""
    if side != "back":
        return d
    if isinstance(d.get("back"), dict):
        eff = dict(d)
        eff.update(d["back"])
        eff["board"] = d.get("board", [])
        eff["tab"] = d.get("tab")
        return eff
    if d.get("gold_front_only"):
        eff = dict(d)
        eff["gold"] = []
        return eff
    return d


def _dir(az, el):
    """方位角 az（0=图像上方 -y，向右为正）+ 仰角 el → 单位方向。"""
    r = math.cos(el)
    return (r * math.sin(az), -r * math.cos(az), math.sin(el))


# 三个解析式柔光箱的中心方向与角半径（弧度）；用方向点积/夹角，避免天顶处 atan2 的 2π 跳变
_ENV_BOXES = (
    (_dir(-0.50, 1.20), 0.46, (1.00, 0.94, 0.84), 1.45),   # 左上大柔光箱（主反射）
    (_dir(0.95, 1.00), 0.26, (0.84, 0.91, 1.00), 0.90),    # 右侧补光条
    (_dir(0.00, 1.50), 0.30, (0.82, 0.87, 0.96), 0.25),    # 头顶宽条
)


def _env_map(rx, ry, rz):
    """解析式影棚环境：天顶渐变 + 三个方向柔光箱（全方向连续，无极点奇点）。"""
    rz = np.clip(rz, -1.0, 1.0)
    el = np.arcsin(rz)
    t = np.clip(el / (math.pi / 2.0), 0.0, 1.0)
    w = t * t * (3.0 - 2.0 * t)
    zen = np.array([0.17, 0.18, 0.21], np.float32)
    hor = np.array([0.035, 0.040, 0.050], np.float32)
    col = hor[None, None, :] * (1.0 - w[..., None]) + zen[None, None, :] * w[..., None]
    for (cx, cy, cz), sigma, tint, inten in _ENV_BOXES:
        dot = np.clip(rx * cx + ry * cy + rz * cz, -1.0, 1.0)
        ang = np.arccos(dot)
        s = np.exp(-(ang / sigma) ** 2)
        col = col + s[..., None] * (np.asarray(tint, np.float32) * inten)[None, None, :]
    return col.astype(np.float32)


def _shade_spec(nx, ny, nz, f0, rough, ao, env_scale=1.0):
    """镜面/清漆层：环境反射 + 三盏方向光 GGX（Schlick 菲涅尔）。"""
    f0 = np.asarray(f0, dtype=np.float32)
    if f0.ndim == 0:
        f0 = np.array([float(f0)] * 3, np.float32)
    NdotV = np.clip(nz, 1e-4, 1.0)
    rx = 2.0 * NdotV * nx
    ry = 2.0 * NdotV * ny
    rz = 2.0 * NdotV * nz - 1.0
    env = _env_map(rx, ry, rz)
    fmax = np.maximum(1.0 - rough, f0)
    fv = ((1.0 - NdotV) ** 5)[..., None]
    F = f0[None, None, :] + (fmax[None, None, :] - f0[None, None, :]) * fv
    out = env * F * (0.62 + 0.38 * (1.0 - rough)) * ao[..., None] * float(env_scale)
    alpha = max(rough * rough, 0.0025)
    a2 = alpha * alpha
    for (Lx, Ly, Lz), lc, li in LIGHTS:
        Lx, Ly, Lz = _norm3(Lx, Ly, Lz)
        NdotL = np.clip(nx * Lx + ny * Ly + nz * Lz, 0.0, 1.0)
        Hx, Hy, Hz = _norm3(Lx, Ly, Lz + 1.0)  # V=(0,0,1)
        NdotH = np.clip(nx * Hx + ny * Hy + nz * Hz, 0.0, 1.0)
        VdotH = Hz
        denom = NdotH * NdotH * (a2 - 1.0) + 1.0
        D = a2 / (math.pi * denom * denom)
        k = (rough + 1.0) ** 2 / 8.0
        G = (NdotV / (NdotV * (1.0 - k) + k)) * (NdotL / (NdotL * (1.0 - k) + k))
        Fh = f0[None, None, :] + (1.0 - f0[None, None, :]) * ((1.0 - VdotH) ** 5)
        spec = (D * G / (4.0 * NdotV + 1e-6))[..., None] * Fh * (np.asarray(lc, np.float32) * li)[None, None, :] * NdotL[..., None]
        out = out + spec
    return out.astype(np.float32)


def _shade_metal(nx, ny, nz, fin, ao):
    f0 = np.asarray(fin["f0"], dtype=np.float32)
    rough = float(fin["roughness"])
    metalness = float(fin["metalness"])
    out = _shade_spec(nx, ny, nz, f0, rough, ao)
    if metalness < 0.999:
        # 非全金属（OSP）：补一部分漫反射，避免像镜面金属
        irr = np.zeros((nx.shape[0], nx.shape[1], 3), np.float32)
        irr[...] = np.array([0.30, 0.32, 0.36], np.float32)
        for (Lx, Ly, Lz), lc, li in LIGHTS:
            Lx, Ly, Lz = _norm3(Lx, Ly, Lz)
            NdotL = np.clip(nx * Lx + ny * Ly + nz * Lz, 0.0, 1.0)
            irr += (NdotL * li * 0.30)[..., None] * np.asarray(lc, np.float32)[None, None, :]
        irr *= ao[..., None]
        out = out * metalness + f0[None, None, :] * (1.0 - metalness) * irr * 0.9
    return out.astype(np.float32)


# ─────────────────────────────────────────────────────────────────────────────
# 混合工艺：金属高度场（按工艺分支）与显式分区校验
# ─────────────────────────────────────────────────────────────────────────────
def _metal_height(finish_id, d_mm, S, noise):
    """某种工艺在「它的金属区域」内的高度贡献（mm）。噪声抽取顺序与 v1.0 保持一致。"""
    t = np.clip(d_mm / 0.55, 0.0, 1.0)
    cap = np.sqrt(np.clip(1.0 - (1.0 - t) ** 2, 0.0, 1.0)).astype(np.float32)
    if finish_id == "hasl":
        local_r = _max_filter(d_mm, max(3, int(round(0.75 * S)) | 1))
        scale = np.clip(local_r / 0.30, 0.55, 1.0)
        t2 = np.clip(d_mm / 0.50, 0.0, 1.0)
        cap2 = np.sqrt(np.clip(1.0 - (1.0 - t2) ** 2, 0.0, 1.0)).astype(np.float32)
        lump = noise(0.22 * S) * 0.060 + noise(0.07 * S) * 0.020 + noise(0.55 * S) * 0.030
        h_gold = 0.040 + 0.24 * scale * cap2 + 0.008 * cap + lump * 0.8
    elif finish_id == "enig":
        brush = noise(0.05 * S, sigma_x=1.4 * S) * 0.0028
        micro = noise(0.035 * S) * 0.0006
        wave_m = noise(0.55 * S) * 0.0040
        h_gold = 0.040 + 0.005 + 0.032 * cap + brush + micro + wave_m
    elif finish_id == "silver":
        grain = noise(0.035 * S) * 0.0007 + noise(0.50 * S) * 0.0015
        h_gold = 0.040 + 0.004 + 0.012 * cap + grain
    elif finish_id == "tin":
        grain = noise(0.030 * S) * 0.0014 + noise(0.40 * S) * 0.0012
        h_gold = 0.040 + 0.004 + 0.010 * cap + grain
    elif finish_id == "osp":
        grain = noise(0.030 * S) * 0.0016 + noise(0.35 * S) * 0.0010
        h_gold = 0.040 + 0.008 * cap + grain
    else:  # 不应到达（flat 在 main 已分流）
        h_gold = 0.040 + 0.008 * cap
    return h_gold.astype(np.float32)


def _load_zones_file(path):
    """读显式分区 JSON：{"zones":[{"finish":"hasl","name":"...","polygons":[[[x,y],...]]}]}。"""
    with open(path, "r", encoding="utf-8-sig") as f:
        raw = json.load(f)
    if not isinstance(raw, dict) or not isinstance(raw.get("zones"), list):
        raise ValueError("zones 文件必须是 {\"zones\": [...]} 对象")
    out = []
    for i, z in enumerate(raw["zones"]):
        if not isinstance(z, dict):
            raise ValueError("zones[%d] 不是对象" % i)
        fid = str(z.get("finish", "")).lower()
        if fid not in METAL_IDS:
            raise ValueError("zones[%d].finish 必须是 %s 之一：%r" % (i, "/".join(METAL_IDS), z.get("finish")))
        polys = z.get("polygons")
        if not isinstance(polys, list) or not polys:
            raise ValueError("zones[%d].polygons 必须是非空多边形数组" % i)
        for p in polys:
            ext = p.get("ext") if isinstance(p, dict) else p
            if not isinstance(ext, list) or len(ext) < 3:
                raise ValueError("zones[%d] 的多边形至少要有 3 个顶点" % i)
            for pt in ext:
                if not (isinstance(pt, (list, tuple)) and len(pt) == 2):
                    raise ValueError("zones[%d] 的顶点必须是 [x, y]" % i)
        out.append({"finish": fid, "name": str(z.get("name") or ""), "polygons": polys})
    return out


def _explicit_report(labels, S, zones):
    """显式分区的面积报告（不含邻接角色）。"""
    total = int((labels >= 0).sum())
    rows = []
    for i, fid in enumerate(METAL_IDS):
        cnt = int((labels == i).sum())
        if cnt == 0:
            continue
        rows.append({"finish": fid, "areaMm2": round(cnt / (S * S), 3),
                     "share": round(cnt / max(1, total), 4)})
    return {"policy": "explicit", "policyVersion": VERSION, "totalAreaMm2": round(total / (S * S), 3),
            "zones": rows, "explicitZones": [{"finish": z["finish"], "name": z["name"]} for z in zones]}


# ─────────────────────────────────────────────────────────────────────────────
# 单面渲染
# ─────────────────────────────────────────────────────────────────────────────
def render_side(d, side, W, H, S, tp, finish_id, mask_hex, rng, scheme="solid", zones=None, report=None,
                zone_maps=None, aux=None):
    """渲染一面，返回 (H, W, 3) float32 sRGB 0..1。

    scheme="solid" 且 zones 为空时与 v1.0 完全一致（整面单一工艺）；
    scheme="auto" 用 finish_zones.py 推导每像素工艺；zones 显式分区覆盖在最上面。
    """
    fin = REGISTRY[finish_id]
    eff = _effective_design(d, side)
    board_solid = _rasterize([{"ext": p.get("ext", p) if isinstance(p, dict) else p}
                              for p in (eff.get("board") or [])], W, H, tp)
    if float(board_solid.max()) <= 0.0:
        raise ValueError("board geometry is empty")
    pale = _rasterize(eff.get("pale", []), W, H, tp) * board_solid
    copper = _rasterize(eff.get("copper", []), W, H, tp) * board_solid
    gold = _rasterize(eff.get("gold", []), W, H, tp) * board_solid
    silk = _rasterize(eff.get("silk", []), W, H, tp) * board_solid
    hole = _hole_mask(eff.get("tab"), W, H, S, tp)

    # 图层优先级（与上游 render_preview 一致）：board → pale → copper → gold → silk → hole
    keep = 1.0 - hole
    w_silk = silk * keep
    w_gold = gold * (1.0 - silk) * keep
    w_copper = copper * (1.0 - gold) * (1.0 - silk) * keep
    w_pale = board_solid * (1.0 - copper) * (1.0 - gold) * (1.0 - silk) * keep
    mask_cov = w_pale + w_copper

    # ── 混合工艺标签图（-1 = 非金属；0..4 = METAL_IDS 下标）─────────────
    labels = None
    if scheme == "auto" or zones:
        if scheme == "auto":
            if _zones_mod is None:
                raise ValueError("--finish-scheme auto 需要 core/render/finish_zones.py 与 scipy")
            labels, rep = _zones_mod.assign(gold, silk, copper, pale, S, base=finish_id,
                                            tab=eff.get("tab"), tp=tp)
        else:
            labels = np.full((H, W), -1, dtype=np.int8)
            labels[gold > 0.5] = METAL_IDS.index(finish_id)
        if zones:
            for z in zones:  # 先出现的优先
                zm = _rasterize(z["polygons"], W, H, tp) > 0.5
                labels[zm & (gold > 0.5)] = METAL_IDS.index(z["finish"])
        if report is not None:
            if scheme == "auto":
                rep = dict(rep)
                # 显式分区叠加后按最终 labels 重算面积，保持报告与画面一致
                total = int((labels >= 0).sum())
                zrows = []
                for i, fid in enumerate(METAL_IDS):
                    cnt = int((labels == i).sum())
                    if cnt == 0:
                        continue
                    row = next((r for r in rep.get("zones", []) if r["finish"] == fid), None)
                    if row is None:
                        row = {"finish": fid, "roles": []}
                    row = dict(row)
                    row["areaMm2"] = round(cnt / (S * S), 3)
                    row["share"] = round(cnt / max(1, total), 4)
                    zrows.append(row)
                rep["zones"] = zrows
                rep["totalAreaMm2"] = round(total / (S * S), 3)
                if zones:
                    rep["explicitZones"] = [{"finish": z["finish"], "name": z["name"]} for z in zones]
                report[side] = rep
            else:
                report[side] = _explicit_report(labels, S, zones)
        if zone_maps is not None and labels is not None:
            zone_maps[side] = labels.copy()
        if aux is not None:
            aux[side] = (board_solid.copy(), hole.copy())

    # 噪声发生器：确定性、顺序固定
    def noise(sigma, sigma_x=None):
        n = rng.standard_normal((H, W), dtype=np.float32)
        if sigma_x is not None:
            n = _gauss(n, (float(sigma), float(sigma_x)))
        else:
            n = _gauss(n, float(sigma))
        s = float(n.std())
        if s > 1e-8:
            n = n / s
        return n.astype(np.float32)

    # ── 高度场（mm）──────────────────────────────────────────────────────
    copper_frac = w_copper / np.maximum(mask_cov, 1e-4)
    H_pale, H_copper = 0.020, 0.055
    h = (w_pale * H_pale + w_copper * H_copper).astype(np.float32)

    # 阻焊微结构：橘皮 + 大尺度起伏
    peel = noise(0.09 * S)
    wave = noise(0.90 * S)
    h = h + mask_cov * (peel * 0.00050 + wave * 0.0018)

    # 白油：略高于阻焊，哑光白墨，带轻微颗粒
    silk_grain = noise(0.035 * S)
    h_silk = 0.020 + 0.035 * copper_frac + 0.022
    h = h + w_silk * (h_silk + silk_grain * 0.0008)

    # 金属焊盘：按工艺分区累加各自的高度场（单一工艺时就是整块 gold 一个分区）
    if float(gold.max()) > 0.0:
        if labels is None:
            parts = [(finish_id, gold > 0.5)]
        else:
            parts = [(fid, labels == i) for i, fid in enumerate(METAL_IDS) if bool((labels == i).any())]
        h_gold_total = np.zeros((H, W), np.float32)
        for fid, m in parts:
            d_mm = _dist_mm(m, S)
            h_gold_total += m.astype(np.float32) * _metal_height(fid, d_mm, S, noise)
        h = h + w_gold * h_gold_total

    h = _gauss(h, 0.6).astype(np.float32)
    gx = np.gradient(h, axis=1).astype(np.float32) * S
    gy = np.gradient(h, axis=0).astype(np.float32) * S
    inv = (1.0 / np.sqrt(gx * gx + gy * gy + 1.0)).astype(np.float32)
    nx = (-gx * inv).astype(np.float32)
    ny = (-gy * inv).astype(np.float32)
    nz = inv

    # 轻微腔体 AO：低于周围的高度变暗
    h_s = _gauss(h, 2.2 * S / 14.0)
    cav = np.clip((h_s - h) * S * 1.6, 0.0, 1.0)
    ao = (1.0 - 0.32 * cav).astype(np.float32)

    # ── 阻焊基色 ─────────────────────────────────────────────────────────
    mask_rgb = np.array(_hex_to_rgb(mask_hex), np.float32) / 255.0
    deep_srgb = np.clip(mask_rgb * 0.52, 0.0, 1.0)
    pale_srgb = np.clip(mask_rgb * 1.55, 0.0, 1.0)
    g = pale_srgb.mean(axis=-1, keepdims=True)
    pale_srgb = np.clip(pale_srgb * 0.86 + g * 0.14 + 0.02, 0.0, 1.0)
    deep_lin = _srgb_to_linear(deep_srgb)
    pale_lin = _srgb_to_linear(pale_srgb)

    # ── 光照：漫反射辐照度 ───────────────────────────────────────────────
    NdotV = np.clip(nz, 1e-4, 1.0)
    irr = np.zeros((H, W, 3), np.float32)
    irr[...] = np.array([0.30, 0.32, 0.36], np.float32)
    for (Lx, Ly, Lz), lc, li in LIGHTS:
        Lx, Ly, Lz = _norm3(Lx, Ly, Lz)
        NdotL = np.clip(nx * Lx + ny * Ly + nz * Lz, 0.0, 1.0)
        irr += (NdotL * li * 0.30)[..., None] * np.asarray(lc, np.float32)[None, None, :]
    irr *= ao[..., None]

    spec_mask = _shade_spec(nx, ny, nz, 0.04, 0.20, ao, env_scale=0.18)
    # 影棚柔光在阻焊清漆上的斜向高光带（产品摄影观感；幅度克制，不改变阻焊基色）
    yy = np.arange(H, dtype=np.float32)[:, None] / max(H - 1, 1)
    xx = np.arange(W, dtype=np.float32)[None, :] / max(W - 1, 1)
    band = np.exp(-(((xx + 0.35 * yy) - 0.46) / 0.24) ** 2) * np.exp(-((yy - 0.36) / 0.55) ** 2)
    band = band.astype(np.float32)
    spec_mask = spec_mask * (0.85 + 0.50 * band[..., None]) + band[..., None] * 0.006 * np.array([0.90, 0.95, 1.00], np.float32)
    mask_pale = pale_lin[None, None, :] * irr + spec_mask
    mask_copper = deep_lin[None, None, :] * irr + spec_mask

    silk_base = np.array([0.90, 0.90, 0.87], np.float32)[None, None, :] * (1.0 + silk_grain[..., None] * 0.02)
    silk_col = silk_base * irr + _shade_spec(nx, ny, nz, 0.04, 0.55, ao, env_scale=0.12) * 0.6

    if labels is None:
        gold_col = _shade_metal(nx, ny, nz, fin, ao)
    else:
        gold_col = np.zeros((H, W, 3), np.float32)
        for i, fid in enumerate(METAL_IDS):
            m = labels == i
            if not bool(m.any()):
                continue
            gold_col += m[..., None].astype(np.float32) * _shade_metal(nx, ny, nz, REGISTRY[fid], ao)

    board_lin = (w_pale[..., None] * mask_pale + w_copper[..., None] * mask_copper
                 + w_gold[..., None] * gold_col + w_silk[..., None] * silk_col)

    # 板边倒角：靠近外轮廓 0.30mm 内略暗
    dist_in = _dist_mm(board_solid > 0.5, S)
    edge = np.clip(1.0 - dist_in / 0.30, 0.0, 1.0)
    board_lin = board_lin * (1.0 - 0.22 * edge)[..., None]

    board_v = np.clip(w_pale + w_copper + w_gold + w_silk, 0.0, 1.0)
    safe_v = np.maximum(board_v, 1e-4)
    board_norm = board_lin / safe_v[..., None]
    board_srgb = _linear_to_srgb(_aces(board_norm * EXPOSURE))

    # 背景 + 柔和接触投影（只紧贴板边，2mm pad 的角落保持纯背景色）
    bg = np.array(BG_SRGB, np.float32) / 255.0
    shadow = _gauss(board_solid, 0.9 * S)
    sh = np.zeros_like(shadow)
    dy = int(round(0.45 * S))
    dx = int(round(0.30 * S))
    if dy > 0 or dx > 0:
        sh[dy:, dx:] = shadow[:H - dy, :W - dx]
    else:
        sh = shadow
    alpha = np.clip((sh - 0.10) * 0.55, 0.0, 0.22)
    dist_out = _dist_mm(board_solid < 0.5, S)
    alpha = alpha * ((board_solid < 0.5) & (dist_out <= 1.6)).astype(np.float32)
    bg_pix = bg[None, None, :] * (1.0 - alpha[..., None])

    final = bg_pix * (1.0 - board_v[..., None]) + board_srgb * board_v[..., None]
    return np.clip(final, 0.0, 1.0).astype(np.float32)


# 分区示意图的配色（仅用于 preview_zones.png，不是拟真颜色）
ZONE_LEGEND = {
    "enig": [255, 196, 64],
    "hasl": [214, 220, 228],
    "osp": [205, 122, 64],
    "silver": [196, 206, 216],
    "tin": [150, 162, 176],
}


def _zone_map_image(labels, board_solid, hole, mask_hex, S):
    """把标签图涂成示意图：阻焊=压暗的油色、金属=各工艺代表色、孔=背景色。"""
    H, W = labels.shape
    mr, mg, mb = _hex_to_rgb(mask_hex)
    base = np.zeros((H, W, 3), np.float32)
    bg = np.array(BG_SRGB, np.float32) / 255.0
    base[...] = bg
    # 阻焊底色（暗一档，保证金属色跳出来）
    mr2, mg2, mb2 = mr * 0.55 / 255.0, mg * 0.55 / 255.0, mb * 0.55 / 255.0
    board_vis = board_solid * (1.0 - hole)
    base = base * (1.0 - board_vis[..., None]) + np.array([mr2, mg2, mb2], np.float32)[None, None, :] * board_vis[..., None]
    for i, fid in enumerate(METAL_IDS):
        m = (labels == i).astype(np.float32) * (1.0 - hole)
        if float(m.max()) <= 0:
            continue
        col = np.array(ZONE_LEGEND[fid], np.float32) / 255.0
        base = base * (1.0 - m[..., None]) + col[None, None, :] * m[..., None]
    return np.clip(base, 0.0, 1.0)


# ─────────────────────────────────────────────────────────────────────────────
# IO
# ─────────────────────────────────────────────────────────────────────────────
def _sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _save_png_atomic(img, path):
    d = os.path.dirname(os.path.abspath(path)) or "."
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".finish_tmp_", suffix=".png", dir=d)
    os.close(fd)
    try:
        img.save(tmp, format="PNG")
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _write_json_atomic(obj, path):
    d = os.path.dirname(os.path.abspath(path)) or "."
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".finish_tmp_", suffix=".json", dir=d)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            json.dump(obj, f, ensure_ascii=False, indent=2)
            f.write("\n")
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _out_meta(path):
    meta = {"file": os.path.basename(path), "sha256": _sha256_file(path)}
    try:
        with Image.open(path) as im:
            w, h = im.size
        meta["width"] = int(w)
        meta["height"] = int(h)
    except Exception:
        # 非图片产物（如 zones.json）：只给文件级元数据
        meta["bytes"] = os.path.getsize(path)
    return meta


def _board_bounds(d):
    xs, ys = [], []
    for p in d.get("board") or []:
        ext = p.get("ext") if isinstance(p, dict) else p
        for x, y in ext or []:
            xs.append(float(x))
            ys.append(float(y))
    if not xs or not ys:
        raise ValueError("design.json 里没有可用板框（board 为空）")
    return min(xs), max(xs), min(ys), max(ys)


def _seed_hex(design_bytes, finish_id, mask_hex, salt):
    h = hashlib.sha256()
    h.update(design_bytes)
    h.update(b"|")
    h.update(finish_id.encode("ascii"))
    h.update(b"|")
    h.update(VERSION.encode("ascii"))
    h.update(b"|")
    h.update(mask_hex.encode("ascii"))
    if salt is not None:
        h.update(b"|")
        h.update(str(salt).encode("utf-8"))
    return h.hexdigest()


# ─────────────────────────────────────────────────────────────────────────────
# 主流程
# ─────────────────────────────────────────────────────────────────────────────
def run_render(a):
    design_path = os.path.abspath(a.design)
    out_dir = os.path.abspath(a.out_dir)
    finish_id = str(a.finish or "enig").lower()
    if finish_id not in REGISTRY:
        return _die("未知 finish: %s（可选：%s）" % (a.finish, " / ".join(FINISH_ORDER)), 2)
    if not os.path.isfile(design_path):
        return _die("design.json 不存在或不是文件：%s" % design_path, 2)

    design_bytes = Path(design_path).read_bytes()
    try:
        d = json.loads(design_bytes.decode("utf-8-sig"))
    except Exception as e:
        return _die("design.json 解析失败：%s" % e, 2)

    mc_raw = a.mask_color if a.mask_color is not None else (d.get("mask_hex") or DEFAULT_MASK)
    mask_hex = _norm_hex(mc_raw, DEFAULT_MASK)
    if mask_hex is None:
        return _die("mask-color 必须是 6 位 hex（如 #2C4E8A）：%s" % mc_raw, 2)
    try:
        ppmm = float(a.ppmm)
        rppmm = float(a.render_ppmm)
    except Exception:
        return _die("ppmm / render-ppmm 必须是数字", 2)
    if not (ppmm > 0 and rppmm > 0):
        return _die("ppmm / render-ppmm 必须为正数", 2)
    if rppmm < ppmm:
        rppmm = ppmm

    scheme = str(getattr(a, "finish_scheme", None) or "solid").lower()
    scheme = SCHEME_ALIASES.get(scheme, scheme)
    if scheme not in ("solid", "auto"):
        return _die("未知 finish-scheme: %s（可选：solid / auto / mixed）" % a.finish_scheme, 2)
    policy = str(getattr(a, "finish_policy", None) or "hypothetical").lower()
    if policy not in POLICIES:
        return _die("未知 finish-policy: %s（可选：%s）" % (a.finish_policy, " / ".join(POLICIES)), 2)
    if policy == "jlc-standard" and (scheme != "solid" or getattr(a, "zones_file", None)):
        return _die("嘉立创标准打样整板只接一种表面处理（官方：金手指只在选 ENIG 时镀金，选 HASL 则为锡；"
                    "客服答复不支持局部喷锡+镀金）。--finish-policy jlc-standard 不能配 mixed/auto/zones；"
                    "要可下单请用 --finish-scheme solid --finish <enig|hasl|osp|silver|tin>", 2)
    zones = None
    zones_sha = ""
    zpath = getattr(a, "zones_file", None)
    if zpath:
        if not os.path.isfile(zpath):
            return _die("zones 文件不存在：%s" % zpath, 2)
        try:
            zones = _load_zones_file(zpath)
        except Exception as e:
            return _die("zones 文件不合法：%s" % e, 2)
        zones_sha = hashlib.sha256(json.dumps(zones, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
    if finish_id == "flat" and (scheme != "solid" or zones):
        return _die("--finish flat 只支持 --finish-scheme solid（旧平涂不重绘，不能分区）", 2)

    os.makedirs(out_dir, exist_ok=True)
    t0 = time.time()
    salt = getattr(a, "seed", None)
    if scheme != "solid" or zones:
        salt = "%s|%s|%s" % (salt or "", scheme, zones_sha)
    seed_hex = _seed_hex(design_bytes, finish_id, mask_hex, salt)
    input_sha = hashlib.sha256(design_bytes).hexdigest()

    # ── flat：旧平涂，原样保留上游三张预览 ──────────────────────────────
    if finish_id == "flat":
        names = ("preview_front.png", "preview_back.png", "preview_real.png")
        missing = [n for n in names if not (os.path.isfile(os.path.join(out_dir, n)) and os.path.getsize(os.path.join(out_dir, n)) > 0)]
        if missing:
            return _die("--finish flat 需要 out-dir 里已有上游平涂预览，缺：%s" % "、".join(missing), 2)
        receipt = {
            "finish": "flat", "requested": "flat", "renderer": RENDERER, "version": VERSION,
            "seed": seed_hex, "maskColor": mask_hex, "ppmm": ppmm, "renderPpmm": rppmm,
            "inputSha256": input_sha, "vendorDesignFinish": d.get("finish"),
            "outputs": {
                "front": _out_meta(os.path.join(out_dir, "preview_front.png")),
                "back": _out_meta(os.path.join(out_dir, "preview_back.png")),
                "real": _out_meta(os.path.join(out_dir, "preview_real.png")),
            },
            "scheme": "solid",
            "zones": {},
            "legacy": True,
            "elapsedMs": int(round((time.time() - t0) * 1000)),
        }
        _write_json_atomic(receipt, os.path.join(out_dir, "finish.json"))
        if not a.quiet:
            print("[finish_render] flat: 原样保留上游平涂预览 → %s" % out_dir)
        return 0

    if np is None or Image is None:
        return _die("缺依赖：numpy / Pillow 未安装（用 vendor/anime-pcb-charm/.venv 的 python 运行）", 2)

    # ── 几何边界与坐标映射（与上游 render_preview 同口径）───────────────
    try:
        minx, maxx, miny, maxy = _board_bounds(d)
    except Exception as e:
        return _die(str(e), 2)
    W = int(round((maxx - minx + 2 * PAD_MM) * rppmm))
    H = int(round((maxy - miny + 2 * PAD_MM) * rppmm))
    W = max(8, W)
    H = max(8, H)
    S = rppmm
    if max(W, H) > 4200:
        # 超大面积保护：降低渲染 ppmm，保持输出 ppmm 不变
        scale = 4200.0 / max(W, H)
        rppmm = rppmm * scale
        S = rppmm
        W = max(8, int(round((maxx - minx + 2 * PAD_MM) * S)))
        H = max(8, int(round((maxy - miny + 2 * PAD_MM) * S)))

    def tp(x, y):
        return ((x - minx + PAD_MM) * S, (maxy - y + PAD_MM) * S)

    rng = np.random.default_rng(int(seed_hex[:16], 16))
    report = {}
    zone_maps = {}
    aux = {}
    try:
        front = render_side(d, "front", W, H, S, tp, finish_id, mask_hex, rng,
                            scheme=scheme, zones=zones, report=report, zone_maps=zone_maps, aux=aux)
        back = render_side(d, "back", W, H, S, tp, finish_id, mask_hex, rng,
                           scheme=scheme, zones=zones, report=report, zone_maps=zone_maps, aux=aux)
    except ValueError as e:
        return _die(str(e), 2)
    except Exception as e:  # pragma: no cover
        return _die("渲染失败：%s: %s" % (type(e).__name__, e), 2)

    hi_front = Image.fromarray(np.clip(front * 255.0 + 0.5, 0, 255).astype(np.uint8), "RGB")
    hi_back = Image.fromarray(np.clip(back * 255.0 + 0.5, 0, 255).astype(np.uint8), "RGB")

    W_out = max(1, int(round((maxx - minx + 2 * PAD_MM) * ppmm)))
    H_out = max(1, int(round((maxy - miny + 2 * PAD_MM) * ppmm)))
    size = d.get("size") or [maxx - minx, maxy - miny]
    real_w = max(80, int(round(float(size[0]) / 25.4 * REAL_DPI)))
    real_h = max(1, int(round(real_w * H / float(W))))

    img_front = hi_front if (W, H) == (W_out, H_out) else hi_front.resize((W_out, H_out), Image.LANCZOS)
    img_back = hi_back if (W, H) == (W_out, H_out) else hi_back.resize((W_out, H_out), Image.LANCZOS)
    img_real = hi_front.resize((real_w, real_h), Image.LANCZOS)

    p_front = os.path.join(out_dir, "preview_front.png")
    p_back = os.path.join(out_dir, "preview_back.png")
    p_real = os.path.join(out_dir, "preview_real.png")
    _save_png_atomic(img_front, p_front)
    _save_png_atomic(img_back, p_back)
    _save_png_atomic(img_real, p_real)

    # 只要最终画面里真的出现了 >1 种金属工艺，就是「混合示意」，必须打水印并标不可制造；
    # 只用了单一工艺（哪怕走了 zones-file）仍是单工艺预览，不吓唬人。
    _used = set()
    for _side in (report or {}).values():
        for _z in _side.get("zones", []):
            _used.add(_z["finish"])
    mixed_preview = len(_used) > 1
    if mixed_preview:
        # 混合工艺在嘉立创标准打样上不可制造：三张拟真预览都打水印，避免被当成可下单效果图
        for im_obj, fname in ((img_front, p_front), (img_back, p_back), (img_real, p_real)):
            _save_png_atomic(_add_watermark(im_obj, WATERMARK_TEXT), fname)

    p_zones = None
    if zone_maps:
        try:
            for side_name, fname in (("front", "preview_zones.png"), ("back", "preview_zones_back.png")):
                if side_name not in zone_maps:
                    continue
                bs, hl = aux[side_name]
                zimg = _zone_map_image(zone_maps[side_name], bs, hl, mask_hex, S)
                zi = Image.fromarray(np.clip(zimg * 255.0 + 0.5, 0, 255).astype(np.uint8), "RGB")
                if zi.size != (W_out, H_out):
                    zi = zi.resize((W_out, H_out), Image.LANCZOS)
                _save_png_atomic(zi, os.path.join(out_dir, fname))
                if side_name == "front":
                    p_zones = os.path.join(out_dir, fname)
        except Exception as e:  # 示意图失败不该让主渲染失败，但要如实写进回执
            p_zones = None

    receipt = {
        "finish": finish_id, "requested": finish_id, "renderer": RENDERER, "version": VERSION,
        "seed": seed_hex, "maskColor": mask_hex, "ppmm": ppmm, "renderPpmm": rppmm,
        "inputSha256": input_sha, "vendorDesignFinish": d.get("finish"),
        "outputs": {
            "front": _out_meta(p_front),
            "back": _out_meta(p_back),
            "real": _out_meta(p_real),
        },
        "material": {
            "f0": list(REGISTRY[finish_id]["f0"]), "roughness": REGISTRY[finish_id]["roughness"],
            "metalness": REGISTRY[finish_id]["metalness"], "thickness": REGISTRY[finish_id]["thickness"],
        },
        "scheme": scheme,
        "policy": policy,
        "feasibility": (FEASIBILITY_MIXED if mixed_preview else "single_finish_preview"),
        "watermark": (WATERMARK_TEXT if mixed_preview else None),
        "zones": report,
        "legacy": False,
        "elapsedMs": int(round((time.time() - t0) * 1000)),
    }
    if p_zones:
        receipt["outputs"]["zones"] = _out_meta(p_zones)
        receipt["zoneLegend"] = {f: ZONE_LEGEND[f] for f in METAL_IDS}
    if report:
        used = []
        for side_rep in report.values():
            for z in side_rep.get("zones", []):
                if z["finish"] not in used:
                    used.append(z["finish"])
        receipt["finishesUsed"] = [f for f in METAL_IDS if f in used]
        receipt["materials"] = {f: {"f0": list(REGISTRY[f]["f0"]), "roughness": REGISTRY[f]["roughness"],
                                    "metalness": REGISTRY[f]["metalness"], "thickness": REGISTRY[f]["thickness"]}
                                for f in receipt["finishesUsed"]}
    else:
        receipt["finishesUsed"] = [finish_id]
    _write_json_atomic(receipt, os.path.join(out_dir, "finish.json"))
    if report:
        zones_doc = {
            "schema": "finish-zones/1",
            "policy": policy,
            "feasibility": receipt["feasibility"],
            "scheme": scheme,
            "base": finish_id,
            "finishesUsed": receipt.get("finishesUsed", []),
            "policyId": (report.get("front") or {}).get("policy"),
            "policyVersion": (report.get("front") or {}).get("policyVersion"),
            "rules": (report.get("front") or {}).get("rules"),
            "thresholds": (report.get("front") or {}).get("thresholds"),
            "watermark": receipt.get("watermark"),
            "sides": report,
        }
        _write_json_atomic(zones_doc, os.path.join(out_dir, "zones.json"))
        receipt["outputs"]["zonesJson"] = _out_meta(os.path.join(out_dir, "zones.json"))
        _write_json_atomic(receipt, os.path.join(out_dir, "finish.json"))
    if not a.quiet:
        extra = ("  scheme=%s policy=%s used=%s feasibility=%s" % (scheme, policy, ",".join(receipt.get("finishesUsed") or []), receipt["feasibility"])) if report else ""
        print("[finish_render] %s → %s  front %dx%d / back %dx%d / real %dx%d  %.2fs%s"
              % (finish_id, out_dir, W_out, H_out, W_out, H_out, real_w, real_h, time.time() - t0, extra))
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(
        prog="finish_render.py",
        description="pcb-auto 拟真表面处理渲染器：同一种阻焊色，沉金/喷锡/OSP/沉银/沉锡显示效果不同。",
    )
    ap.add_argument("--version", action="version", version="%(prog)s " + VERSION)
    ap.add_argument("--list-finishes", action="store_true", help="打印工艺注册表 JSON 并退出")
    ap.add_argument("--check-env", action="store_true", help="检查 numpy/Pillow 并打印 JSON")
    ap.add_argument("--design", default=None, help="charm design.json 路径")
    ap.add_argument("--out-dir", default=None, help="产物目录（读/写 preview_*.png 与 finish.json）")
    ap.add_argument("--finish", default="enig", help="表面处理工艺：enig|hasl|osp|silver|tin|flat")
    ap.add_argument("--finish-scheme", default="solid", help="solid（默认：整板单一工艺）| auto / mixed（按 finish_zones.py 通用策略自动分区混合，mixed 是 auto 的别名）")
    ap.add_argument("--zones-file", default=None, help="显式分区 JSON：{zones:[{finish, name?, polygons:[[[x,y],...]]}]}；先出现的优先，可与 auto 叠加")
    ap.add_argument("--finish-policy", default="hypothetical", help="hypothetical（默认：允许混合示意，图带水印、回执 feasibility=not_fabricable_jlc_standard）| jlc-standard（整板单一工艺才允许，混配退 2）")
    ap.add_argument("--mask-color", default=None, help="仅渲染用阻焊色覆盖 hex（默认取 design.json mask_hex 或 #2C4E8A）")
    ap.add_argument("--seed", default=None, help="额外确定性盐（可选）")
    ap.add_argument("--ppmm", type=float, default=PPMM, help="输出像素密度 px/mm（默认 14）")
    ap.add_argument("--render-ppmm", type=float, default=RENDER_PPMM, help="超采样渲染密度 px/mm（默认 28）")
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args(argv)

    if a.list_finishes:
        payload = {
            "version": VERSION, "renderer": RENDERER,
            "finishes": [REGISTRY[k] for k in FINISH_ORDER],
            "schemes": ["solid", "auto", "mixed"],
            "policies": list(POLICIES),
            "zonePolicy": (getattr(_zones_mod, "POLICY_ID", None) if _zones_mod is not None else None),
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0
    if a.check_env:
        ok = (np is not None and Image is not None)
        payload = {
            "ok": bool(ok),
            "numpy": getattr(np, "__version__", None) if np is not None else None,
            "pillow": getattr(Image, "__version__", None) if Image is not None else None,
            "scipy": HAVE_SCIPY,
        }
        print(json.dumps(payload, ensure_ascii=False))
        if not ok:
            sys.stderr.write("[finish_render] 缺依赖：numpy / Pillow（用 vendor/anime-pcb-charm/.venv 的 python 运行）\n")
            return 2
        return 0
    if not a.design:
        return _die("必须给 --design <design.json>（或用 --list-finishes / --check-env）", 2)
    if not a.out_dir:
        return _die("必须给 --out-dir <目录>", 2)
    return run_render(a)


if __name__ == "__main__":
    sys.exit(main())

```


### 文件 3/6：`core/render/test_finish_zones.py`（全文）

```python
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

```

### 文件 4/6：`docs/research/jlc-finish-mixing.md`（全文）

```markdown
# 嘉立创（JLCPCB）能否在同一块板上混用多种表面处理？

> 查证日期：2026-12-18（Asia/Shanghai）。来源全部为嘉立创 / JLCPCB 官方页面或官方账号回复；检索页与第三方厂商文章只作旁证。
> 结论先写：**嘉立创标准打样（含免费档）一块板只能选一种表面处理，整板统一施工；不支持「这块沉金、那块喷锡、另一块 OSP」的分区混做。** 阻焊油墨同样是整板一个颜色。所谓「局部不同」只有一种合法形态：开窗处露出整板统一选的金属，未开窗处被阻焊覆盖——这不是混工艺，而是同一工艺 + 图形开窗。

## 1. 官方证据

| # | 来源（官方） | 关键原文 | 说明 |
|---|---|---|---|
| E1 | [嘉立创 PCB、FPC 及 SMT 工艺加工能力总览](https://www.jlc.com/portal/vtechnology.html) | 表面处理列为整板工艺参数：有铅喷锡 / 无铅喷锡 / 沉金 / OSP（另有沉银、沉锡等按工厂/层数开放） | 能力表按「整板订单」给工艺范围；下单页表面处理是**单选**（选一个 finish） |
| E2 | [JLCPCB Gold Fingers（官方帮助，更新于 2026-11-10）](https://jlcpcb.com/help/article/jlcpcb-gold-fingers) | “Basically, only when ENIG is chosen, the fingers for your PCB will be with gold, if you choose HASL surface treatment, then it will be covered with tin.” | 金手指是不是金，取决于**整板**选的表面处理：选 ENIG 才镀金，选 HASL 就整板（含金手指）覆锡。不存在「金手指单独镀金、其余喷锡」的下单选项 |
| E3 | [嘉立创官方问答：金手指的板子，除了金手指镀金，其他焊盘可以选择不镀金吗？](https://m.jlc.com/portal/q1i31312.html)（2021-09-07） | 用户设想「先喷锡，金手指高温红胶带保护，喷完锡，金手指做镀金处理」；**官方工作人员回复：「嘉立创满足不了以上您说的工艺」**。另一条官方回复：「嘉立创工艺满足不了裸铜工艺，采用的是 N 款合拼作业加工，表面不上阻焊油，外露出来的铜皮，导线或焊盘要么喷锡，要么沉金。对了，目前不做镀金工艺，做沉金工艺。」 | 直接否定「局部喷锡 + 金手指镀金」；并说明生产是**多款合拼作业**：同一拼版上的板子共享同一道表面处理，所以外露铜要么整板喷锡、要么整板沉金。这是「整板单一工艺」的工艺根因 |
| E4 | [嘉立创公告：PCB 免费打样规则调整，OSP 全面替换有铅/无铅喷锡](https://www.jlc.com/portal/q33i62511.html)（2026-08-07） | 免费打样统一改为 OSP；6 层及以上主推 OSP，沉金为加价项 | 免费档的工艺是**整档整板**统一；想换工艺只能整单改选（如改沉金），不能局部改 |

> 说明：E1 / E4 是整页公告，页面导航较长，本文只引用与表面处理相关的部分；E2 的英文原文为官方帮助页正文；E3 的官方回复来自嘉立创官网问答页的「精选留言」中带「官方工作人员」标识的回复。检索页、第三方厂商博客（如 fastturnpcbs 的选择性表面处理介绍）**不属于**嘉立创官方口径，仅用于说明「行业里确有选择性混做这种工艺，但不是嘉立创标准打样的能力」。

## 2. 逐项回答「能不能混」

| 组合（同一块板上） | 嘉立创标准打样 | 依据 |
|---|---|---|
| 部分区域沉金 ENIG + 部分区域喷锡 HASL | **不能** | E2：选 HASL 时连金手指都覆锡；E3：官方明说局部保护再镀金做不了 |
| 沉金 + OSP（分区） | **不能** | E1：表面处理是整板单选；E3：外露铜要么喷锡要么沉金，整板统一 |
| 喷锡 + OSP（分区） | **不能** | 同上；E4：免费档整档切到 OSP |
| 金手指镀硬金 + 其余沉金 | **标准打样不能**（官方问答明确目前不做镀金/镀硬金工艺，做沉金；金手指在 ENIG 下也是沉金） | E3、E2 |
| 同一工艺内开窗/不开窗（阻焊覆盖 vs 金属露出） | **能** | 这是图形，不是换工艺：整板仍是同一种表面处理 |
| 同一块板不同阻焊颜色 | **不能**（整板一个阻焊色；多色丝印/多色阻焊属于定制工艺） | E1 能力表为整板参数；本仓库 charm 的 `--mask` 也是整板一个色 |
| 沉金 + 金手指斜边（enabled ENIG + gold fingers） | **能**（同一 ENIG 工艺内的附加结构） | E2：金手指镀金仅在 ENIG 时成立 |

## 3. 对 pcb-auto 渲染的含义

1. **真实可下单的 charm 只有「整板单一 finish」**：`--finish-scheme solid --finish enig|hasl|osp|silver|tin`。`finish_render.py v1.2.0` 把这条写进 `--finish-policy jlc-standard`：配 `mixed` / `auto` / `--zones-file` 直接退 2（`BAD_ARGS`），不会生成一张看起来可下单的假图。
2. **混合工艺只作为「假如能混」的示意**：`--finish-scheme mixed`（`auto` 的别名）按 `core/render/finish_zones.py` 的通用策略给开窗金属分区上不同工艺。它默认走 `--finish-policy hypothetical`：三张拟真预览右下角打水印 `MIXED-FINISH PREVIEW · 混合工艺示意 · 非嘉立创标准工艺`，`finish.json` 写 `feasibility: "not_fabricable_jlc_standard"`，并多写 `zones.json` / `preview_zones.png` 说明每个区域用了什么。
3. **想要「局部金属色不同」的合法近似**：只有同一种 finish + 图形开窗。例如整板 ENIG，只在想要金线的地方开窗；其余区域要么被阻焊盖住（不露出金属），要么也是同一层金。想要「金线 + 银白线」的真实成品，只能做两块板或用丝印白油近似（丝印是白色油墨，不是金属，但视觉上可接近银白）。
4. **改工艺是整单的事**：同一个 `design.json` 不改任何几何，只换 `--finish` 就得到整板另一种表面处理的预览；五选一（enig / hasl / osp / silver / tin），其中嘉立创标准打样常规开放的是喷锡 / 沉金 / OSP（E1、E4），沉银 / 沉锡渲染器支持但下单前需确认工厂是否开放（本仓库 `fabcheck` 只判 DFM，不代表该工艺可下单）。

## 4. 复现 / 复核入口

- `python core/render/finish_render.py --list-finishes` → 看到 `schemes: ["solid","auto","mixed"]` 与 `policies: ["hypothetical","jlc-standard"]`。
- `python core/render/finish_render.py --design D.json --out-dir OUT --finish enig --finish-scheme mixed --finish-policy jlc-standard` → 期望退 2 并打印原因。
- `node cli/pcb.mjs charm img.png --out OUT --finish-scheme mixed --finish-policy jlc-standard` → 期望 `BAD_ARGS`（exit 2）。
- 官方链接若后续改版失效，以 E2 / E3 的原文与日期为准；本次查证未保存截图（页面为动态渲染，文字已逐条摘录在上表）。

```


### 文件 5/6：`docs/finish-rendering.md` 的 §11（新增章节，其余章节是 v1.0 说明）

```markdown
## 11. 混合表面处理（v1.2.0，示意）

> 先读查证结论：[docs/research/jlc-finish-mixing.md](research/jlc-finish-mixing.md)。
> **嘉立创标准打样一块板只接一种表面处理**（官方帮助：金手指仅在选 ENIG 时镀金，选 HASL 则覆锡；官方客服答复「局部喷锡保护 + 金手指镀金」嘉立创满足不了；生产是多款合拼、整板统一处理）。所以混合工艺在本仓库里**只作「假如能混」的拟真示意**，默认打水印并标 `not_fabricable_jlc_standard`；可下单的永远是 `--finish-scheme solid`。

### 11.1 用法

```bash
# 混合示意：自动分区（mixed 是 auto 的别名；--finish 此时是基准/兜底工艺）
node cli/pcb.mjs charm out/lion-girl-cutout.png --width 55 --layers 2 --mask "#2C4E8A" \
  --line-mode boundary --gold-dense 0.75 --preprocess=false \
  --finish enig --finish-scheme mixed --out out/charm-lion-girl-mixed

# 显式指定区域（坐标 mm，原点 = design.json 左下角；先出现的优先，只作用于开窗金属 gold 层）
# zones.json: {"zones":[{"finish":"hasl","name":"warm-pads","polygons":[[[x,y],...]]}]}
node cli/pcb.mjs charm art.png --finish-scheme solid --zones-file my-zones.json

# 策略：jlc-standard 拒绝任何混合（BAD_ARGS 退 2）
node cli/pcb.mjs charm art.png --finish-scheme mixed --finish-policy jlc-standard   # 期望退 2
python core/render/finish_render.py --design D.json --out-dir OUT --finish enig \
  --finish-scheme mixed --finish-policy jlc-standard                                # 渲染器退 2
```

| 参数 | 取值 | 说明 |
|---|---|---|
| `--finish-scheme` | `solid`（默认）/ `auto` / `mixed` | `mixed` 与 `auto` 等价，都是 `finish_zones.py` 的自动分区；`solid` = 整板单一工艺（v1.0 行为） |
| `--finish-policy` | `hypothetical`（默认）/ `jlc-standard` | `jlc-standard` 只接受 `solid` 且无 `--zones-file`；配混合直接 `BAD_ARGS`（exit 2），不会产出可下单的假混合图 |
| `--zones-file` | JSON 路径 | `{zones:[{finish, name?, polygons:[[[x,y],...]]}]}`；先出现的优先；可单独用（此时非区域金属用 `--finish`），也可叠加在 `auto` 上覆盖自动结果 |
| `--finish` | 六种之一 | 整板基准工艺；混合模式下是自动分区没判出来时的兜底 |

### 11.2 通用分区策略（`core/render/finish_zones.py`，`component-adjacency` v2.0.0）

输入只有 `design.json` 的几何栅格（`gold` / `silk` / `copper` / `pale` / `tab`），**不看原图颜色、不写死坐标**，换任何图都按同一套规则推导；按**连通金属块**整块分配一种工艺（不在一条线上切碎，避免椒盐）。

| 优先级 | 角色 | 判定 | 默认工艺 | 理由 |
|---|---|---|---|---|
| 1 | `ring` 挂环 / 安装孔焊环 | 金属块 ≥50% 面积落在挂孔焊盘半径 + 0.35mm 的圆内 | HASL 喷锡 | 真实受力/上锡的焊环；厚锡圆顶最像「一圈焊锡」 |
| 2 | `pad` 大焊盘 | 该块最大内切圆直径 ≥ 1.2mm（0.15–0.5mm 细线不会命中） | HASL 喷锡 | 大片实心金属上厚锡圆顶 + 橘皮团块最出效果 |
| 3 | `main` 主轮廓 | 面积最大且 ≥ 2.0mm² 的连通金线网络（boundary 模式下是角色外轮廓 + 主结构线） | ENIG 沉金 | 最贵的沉金给最出彩的主线稿 |
| 4 | 细线·贴白油 | 其余金属块外扩 0.30mm 环内，`silk` 占比最高 | ENIG 沉金 | 金线在白油（脸、毛、蕾丝）上对比最清晰 |
| 5 | 细线·贴浅色阻焊 | 环内 `pale` 占比最高 | OSP 裸铜 | 暖铜在浅蓝高光块上做点缀 |
| 6 | 细线·贴深色阻焊 | 环内 `copper` 占比最高 | HASL 喷锡 | 银白线在深蓝底上对比最强 |
| 7 | `base` 兜底 | 环内没有任何图层可判 | `--finish` | 可预期、可重放 |

- 角色 → 工艺的映射（`rules`）与阈值（`padMinMm` / `ringMm` / `mainMinMm2`）会写进 `finish.json.zones.*` 与 `zones.json`，**回执可审计**；想改分工就改 `finish_zones.py` 的 `DEFAULT_RULES` 或用 `--zones-file` 显式覆盖。
- 两面独立计算（背面有独立 `back` 几何时按其 gold/silk/copper/pale 重新分区；没有 `back` 时与正面同坐标、同分区）。
- 分区示意：`preview_zones.png` 里 **金=ENIG、银白=HASL、铜橙=OSP、浅银=沉银、蓝灰=沉锡**（`zoneLegend` 给出 RGB），阻焊压暗、孔为背景色。它是示意图不是拟真图，所以**不打水印**；三张 `preview_*.png` 是拟真图，混合模式下都带右下角水印。

### 11.3 回执与诚实性

- `finish.json`：`version` 升到 `1.2.0`；混合时 `scheme: "auto"`、`policy: "hypothetical"`、`feasibility: "not_fabricable_jlc_standard"`、`watermark: "MIXED-FINISH PREVIEW · 混合工艺示意 · 非嘉立创标准工艺"`、`finishesUsed`、`zones.front/back`、`outputs.zones/zonesJson`。`finish` 字段仍是 `--finish` 的基准值（`solid` 时就是唯一工艺）。
- `charm.json`：`args['finish-scheme']` / `args['finish-policy']` / `args['zones-file']` 进回执；`outputs.previewZones` / `outputs.zonesJson` 记录新产物；顶层 `finish` 原样并入 `finish.json`（含 `zones`、`feasibility`）。
- **不承诺混合图可下单**：`fabcheck` 仍只看 Gerber（几何没变，Gerber 不因分区而变，仍是整板单一工艺的 Gerber）。混合只是预览/分区设计示意。
- **v1.2.0 的 `version` 参与种子**，因此 `solid` 模式重新渲染的噪声种子与 v1.0/v1.1 回执不同（画面观感一致、非逐字节相同）；跨版本对比请以 `version` 为准。同版本同输入两次运行仍逐字节一致。
- 显式 `--zones-file` 只能改「开窗金属（gold）用哪种工艺」，不能把阻焊/丝印变成金属，也不能让同一块板出现第二种阻焊色——那些是上游 `design.json` 的几何/颜色决定。

### 11.4 验证

```bash
# 夹具上的混合渲染（快）：出 preview_zones.png、zones.json、水印与回执
uv run --directory vendor/anime-pcb-charm python ../../core/render/finish_render.py \
  --design test/fixtures/finish/design.json --out-dir _tmp/mixed-fixture --finish enig --finish-scheme mixed
# 期望：exit 0；finish.json 里 scheme=auto、feasibility=not_fabricable_jlc_standard、finishesUsed 非单元素
# 策略拒绝
uv run --directory vendor/anime-pcb-charm python ../../core/render/finish_render.py \
  --design test/fixtures/finish/design.json --out-dir _tmp/mixed-reject --finish enig --finish-scheme mixed --finish-policy jlc-standard
echo EXIT:$?   # 期望 2
# 真实挂件 e2e（自动分区：主轮廓 ENIG + 深底细线 HASL + 浅底细线 OSP）
node cli/pcb.mjs charm out/lion-girl-cutout.png --width 55 --layers 2 --mask "#2C4E8A" \
  --line-mode boundary --gold-dense 0.75 --preprocess=false --finish enig --finish-scheme mixed \
  --out out/charm-lion-girl-mixed
```

实测（2026-12-18，55mm 舞狮女孩 `out/lion-girl-cutout.png` 对应 design.json，2 层，mask `#2C4E8A`）：自动分区把 443.6 mm² 开窗金属分成 ENIG 103.6 mm²（主轮廓 98.1 + 贴白油细线 5.5）、HASL 303.0 mm²（深底细线 300.9 + 挂环 2.1）、OSP 37.0 mm²（贴浅色阻焊 37.0）；渲染耗时约 37–39 s（默认 `renderPpmm=28`，比整板单工艺慢约 3 倍，因为要分别算各工艺的高度场与着色）。夹具上 `mixed` 自动判出 HASL 大焊盘/挂环 + ENIG 细线。

```


### 文件 6/6：`core/charm.mjs` / `core/ops.mjs` / 文档 相对 `origin/main` 的 diff

```diff
diff --git a/.agents/skills/pcb-auto/references/CHARM.md b/.agents/skills/pcb-auto/references/CHARM.md
index ab8ab08..29a3f31 100644
--- a/.agents/skills/pcb-auto/references/CHARM.md
+++ b/.agents/skills/pcb-auto/references/CHARM.md
@@ -30,6 +30,11 @@ node cli/pcb.mjs describe charm                          # 完整契约（参数
 | `--out` | 否 | `out/charm-<slug>-<YYYYMMDD-HHmmss>` | 产物目录 |
 | `--width` | 否 | `55` | 成品主体宽度（mm） |
 | `--mask` | 否 | 由上游按图推荐 | 阻焊底色，hex，如 `#2C4E8A` |
+| `--finish` | 否 | `enig` | 表面处理工艺的拟真预览：`enig` 沉金 / `hasl` 喷锡 / `osp` 裸铜 / `silver` 沉银 / `tin` 沉锡 / `flat` 旧平涂（原样保留上游三图）。详见 [拟真工艺渲染](../../../../docs/finish-rendering.md) |
+| `--mask-color` | 否 | 跟随 `--mask` / `design.json` | 仅渲染用的阻焊色覆盖 hex（如 `"#2C4E8A"`），不改 Gerber |
+| `--finish-scheme` | 否 | `solid` | `solid` 整板单一工艺；`auto` / `mixed` 按 `core/render/finish_zones.py` 的通用策略把开窗金属自动分区（主轮廓/贴白油→ENIG，挂环/大焊盘/贴深色阻焊→HASL，贴浅色阻焊→OSP）。混合是**示意**：三张拟真预览带水印、`finish.json.feasibility=not_fabricable_jlc_standard`（嘉立创标准打样整板只接一种表面处理） |
+| `--finish-policy` | 否 | `hypothetical` | `hypothetical` 允许混合示意；`jlc-standard` 只接受 `solid`（配 mixed/auto/zones-file 退 2 BAD_ARGS） |
+| `--zones-file` | 否 | 空 | 显式分区 JSON `{zones:[{finish,name?,polygons:[[[x,y],...]]}]}`（mm，原点左下）；先出现的优先，只作用于开窗金属；可叠加在 `auto` 上 |
 | `--layers` | 否 | `2` | `2` 或 `6` |
 | `--gold-dense` | 否 | `0.65` | 沉金线稿的挖空强度：越大 = 金区越大，越小 = 线更细 |
 | `--line-mode` | 否 | `auto` | `auto` / `skeleton` / `boundary` / `centerline` |
@@ -54,7 +59,9 @@ node cli/pcb.mjs describe charm                          # 完整契约（参数
 |---|---|
 | `preprocessed.png` | preprocess 的输出（`--preprocess` 默认开时才写）：去投影 / 水印 + 紧裁后的图，design 用的就是它 |
 | `design.json` | 挂件几何（曲线 / 区域 / 配色） |
-| `preview_front.png` / `preview_back.png` / `preview_real.png` | 正面 / 背面 / 拟真预览 |
+| `preview_front.png` / `preview_back.png` / `preview_real.png` | 正面 / 背面 / 拟真预览（`render` 阶段按 `--finish` 重画；`flat` 时是上游平涂原图） |
+| `finish.json` | 拟真渲染回执：工艺、渲染器版本、种子、maskColor、三图哈希与尺寸；混合时另有 `scheme` / `policy` / `feasibility` / `watermark` / `finishesUsed` / `zones` |
+| `preview_zones.png` / `zones.json` | 仅混合模式：分区示意图（金=ENIG、银白=HASL、铜橙=OSP）与分区报告（`schema: finish-zones/1`） |
 | `report.txt` | 上游技能的量：成品尺寸、面积、曲线条数 |
 | `eda_payload.json` | 灌进 EDA 的 payload（只有 `--push` 用） |
 | `Gerber.zip` | 离线 Gerber 包（8 层 + 钻孔；文件头见下面第 2 条适配） |
diff --git a/README.md b/README.md
index 77d08d9..386a64f 100644
--- a/README.md
+++ b/README.md
@@ -131,6 +131,9 @@ node cli/pcb.mjs charm art.png --width 55 --dry-run          # 只打印计划
 | `board-manifest.json` | 板类声明：`boardClass: decorative` + 缺了哪些产物、为什么 |
 | `charm.json` | 回执：参数、每个阶段的命令与退出码、`compat`、`fabcheck` 结论、`push` 结果 |
 
+**拟真表面处理预览（`--finish`）**：同一种阻焊色在沉金 / 喷锡 / OSP 裸铜 / 沉银 / 沉锡下的实物观感不同，`charm` 默认用拟真渲染器重画三张预览（`--finish enig|hasl|osp|silver|tin`；`--finish flat` 回退上游平涂），`--mask-color "#2C4E8A"` 可只覆盖渲染用阻焊色。它不改几何与 Gerber，只多写一份 `finish.json` 并把回执带进 `charm.json` 的 `finish`；原理、工艺注册表、上游映射与复跑验证见 [docs/finish-rendering.md](docs/finish-rendering.md)。
+**混合工艺（示意）**：`--finish-scheme mixed`（或 `auto`）让同一块板的开窗金属按通用策略自动分区上不同工艺（主轮廓/贴白油细线→沉金，挂环/大焊盘/贴深色阻焊的线→喷锡，贴浅色阻焊的线→OSP），并多出 `preview_zones.png` / `zones.json`；`--zones-file` 可显式覆盖分区。**嘉立创标准打样整板只接一种表面处理**（官方帮助：金手指仅在选 ENIG 时镀金、选 HASL 则覆锡；官方客服答复不支持局部喷锡+镀金），所以混合图默认打水印、回执标 `feasibility: not_fabricable_jlc_standard`，`--finish-policy jlc-standard` 会直接拒绝混合（退 2）。查证见 [docs/research/jlc-finish-mixing.md](docs/research/jlc-finish-mixing.md)。
+
 **三处集成适配（是诚实边界，不是魔法）**：
 
 1. 上游的离线包叫 `charm-Gerber.zip`，而 `fabcheck` 只认 `Gerber.zip` —— 集成层复制改名，原件保留。
diff --git a/core/charm.mjs b/core/charm.mjs
index 46beca8..c3fc03d 100644
--- a/core/charm.mjs
+++ b/core/charm.mjs
@@ -263,6 +263,8 @@ const T = Object.freeze({
   design: 20 * 60 * 1000,
   export: 5 * 60 * 1000,
   gerber: 10 * 60 * 1000,
+  /** 拟真渲染：2x 超采样 5 种工艺；55mm 挂件实测约 13s，给 2 分钟余量。 */
+  render: 2 * 60 * 1000,
   fabcheck: 5 * 60 * 1000,
   push: 15 * 60 * 1000,
 })
@@ -593,6 +595,9 @@ function nextActionForStage(stage, charmDir) {
     case 'gerber':
       return 'design.json 可读但 Gerber 导出失败：先看 stderrTail 的原始报错，'
         + '换一组参数（--width / --gold-dense）重跑 design 后再导出'
+    case 'render':
+      return '拟真渲染器（core/render/finish_render.py）没跑成：按 stderr 查 design.json / numpy / Pillow；'
+        + '只想先拿旧平涂预览可加 --finish flat；或检查 vendor/.venv 是否完整'
     case 'sync':
       return '在技能目录里手工跑一次 uv sync 看完整回溯（网络/镜像不可达是最常见的）'
     default:
@@ -628,6 +633,17 @@ function stageEnvelope(ctx, rec, r, charmDir) {
     }
   }
 
+  // 拟真渲染器自己的退出码约定：2 = 参数/输入/依赖问题（没能测），不是「图被拒」。
+  if (rec.name === 'render' && rec.exitCode === 2) {
+    return {
+      ...invocationError('MEASUREMENT_FAILED',
+        `拟真渲染器没能运行（exit 2）${stderrTail ? `：${stderrTail}` : ''}`,
+        { stage: rec.name, cmd: rec.cmd, exitCode: rec.exitCode },
+        '按上面的原因修渲染器的输入/依赖（numpy / Pillow / design.json）；这不是图被拒'),
+      stages: ctx.stages,
+    }
+  }
+
   // 上游真的跑了并给了非 0：结论为否。
   return {
     ok: false,
@@ -660,6 +676,14 @@ function interrupted(ctx, rec, r) {
 
 const LINE_MODES = ['auto', 'skeleton', 'boundary', 'centerline']
 const TABS = ['auto', 'left', 'right', 'none']
+/** 表面处理工艺的拟真预览（与 core/render/finish_render.py 的注册表一一对应）。 */
+const FINISHES = ['enig', 'hasl', 'osp', 'silver', 'tin', 'flat']
+/** 混合表面处理的分配方式：solid = 整板单一工艺（默认，与 v1.1 前行为相同）；auto = 按几何自动分区。 */
+const FINISH_SCHEMES = ['solid', 'auto', 'mixed']
+/** 表面处理策略：hypothetical（默认，允许混合示意；图带水印）；jlc-standard（整板只允许一种工艺）。 */
+const FINISH_POLICIES = ['hypothetical', 'jlc-standard']
+/** 本仓库自己的拟真渲染器（MIT；不属于上游 GPL 技能目录，不修改 vendor）。 */
+const RENDER_SCRIPT = join(REPO, 'core', 'render', 'finish_render.py')
 
 /**
  * `--tab-xy` 的合法形态：`x,y`，两个十进制数（可负、可带小数），逗号两侧空格随意。
@@ -785,6 +809,87 @@ function parseCharmArgs(args, root) {
     mask = `#${hex.toLowerCase()}`
   }
 
+  // 表面处理工艺（拟真预览）：默认 enig 沉金；flat = 原样保留上游平涂预览。
+  let finish = 'enig'
+  if (raw.finish !== undefined && raw.finish !== null && String(raw.finish).trim()) {
+    const f = String(raw.finish).trim().toLowerCase()
+    if (!FINISHES.includes(f)) {
+      return {
+        error: invocationError('BAD_ARGS', `finish 不在合法枚举里：${raw.finish}`,
+          { arg: 'finish', value: raw.finish, allowed: FINISHES },
+          `可选：${FINISHES.join(' / ')}（默认 enig 沉金；flat = 旧平涂预览）`),
+      }
+    }
+    finish = f
+  }
+
+  // 混合表面处理方案：solid（默认）| auto（finish_zones.py 的通用分区策略）。
+  let finishScheme = 'solid'
+  if (raw['finish-scheme'] !== undefined && raw['finish-scheme'] !== null && String(raw['finish-scheme']).trim()) {
+    const sc = String(raw['finish-scheme']).trim().toLowerCase()
+    if (!FINISH_SCHEMES.includes(sc)) {
+      return {
+        error: invocationError('BAD_ARGS', `finish-scheme 不在合法枚举里：${raw['finish-scheme']}`,
+          { arg: 'finish-scheme', value: raw['finish-scheme'], allowed: FINISH_SCHEMES },
+          `可选：${FINISH_SCHEMES.join(' / ')}（默认 solid 整板单一工艺；auto = 同一块板上按几何自动混用多种工艺）`),
+      }
+    }
+    finishScheme = sc
+  }
+  if (finishScheme !== 'solid' && finish === 'flat') {
+    return {
+      error: invocationError('BAD_ARGS', '--finish flat 只能配 --finish-scheme solid（旧平涂不重绘，不能分区）',
+        { arg: 'finish-scheme', value: finishScheme, finish }),
+    }
+  }
+
+  // 显式分区文件（可选）：{zones:[{finish, name?, polygons:[[[x,y],...]]}]}，先出现的优先。
+  let zonesFile = ''
+  if (raw['zones-file'] !== undefined && raw['zones-file'] !== null && String(raw['zones-file']).trim()) {
+    zonesFile = absFrom(root, String(raw["zones-file"]).trim())
+    if (!isFile(zonesFile)) {
+      return {
+        error: invocationError('NOT_FOUND', `zones 文件不存在：${zonesFile}`, { arg: 'zones-file', value: raw['zones-file'] },
+          '给一个 {zones:[{finish, polygons}]} 的 JSON 文件；不传则只有 --finish-scheme auto 的自动分区'),
+      }
+    }
+  }
+
+  // 工艺策略：嘉立创标准打样整板只接一种表面处理；mixed/auto 只能配 hypothetical（示意、带水印）。
+  let finishPolicy = 'hypothetical'
+  if (raw['finish-policy'] !== undefined && raw['finish-policy'] !== null && String(raw['finish-policy']).trim()) {
+    const po = String(raw['finish-policy']).trim().toLowerCase()
+    if (!FINISH_POLICIES.includes(po)) {
+      return {
+        error: invocationError('BAD_ARGS', `finish-policy 不在合法枚举里：${raw['finish-policy']}`,
+          { arg: 'finish-policy', value: raw['finish-policy'], allowed: FINISH_POLICIES },
+          `可选：${FINISH_POLICIES.join(' / ')}（默认 hypothetical 示意；jlc-standard = 只接受整板单一工艺）`),
+      }
+    }
+    finishPolicy = po
+  }
+  if (finishPolicy === 'jlc-standard' && (finishScheme !== 'solid' || zonesFile)) {
+    return {
+      error: invocationError('BAD_ARGS',
+        '嘉立创标准打样整板只接一种表面处理（官方：金手指只在选 ENIG 时镀金，选 HASL 则为锡；客服答复不支持局部喷锡+镀金）。'
+        + '--finish-policy jlc-standard 不能配 mixed/auto/zones-file；要可下单请用 --finish-scheme solid --finish <enig|hasl|osp|silver|tin>',
+        { arg: 'finish-policy', value: finishPolicy, 'finish-scheme': finishScheme }),
+    }
+  }
+  // 仅渲染用的阻焊色覆盖（不改 Gerber）；缺省跟随 --mask / design.json 的 mask_hex。
+  let maskColor = ''
+  if (raw['mask-color'] !== undefined && raw['mask-color'] !== null && String(raw['mask-color']).trim()) {
+    const hex = String(raw['mask-color']).trim().replace(/^#/, '')
+    if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
+      return {
+        error: invocationError('BAD_ARGS', `mask-color 必须是 6 位 hex 颜色：${raw['mask-color']}`,
+          { arg: 'mask-color', value: raw['mask-color'] },
+          '例如 --mask-color "#2C4E8A"；它只影响拟真预览的阻焊底色，不改 Gerber'),
+      }
+    }
+    maskColor = `#${hex.toLowerCase()}`
+  }
+
   const lineMode = asEnum(raw['line-mode'], LINE_MODES)
   if (lineMode.bad) {
     return {
@@ -881,6 +986,11 @@ function parseCharmArgs(args, root) {
       layers,
       goldDense,
       mask,
+      finish,
+      finishScheme,
+      finishPolicy,
+      zonesFile,
+      maskColor,
       lineMode: lineMode.value,
       backImage,
       tab: tab.value,
@@ -1034,6 +1144,14 @@ function buildStagePlan(conf, charmDir) {
   if (conf.tabXy) designArgv.push('--tab-xy', conf.tabXy)
   else if (conf.tab) designArgv.push('--tab', conf.tab)
   if (conf.noSkinSilk) designArgv.push('--no-skin-silk')
+  /*
+   * 上游 design 的 --finish 只认 enig / osp 两值。拟真渲染工艺映射：
+   *   enig / flat → 不传（上游默认 enig，保持现有默认计划不变）
+   *   osp / hasl / silver / tin → 传 osp：走「非沉金 / 裸开窗」口径，
+   *   避免上游按沉金券口径写说明；design.json 的 finish 会记 osp（上游两值模型的限制），
+   *   charm.json 的 finish.id 才是用户选的工艺。
+   */
+  if (conf.finish && conf.finish !== 'enig' && conf.finish !== 'flat') designArgv.push('--finish', 'osp')
   plan.push({ name: 'design', cmd: 'uv', argv: designArgv, cwd: charmDir, timeoutMs: T.design })
 
   plan.push({
@@ -1056,6 +1174,19 @@ function buildStagePlan(conf, charmDir) {
     })
   }
 
+  /*
+   * 拟真表面处理渲染：读 design.json 几何，覆盖上游平涂 preview_front/back/real.png，
+   * 写 finish.json。放在 gerber 之后、fabcheck 之前；即使 gerber=false 也执行。
+   */
+  const renderArgv = ['run', '--no-sync', 'python', RENDER_SCRIPT,
+    '--design', join(conf.outDir, 'design.json'), '--out-dir', conf.outDir,
+    '--finish', conf.finish || 'enig', '--quiet']
+  if (conf.maskColor) renderArgv.push('--mask-color', conf.maskColor)
+  if (conf.finishScheme && conf.finishScheme !== 'solid') renderArgv.push('--finish-scheme', conf.finishScheme)
+  if (conf.zonesFile) renderArgv.push('--zones-file', conf.zonesFile)
+  if (conf.finishPolicy) renderArgv.push('--finish-policy', conf.finishPolicy)
+  plan.push({ name: 'render', cmd: 'uv', argv: renderArgv, cwd: charmDir, timeoutMs: T.render })
+
   if (conf.fabcheck) {
     plan.push({
       name: 'fabcheck',
@@ -1108,6 +1239,7 @@ const STAGE_OUTPUTS = Object.freeze({
   design: ['design.json', 'preview_front.png', 'report.txt'],
   export: ['eda_payload.json'],
   gerber: ['charm-Gerber.zip'],
+  render: ['preview_front.png', 'preview_back.png', 'preview_real.png', 'finish.json'],
 })
 
 /**
@@ -1225,6 +1357,9 @@ function collectOutputs(outDir) {
     previewFront: p('preview_front.png'),
     previewBack: p('preview_back.png'),
     previewReal: p('preview_real.png'),
+    previewZones: p('preview_zones.png'),
+    finish: p('finish.json'),
+    zonesJson: p('zones.json'),
     report: p('report.txt'),
     edaPayload: p('eda_payload.json'),
     gerberZip: p('Gerber.zip'),
@@ -1506,7 +1641,7 @@ export async function charmOp(args = {}, opt = {}) {
   // 要去换图 / 换参数）还是「这一步根本没起来 / 超时」（⇒ 2，要修环境）的分岔口，
   // 与 design 完全同形 —— 所以不需要第二套退出码语义。
   let preprocessReading = null
-  for (const name of ['preprocess', 'design', 'export', 'gerber']) {
+  for (const name of ['preprocess', 'design', 'export', 'gerber', 'render']) {
     const spec = plan.find((s) => s.name === name)
     if (!spec) continue
     const { rec, r } = await execStage(ctx, spec)
@@ -1664,6 +1799,17 @@ export async function charmOp(args = {}, opt = {}) {
    */
   const inputs = { image: conf.imagePath, designImage, preprocessed: conf.preprocess }
 
+  // 拟真渲染回执：finish.json 是渲染器写的唯一凭据；这里原样并入 charm.json，
+  // 并保留 requested（用户要的工艺）与 receipt（读不到时为 null）。
+  let finishRecord = { requested: conf.finish || 'enig', scheme: conf.finishScheme || 'solid', receipt: null }
+  try {
+    const finishJsonPath = join(conf.outDir, 'finish.json')
+    if (isFile(finishJsonPath)) {
+      const fj = JSON.parse(readFileSync(finishJsonPath, 'utf8'))
+      finishRecord = { requested: conf.finish || 'enig', ...fj }
+    }
+  } catch { /* 读不到保持 receipt:null；finish.json 的存在性已由 render 阶段产物校验覆盖 */ }
+
   // ── ⑨ 回执：它就是「这次到底产出了什么」的可审计记录 ──────────────
   const receipt = {
     schemaVersion: 1,
@@ -1673,12 +1819,18 @@ export async function charmOp(args = {}, opt = {}) {
     inputs,
     preprocess: preprocessReading,
     tab: tabRecord,
+    finish: finishRecord,
     warnings,
     args: {
       image: conf.imagePath,
       out: conf.outDir,
       width: conf.width,
       mask: conf.mask || '',
+      finish: conf.finish || 'enig',
+      'finish-scheme': conf.finishScheme || 'solid',
+      'finish-policy': conf.finishPolicy || 'hypothetical',
+      'zones-file': conf.zonesFile || '',
+      'mask-color': conf.maskColor || '',
       layers: conf.layers,
       'gold-dense': conf.goldDense,
       'line-mode': conf.lineMode || '',
diff --git a/core/ops.mjs b/core/ops.mjs
index ebfa15e..0a1b40d 100644
--- a/core/ops.mjs
+++ b/core/ops.mjs
@@ -2209,14 +2209,39 @@ export const OPS = {
   },
   charm: {
     fn: charmOp,
-    summary: '一张动漫/二次元角色图 → PCB 挂件：几何 JSON / 配色预览 / EDA payload / 离线 Gerber，并给出 fabcheck 结论',
+    summary: '一张动漫/二次元角色图 → PCB 挂件：几何 JSON / 拟真工艺预览（沉金·喷锡·OSP·沉银·沉锡，可混合示意）/ EDA payload / 离线 Gerber，并给出 fabcheck 结论',
     summaryEn: 'One character-art image → a decorative PCB charm: geometry JSON, colour previews, EDA payload, offline Gerber, plus the fabcheck verdict.',
-    example: 'node cli/pcb.mjs charm art.png --width 55 --mask "#2C4E8A"',
+    example: 'node cli/pcb.mjs charm art.png --width 55 --mask "#2C4E8A" --finish enig',
     args: {
       image: { type: 'string', required: true, description: '输入图片路径（绝对，或相对仓库根）' },
       out: { type: 'string', description: '输出目录，默认 out/charm-<slug>-<YYYYMMDD-HHmmss>' },
       width: { type: 'number', description: '成品主体宽度 mm（默认 55）' },
       mask: { type: 'string', description: '阻焊底色 hex（如 "#2C4E8A"）；空则按原图配色推荐' },
+      finish: {
+        type: 'string',
+        description: '表面处理工艺的拟真预览：enig 沉金（默认）/ hasl 喷锡 / osp 裸铜 / silver 沉银 / tin 沉锡 / flat 旧平涂（保留上游平涂预览）。'
+          + '配合 --finish-scheme mixed/auto 时它是基准（兜底）工艺',
+      },
+      'finish-scheme': {
+        type: 'string',
+        description: '表面处理的分配方式：solid（默认，整板开窗金属用同一种工艺）| auto / mixed（同一块板上按几何自动混用：'
+          + '主轮廓与贴白油细线→沉金，挂环/大焊盘/贴深色阻焊的线→喷锡，贴浅色阻焊的线→OSP；可用 --zones-file 显式覆盖）。'
+          + '注意：这是预览与分区设计，嘉立创标准打样一块板只接一种表面处理，所以 mixed/auto 的预览会打水印、回执标 feasibility=not_fabricable_jlc_standard',
+      },
+      'finish-policy': {
+        type: 'string',
+        description: '表面处理策略：hypothetical（默认；允许 mixed/auto 混合示意，图带水印）| jlc-standard'
+          + '（整板只接一种表面处理；配 mixed/auto/zones-file 直接 BAD_ARGS）。嘉立创官方：金手指只在选 ENIG 时镀金，选 HASL 则为锡',
+      },
+      'zones-file': {
+        type: 'string',
+        description: '显式分区 JSON：{zones:[{finish:"hasl", name:"...", polygons:[[[x,y],...]]}]}（坐标 mm，原点=design.json 的左下角）；'
+          + '先出现的优先，只作用于开窗金属层；可与 --finish-scheme auto/mixed 叠加',
+      },
+      'mask-color': {
+        type: 'string',
+        description: '仅渲染用的阻焊色覆盖 hex（如 "#2C4E8A"）；默认跟随 --mask / design.json 的 mask_hex，不改 Gerber',
+      },
       layers: { type: 'integer', description: '层数，2 或 6（默认 2）' },
       'gold-dense': {
         type: 'number',
diff --git a/docs/README.md b/docs/README.md
index 3ffbb40..e7b2382 100644
--- a/docs/README.md
+++ b/docs/README.md
@@ -21,6 +21,8 @@
 | 要加/查安装孔 | [安装孔](MOUNTING-HOLES.md) | [CLI 参考](cli/README.md)、`scripts/mounting-holes.mjs`、`test/mounting-holes.test.mjs` |
 | 要出 3D 外壳 | [3D 外壳](ENCLOSURE.md) | `scripts/enclosure.mjs`、`scripts/forma/enclosure.template.forma`、`scripts/_enclosure-verify.mjs` |
 | 要把一张角色图变成 PCB 挂件 | [挂件（`charm`）](../.agents/skills/pcb-auto/references/CHARM.md) | [根 README](../README.md) 的「第三个入口」、[板类声明](BOARD-MANIFEST.md) 的 `decorative` |
+| 想看同一阻焊色在不同表面处理下的拟真预览 | [拟真工艺渲染](finish-rendering.md) | [挂件（`charm`）](../.agents/skills/pcb-auto/references/CHARM.md)、`node cli/pcb.mjs describe charm` |
+| 想查嘉立创能否在一块板上混用多种表面处理 | [嘉立创混合工艺查证](research/jlc-finish-mixing.md) | [拟真工艺渲染 §11](finish-rendering.md) 的混合示意与 `--finish-policy` |
 | 要查/扩器件库 | [实时器件库](CATALOG-LIVE.md) | [目录](CATALOG.md)、`scripts/catalog-index.js`、`node scripts/_catalog-verify.mjs` |
 
 ## 信息只有一个维护位置

```
