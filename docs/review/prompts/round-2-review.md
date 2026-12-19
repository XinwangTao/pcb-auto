# Round 2 · 请 GPT-6.1 Sol 做「对抗性审查」：你 Round 1 的意见已被采纳并落成 v1.3.0，请挑刺

你是 **GPT-6.1 Sol**，上一轮（Round 1，快照 `51b983c`）你给出 13 条发现与 5 项优化方案。我们（Lead）逐条实现为提交 `a681f4a`（分支 `feat/finish-mixed-rendering`）。**本轮角色反转：请你做对抗性审查者**，检查 Lead 的优化是否真的成立、是否引入新缺陷、是否有测试假阳性。你没有文件系统/执行工具，全部上下文在本 prompt；不要臆造行号。中文作答。

## 上轮你的意见 → Lead 的处置（摘要，逐条对应 `docs/review/round-1-decision.md`）

| 你上轮 # | 处置 | 落点 |
|---|---|---|
| 1 水印失败被吞 | 采纳：`_load_font` 只认真实中文字体文件，缺失→ASCII 文案+`language:"en"`；`_add_watermark` 失败抛异常、返回 `(img, meta)`；小图缩字号/折行；`annotation.perFile` 记文字/语言/行数/bbox/字号 | `finish_render.py` |
| 2 先写无水印图、无提交边界 | **部分采纳**：所有产物内存备齐→同目录临时文件→逐个 `os.replace`，回执最后提交；不再先写无水印图。**不可变运行目录本轮未做**，文档写明「非多文件事务，强杀/断电仍可能混杂」 | `_publish_group`、`run_render` |
| 3 复用目录带回旧分区文件 | 采纳：成功切 solid/flat 后删掉本次未产出的 `preview_zones*.png`/`zones.json`；`collectOutputs` 只按本轮 `finish.json.outputs` 且哈希一致才收 | `run_render` 尾部、`charm.mjs` |
| 4 flat 不能证明保留的是上游平涂 | 采纳：charm 在 design 阶段成功后写 `upstream_previews.json`（designSha + 三图 sha）；flat 校验不符退 2，无清单→`legacySource:"unverified"`+`legacyWarning` | `charm.mjs`、`run_render` flat 分支 |
| 5 无邻接落不到 base | 采纳：`raw_total==0 → base`；`TIE_BREAK=("silk","pale","copper")` 写入回执 | `finish_zones.py` v2.2 |
| 6 显式分区后到优先 | 采纳：`claimed` 仅记显式；第一个显式覆盖 auto，其余只吃未认领金属 | `render_side` |
| 7 「画面实际使用工艺」口径不成立 | 采纳：`finishesUsed`（分配）/`visibleFinishesUsed`（`gold>0.5 & silk<0.5 & hole<0.5`）/`visibleAreaMm2`；`appearance` 按可见集合；水印与 `feasibility` 按**分配集合**保守触发 | `_effective_report`、`run_render` |
| 8 auto+显式覆盖后报告不自洽 | 采纳：`_effective_report` 按最终 labels 重算面积/占比/可见面积/连通块/roles（=自动角色图 × 最终标签交集）；`overridden`、`explicitZones`、`automatic`（覆盖前自动报告）；`mainComponent` 被切分时 `finish:null`+`split`；schema `finish-zones/2` | 同上 |
| 9 文档把单一 finish/工厂能力/可下单混为一谈；「另有沉银沉锡」无据 | 采纳：查证文档整篇重写（证据分级：逐字原文/要点转述/辅助），删排他表述；新增 `finishPolicyConformance`/`manufacturerCapability:"unverified"`/`previewRepresentation`；错误提示与 ops/README/CHARM 改口「本项目约束…以下单页为准」 | `docs/research/jlc-finish-mixing.md` 等 |
| 10 邻接没用可见图层；浅色=剩余板面 | 采纳：调用处传 `silk_vis=silk`、`copper_vis=copper*(1-silk)`、`pale_vis=board*(1-copper)*(1-silk)`，`assign` 内部再互斥 | `render_side`、`finish_zones.py` |
| 11 O(K·N) 扫描 + 卷积/EDT 重复 | 采纳：一次 `distance_transform_edt(~gmask, return_indices=True)` 求环距离+最近金属块；`finish_lut`/`role_lut` LUT 上色 | `finish_zones.py` v2.2 |
| 12 坐标原点承诺不准 | 采纳：默认 `coordinateSystem:"design"`=design 原始坐标；新增 `"board-local"` 平移 `(-minx,-miny)`；支持 `{ext,holes}` 与完整校验；文档/ops/CHARM 改口 | `_load_zones_file`、`render_side` |
| 13 flat+zones-file 参数期未拒 | 采纳：charm 解析完 zonesFile 后 `finish==='flat' && zonesFile → BAD_ARGS`；渲染器按 `zpath` 是否存在判断 | `charm.mjs`、`run_render` |
| 你的 B1 宽区域占比 | **合并 Lead 的 F1 后采纳**：Lead 在 centerline 模式实测 v2.0 把 98.2% 金属判成 HASL pad（粗实心网格 thick≥1.2mm）；只加 `wideShare` 仍会把「2mm 宽粗长线」（fill≈15.9）判成 pad，所以 pad 三条件：`thick≥pad_min_mm` 且 `fill=4A/(π·thick²)≤pad_max_fill=3.0` 且 `wideShare≥0.35`（宽区域=半径达标像素为核、向外恢复半径的开运算近似）；策略版本 v2.2.0 | `finish_zones.py` |

Lead 自己另外做的（不在你的清单里）：`_shade_metal` 复杂计算降到各自像素（你 B4 的建议）；混合高度改为统一 `d_gold` + 逐工艺连续候选表面各自 `_fields()` 求法线/AO、只对各自标签像素着色（你 B5 的建议，`heightModel:"continuous-candidate-per-finish"`）；新增测试与 3 条完整 e2e。

**Lead 复跑结果（2026-12-19，worktree）**：新单测 `test_finish_zones.py` 21/21 OK；旧 `test_finish_render.py` 11/11 OK；`node --test test/finish-render.test.mjs` 7/7 pass；`node scripts/check-finish-gates.js` exit 0；`node test/charm-gate.mjs` 21/21；`node test/cli-contract.mjs` 25/25；e2e 舞狮女孩 mixed（exit 0，8 阶段全 0，fabcheck orderable=true，v1.3.0，`finishesUsed=[enig,hasl,osp]`，elapsedMs=30304）、夹具脸 mixed（exit 0，同 3 工艺）、夹具脸 flat（exit 0，`legacySource=upstream-design-stage`）。舞狮女孩 v1.3：总开窗 443.575mm²（495 块）；ENIG 104.536（main 98.096 + silk 6.44；可见 103.972）、HASL 300.158（ring 2.101 + copper 298.057；可见 299.328）、OSP 38.881（pale；可见 38.881）。centerline 模式 v1.3：ENIG 877.286（main 873.546 + silk 3.74）、HASL 23.344（copper）、OSP 12.36（pale）。夹具（40×30 合成板）v1.3：HASL 151.974（ring 4.959 + pad 147.015）、OSP 26.760（pale）、共 8 块、`mainComponent:null`、`finishesUsed=[hasl,osp]`。

## 你要交付的（严格按此结构，中文）

### A. 对抗性审查发现（按严重度排序，至少 6 条）
每条：`[P0/P1/P2] 文件:函数/行为` → **反例/触发条件** → **为什么是问题（后果）** → **建议修法（具体到代码/伪代码/参数）**。
重点攻击面（不限于）：
- **新代码的真 bug**：v1.3 `run_render` 的整组发布、`_publish_group`、失败后的旧结果一致性、`test_19` 的「目录为空」断言是否真的能证明失败不发布；`collectOutputs` 的哈希校验是否会被 `finish.json` 自己缺失/坏 JSON 绕过；`upstream_previews.json` 的写入时机（design 后）会不会被 `render` 写 `finish.json` 的顺序影响；`flat` 的 `legacySource` 逻辑在「目录是上一次 charm 的 flat 结果、清单还在」时是否正确；`DERIVED_FILES` 清理在 `zones.json` 存在但 `preview_zones.png` 不存在时；`--out-dir` 与 `--design` 同目录等怪异输入。
- **口径一致性**：`finishesUsed` 按 labels≥0（含孔内/被丝印盖住的金属）还是 `metal_mask`？`visibleFinishesUsed` 用 `gold>0.5 & silk<0.5 & hole<0.5` 与渲染里 `w_gold = gold*(1-silk)*keep`（keep=1-hole）是否严格等价？`_effective_report` 里 `roles` 面积取整误差（`round(...,3)`）导致 `sum(roles) != areaMm2` 的边界；`role_map` 在纯显式（无 auto）时为 None 时 `roles=[]` 是否会与「自动角色图 × 最终标签」的语义在 `overridden=true` 的报告中混淆；`components` 用 `_cc_count` 但 `_zones_mod._ndi` 在无 scipy 时返回 None——而 auto 本来要求 scipy，solid+zones 无 scipy 时 `components: None` 是否可接受。
- **分区策略 v2.2 新规则**：`fill=4A/(π·thick²)` 对细长带孔/环形焊盘、C 形、L 形、十字形、细缝（应算 pad 的被判 main？）；`wide_share_min` 的「开运算近似」：`distance_transform_edt(~core) <= half_px` 是以核像素为中心的 EDT，对圆盘/矩形/细长线/字母「S」形金属的宽区域占比数值是否合理（给出你推导的近似值）；1.2mm 在 `S=14` 与 `S=28` 两档栅格下量化误差（离散半径取整、`d_in` 为 float32）是否会让同一几何跨尺度角色翻转；`pad_max_fill=3.0` 是否会把一个 1.25mm×3.6mm 的长方形 SMD 焊盘（fill≈3.66）误判成 main；`thick>=pad_min_mm` 与 `core = d_in >= pad_min_mm/2` 在奇偶像素下的不一致；`raw_total==0 → base` 与 `main` 的先后（最大块无邻接但是 main → 仍是 main，不会落 base，文档「无邻接→base」是否只在非 main 成立）。
- **性能与正确性**：逐工艺 `_fields(h_base + w_gold*cand[i])` 是否对每个工艺都重新算 `_fields` 的全幅（HASL 3 次噪声 + 高斯 vs 之前各工艺 `_metal_height` 只算一次后共享 `_fields`）——v1.3 是否其实**更慢**（请给量级分析）；`np.gradient` 在 `h` 加常数偏移下是否平移不变（float32 数值上），（`test_21` 用常数高度 0/0.25mm 测内部无坡，是真实修复还是常数特例）；`_metal_height` 内 HASL 的 `scale = clip(local_r/0.30)` 用的是 `d_gold`（到**任何金属**的距离，含内部材质边界另一侧），在显式切分处 `local_r` 与真实边缘是否一致；`cand_height` 字典与 `METAL_IDS` 顺序的 RNG 消耗顺序：v1.3 里 `for i,fid in enumerate(METAL_IDS): if m.any(): hg=_metal_height(fid,...)` —— 与 v1.2 的噪声顺序是否相同（v1.2 是否也按 METAL_IDS 顺序）？若 auto 某工艺从有到无，后续工艺种子会不会漂移（同一图不同显式覆盖 → 同 seed 还是不同 seed）？
- **水印**：`_wrap_lines` 逐字符折行会不会把英文单词/数字截断；`dr.textbbox` 对带下伸部/中文的字形高度估计导致底条截字；`fontPx` 缩到 6 仍放不下 → 退 2 的边界在极端长宽比（如 5000×100 的板）是否合理；`perFile` 中 `lines` 与 `bbox` 一致性；`annotation.applied` 顶层恒 true 但 `perFile` 某个图未 included 时是否可能撒谎。
- **flat**：`legacyDesignSha256` 在无清单（unverified）时为 None 是否会让消费者误以为校验过；`legacy:true` 与 `feasibility:"legacy_flat_preserved"` 下 `finishPolicyConformance:"pass"` 是否自洽（flat 是上游平涂，未必是单一工艺预览吗？上游平涂固定 ENIG/OSP ？）；`--finish flat --finish-policy jlc-standard` 是否应该允许。
- **测试假阳性**：`test_21` 用 `mock.patch(_metal_height)` 常数高度，能否证明真实 `_metal_height` 下内部无坡（真实 HASL 圆顶在 `d_gold` 大时 `cap=1` 常数、但 `lump` 噪声是空间起伏——内部边界处两侧工艺噪声不同，颜色边界仍有法线差异，这算「假沟槽」吗）？`test_14` 是否真的证明 `visibleFinishesUsed` 排除了 OSP（它靠 `silk<0.5 & hole<0.5`，但 `w_gold=gold*(1-silk)*keep` 里 `silk` 是 float 阈值 0.5 与渲染用连续值 `silk` 是否一致——采样边界像素）？
- **文档一致性**：`docs/finish-rendering.md §11` 有没有与代码不符的数字/承诺（例如说「solid 路径与 v1.0 同一算法」是否仍成立；「`--finish-policy jlc-standard` … 通过它 ≠ 工厂确认」是否说够；§11.7 的局限有没有漏掉你知道的）；`docs/research/jlc-finish-mixing.md` 的证据分级表述是否还有过度声称。

### B. Lead 下一步该做的（最多 4 项，按性价比排序）
每项：改哪、怎么改、验证命令或断言、风险。不要建议重写整个项目。若你认为某处其实没问题，也请明说「核查通过」。

### C. 你希望 Lead 在下一轮（Round 3）核验的 3 个断言

---

## 附件：v1.3.0 当前代码与文档快照（commit `a681f4a`）

### 文件 1/6：`core/render/finish_zones.py`（全文，v2.2.0）

```python
# -*- coding: utf-8 -*-
"""pcb-auto · 混合表面处理分区策略（finish_zones.py）

回答一个通用问题：同一块装饰 PCB 的开窗金属（``gold`` 层）里，哪些地方用哪种表面处理？
只读 ``design.json`` 的几何（board / gold / silk / copper / pale / tab），不依赖原图颜色，
换任何一张图都按同一套规则推导。角色是**视觉启发式**（贴着哪个可见图层、是否宽金属、
是否挂环区），不是 DFM 焊盘识别，也不代表电气功能。

策略 ``component-adjacency`` v2.2.0（按**连通金属块**给一个工艺，不在一条线上切碎）：

1. **挂环 → HASL 喷锡**：整块金属基本落在挂孔焊盘半径 + ``tab_ring_extra_mm`` 圆内。
2. **宽金属区域 → HASL 喷锡**：该块最大内切圆直径 ``thick`` ≥ ``pad_min_mm``（默认 1.2mm），
   且紧凑度 ``fill = 4A/(π·thick²)`` ≤ ``pad_max_fill``（默认 3.0，圆盘≈1、矩形焊盘≈1.3–2.6、
   长粗线≈4L/(πw)），且宽区域占比 ``wideShare`` ≥ ``wide_share_min``（默认 0.35；宽区域 =
   以内切圆半径达标的像素为核、向外恢复同样半径的形态学开运算近似）。
   三个条件一起把「实心焊盘」和「粗网格线 / 粗节点连细线」分开：centerline 模式的 gold 是
   大片粗实心网格，只看厚度会 98% 被判成宽金属；长粗线 fill 很大，1.4mm 圆点连长细线时
   wideShare 很小，都不命中。
3. **主轮廓 → ENIG 沉金**（可用 ``rules["main"]`` 改）：面积最大且 ≥ ``main_min_mm2`` 的连通块；
   若最大块已经是挂环/宽金属，则不再另设主轮廓（``mainComponent: null``）。
4. **其余细线按「贴着哪种可见图层」分工**（金属块外扩 ``ring_mm`` 的环内计数，**可见层优先序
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
    })
    return (labels, report, role_map) if return_roles else (labels, report)

```

### 文件 2/6：`core/render/finish_render.py`（全文，v1.3.0）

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
import io
import json
import math
import os
import sys
import tempfile
import time
from pathlib import Path

VERSION = "1.3.0"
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
WATERMARK_TEXT_ASCII = "MIXED-FINISH PREVIEW - NOT FABRICABLE ON JLC STANDARD"
FEASIBILITY_MIXED = "not_fabricable_jlc_standard"
POLICIES = ("hypothetical", "jlc-standard")


_CJK_FONT_PATHS = (
    r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\simhei.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/System/Library/Fonts/PingFang.ttc",
)
_ASCII_FONT_PATHS = (
    r"C:\Windows\Fonts\arial.ttf", r"C:\Windows\Fonts\segoeui.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
)


def _load_font(size, cjk=True, paths=None):
    """加载字体。cjk=True 只接受真中文字体（找不到返回 (None, False)，由调用方切 ASCII 文案）；
    cjk=False 依次用 ASCII 字体文件 → Pillow 内置字体。绝不拿默认位图字体硬画中文冒充成功。"""
    from PIL import ImageFont
    if paths is None:
        paths = _CJK_FONT_PATHS if cjk else _ASCII_FONT_PATHS
    for fp in paths:
        try:
            if os.path.isfile(fp):
                return ImageFont.truetype(fp, int(size)), True
        except Exception:
            continue
    if cjk:
        return None, False
    try:
        return ImageFont.load_default(size=int(size)), True
    except Exception:
        try:
            return ImageFont.load_default(), True
        except Exception:
            return None, False


# 测试注入点：缺字体/强制失败场景下由测试替换（默认 None = 走系统字体）
_FONT_OVERRIDE = None  # type: ignore


def _wrap_lines(dr, text, font, max_w):
    """把一行文字折成不超过 max_w 的多行：优先按空格折，不行就逐字符折（中文没有空格）。"""
    def w(t):
        b = dr.textbbox((0, 0), t, font=font)
        return b[2] - b[0]
    if w(text) <= max_w:
        return [text]
    words = text.split(" ")
    if len(words) > 1:
        lines, cur = [], ""
        for word in words:
            trial = (cur + " " + word).strip()
            if not cur or w(trial) <= max_w:
                cur = trial
            else:
                lines.append(cur)
                cur = word
        if cur:
            lines.append(cur)
        if all(w(x) <= max_w for x in lines):
            return lines
    lines, cur = [], ""
    for ch in text:
        if not cur or w(cur + ch) <= max_w:
            cur = cur + ch
        else:
            lines.append(cur)
            cur = ch
    if cur:
        lines.append(cur)
    return lines


def _add_watermark(img, cjk_text=WATERMARK_TEXT, ascii_text=WATERMARK_TEXT_ASCII):
    """在图像底部叠加一条半透明说明条（只用于混合示意预览）。

    成功返回 ``(img, annotation_meta)``；**任何失败都抛异常**（绝不返回原图冒充已标注）。
    中文字体不可用时自动改用 ASCII 文案，并在 meta 里如实记 language="en" 与实际文本。
    小图（如 preview_real.png）先缩字号，仍放不下就自动折成多行，不会因放不下而失败或静默跳过。
    """
    from PIL import ImageDraw
    im = img.convert("RGBA")
    W, H = im.size
    if _FONT_OVERRIDE is not None:
        ok_load, _paths = _FONT_OVERRIDE
        if not ok_load:
            raise RuntimeError("水印字体不可用（测试注入）")
    cjk = True
    fs = max(9, int(round(W * 0.021)))
    font, ok = _load_font(fs, True)
    text = cjk_text
    if not ok or font is None:
        cjk = False
        text = ascii_text
        fs = max(9, int(round(W * 0.017)))
        font, ok = _load_font(fs, False)
        if not ok or font is None:
            raise RuntimeError("找不到任何可用字体（中文或 ASCII）来绘制必需的水印")
    layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
    dr = ImageDraw.Draw(layer)
    pad = max(3, fs // 2)
    edge = max(1, W // 100)
    max_text_w = max(8, W - 2 * edge - 2 * pad)

    def layout(fnt):
        lines = _wrap_lines(dr, text, fnt, max_text_w)
        boxes = [dr.textbbox((0, 0), ln, font=fnt) for ln in lines]
        widths = [b[2] - b[0] for b in boxes]
        heights = [b[3] - b[1] for b in boxes]
        return lines, boxes, widths, heights

    lines = boxes = widths = heights = None
    while True:
        lines, boxes, widths, heights = layout(font)
        block_h = sum(heights) + max(0, len(lines) - 1) * 1
        if (max(widths) <= max_text_w and block_h + 2 * pad <= H) or fs <= 6:
            break
        fs -= 1
        font, ok = _load_font(fs, cjk)
        if not ok or font is None:
            raise RuntimeError("水印字体在缩小到 %d px 时不可用" % fs)
    lines, boxes, widths, heights = layout(font)
    gap = max(1, fs // 8)
    block_w = max(widths)
    block_h = sum(heights) + gap * max(0, len(lines) - 1)
    if block_w > max_text_w or block_h + 2 * pad > H:
        raise RuntimeError("水印文字放不进画幅 %dx%d（块 %dx%d）" % (W, H, block_w + 2 * pad, block_h + 2 * pad))
    x1 = W - edge
    x0 = max(0, x1 - block_w - 2 * pad)
    y1 = H - max(1, H // 100)
    y0 = max(0, y1 - block_h - 2 * pad)
    dr.rectangle([x0, y0, x1, y1], fill=(20, 24, 34, 178))
    cy = y0 + pad
    for ln, b, wd, ht in zip(lines, boxes, widths, heights):
        dr.text((x0 + pad, cy - b[1]), ln, font=font, fill=(255, 255, 255, 242))
        cy += ht + gap
    out = Image.alpha_composite(im, layer).convert("RGB")
    meta = {"required": True, "applied": True, "text": text, "language": ("zh-CN" if cjk else "en"),
            "placement": "bottom-overlay", "lines": len(lines), "bbox": [int(x0), int(y0), int(x1), int(y1)],
            "fontPx": int(fs)}
    return out, meta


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


COORD_SYSTEMS = ("design", "board-local")


def _check_ring(ring, where):
    if not isinstance(ring, list) or len(ring) < 3:
        raise ValueError("%s 至少要有 3 个顶点" % where)
    for pt in ring:
        if not (isinstance(pt, (list, tuple)) and len(pt) == 2
                and all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(float(v)) for v in pt)):
            raise ValueError("%s 的顶点必须是有限的 [x, y]" % where)


def _load_zones_file(path):
    """读显式分区 JSON：{"zones":[{"finish":"hasl","name":"...","coordinateSystem":"design|board-local","polygons":[...]}]}。

    polygons 的每个元素是 [[x,y],...] 或 {"ext":[[x,y],...],"holes":[[[x,y],...]]}；
    默认 ``coordinateSystem: "design"`` = design.json 原始坐标（mm，x 右 y 上，不平移到板框左下角）。
    """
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
        cs = str(z.get("coordinateSystem") or "design")
        if cs not in COORD_SYSTEMS:
            raise ValueError("zones[%d].coordinateSystem 必须是 %s 之一：%r" % (i, "/".join(COORD_SYSTEMS), cs))
        polys = z.get("polygons")
        if not isinstance(polys, list) or not polys:
            raise ValueError("zones[%d].polygons 必须是非空多边形数组" % i)
        for p in polys:
            if isinstance(p, dict):
                _check_ring(p.get("ext"), "zones[%d] 的 polygon.ext" % i)
                for h in (p.get("holes") or []):
                    _check_ring(h, "zones[%d] 的 polygon.holes[]" % i)
            else:
                _check_ring(p, "zones[%d] 的多边形" % i)
        out.append({"finish": fid, "name": str(z.get("name") or ""), "coordinateSystem": cs, "polygons": polys})
    return out


def _shift_polys(polys, dx, dy):
    """把 board-local 坐标的顶点平移到 design 坐标（board-local 原点 = 板框左下角）。"""
    out = []
    for p in polys:
        if isinstance(p, dict):
            q = dict(p)
            q["ext"] = [[float(x) + dx, float(y) + dy] for x, y in p["ext"]]
            if p.get("holes"):
                q["holes"] = [[[float(x) + dx, float(y) + dy] for x, y in h] for h in p["holes"]]
            out.append(q)
        else:
            out.append([[float(x) + dx, float(y) + dy] for x, y in p])
    return out


def _cc_count(m):
    """最终标签图的连通块数（需要 scipy；缺 scipy 且无 auto 时返回 None）。"""
    ndi = getattr(_zones_mod, "_ndi", None) if _zones_mod is not None else None
    if ndi is None:
        return None
    _cc, n = ndi.label(m, structure=np.ones((3, 3), dtype=int))
    return int(n)


def _effective_report(labels, role_map, S, auto_rep, zones, visible_mask=None):
    """按**最终 labels** 生成单面报告（工艺面积、组件数、角色交集、可见面积）。

    * ``auto_rep``：自动策略的原始报告（可能为 None = 纯显式分区）；有显式覆盖时原样存进 ``automatic``，
      不再把它冒充最终统计。
    * ``role_map``：自动策略的逐像素角色图（可 None）；显式覆盖后按 (最终工艺 × 角色) 交集重算。
    * ``visible_mask``：最终画面里真正可见的金属像素（gold>0.5 且未被丝印/钻孔遮住）。
    """
    total = int((labels >= 0).sum())
    vis = visible_mask if visible_mask is not None else (labels >= 0)
    roles_mod = _zones_mod if (_zones_mod is not None and hasattr(_zones_mod, "ROLE_ORDER")) else None
    rows = []
    for i, fid in enumerate(METAL_IDS):
        m = labels == i
        cnt = int(m.sum())
        if cnt == 0:
            continue
        vcnt = int((m & vis).sum())
        row = {"finish": fid, "areaMm2": round(cnt / (S * S), 3), "share": round(cnt / max(1, total), 4),
               "visibleAreaMm2": round(vcnt / (S * S), 3),
               "components": _cc_count(m)}
        roles_here = []
        if role_map is not None and roles_mod is not None:
            for ridx, role in enumerate(roles_mod.ROLE_ORDER):
                rcnt = int((m & (role_map == ridx)).sum())
                if rcnt > 0:
                    roles_here.append({"role": role, "roleZh": roles_mod.ROLE_LABELS[role], "areaMm2": round(rcnt / (S * S), 3)})
        row["roles"] = roles_here
        rows.append(row)

    if auto_rep is not None:
        rep = {k: auto_rep[k] for k in ("policy", "policyVersion", "rules", "thresholds", "tieBreakOrder",
                                        "roleSemantics", "goldComponents") if k in auto_rep}
        rep["totalAreaMm2"] = round(total / (S * S), 3)
        rep["zones"] = rows
        rep["overridden"] = bool(zones)
        # 主轮廓的最终归属：按角色图里的 main 像素统计（显式覆盖可能把它切给多种工艺）
        mc = auto_rep.get("mainComponent")
        if mc and zones and role_map is not None and roles_mod is not None and hasattr(roles_mod, "_ROLE_INDEX"):
            mm = role_map == roles_mod._ROLE_INDEX["main"]
            split = {}
            for i, fid in enumerate(METAL_IDS):
                c = int((mm & (labels == i)).sum())
                if c > 0:
                    split[fid] = round(c / (S * S), 3)
            mc2 = dict(mc)
            if len(split) == 1:
                fid = next(iter(split))
                mc2["finish"] = fid
                mc2["areaMm2"] = split[fid]
                mc2.pop("split", None)
            else:
                mc2["finish"] = None
                mc2["split"] = split
            rep["mainComponent"] = mc2
        else:
            rep["mainComponent"] = mc
        if zones:
            rep["explicitZones"] = [{"finish": z["finish"], "name": z["name"],
                                     "coordinateSystem": z.get("coordinateSystem", "design")} for z in zones]
            rep["automatic"] = {"zones": auto_rep.get("zones", []), "mainComponent": auto_rep.get("mainComponent"),
                                "totalAreaMm2": auto_rep.get("totalAreaMm2")}
    else:
        rep = {"policy": "explicit", "policyVersion": VERSION, "totalAreaMm2": round(total / (S * S), 3),
               "zones": rows, "overridden": True,
               "explicitZones": [{"finish": z["finish"], "name": z["name"],
                                  "coordinateSystem": z.get("coordinateSystem", "design")} for z in zones or []],
               "roleSemantics": "纯显式分区：没有自动角色；roles 为空数组"}
    used = [r["finish"] for r in rows]
    vis_used = [r["finish"] for r in rows if r["visibleAreaMm2"] > 0]
    rep["finishesUsed"] = used
    rep["visibleFinishesUsed"] = vis_used
    return rep


# ─────────────────────────────────────────────────────────────────────────────
# 单面渲染
# ─────────────────────────────────────────────────────────────────────────────
def render_side(d, side, W, H, S, tp, finish_id, mask_hex, rng, scheme="solid", zones=None, report=None,
                zone_maps=None, aux=None):
    """渲染一面，返回 (H, W, 3) float32 sRGB 0..1。

    scheme="solid" 且 zones 为空时与 v1.0 同一算法（整面单一工艺，VERSION 进种子）；
    scheme="auto" 用 finish_zones.py 推导每块工艺；zones 显式分区覆盖在最上面（先出现的优先）。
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
        metal_mask = gold > 0.5
        auto_rep = None
        role_map = None
        if scheme == "auto":
            if _zones_mod is None:
                raise ValueError("--finish-scheme auto 需要 core/render/finish_zones.py 与 scipy")
            # 邻接统计用「可见图层」（与渲染的图层优先级一致）：silk 盖 copper，copper 盖 pale
            silk_vis = silk
            copper_vis = copper * (1.0 - silk)
            pale_vis = board_solid * (1.0 - copper) * (1.0 - silk)
            try:
                labels, auto_rep, role_map = _zones_mod.assign(
                    gold, silk_vis, copper_vis, pale_vis, S, base=finish_id,
                    tab=eff.get("tab"), tp=tp, return_roles=True)
            except ValueError as e:
                raise ValueError("混合工艺分区失败：%s" % e)
        else:
            labels = np.full((H, W), -1, dtype=np.int8)
            labels[metal_mask] = METAL_IDS.index(finish_id)
        if zones:
            # 显式分区：先出现的优先（claimed 只记录显式认领的金属像素；第一个显式分区仍覆盖 auto）
            try:
                _bx = _board_bounds(d)
            except Exception:
                _bx = (0.0, 0.0, 0.0, 0.0)
            claimed = np.zeros((H, W), bool)
            for z in zones:
                polys = z["polygons"]
                if z.get("coordinateSystem") == "board-local":
                    polys = _shift_polys(polys, -_bx[0], -_bx[2])
                zm = _rasterize(polys, W, H, tp) > 0.5
                cand = zm & metal_mask
                apply = cand & (~claimed)
                labels[apply] = METAL_IDS.index(z["finish"])
                claimed |= cand
        if report is not None:
            # 最终画面里真正可见的金属：开窗金属、未被白油/钻孔盖住（w_gold > 0 的位置）
            visible_metal = (gold > 0.5) & (silk < 0.5) & (hole < 0.5)
            report[side] = _effective_report(labels, role_map, S, auto_rep, zones, visible_metal)
        if zone_maps is not None:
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
    h_base = (w_pale * H_pale + w_copper * H_copper).astype(np.float32)

    # 阻焊微结构：橘皮 + 大尺度起伏
    peel = noise(0.09 * S)
    wave = noise(0.90 * S)
    h_base = h_base + mask_cov * (peel * 0.00050 + wave * 0.0018)

    # 白油：略高于阻焊，哑光白墨，带轻微颗粒
    silk_grain = noise(0.035 * S)
    h_silk = 0.020 + 0.035 * copper_frac + 0.022
    h_base = (h_base + w_silk * (h_silk + silk_grain * 0.0008)).astype(np.float32)

    def _fields(h_full):
        """高度场 → 平滑 → 法线 → 腔体 AO。"""
        hh = _gauss(h_full, 0.6).astype(np.float32)
        gx = np.gradient(hh, axis=1).astype(np.float32) * S
        gy = np.gradient(hh, axis=0).astype(np.float32) * S
        inv = (1.0 / np.sqrt(gx * gx + gy * gy + 1.0)).astype(np.float32)
        _nx = (-gx * inv).astype(np.float32)
        _ny = (-gy * inv).astype(np.float32)
        _nz = inv
        # 轻微腔体 AO：低于周围的高度变暗
        h_s = _gauss(hh, 2.2 * S / 14.0)
        cav = np.clip((h_s - hh) * S * 1.6, 0.0, 1.0)
        _ao = (1.0 - 0.32 * cav).astype(np.float32)
        return _nx, _ny, _nz, _ao

    # 金属高度。solid：整块 gold 一个工艺（与 v1.0 算法/噪声顺序一致）。
    # 混合：统一金属边界 d_gold（不把材质标签当金属边缘），逐工艺生成「连续候选表面」；
    #       法线/AO 各自从自己的候选表面求导，不对拼接后的材质高度阶跃求导 → 内部材质边界无假沟槽。
    cand_height = {}
    if float(gold.max()) > 0.0:
        if labels is None:
            d_mm = _dist_mm(gold > 0.5, S)
            h_gold = _metal_height(finish_id, d_mm, S, noise)
            h = h_base + w_gold * h_gold
        else:
            metal_geom = gold > 0.5
            d_gold = _dist_mm(metal_geom, S)
            h_gold_ref = np.zeros((H, W), np.float32)
            for i, fid in enumerate(METAL_IDS):
                m = labels == i
                if not bool(m.any()):
                    continue
                hg = _metal_height(fid, d_gold, S, noise)
                cand_height[i] = hg
                h_gold_ref += m.astype(np.float32) * hg
            h = h_base + w_gold * h_gold_ref
    else:
        h = h_base

    nx, ny, nz, ao = _fields(h)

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
        # 混合：每个工艺用自己候选表面的法线/AO，只对它实际分到的像素做 GGX/环境反射着色
        gold_col = np.zeros((H, W, 3), np.float32)
        for i, fid in enumerate(METAL_IDS):
            if i not in cand_height:
                continue
            m = labels == i
            if not bool(m.any()):
                continue
            hc = h_base + w_gold * cand_height[i]
            nxc, nyc, nzc, aoc = _fields(hc)
            shaded = _shade_metal(nxc[m][:, None], nyc[m][:, None], nzc[m][:, None],
                                  REGISTRY[fid], aoc[m][:, None])
            gold_col[m] = shaded[:, 0, :]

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
DERIVED_FILES = ("preview_zones.png", "preview_zones_back.png", "zones.json")
META_FIELDS = ("required", "applied", "text", "language", "placement", "lines", "bbox", "fontPx")


def _meta_doc(name, data, img=None):
    """产物元数据：从内存里的字节算哈希，不依赖「文件已经写成功」。"""
    meta = {"file": name, "sha256": hashlib.sha256(data).hexdigest()}
    if img is not None:
        meta["width"] = int(img.size[0])
        meta["height"] = int(img.size[1])
    else:
        meta["bytes"] = len(data)
    return meta


def _png_data(img):
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _json_bytes(obj):
    return (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def _publish_group(out_dir, items, commit_obj, commit_name):
    """整组发布：先把所有产物与回执写到同目录的临时文件，全部写成功后再逐个 os.replace，回执最后提交。

    这保证：任何写盘失败时不会先留下「无水印的混合图」或半份产物；回执永远最后出现。
    注意：多个文件之间不是事务——os.replace 阶段若被强杀（断电/杀进程）仍可能新旧混杂；
    单机正常失败（磁盘满/权限/编码/水印异常）都在临时文件阶段就中止，旧回执仍然自洽。
    """
    tmp_paths = []
    try:
        for name, data in items:
            path = os.path.join(out_dir, name)
            fd, tmp = tempfile.mkstemp(prefix=".finish_tmp_", suffix=os.path.splitext(name)[1], dir=out_dir)
            with os.fdopen(fd, "wb") as f:
                f.write(data)
            tmp_paths.append((tmp, path))
        fd, ctmp = tempfile.mkstemp(prefix=".finish_tmp_", suffix=".json", dir=out_dir)
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            json.dump(commit_obj, f, ensure_ascii=False, indent=2)
            f.write("\n")
        tmp_paths.append((ctmp, os.path.join(out_dir, commit_name)))
    except Exception:
        for tmp, _p in tmp_paths:
            try:
                os.unlink(tmp)
            except OSError:
                pass
        raise
    for tmp, path in tmp_paths:
        os.replace(tmp, path)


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
    zpath = getattr(a, "zones_file", None)
    if policy == "jlc-standard" and (scheme != "solid" or zpath):
        return _die("本项目标准打样表面处理约束（jlc-standard）要求整板只分配一种表面处理：官方帮助写明金手指只在选 ENIG 时镀金、"
                    "选 HASL 则为锡；官方客服答复不支持局部喷锡保护后再对金手指镀金。--finish-policy jlc-standard 不能配 "
                    "mixed/auto/--zones-file。——该约束只检查本项目的单一表面处理策略；工厂是否开放你选的工艺 / 层数档位，"
                    "请以下单页为准，本工具不核验。", 2)
    zones = None
    zones_sha = ""
    if zpath:
        if not os.path.isfile(zpath):
            return _die("zones 文件不存在：%s" % zpath, 2)
        try:
            zones = _load_zones_file(zpath)
        except Exception as e:
            return _die("zones 文件不合法：%s" % e, 2)
        zones_sha = hashlib.sha256(json.dumps(zones, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
    if finish_id == "flat" and (scheme != "solid" or zpath):
        return _die("--finish flat 只支持 --finish-scheme solid 且不能带 --zones-file（旧平涂不重绘，不能分区）", 2)

    os.makedirs(out_dir, exist_ok=True)
    t0 = time.time()
    salt = getattr(a, "seed", None)
    if scheme != "solid" or zones:
        salt = "%s|%s|%s" % (salt or "", scheme, zones_sha)
    seed_hex = _seed_hex(design_bytes, finish_id, mask_hex, salt)
    input_sha = hashlib.sha256(design_bytes).hexdigest()

    # ── flat：旧平涂，原样保留上游三张预览（并校验来源清单）──────────────────
    if finish_id == "flat":
        names = ("preview_front.png", "preview_back.png", "preview_real.png")
        missing = [n for n in names if not (os.path.isfile(os.path.join(out_dir, n)) and os.path.getsize(os.path.join(out_dir, n)) > 0)]
        if missing:
            return _die("--finish flat 需要 out-dir 里已有上游平涂预览，缺：%s" % "、".join(missing), 2)
        prov_path = os.path.join(out_dir, "upstream_previews.json")
        legacy_source = "unverified"
        legacy_warning = None
        legacy_design_sha = None
        if os.path.isfile(prov_path):
            try:
                prov = json.loads(Path(prov_path).read_text(encoding="utf-8-sig"))
                exp = prov.get("previews") or {}
                problems = []
                if str(prov.get("designSha256") or "").lower() != input_sha:
                    problems.append("design.json 的 sha256 与来源清单不一致")
                for key, n in zip(("front", "back", "real"), names):
                    ent = exp.get(key) or {}
                    actual = _sha256_file(os.path.join(out_dir, n))
                    if str(ent.get("sha256") or "").lower() != actual:
                        problems.append("%s 的 sha256 与来源清单不一致" % n)
                if problems:
                    return _die("--finish flat 的上游平涂来源清单（upstream_previews.json）校验失败：%s。这三张图可能已被拟真渲染改写过；"
                                "要回退旧平涂请重跑 charm（design 阶段会重新生成上游图），不要对旧目录直接 flat。" % "；".join(problems), 2)
                legacy_source = "upstream-design-stage"
                legacy_design_sha = str(prov.get("designSha256") or "").lower()
            except Exception as e:
                return _die("--finish flat 读不懂来源清单 %s：%s" % (prov_path, e), 2)
        else:
            legacy_warning = ("没有 upstream_previews.json 来源清单：不能证明这 3 张图是上游平涂（可能是上一次拟真渲染的结果）；"
                              "字节原样保留，未改写。")
        receipt = {
            "finish": "flat", "requested": "flat", "renderer": RENDERER, "version": VERSION,
            "seed": seed_hex, "maskColor": mask_hex, "ppmm": ppmm, "renderPpmm": rppmm,
            "inputSha256": input_sha, "vendorDesignFinish": d.get("finish"),
            "outputs": {
                "front": _out_meta(os.path.join(out_dir, "preview_front.png")),
                "back": _out_meta(os.path.join(out_dir, "preview_back.png")),
                "real": _out_meta(os.path.join(out_dir, "preview_real.png")),
            },
            "scheme": "solid", "policy": policy, "feasibility": "legacy_flat_preserved",
            "previewRepresentation": "legacy-preview",
            "finishPolicyConformance": "pass", "manufacturerCapability": "unverified",
            "zones": {}, "legacy": True, "legacySource": legacy_source,
            "legacyDesignSha256": legacy_design_sha, "legacyWarning": legacy_warning,
            "baseFinish": "flat", "effectiveFinish": "flat", "finishesUsed": ["flat"],
            "visibleFinishesUsed": ["flat"], "appearance": "flat", "watermark": None,
            "annotation": {"required": False, "applied": False},
            "elapsedMs": int(round((time.time() - t0) * 1000)),
        }
        _write_json_atomic(receipt, os.path.join(out_dir, "finish.json"))
        # 切回 flat 成功后，上一轮的分区派生物不再属于本次结果
        for n in DERIVED_FILES:
            try:
                os.unlink(os.path.join(out_dir, n))
            except OSError:
                pass
        if not a.quiet:
            print("[finish_render] flat: 原样保留已有预览 → %s  legacySource=%s" % (out_dir, legacy_source))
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
    except Exception as e:
        return _die(str(e) if isinstance(e, ValueError) else "渲染失败：%s: %s" % (type(e).__name__, e), 2)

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

    # ── 分配结果 / 可见结果 / 混合判定（收到回执前全部算好）──────────────────
    used_alloc = []
    used_vis = []
    for side_rep in report.values():
        for f in side_rep.get("finishesUsed", []):
            if f not in used_alloc:
                used_alloc.append(f)
        for f in side_rep.get("visibleFinishesUsed", []):
            if f not in used_vis:
                used_vis.append(f)
    used_alloc = [f for f in METAL_IDS if f in used_alloc]
    used_vis = [f for f in METAL_IDS if f in used_vis]
    if not used_alloc:
        used_alloc = [finish_id]
        used_vis = [finish_id]
    # 混合判定用「分配集合」（保守）：哪怕第二种工艺恰好被丝印/钻孔遮住，也不把混配说成单一
    mixed_preview = len(used_alloc) > 1
    appearance = "single" if len(used_vis) == 1 else ("mixed" if len(used_vis) > 1 else "none")

    annotation = {"required": bool(mixed_preview), "applied": False}
    if mixed_preview:
        try:
            wf, mf = _add_watermark(img_front, WATERMARK_TEXT, WATERMARK_TEXT_ASCII)
            wb, mb = _add_watermark(img_back, WATERMARK_TEXT, WATERMARK_TEXT_ASCII)
            wr, mr = _add_watermark(img_real, WATERMARK_TEXT, WATERMARK_TEXT_ASCII)
        except Exception as e:
            return _die("混合预览的必需水印没有画上去（不会写出无水印图、也不会提交回执）：%s" % e, 2)
        img_front, img_back, img_real = wf, wb, wr
        fm = {k: mf.get(k) for k in META_FIELDS}
        annotation = {"required": True, "applied": True, "text": mf["text"], "language": mf["language"],
                      "placement": mf["placement"],
                      "perFile": {"preview_front.png": fm,
                                  "preview_back.png": {k: mb.get(k) for k in META_FIELDS},
                                  "preview_real.png": {k: mr.get(k) for k in META_FIELDS}}}

    # ── 所有产物先在内存里备齐；再整组写临时文件、最后提交回执 ──────────────
    items = []
    outputs = {}
    for name, img in (("preview_front.png", img_front), ("preview_back.png", img_back), ("preview_real.png", img_real)):
        data = _png_data(img)
        items.append((name, data))
        outputs[{"preview_front.png": "front", "preview_back.png": "back", "preview_real.png": "real"}[name]] = _meta_doc(name, data, img)

    zone_legend = None
    if report:
        try:
            for side_name, fname in (("front", "preview_zones.png"), ("back", "preview_zones_back.png")):
                if side_name not in zone_maps:
                    continue
                bs, hl = aux[side_name]
                zimg = _zone_map_image(zone_maps[side_name], bs, hl, mask_hex, S)
                zi = Image.fromarray(np.clip(zimg * 255.0 + 0.5, 0, 255).astype(np.uint8), "RGB")
                if zi.size != (W_out, H_out):
                    zi = zi.resize((W_out, H_out), Image.LANCZOS)
                data = _png_data(zi)
                items.append((fname, data))
                if side_name == "front":
                    outputs["zones"] = _meta_doc(fname, data, zi)
        except Exception as e:
            return _die("混合分区示意图生成失败（不提交半份结果）：%s: %s" % (type(e).__name__, e), 2)
        zone_legend = {f: ZONE_LEGEND[f] for f in METAL_IDS}

    height_model = "continuous-candidate-per-finish" if report else "solid-single-height"
    # materials 始终包含 base（回执的 material 字段要指向它），即便 auto 最终一块都没分给 base
    _mat_ids = list(used_alloc) + ([finish_id] if finish_id not in used_alloc else [])
    materials = {f: {"f0": list(REGISTRY[f]["f0"]), "roughness": REGISTRY[f]["roughness"],
                     "metalness": REGISTRY[f]["metalness"], "thickness": REGISTRY[f]["thickness"]}
                 for f in _mat_ids}
    receipt = {
        "finish": finish_id, "requested": finish_id, "renderer": RENDERER, "version": VERSION,
        "seed": seed_hex, "maskColor": mask_hex, "ppmm": ppmm, "renderPpmm": rppmm,
        "inputSha256": input_sha, "vendorDesignFinish": d.get("finish"),
        "outputs": outputs,
        "material": materials[finish_id],
        "materials": materials,
        "baseFinish": finish_id,
        "effectiveFinish": (used_alloc[0] if len(used_alloc) == 1 else None),
        "finishesUsed": used_alloc,
        "visibleFinishesUsed": used_vis,
        "scheme": scheme, "policy": policy,
        "appearance": appearance,
        "feasibility": (FEASIBILITY_MIXED if mixed_preview else "single_finish_preview"),
        "previewRepresentation": ("mixed-preview" if mixed_preview else "single-finish-preview"),
        "finishPolicyConformance": "pass",
        "manufacturerCapability": "unverified",
        "heightModel": height_model,
        "watermark": (annotation["text"] if mixed_preview else None),
        "annotation": annotation,
        "zones": report,
        "legacy": False,
    }
    if zone_legend is not None:
        receipt["zoneLegend"] = zone_legend
    if report:
        zones_doc = {
            "schema": "finish-zones/2",
            "policy": policy,
            "feasibility": receipt["feasibility"],
            "scheme": scheme,
            "base": finish_id,
            "baseFinish": finish_id,
            "effectiveFinish": receipt["effectiveFinish"],
            "finishesUsed": used_alloc,
            "visibleFinishesUsed": used_vis,
            "appearance": appearance,
            "policyId": (report.get("front") or {}).get("policy"),
            "policyVersion": (report.get("front") or {}).get("policyVersion"),
            "rules": (report.get("front") or {}).get("rules"),
            "thresholds": (report.get("front") or {}).get("thresholds"),
            "tieBreakOrder": (report.get("front") or {}).get("tieBreakOrder"),
            "roleSemantics": (report.get("front") or {}).get("roleSemantics"),
            "annotation": annotation,
            "watermark": receipt["watermark"],
            "sides": report,
        }
        zdata = _json_bytes(zones_doc)
        items.append(("zones.json", zdata))
        outputs["zonesJson"] = _meta_doc("zones.json", zdata)
    receipt["elapsedMs"] = int(round((time.time() - t0) * 1000))

    try:
        _publish_group(out_dir, items, receipt, "finish.json")
    except Exception as e:
        return _die("写产物失败（旧结果未被本次覆盖）：%s: %s" % (type(e).__name__, e), 2)

    # 发布成功后清掉不属于本次结果的旧分区派生物（mixed → solid / flat 复用同目录时不混入旧文件）
    produced = {name for name, _data in items}
    for n in DERIVED_FILES:
        if n not in produced:
            try:
                os.unlink(os.path.join(out_dir, n))
            except OSError:
                pass
    if not a.quiet:
        extra = ("  scheme=%s policy=%s used=%s visible=%s feasibility=%s"
                 % (scheme, policy, ",".join(used_alloc), ",".join(used_vis), receipt["feasibility"])) if report else ""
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
    ap.add_argument("--zones-file", default=None, help="显式分区 JSON：{zones:[{finish, name?, coordinateSystem?: 'design'|'board-local', polygons:[[[x,y],...]]}]}；坐标 mm、x 右 y 上，默认 design.json 原始坐标系；先出现的优先，可与 auto 叠加")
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
            "zonePolicyVersion": (getattr(_zones_mod, "POLICY_VERSION", None) if _zones_mod is not None else None),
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

### 文件 3/6：`core/render/test_finish_zones.py`（全文，21 项）

```python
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

RENDER_VERSION = "1.3.0"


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
            d.mkdir()
            shutil.copyfile(FIXTURE, d / "design.json")
            for n in names:
                shutil.copyfile(FIXTURE, d / n)  # 内容无所谓：清单里的哈希与实际文件一致即可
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
        """coordinateSystem=board-local：原点平移到板框左下角；带 holes 的多边形洞内不覆盖。"""
        zf = self.tmp / "local.json"
        # 全部覆盖（board-local 0..40, 0..30）
        zf.write_text(json.dumps({"zones": [{"finish": "tin", "coordinateSystem": "board-local",
                                             "polygons": [{"ext": rect(-1, -1, 41, 31), "holes": []}]}]}), encoding="utf-8")
        out = self.tmp / "local"
        out.mkdir()
        r = run_render(["--design", FIXTURE, "--out-dir", out, "--finish", "enig", "--zones-file", zf,
                        "--ppmm", "14", "--render-ppmm", "14", "--quiet"])
        self.assertEqual(r.returncode, 0, r.stderr)
        rec = json.loads((out / "finish.json").read_text(encoding="utf-8"))
        self.assertEqual(rec["finishesUsed"], ["tin"])
        self.assertEqual(rec["zones"]["front"]["explicitZones"][0]["coordinateSystem"], "board-local")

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

    def test_20_watermark_ascii_fallback_and_bbox(self):
        from PIL import Image
        img = Image.new("RGB", (616, 476), (200, 200, 200))
        out, meta = finish_render._add_watermark(img)
        self.assertTrue(meta["applied"])
        self.assertEqual(meta["required"], True)
        self.assertEqual(meta["language"], "zh-CN")
        self.assertIn("MIXED-FINISH PREVIEW", meta["text"])
        x0, y0, x1, y1 = meta["bbox"]
        self.assertTrue(0 <= x0 < x1 <= 616 and 0 <= y0 < y1 <= 476)
        self.assertNotEqual(out.tobytes(), img.tobytes(), "水印应真的改了像素")
        # 小图（如 preview_real 211x281）自动折行
        small = Image.new("RGB", (151, 117), (247, 246, 242))
        out_s, meta_s = finish_render._add_watermark(small)
        self.assertTrue(meta_s["applied"])
        self.assertGreaterEqual(meta_s["lines"], 1)
        # 中文不可用 → ASCII 文案 + language=en
        real_load = finish_render._load_font
        def fake_load(size, cjk=True, paths=None):
            if cjk:
                return None, False
            return real_load(size, False, paths)
        with mock.patch.object(finish_render, "_load_font", side_effect=fake_load):
            out_a, meta_a = finish_render._add_watermark(img)
        self.assertEqual(meta_a["language"], "en")
        self.assertIn("NOT FABRICABLE ON JLC STANDARD", meta_a["text"])
        self.assertNotEqual(out_a.tobytes(), img.tobytes())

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


if __name__ == "__main__":
    unittest.main(verbosity=2)

```

### 文件 4/6：`docs/research/jlc-finish-mixing.md`（全文，重写后）

```markdown
# 嘉立创（JLCPCB）能否在同一块板上混用多种表面处理？——查证记录

> 查证日期：2026-12-18（Asia/Shanghai）。证据来自嘉立创 / JLCPCB 官方页面；**本次查证只读到网页文字，没有保存截图**，页面以后可能改版。
> 重要边界：本文只回答「嘉立创标准打样下，表面处理是不是整板选一种」这一件事。**它不核验**：某个工艺在你的层数 / 厚度 / 颜色 / 加急档位是否开放、价格多少、是否可下单。本仓库的 `fabcheck` 也只做 Gerber/DFM 检查，不核验工厂能力；三者不要混为一谈。

## 1. 结论（限本文证据范围）

- **嘉立创标准打样的表面处理是在整单上选一种，整板统一施工。** 我们没有找到任何嘉立创官方页面/官方回复说可以在同一块板上按区域分配 ENIG / HASL / OSP。官方帮助与官方问答给出的行为与「整板单一工艺」一致。
- 具体到用户设想的「金手指镀金、其余喷锡 / OSP」：官方帮助写明金手指只有选 ENIG 才是金，选 HASL 会被锡覆盖；官方问答里工作人员直接回复做不了「先喷锡、金手指保护后再镀金」。生产侧的说法是「N 款合拼作业」，外露铜要么喷锡、要么沉金。
- 因此，在本仓库里：**整板单一 finish 是「符合本项目所依据的标准打样约束」的预览形态；混合 finish 只能当示意**。`--finish-policy jlc-standard` 这个开关检查的是「本项目的单一表面处理约束」，不是「工厂已确认这个工艺可下单」。

## 2. 官方来源与原文

| # | 来源 | 原文 / 要点 | 证据强度 |
|---|---|---|---|
| E1 | [JLCPCB Help · Gold Fingers](https://jlcpcb.com/help/article/jlcpcb-gold-fingers)（帮助页，更新于 2026-11-10） | “Basically, only when ENIG is chosen, the fingers for your PCB will be with gold, if you choose HASL surface treatment, then it will be covered with tin.”（英文为页面正文摘录） | **直接原文**：金手指是否为金取决于整板选的表面处理；没有「金手指单独镀金、其余覆锡」的选项 |
| E2 | [嘉立创官方问答 · 金手指的板子，除了金手指镀金，其他焊盘可以选择不镀金吗？](https://m.jlc.com/portal/q1i31312.html)（2021-09-07） | 用户设想「先喷锡，金手指高温红胶带保护，喷完锡，金手指做镀金处理」；工作人员回复：**「嘉立创满足不了以上您说的工艺」**。同页官方回复另称：嘉立创采用「N 款合拼作业」，不上阻焊油时外露的铜皮/导线/焊盘「要么喷锡，要么沉金」；「目前不做镀金工艺，做沉金工艺」。 | **直接原文（2021 年口径）**：否定局部喷锡 + 金手指镀金，并给出合拼作业的原因。时效性需注意 |
| E3 | [嘉立创公告 · PCB 免费打样规则调整（q33i62511）](https://www.jlc.com/portal/q33i62511.html)（2026-08-07） | 页面为活动规则公告；标题与要点涉及「免费打样 OSP 全面替换有铅/无铅喷锡」。 | **要点转述**（非逐字）：说明免费档的表面处理是整档统一切换；具体条款以页面为准 |
| E4 | [嘉立创公告 · 6 层板 OSP 上线（q7i61353）](https://www.jlc.com/portal/q7i61353.html)（2026-05-29） | 要点：6 层板开放 OSP；更高层数的喷锡支持范围以公告为准。 | **要点转述**（非逐字） |
| E5 | [嘉立创 · 工艺流程 / 工艺能力总览](https://www.jlc.com/portal/vtechnology.html) | 页面按流程介绍工艺能力；本次读取未发现「同一块板分区域选不同表面处理」的选项或说明。 | **辅助**：动态页面，仅用于「未见支持」的反证检索，不作为逐字依据 |

旁证（不是嘉立创官方口径，只说明「选择性表面处理」在其他厂商/工艺里确实存在）：如 fastturnpcbs 等第三方博客介绍 selective / mixed surface finish（局部沉金 + 其余留白/喷锡）。这**不改变**嘉立创标准打样下整单一种工艺的结论，也说明如果你真要成品「金线 + 银线」，可能要走其他厂商或特殊工艺咨询，而不是在嘉立创标准打样下单页里选。

## 3. 逐项核对

| 同一块板上的组合 | 依据嘉立创官方页面 / 回复 | 依据 |
|---|---|---|
| 部分 ENIG + 部分 HASL | 官方无此选项；金手指随整板工艺走；官方回复做不了局部保护后单独镀金 | E1、E2 |
| ENIG + OSP 分区 / HASL + OSP 分区 | 未见任何官方支持说明；表面处理按整单选一种；外露铜要么喷锡要么沉金 | E1、E2、E3（要点） |
| 金手指镀硬金 + 其余沉金 | 2021 年官方回复称目前不做镀金、做沉金；金手指在 ENIG 下也是沉金 | E2（时效性注意） |
| 整板一种表面处理 + 图形开窗（有的地方露金属、有的地方被阻焊盖住） | **这是图形，不是混工艺**：整板仍是同一种表面处理 | E1 的行为与该模型一致 |
| 同一块板两种阻焊颜色 / 两种丝印颜色 | 不在本次查证范围；标准打样下单页按整板一个阻焊色，本仓库 `--mask` 也是整板一色 | 未作为证据引用，仅说明本仓库行为 |

## 4. 对 pcb-auto 的含义（不要把「策略通过」读成「可下单」）

1. `--finish-scheme solid --finish enig|hasl|osp|silver|tin`：整板单一表面处理的拟真预览。`--finish-policy jlc-standard` 是**本项目的单一表面处理约束检查**：它只接受 solid 且不带 `--zones-file`；混合 / 显式分区直接退 2 / `BAD_ARGS`。回执写 `finishPolicyConformance: "pass"`、`manufacturerCapability: "unverified"`——**工厂是否开放该工艺、该层数档位，请以下单页为准**；`fabcheck` 退 0 也只代表 Gerber/DFM 通过。
2. `--finish-scheme mixed`（`auto` 的别名）或 `--finish-scheme solid --zones-file ...`：只要最终**分配**给金属的工艺集合多于一种，就是「混合示意」：三张拟真预览加说明条（中文字体可用时中文，否则 ASCII 文案，回执 `annotation` 记录实际文字/语言/位置），`finish.json` 写 `feasibility: "not_fabricable_jlc_standard"`、`previewRepresentation: "mixed-preview"`，并输出 `preview_zones.png` / `zones.json` 说明每个区域用了什么。
3. 想要「金线 + 银白线」的观感而不做混合：整板 ENIG 时，银白可以用丝印白油近似（白油是油墨不是金属）；或者整板 HASL，金手指/金线用亮金色丝印近似——两者都不是金属镀层。**本仓库没有证据表明可以在嘉立创标准打样的一块板上同时得到两种金属表面处理。**
4. 本仓库的渲染器支持五种工艺 + flat 用于对比观感；`silver` / `tin` 是否在嘉立创某档位开放，本次**没有查证**，不要根据 `--list-finishes` 的存在推断可下单。

## 5. 复现 / 复核入口

- `python core/render/finish_render.py --list-finishes` → `schemes: ["solid","auto","mixed"]`、`policies: ["hypothetical","jlc-standard"]`、`zonePolicy`、`zonePolicyVersion`。
- `python core/render/finish_render.py --design D.json --out-dir OUT --finish enig --finish-scheme mixed --finish-policy jlc-standard` → 期望退 2；stderr 说明这是本项目的约束、工厂能力以下单页为准。
- `node cli/pcb.mjs charm img.png --out OUT --finish-scheme mixed --finish-policy jlc-standard --dry-run` → 期望 `BAD_ARGS`（exit 2）。
- 回执字段见 [docs/finish-rendering.md §11](../finish-rendering.md)。

```

### 文件 5/6：`docs/finish-rendering.md` 的 §11（v1.3 重写）

```markdown
## 11. 混合表面处理（v1.3.0，仅示意）

> 先读查证记录：[docs/research/jlc-finish-mixing.md](research/jlc-finish-mixing.md)。
> **本文只支持「嘉立创标准打样按整单选一种表面处理，整板统一施工」这一结论**（官方帮助：金手指只在选 ENIG 时镀金、选 HASL 则被锡覆盖；官方问答：工作人员回复做不了局部喷锡保护后再镀金）。所以：
> - 混合工艺在本仓库里**只作「假如能混」的观感示意**，不是可下单能力；
> - `--finish-policy jlc-standard` 是**本项目的单一表面处理约束检查**，通过它 ≠ 工厂确认该工艺可下单；`fabcheck` 只管 Gerber/DFM；工厂档位/层数/价格以下单页为准。

### 11.1 先说口径：三个「工艺」别混

| 回执字段 | 含义 |
|---|---|
| `baseFinish` | 请求的基准 / 兜底工艺（`--finish`）；`finish` 字段为兼容保留，等于它 |
| `finishesUsed` | 最终**分配**给金属几何的工艺集合（含被丝印或钻孔遮住的部分） |
| `visibleFinishesUsed` | 最终拟真画面里**实际可见**的金属工艺集合 |
| `effectiveFinish` | 仅在 `finishesUsed` 恰好一种时等于该工艺；多种或零种为 `null` |
| `appearance` | 按可见集合：`single` / `mixed` / `none` |
| `previewRepresentation` | `single-finish-preview` / `mixed-preview` / `legacy-preview` |
| `finishPolicyConformance` | 本次是否符合所选项目的策略（`hypothetical` 总是 pass；该字段不是工厂认证） |
| `manufacturerCapability` | 恒为 `unverified`——本工具不核验嘉立创是否开放该工艺 |
| `feasibility` | 视觉上出现 >1 种金属工艺（按 `finishesUsed` 保守判定）→ `not_fabricable_jlc_standard`；只出现一种 → `single_finish_preview`；flat → `legacy_flat_preserved` |
| `heightModel` | solid：`solid-single-height`；混合：`continuous-candidate-per-finish` |
| `finish` | 兼容字段 = `baseFinish`（**不再是**「本次画面的实际工艺」；看 `finishesUsed` / `effectiveFinish`） |

**水印/不可制造判定按 `finishesUsed`（分配集合）保守触发**：哪怕第二种工艺全被丝印/钻孔遮住，画面只有一种金属观感，仍算「混合示意」并打说明条、标 `not_fabricable_jlc_standard`——避免把藏起来的混配说成单工艺。反过来，`--finish-scheme solid --zones-file` 把全部金属覆盖成单一工艺（或自动分区只用到一种）时，是单工艺预览：不水印、`feasibility=single_finish_preview`、`appearance=single`。

### 11.2 用法

```bash
# 混合示意：自动分区（mixed 是 auto 的别名；--finish 此时是基准/兜底工艺）
node cli/pcb.mjs charm out/lion-girl-cutout.png --width 55 --layers 2 --mask "#2C4E8A" \
  --line-mode boundary --gold-dense 0.75 --preprocess=false \
  --finish enig --finish-scheme mixed --out out/charm-lion-girl-mixed

# 显式分区（mm；默认 design.json 原始坐标系，x 向右 y 向上；旧版本说的「原点=板框左下角」是错的）
# zones.json: {"zones":[{"finish":"hasl","name":"pads","coordinateSystem":"design","polygons":[[[x,y],...]]}]}
# 也支持 {"ext":[[x,y],...],"holes":[[[x,y],...]]} 带洞多边形；coordinateSystem 可设 "board-local"（原点=板框左下角）
node cli/pcb.mjs charm art.png --out OUT --finish-scheme solid --zones-file my-zones.json

# 策略拒绝（退 2 / BAD_ARGS）
node cli/pcb.mjs charm art.png --finish-scheme mixed --finish-policy jlc-standard --dry-run
python core/render/finish_render.py --design D.json --out-dir OUT --finish enig \
  --finish-scheme mixed --finish-policy jlc-standard
```

| 参数 | 取值 | 说明 |
|---|---|---|
| `--finish-scheme` | `solid`（默认）/ `auto` / `mixed` | `solid` 只做基准分配（可再被 `--zones-file` 覆盖）；`auto` / `mixed` 等价，用 `finish_zones.py` 逐块自动分区 |
| `--finish-policy` | `hypothetical`（默认）/ `jlc-standard` | `jlc-standard` 只接受 `solid` 且无 `--zones-file`；否则渲染器退 2、charm 参数阶段 `BAD_ARGS` |
| `--zones-file` | JSON 路径 | `{zones:[{finish, name?, coordinateSystem?, polygons:[...]}]}`；**先出现的优先**；只作用于开窗金属（gold）层；可与 `auto` 叠加（第一个显式分区覆盖自动结果，后续只吃未被认领的金属） |
| `--finish` | 六种之一 | 基准/兜底工艺；`flat` 只能配 `solid` 且不能带 `--zones-file` |

### 11.3 通用分区策略（`core/render/finish_zones.py`，`component-adjacency` v2.2.0）

输入只有 `design.json` 的几何栅格（`gold` / `silk` / `copper` / `pale` / `tab`）与**可见、互斥**的邻接图层（与渲染优先级一致：白油盖住有铜区、有铜区盖住无铜浅色区），不看原图颜色、不写死坐标；按**连通金属块**整块分配一种工艺（不在一条线上切碎，避免椒盐）。**角色是视觉启发式**（贴着哪个可见图层、是不是宽金属区、是不是挂环区），不是 DFM 的焊盘/受力识别，也不代表电气功能。

| 顺序 | 角色 | 判定 | 默认工艺 | 理由 |
|---|---|---|---|---|
| 1 | `ring` 挂环区 | 该块 ≥50% 像素落在挂孔焊盘半径 + 0.35mm 的圆内 | HASL | 挂孔周围那圈金属在视觉上最适合厚锡圆顶；是**视觉选择**，不是声称「焊环必须喷锡」 |
| 2 | `pad` 宽金属区 | ① 最大内切圆直径 `thick ≥ 1.2mm`；② 紧凑度 `fill = 4A/(π·thick²) ≤ 3.0`；③ 宽区域占比 `wideShare ≥ 0.35`（宽区域 = 以内切半径达标像素为核、向外恢复一个半径的开运算近似）。三条同时成立才算 | HASL | 实心圆盘 / 矩形焊盘上厚锡橘皮最出效果。只有 ① 会把粗长线、粗节点连细线也吞掉；② 挡住长粗线（`fill≈4L/(πw)`），③ 挡住「圆点连长细线」 |
| 3 | `main` 主轮廓 | 面积最大且 ≥ 2.0mm² 的连通块（若它已经是 ring/pad 则不再另设主轮廓，`mainComponent: null`） | ENIG | boundary 模式的最大块就是角色外轮廓 + 主结构线，给最出彩的沉金 |
| 4 | `silk` 贴白油细线 | 其余金属块外扩 0.30mm 环内，可见 `silk` 像素最多 | ENIG | 金线在白油（脸、毛、蕾丝）上对比最清晰 |
| 5 | `pale` 贴浅色阻焊细线 | 环内可见 `pale` 最多 | OSP | 暖铜在浅蓝高光块上做点缀 |
| 6 | `copper` 贴深色阻焊细线 | 环内可见 `copper` 最多 | HASL | 银白线在深蓝底上对比最强 |
| 7 | `base` 兜底 | 环内没有任何可见图层（`raw_total == 0`） | `--finish`（默认 enig） | 可预期、可重放 |

- **平票顺序显式固定**：`TIE_BREAK = ("silk", "pale", "copper")`，写进回执 `tieBreakOrder`，不依赖字典构造顺序。
- 每块只有一种工艺；`labels` 与 `role_map` 覆盖同一组金属像素。`roles` 面积为「自动角色图 × 最终工艺标签」的交集（被显式改写的区域保留其自动角色，例如白油下的宽金属被改成 OSP 后记为 `osp × pad`）。
- 阈值写进 `finish.json.zones.*.thresholds`（`padMinMm` / `padMaxFill` / `wideShareMin` / `ringMm` / `mainMinMm2`）；`S` 或阈值非有限数、负数等直接 `ValueError`（渲染器映射为退 2）。
- 两面独立计算；背面挂环仍用同一块板的通孔坐标（不镜像）。
- 想改分工：改 `finish_zones.py` 的 `DEFAULT_RULES` 或用 `--zones-file` 显式覆盖；**没有**要求「每种工艺都必须出现」，一张图只分到 2 种是正常结果。

### 11.4 产物与回执（v1.3.0）

| 文件 | 说明 |
|---|---|
| `preview_front.png` / `preview_back.png` / `preview_real.png` | 拟真预览；混合示意时**三张都**在画面上叠加说明条（`annotation.perFile` 记录实际文字、语言、行数、bbox、字号）。中文字体可用 → `MIXED-FINISH PREVIEW · 混合工艺示意 · 非嘉立创标准工艺`（`zh-CN`）；不可用 → ASCII `MIXED-FINISH PREVIEW - NOT FABRICABLE ON JLC STANDARD`（`en`）。小图自动缩字号/折行 |
| `preview_zones.png` / `preview_zones_back.png` | 分区示意图：金=ENIG、银白=HASL、铜橙=OSP、浅银=沉银、蓝灰=沉锡（`zoneLegend` 给出 RGB），不是拟真图 |
| `zones.json` | `schema: "finish-zones/2"`；`policy` / `feasibility` / `scheme` / `baseFinish` / `effectiveFinish` / `finishesUsed` / `visibleFinishesUsed` / `appearance` / `policyId` / `policyVersion` / `rules` / `thresholds` / `tieBreakOrder` / `roleSemantics` / `annotation` / `sides` |
| `finish.json` | 渲染回执（见 §5 与 §11.1）；`outputs.zones`（前分区图）、`outputs.zonesJson`（`{file, sha256, bytes}`）只在本次确实生成它们时出现 |
| `upstream_previews.json`（charm 写） | design 阶段刚结束时记下上游平涂三图的 sha256 与 `designSha256`；`flat` 只认与清单一致的三图 |

每面 `zones.front/back` 的内容：

- 自动或自动+显式：`policy: "component-adjacency"`、`policyVersion: "2.2.0"`、`rules`、`thresholds`、`tieBreakOrder`、`roleSemantics`、`goldComponents`、`totalAreaMm2`、`zones[].{finish, areaMm2, share, visibleAreaMm2, components, roles[{role, roleZh, areaMm2}]}`、`finishesUsed`、`visibleFinishesUsed`；`mainComponent` 在显式覆盖后按最终标签重算（被切成多种工艺时 `finish: null` 并给 `split`）。有显式覆盖时 `overridden: true`、`explicitZones` 列出名称/坐标系，并把覆盖前的自动决策原样保存在 `automatic`（不再冒充最终统计）。
- 纯显式（`scheme=solid` + `--zones-file`）：`policy: "explicit"`、`policyVersion: "1.3.0"`、`zones[].roles` 为空数组、`overridden: true`、`explicitZones`、`roleSemantics` 说明「纯显式分区没有自动角色」。
- `components` 是最终标签图里该工艺的 8 连通块数（按最终画面重算，不沿用覆盖前的数字）。

**水印失败不发布**：`_add_watermark` 失败会抛异常；渲染器退 2，不写任何图、不提交回执。整组产物（三张图 + 分区图 + `zones.json` + `finish.json`）先在内存备齐，再全部写到同目录临时文件，最后逐个 `os.replace`，**回执最后提交**。这保证正常失败（字体/磁盘/权限/编码）不会留下「无水印的混合图」或半份新产物；但它不是多文件事务：`os.replace` 阶段若被强行杀进程/断电，仍可能新旧混杂（见 §11.7）。成功切换到 solid/flat 后，旧的 `preview_zones*.png` / `zones.json` 会被清掉；`charm.json.outputs.previewZones/zonesJson` 只按本次 `finish.json.outputs` 且哈希匹配时收集。

`--finish flat` 的来源校验：charm 跑过 design 阶段会写 `upstream_previews.json`。`flat` 校验 `designSha256` 与三图 sha256：一致 → `legacySource: "upstream-design-stage"`；不一致 → 退 2（提示这三张图可能已被拟真渲染改写过，要回退就重跑 charm）；没有清单（例如独立调用 python 渲染器）→ 字节原样保留但 `legacySource: "unverified"` 并在 `legacyWarning` 里明说不能证明是上游平涂。无论哪种情况，`flat` 都**不改写**图像字节。

### 11.5 渲染高度模型（混合路径）

- `solid` 路径（含 `scheme=solid` + `--zones-file`？否——带 zones 走混合路径）：
  - 无 zones 的 solid：与 v1.0 同一算法、同一 RNG 调用顺序，只对整块 gold 求一次高度；`heightModel: "solid-single-height"`。
- 混合路径：`heightModel: "continuous-candidate-per-finish"`。
  1. 金属边界只由完整金属几何（`gold > 0.5`）决定：`d_gold = EDT(gold)`，**不把材质标签当金属边缘**；
  2. 每种实际出现的工艺用同一个 `d_gold` 生成自己的连续候选高度（HASL 圆顶+团块、ENIG 拉丝等，噪声仍只对该工艺生成、RNG 顺序固定）；
  3. 每种工艺的候选高度各自平滑求法线/AO，再用**该工艺的材质**只对属于它的像素着色（GGX 复杂计算从「每种工艺一次全图」降到「各自像素数」）；阻焊/丝印用共享的几何参考表面。
  - 效果：同一块连续铜/金走线被显式分区切成两半时，颜色/粗糙度在边界切换，但不会因为高度拼接求导多出一条假的几何沟槽或 AO 暗线；真实外边缘的 HASL 圆顶仍在（d_gold 在真实边缘归零）。
  - 这是「连续铜面上的材质与微表面比较」近似，不模拟真实选择性处理交界的镀层台阶、侧蚀或掩膜痕；HASL 的 `0.24mm` 级圆顶是视觉参数，**不是**工厂镀层厚度声明。
- v1.2 的混合路径是对每种工艺各自的 `EDT(该工艺标签)` 求高度再拼起来统一求导——会在**显式切分**的连续金属内部产生假沟槽；v1.3 已替换。自动分区按整块分配时不触发该问题。

### 11.6 确定性

- `seed = sha256(design.json 字节 + "|" + finish + "|" + VERSION + "|" + maskHex [+ "|" + salt])`；混合或带 zones 时 `salt = "<--seed 或空>|<scheme>|<zones 规范化 sha256>"`。噪声全由该种子驱动的 `numpy.random.default_rng` 产生。
- 同机、同环境、同版本、同输入与参数：两次运行**所有产物**（含 `zones.json`、`zones.png`）逐字节一致（有测试锁）。`VERSION` 进种子，所以改版本号会改变 solid 的噪声种子（与 v1.0/v1.2 非逐字节相同，但算法一致）；跨 numpy/Pillow 版本不作字节保证。
- `elapsedMs` 不进确定性对比。

### 11.7 局限与边界（诚实清单）

- **混合图不可据此下单**：`feasibility: not_fabricable_jlc_standard` 是保守标记；不要拿 `--finish-scheme mixed` 的图配 `fabcheck orderable=true` 当成可制造证据（Gerber 没变，仍是整板单一工艺的几何）。
- **`jlc-standard` 过 = 本项目的策略约束过**，不是工厂认证；银/锡等工艺开放情况未核验。
- **整组发布非事务**：正常失败不覆盖旧结果；但 `os.replace` 序列被强杀/断电时可能新旧混杂（未实现不可变运行目录 + 指针切换）。
- **水印是叠加在画面底部说明条**（占底部约 2mm 边距 / 小图会折行），不是另加页脚画布；极端宽高比或极小画幅（缩到 6px 仍放不下）会让混合渲染明确失败（退 2），不会静默出无水印图。
- **分区是视觉启发式**：centerline 等密集粗网格线稿里，`main` 可能是整张网 → 整板几乎全 ENIG（v2.2 实测：舞狮女孩 centerline 模式 ENIG 877.3mm² 含 main 873.5、HASL 23.3 贴深底细线、OSP 12.4 贴浅底细线；v2.0 曾因只看厚度把 98% 判成 HASL pad）。它不是「智能理解语义」，是规则可解释的启发式。
- **`preview_zones.png` 是色块示意**，按最终标签着色（不表现丝印遮挡）；拟真图才带水印。
- **交叉平台**：CJK 字体路径只列了 Windows / 常见 Linux / macOS 的若干位置；找不到时自动 ASCII 文案并记 `language: "en"`。

### 11.8 验证（2026-12-19 本机实测）

```bash
# 单元 + 集成（20 项）：分区策略、回执口径、水印/失败不发布、显式覆盖、flat 来源、清理
vendor/anime-pcb-charm/.venv/Scripts/python.exe -m unittest core/render/test_finish_zones.py -v
# 旧渲染器单测（11 项，确定性/ΔE/flat/非法参数）仍须全过
vendor/anime-pcb-charm/.venv/Scripts/python.exe -m unittest core/render/test_finish_render.py
node --test test/finish-render.test.mjs          # 7 项（含混合/CLI 参数）
node scripts/check-finish-gates.js               # 原闸门 17/17
node test/charm-gate.mjs && node test/cli-contract.mjs   # 21/21、25/25
```

实测（2026-12-19，同一台机器，`vendor/anime-pcb-charm/.venv` 的 python；分母/口径写清）：

- **舞狮女孩 55mm / 2 层 / mask `#2C4E8A` / `--line-mode boundary --gold-dense 0.75 --preprocess=false`**，v1.3.0 `--finish enig --finish-scheme mixed`：总开窗金属 **443.575 mm²**（495 块），`finishesUsed=[enig,hasl,osp]`、`visibleFinishesUsed=[enig,hasl,osp]`；ENIG **104.536 mm²**（`main` 98.096 + `silk` 6.44，36 块；可见 103.972）、HASL **300.158 mm²**（`ring` 2.101 + `copper` 298.057，381 块；可见 299.328）、OSP **38.881 mm²**（`pale`，78 块）；`heightModel=continuous-candidate-per-finish`；渲染 elapsed **30.3 s**（渲染器回执 `elapsedMs=30304`，含水印与写盘；同机 v1.2 约 37–39 s 仅是量级参考）。`mainComponent.index=2`。
- **同一设计 centerline 线稿**（`--line-mode centerline --gold-dense 0.65`，其余同上）v1.3.0：ENIG **877.286 mm²**（`main` 873.546 + `silk` 3.74，17 块）、HASL **23.344 mm²**（`copper`，82 块）、OSP **12.36 mm²**（`pale`，67 块）；elapsed **28.6 s**。对比 v2.0 曾报 HASL 896.819mm²（`pad` 873.546）——参数/策略改了，见 §11.9。
- **夹具** `test/fixtures/finish/design.json`（合成几何；v1.3.0，`ppmm=14, renderPpmm=14`）：总开窗 178.735mm²（8 块），`finishesUsed=[hasl,osp]`（benchmark：夹具里贴白油的细线四周是深色/浅色阻焊而非白油，自动策略没有把 ENIG 分给任何块，这是策略结果不是缺工艺）；HASL **151.974 mm²**（`ring` 4.959 + `pad` 147.015，4 块；可见 151.704）、OSP **26.760 mm²**（`pale`，4 块）；`mainComponent: null`（最大块先被判成 pad）；elapsed **1.2 s**。`annotation.perFile.preview_real.png`：`lines: 2, fontPx: 9, language: zh-CN`（小图自动折行）。
- 旧的 11 项单测与闸门 17/17 在 v1.3.0 下仍全过（ΔE 等读数见闸门日志；`version` 参与种子，所以 PNG 字节与 v1.2/v1.0 不同，属预期）。

### 11.9 变更文件与回滚（v1.1 → v1.3）

| 文件 | 角色 |
|---|---|
| `core/render/finish_zones.py` | 新增 v2.2.0：连通块级角色（挂环/宽金属三条件/主轮廓/可见邻接三分法/平票/兜底）、EDT 邻接、LUT 上色、`return_roles`、阈值校验 |
| `core/render/finish_render.py` | v1.3.0：mixed 别名、策略校验、水印（中文/ASCII/折行/失败即失败）、整组临时文件发布、`zones.json` schema 2、显式分区先到优先 + 板框局部坐标系 + holes、最终标签统一生成报告/可见统计、连续候选表面高度模型、逐像素着色、flat 来源校验、旧派生物清理 |
| `core/charm.mjs` / `core/ops.mjs` | `--finish` / `--mask-color` / `--finish-scheme` / `--finish-policy` / `--zones-file`；`upstream_previews.json` 写入；`outputs.previewZones/zonesJson` 按回执校验；CLI 参数表 |
| `docs/finish-rendering.md` | §1–§10 v1.0 原理；§11 v1.3 混合示意 |
| `docs/research/jlc-finish-mixing.md` | 嘉立创查证记录（证据强度分级） |
| `docs/review/*` | GPT-6.1 Sol × Lead 的迭代记录与决定 |
| 测试 | `core/render/test_finish_render.py`（11）、`core/render/test_finish_zones.py`（20）、`test/finish-render.test.mjs`（7）、`scripts/check-finish-gates.js` |

回滚：`--finish solid`（默认）回到整板单工艺；`--finish flat` 回到上游平涂（需来源清单）。代码回滚按上表文件逐轮回退；v1.3 的混合算法变更只在 `finish_render.py`，`finish_zones.py` v2.2 可独立替换为旧版（但回执/测试契约按版本对应）。

```

### 文件 6/6：`core/charm.mjs` 相对 `origin/main` 的 diff（含 upstream_previews / collectOutputs / 措辞）

```diff
diff --git a/core/charm.mjs b/core/charm.mjs
index 46beca8..cfc38fe 100644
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
+/** 表面处理策略：hypothetical（默认，允许混合示意；图带水印）；jlc-standard（本项目的单一表面处理约束；过策略 ≠ 工厂确认可下单）。 */
+const FINISH_POLICIES = ['hypothetical', 'jlc-standard']
+/** 本仓库自己的拟真渲染器（MIT；不属于上游 GPL 技能目录，不修改 vendor）。 */
+const RENDER_SCRIPT = join(REPO, 'core', 'render', 'finish_render.py')
 
 /**
  * `--tab-xy` 的合法形态：`x,y`，两个十进制数（可负、可带小数），逗号两侧空格随意。
@@ -785,6 +809,94 @@ function parseCharmArgs(args, root) {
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
+        '本项目 jlc-standard 表面处理约束（依据嘉立创标准打样的公开说明：官方帮助写明金手指只在选 ENIG 时镀金、选 HASL 则为锡；官方问答回复不支持局部喷锡保护后再镀金）'
+        + '要求整板只分配一种表面处理：--finish-policy jlc-standard 不能配 mixed/auto/--zones-file。'
+        + '这是本项目的策略检查，工厂是否开放你选的工艺/层数档位以下单页为准；本工具不核验工厂能力。',
+        { arg: 'finish-policy', value: finishPolicy, 'finish-scheme': finishScheme }),
+    }
+  }
+  if (finish === 'flat' && zonesFile) {
+    return {
+      error: invocationError('BAD_ARGS', '--finish flat 不能配 --zones-file（旧平涂不重绘，不能分区）',
+        { arg: 'zones-file', value: raw['zones-file'], finish }),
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
@@ -881,6 +993,11 @@ function parseCharmArgs(args, root) {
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
@@ -1034,6 +1151,14 @@ function buildStagePlan(conf, charmDir) {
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
@@ -1056,6 +1181,19 @@ function buildStagePlan(conf, charmDir) {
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
@@ -1108,6 +1246,7 @@ const STAGE_OUTPUTS = Object.freeze({
   design: ['design.json', 'preview_front.png', 'report.txt'],
   export: ['eda_payload.json'],
   gerber: ['charm-Gerber.zip'],
+  render: ['preview_front.png', 'preview_back.png', 'preview_real.png', 'finish.json'],
 })
 
 /**
@@ -1218,6 +1357,23 @@ function collectOutputs(outDir) {
     const f = join(outDir, name)
     return isFile(f) ? f : null
   }
+  // 渲染派生产物（分区图 / zones.json）以本轮提交的 finish.json.outputs 为准：
+  // 目录里残留的旧文件不算本次产物；哈希对不上也不收。
+  let fin = null
+  try { fin = JSON.parse(readFileSync(join(outDir, 'finish.json'), 'utf8')) } catch { fin = null }
+  const derived = (name, key) => {
+    const f = p(name)
+    if (!f || !fin || !fin.outputs || !fin.outputs[key]) return null
+    const ent = fin.outputs[key]
+    if (ent.file && ent.file !== name) return null
+    if (ent.sha256) {
+      try {
+        const actual = createHash('sha256').update(readFileSync(f)).digest('hex')
+        if (actual !== String(ent.sha256).toLowerCase()) return null
+      } catch { return null }
+    }
+    return f
+  }
   return {
     // 预清洗产物：关掉 preprocess 时它不存在 ⇒ null（不是空串，见上面的注释）。
     preprocessedImage: p('preprocessed.png'),
@@ -1225,6 +1381,10 @@ function collectOutputs(outDir) {
     previewFront: p('preview_front.png'),
     previewBack: p('preview_back.png'),
     previewReal: p('preview_real.png'),
+    previewZones: derived('preview_zones.png', 'zones'),
+    finish: p('finish.json'),
+    zonesJson: derived('zones.json', 'zonesJson'),
+    upstreamPreviews: p('upstream_previews.json'),
     report: p('report.txt'),
     edaPayload: p('eda_payload.json'),
     gerberZip: p('Gerber.zip'),
@@ -1506,7 +1666,7 @@ export async function charmOp(args = {}, opt = {}) {
   // 要去换图 / 换参数）还是「这一步根本没起来 / 超时」（⇒ 2，要修环境）的分岔口，
   // 与 design 完全同形 —— 所以不需要第二套退出码语义。
   let preprocessReading = null
-  for (const name of ['preprocess', 'design', 'export', 'gerber']) {
+  for (const name of ['preprocess', 'design', 'export', 'gerber', 'render']) {
     const spec = plan.find((s) => s.name === name)
     if (!spec) continue
     const { rec, r } = await execStage(ctx, spec)
@@ -1519,6 +1679,29 @@ export async function charmOp(args = {}, opt = {}) {
     }
     // 读数只在前一步成功、产物已验之后才取：失败路径的理由在 stderr，不在这些旁注里。
     if (name === 'preprocess') preprocessReading = parsePreprocessReadout(r.out)
+    if (name === 'design') {
+      /*
+       * 上游平涂三图此刻刚由 design 阶段写出，还没有被 render 的拟真渲染覆盖。
+       * 记下「当时的 design.json + 三张平涂图」的 sha256（upstream_previews.json），
+       * 之后 `--finish flat` 只认清单里哈希一致的三张图，免得把上一轮拟真渲染的图当平涂保留下单。
+       * 写失败不致命（flat 会退化成 legacySource=unverified + 警告），但这里能写就写。
+       */
+      try {
+        const shaOf = (f) => createHash('sha256').update(readFileSync(f)).digest('hex')
+        const previews = {}
+        for (const [key, fn] of [['front', 'preview_front.png'], ['back', 'preview_back.png'], ['real', 'preview_real.png']]) {
+          const fp = join(conf.outDir, fn)
+          if (!isFile(fp)) throw new Error(`design 阶段缺 ${fn}`)
+          previews[key] = { file: fn, sha256: shaOf(fp) }
+        }
+        writeFileSync(join(conf.outDir, 'upstream_previews.json'), JSON.stringify({
+          schema: 'charm-upstream-previews/1',
+          designSha256: shaOf(join(conf.outDir, 'design.json')),
+          previews,
+          writtenAt: new Date().toISOString(),
+        }, null, 2) + '\n')
+      } catch { /* flat 会报 legacySource=unverified；不阻断主流程 */ }
+    }
   }
 
   // 产物适配
@@ -1664,6 +1847,17 @@ export async function charmOp(args = {}, opt = {}) {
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
@@ -1673,12 +1867,18 @@ export async function charmOp(args = {}, opt = {}) {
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

```
