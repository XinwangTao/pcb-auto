# 拟真表面处理渲染（`charm --finish`）

> 一句话：`charm` 的预览不再只有平涂 —— 同一个阻焊油颜色在沉金 / 喷锡 / OSP 裸铜 / 沉银 / 沉锡下的实物观感不同，
> 新增的拟真渲染器把这种差别画出来，并保留 `--finish flat` 回到上游旧平涂。

实现层：[`core/render/finish_render.py`](../core/render/finish_render.py)（本仓库自己的渲染器，MIT）+
[`core/charm.mjs`](../core/charm.mjs) 的 `render` 阶段与回执。上游技能 `vendor/anime-pcb-charm` 是第三方
GPL-3.0、**不入库**，本次**一行没改**，仍然只以子进程方式调用；`--finish` 的上游口径见 §7。

## 1. 为什么平涂不够

上游的 `render_preview()` 按 `design.json` 的图层填固定颜色：阻焊只有「有铜深一档 / 无铜浅一档」，
所有开窗金属区都是同一个 `GOLD_C`（或 OSP 下的 `COPPER_C`）。它回答的是「哪些地方露了什么层」，
**不是「做出来长什么样」**：

- 同一块 `#2C4E8A` 蓝油，沉金焊盘是暖金镜面，喷锡是带厚锡圆顶和橘皮起伏的银灰亮锡，OSP 是哑光红棕裸铜，
  沉银是缎面亮银，沉锡是冷灰哑光 —— 实物一眼可辨，平涂却全画成同一块黄色 / 铜色；
- 阻焊本身有清漆高光与铜走线起伏，白油丝印是哑光白墨；平涂没有材质区分。

拟真渲染器只改**预览**：让它可区分、好看、接近真实打样观感；不改变几何、不改 Gerber、不参与「能不能下单」的判定。

## 2. 工艺注册表

`finish_render.py --list-finishes` 打印的即注册表（纯 JSON，真源在代码里）。`F0` 是线性 RGB 的基础反射率，
`roughness` / `metalness` 是 GGX 与菲涅尔的参数：

| id | 中文 | 观感 | F0（线性 RGB） | roughness | metalness |
|---|---|---|---|---|---|
| `enig` | 沉金 | 暖金镜面，平滑反射渐变 + 细拉丝高光 | ≈(0.95, 0.72, 0.25) | ≈0.18 | 1.0 |
| `hasl` | 喷锡 | 银灰亮锡，厚锡圆顶 + 橘皮团块起伏 | ≈(0.74, 0.75, 0.76) | ≈0.42 | 1.0 |
| `osp` | 裸铜 | 哑光红棕，细晶粒，无明显镜面高光 | ≈(0.62, 0.27, 0.10) | ≈0.58 | ≈0.85 |
| `silver` | 沉银 | 缎面亮银白，干净柔和反射 | ≈(0.87, 0.88, 0.87) | ≈0.28 | 1.0 |
| `tin` | 沉锡 | 冷灰哑光浅灰，细颗粒 | ≈(0.72, 0.74, 0.76) | ≈0.40 | 1.0 |
| `flat` | 旧平涂 | 不重绘：原样保留上游三张预览 | — | — | — |

![同一种阻焊色 #2C4E8A 在 ENIG / HASL / OSP / 沉银 / 沉锡下的拟真预览](media/finish-rendering-compare.png)

> 上图：`test/fixtures/charm-face.png` 经真实 `charm` 流程生成同一份 `design.json`（45 mm / 2 层 / `--mask "#2C4E8A"`），再分别用五种 `--finish` 渲染。同一蓝色阻焊，仅开窗金属（沉金 / 喷锡 / 裸铜 / 沉银 / 沉锡）的材质观感不同。

## 3. 用法

```bash
node cli/pcb.mjs charm art.png --finish hasl --mask "#2C4E8A"      # 喷锡；阻焊色照旧由 --mask 给上游
node cli/pcb.mjs charm art.png --finish osp --mask-color "#2C4E8A" # --mask-color 只覆盖渲染用的阻焊色
node cli/pcb.mjs charm art.png --finish flat                       # 回退旧平涂（渲染阶段仍写 finish.json）
node cli/pcb.mjs charm art.png --finish enig --finish-scheme mixed  # 混合工艺示意：同一块板自动分区用多种金属（带水印，非嘉立创标准可制造）
node cli/pcb.mjs charm art.png --finish enig --finish-scheme mixed --finish-policy jlc-standard  # 期望 BAD_ARGS 退 2
node cli/pcb.mjs charm art.png --finish enig --dry-run             # 只打印计划，能看到 render 阶段
node cli/pcb.mjs describe charm                                    # 参数真源
```

- `--finish`：`enig`（默认）/ `hasl` / `osp` / `silver` / `tin` / `flat`；不在列表里退 **2**（`BAD_ARGS`）。
- `--mask-color`：仅渲染用的阻焊色覆盖（hex，如 `"#2C4E8A"`）；不传时跟随 `--mask`，再没有就用 `design.json`
  的 `mask_hex`，都没有时默认 `#2C4E8A`。它**不改** `design.json` / 上游 `--mask` / Gerber 的阻焊开窗。
- 流水线顺序：`preprocess` → `design` → `export` → `gerber` → **`render`** → `fabcheck`。`render` 只依赖
  `design.json`（和 `--finish flat` 时已有的三张预览），因此 `--gerber=false` 时也照常执行。
- `--finish flat` **回退旧行为**：渲染器不重画三张 `preview_*.png`，只写 `finish.json`。

## 4. 渲染原理（简明）

1. **直接栅格化几何**：读 `design.json` 的 `board` / `gold` / `copper` / `pale` / `silk` / `tab`（以及可选的 `back`），
   不重新分割上游平涂图，也不改 vendor；在线性 RGB、`float32`、默认 2× 超采样（`renderPpmm=28`）下画出图层蒙版。
   图层优先级与上游一致：board → pale（无铜浅色阻焊）→ copper（有铜深色阻焊）→ gold（表面处理金属）→
   silk（白油）→ 挂孔（最后覆盖为背景）。背面与 `gold_front_only` 规则同上游。
2. **高度场 + 法线**：铜走线略微抬起、阻焊面略高于基材、白油再高一点、金属焊盘有厚度；喷锡另外用焊盘区域的
   **距离变换圆顶**（中心高、边缘低）+ 低频团块 / 橘皮噪声 + 轻微边缘不规则；其余工艺叠极细的拉丝 / 晶粒微纹理。
   高度场高斯平滑后由梯度算法线。
3. **光照**：固定主光 + 右侧补光；金属用 **GGX 高光 + Schlick 菲涅尔（F0 = 工艺注册表）+ 解析式影棚环境反射**
   （左上主柔光箱 + 右侧补光条 + 顶部宽条 + 天顶/地平线渐变，按反射向量采样，不是 HDRI）。
4. **阻焊与白油**：阻焊 = 介质漫反射 + 清漆高光（F0≈0.04），有铜区压暗加饱和、无铜区提亮降饱和，并保留清漆
   高光带与细微橘皮纹理；白油丝印是哑光白墨，带轻微颗粒与边缘阴影。**阻焊着色不随 `finish` 变**。
5. **色调映射与输出**：ACES 近似 → sRGB 编码 → 缩小到 `ppmm=14` px/mm 的 `preview_front.png` / `preview_back.png`，
   以及按 96 dpi 物理尺寸（宽 `max(80, round(size[0]/25.4*96))`）的 `preview_real.png`；背景 `(247,246,242)`。

只依赖 `numpy` + `Pillow`（`scipy` 若存在可加速，缺了回退纯 numpy）。`charm` 用技能目录 venv 的
`uv run --no-sync python` 调它，不新增运行时依赖。

## 5. 产物与回执

`render` 阶段在产物目录写（每个文件先写临时文件再 `os.replace`，**失败不会留下半成品或覆盖旧预览**）：

| 文件 | 内容 |
|---|---|
| `preview_front.png` / `preview_back.png` | 正面 / 背面拟真预览（`ppmm=14` px/mm；`flat` 时是上游原图） |
| `preview_real.png` | 按 96 dpi 物理尺寸缩放的预览（`flat` 时是上游原图） |
| `finish.json` | 渲染回执（见下） |
| `preview_zones.png` / `preview_zones_back.png` | 仅混合模式（`--finish-scheme mixed/auto` 或 `--zones-file`）：分区示意图，金=ENIG、银白=HASL、铜橙=OSP…（见 §11） |
| `zones.json` | 仅混合模式：`schema: finish-zones/1`，各工艺面积/占比/角色/阈值/策略/水印 |

`finish.json` 字段：

| 字段 | 含义 |
|---|---|
| `finish` | 请求的基准/兜底工艺 id（= `baseFinish`；`flat` 时为 `"flat"`）。v1.3 起混合时**不是**画面实际工艺，实际集合看 `finishesUsed` / `visibleFinishesUsed` / `effectiveFinish`（§11.1） |
| `renderer` / `version` | 渲染器标识与版本（`finish_render.py` / v1.6.0） |
| `seed` | 确定性种子（sha256 hex，算法见 §6） |
| `maskColor` | 本次渲染用的阻焊色（规范化 `#rrggbb`） |
| `ppmm` / `renderPpmm` | 预览像素密度（默认 14）/ 内部渲染密度（默认 28，即 2× 超采样） |
| `inputSha256` | `design.json` 字节的 sha256 |
| `outputs.front` / `.back` / `.real` | `{file, sha256, width, height}`，逐文件与磁盘实测一致 |
| `vendorDesignFinish` | 上游 `design.json` 里记的 `finish`（`enig` / `osp`；见 §7） |
| `scheme` / `policy` / `feasibility` | v1.3.0：`solid`（初始单工艺，可被 zones 覆盖）或 `auto`（自动分区）；策略 `hypothetical` / `jlc-standard`；`feasibility` 混合示意为 `not_fabricable_jlc_standard`、单工艺为 `single_finish_preview`、flat 为 `legacy_flat_preserved` |
| `finishesUsed` / `visibleFinishesUsed` / `appearance` / `effectiveFinish` | v1.6.0：最终**分配**的工艺集合（含被丝印/钻孔遮住的部分；solid 也按真实像素计数，零金属时为 `[]`）/ **可见**工艺集合（整数像素计数决定，不受面积舍入影响）/ 按可见集合的 `single`/`mixed`/`none` / `finishesUsed` 仅一种时为该工艺否则 `null` |
| `baseFinish` / `previewRepresentation` / `finishPolicyConformance` / `manufacturerCapability` / `heightModel` | v1.6.0：基准工艺 / `single-finish-preview` 或 `mixed-preview`（flat 为 `legacy-preview`）/ 是否满足本项目所选策略（非工厂认证）/ 恒 `unverified` / `solid-single-height` 或 `continuous-candidate-per-finish` |
| `annotation` / `watermark` | v1.6.0：水印是否必需、是否真的画上、实际文字/语言/位置/行数/bbox/字号（`perFile` 逐图）；`watermark` 为实际文字或 `null`；混合示意按 `finishesUsed`（分配集合）保守必需 |
| `materials` / `zoneLegend` | 用到的工艺（含 base）的材质参数 / 分区示意图配色 |
| `zones.front` / `zones.back` | v1.6.0：每面的分区报告（`policy` / `policyVersion` / `rules` / `thresholds` / `tieBreakOrder` / `roleSemantics` / `zones[].finish,areaMm2,visibleAreaMm2,share,components,roles` / `componentStats[].index,areaMm2,role,finish,thickMm,fill,wideShare` / `overridden` / `automatic` / `explicitZones` / `mainComponent`；见 §11.4） |
| `outputs.zones` / `outputs.zonesBack` / `outputs.zonesJson` | 本次确实生成分区图（前/背）/ `zones.json`（schema `finish-zones/2`）时才出现的元数据（sha256 / 尺寸或字节数）；`charm.mjs:collectOutputs` 按回执条目严格校验（条目为对象、file 匹配、sha256 为 64 位 hex 且等于磁盘字节、回执 `inputSha256` 等于同目录 `design.json`、`runId` 等于本轮 token）；回执 invalid/missing 时主预览与派生产物全部 null（见 §11.4 收集契约） |
| `runId` | v1.6.0：调用方（charm）生成的本轮随机 token（`--run-id`），只用于核对「这份回执是不是本轮写的」；不进种子、不影响画面；独立调用渲染器时为 `null` |
| `legacySource` / `legacyDesignSha256` / `legacyWarning` | v1.6.0 仅 `flat`：来源清单校验结果（`upstream-design-stage` / `unverified`）；是否与清单一致；无清单时的警告 |

`charm.json` 同步扩两处：`args.finish` / `args['mask-color']` 记录请求值；顶层 `finish` 对象带上 `requested`
（用户选的工艺）与 `finish.json` 的回执字段。`STAGE_OUTPUTS.render` 校验三张预览 + `finish.json` 四个文件齐全。
`charm` 的退出码语义不变（`0` / `1` / `2`）；`render` 阶段退出码 2（参数 / 输入 / 依赖问题）映射为信封 `MEASUREMENT_FAILED`（exit 2），其它非 0 按上游非 0 口径 exit 1。

## 6. 确定性

- `seed = sha256(design.json 字节 + finish id + 版本 + maskColor [+ --seed])`；`--seed` 是可选盐，不传时不含。
  噪声全部由该种子驱动的确定性 PRNG 产生，不用 Python 的 `hash()`、时间或系统随机。
- **同机、同环境（同 numpy / Pillow 版本）、同输入**：两次运行的 `preview_front/back/real.png` 的 SHA-256 完全一致
  （由测试与闸门重复运行比对，不靠自述）。
- **不承诺跨 numpy / Pillow 版本字节一致**：浮点 / 重采样实现随版本可能变；跨版本以回执里的 `version` 与重跑为准。

## 7. 上游映射：vendor 只认 `enig` / `osp`

上游 `pcb_charm.py` 的 `--finish` 是两值模型（`choices=["enig","osp"]`）。集成层不修改上游，按下表映射：

| 用户在 `charm` 选的 `--finish` | 传给上游 design 的 `--finish` | `design.json` 的 `finish` | 说明 |
|---|---|---|---|
| `osp` | `--finish osp` | `osp` | 裸开窗口径 |
| `enig` | 不传（上游默认 `enig`） | `enig` | 默认路径的计划与改动前一致 |
| `flat` | 不传（上游默认 `enig`） | `enig` | 平涂预览来自上游，渲染阶段原样保留 |
| `hasl` / `silver` / `tin` | `--finish osp` | `osp` | 走「非沉金 / 裸开窗」口径，避免上游按沉金券口径写说明 |

**如实说**：`hasl` / `silver` / `tin` 时 `design.json` 的 `finish` 记的是 `osp`（上游两值模型的限制）；
**用户选的工艺以 `finish.json` 的 `finish` 与 `charm.json` 的 `finish.requested` 为准**，`vendorDesignFinish`
只记录上游那一侧的值。

## 8. 验证（可复跑）

```bash
# Python 单测（确定性 / 字段 / ΔE / flat 保留字节 / 非法参数退 2 等；用技能目录 venv 的 python）
vendor/anime-pcb-charm/.venv/Scripts/python.exe core/render/test_finish_render.py
# 或（经 uv）
uv run --directory vendor/anime-pcb-charm python -m unittest discover -s ../../core/render -p "test_finish_render.py" -v

# Node 测试（渲染器 CLI + 产物 + dry-run 计划含 render 阶段）
node --test test/finish-render.test.mjs

# 闸门（环境预检、注册表、确定性、ΔE 断言、回执哈希、flat 保留字节；自带 --selftest 证明会红）
node scripts/check-finish-gates.js

# 真实 charm e2e（需要 uv + 技能目录；不需要 EDA）
node cli/pcb.mjs charm test/fixtures/charm-face.png --out _tmp/finish-e2e --finish enig --width 45 --layers 2 --mask "#2C4E8A"
echo EXIT:$?        # 期望 0
```

- 具体的 ΔE 读数、耗时、像素与哈希**由上述测试 / 闸门实测**；本文不抄没有 as-of 与分母的数字。
  要看实测值就自己跑并看回执 `finish.json` 的 `outputs.*.sha256 / width / height`。
- 夹具：合成几何在 [`test/fixtures/finish/design.json`](../test/fixtures/finish/design.json)（测试 / 闸门用，像素小、跑得快）；
  e2e 用 `test/fixtures/charm-face.png` 走完整上游链路。

实测（2026-12-18T11:06:38+08:00，夹具 `test/fixtures/finish/design.json`，mask `#2c4e8a`，分母：3 块 8×6 mm 焊盘内收 0.8 mm = 18360 px、3 块纯阻焊 ROI = 12740 px；命令 `node scripts/check-finish-gates.js`，17/17 通过）：焊盘 ROI 平均 CIE76 ΔE：enig↔hasl 33.68、enig↔osp 22.76、hasl↔osp 46.18；阻焊 ROI 平均 ΔE 0.28–0.29；焊盘 L* 标准差 enig 1.64 / hasl 13.81 / osp 1.64（非平色）。55 mm 挂件单次渲染约 13 s（同机、默认参数）。

## 9. 局限与边界

- **2D 拟真，不是 3D 渲染，更不是真实照片**：按几何栅格化 + 高度场着色；没有相机、透视、真实厚度与视角变化。
- **解析式影棚环境，不是 HDRI**：环境反射是数学构造的亮带 / 渐变，不保证与真实打样照片逐像素相近。
- **不改变几何与 Gerber**：只改三张预览并追加 `finish.json`；`fabcheck` 的结论与退出码仍只看产物本身，
  拟真预览好看**不等于**能下单。
- **上游说明文件的口径**：`hasl` / `silver` / `tin` 时 vendor 仍按 `osp` 写 `下单参数.txt` 与 `打样与免费券说明.txt`
  （见 §7）。**实际下单的表面处理以你选择的工艺为准**，不要照抄那两个文件的 OSP 字样。
- **性能与内存**：CPU（numpy）全幅渲染，耗时与内存随板面积、`renderPpmm` 增长；55 mm 默认参数的量级由闸门实测，
  本文不写未经复算的耗时。慢或内存紧时优先降 `renderPpmm`（如 14 = 1×）而不是改几何。
- **回滚**：`--finish flat` 保留上游平涂三图（旧行为），`finish.json` 仍会写；要完全回到改动前见 §10。
- **许可边界不变**：上游技能仍是 GPL-3.0、不入库；本仓库渲染器只读 `design.json` 与写自己产物目录，不修改 vendor。

## 10. 变更文件与回滚

本次拟真渲染涉及的变更：

| 文件 | 角色 |
|---|---|
| `core/render/finish_render.py` | 新增：渲染器主程序 |
| `core/charm.mjs` | 改：`--finish` / `--mask-color` 解析、`render` 阶段与产物校验、`charm.json` 的 `finish` 回执 |
| `core/ops.mjs` | 改：`charm` 参数表新增 `finish` / `mask-color` |
| `docs/finish-rendering.md` | 新增：本文 |
| `docs/README.md` | 改：导航加一行 |
| `README.md` | 改：charm 一节加一段入口 |
| 测试 / 闸门 / 夹具 | 新增：`core/render/test_finish_render.py`、`test/fixtures/finish/design.json`、`test/finish-render.test.mjs`、`scripts/check-finish-gates.js` |

回滚：

- **只想回到旧平涂预览**：命令加 `--finish flat`（或把默认改回 `flat`）；不改代码、不动几何与 Gerber。
- **代码回滚**：`git revert <对应提交>`，或把上表改动文件恢复到改动前版本。仓库里可能同时存在与本次无关的
  未提交改动（`README.md`、`core/ops.mjs` 等文件上都有），回滚时只针对本次相关文件，别整文件覆盖别人的改动。

## 11. 混合表面处理（v1.6.0，仅示意）

> 先读查证记录：[docs/research/jlc-finish-mixing.md](research/jlc-finish-mixing.md)。

![同一张板：整板单一表面处理 vs 混合工艺分区示意（仅渲染概念）](media/charm-lion-girl-mixed-compare.png)

*上图（v1.6.0 实跑输出）：①② 整板 ENIG / 整板 HASL（单一工艺，符合 jlc-standard 约束）；③ 混合工艺自动分区示意（带底部说明条）；④ 分区示意图（金=ENIG、银白=HASL、橙=OSP）。同一 design.json、同一噪声种子，只有 `--finish` / `--finish-scheme` 不同。混合仅示意，不可据此下单。*

![换一张图（charm-face.png）同一套规则直接出混合示意](media/charm-face-mixed-compare.png)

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
| `feasibility` | 分配了 >1 种金属工艺（按 `finishesUsed` 保守判定）→ `not_fabricable_jlc_standard`；分配集合 ≤1 种 → `single_finish_preview`（含零金属 solid：`finishesUsed=[]`、`appearance=none`、`effectiveFinish=null`）；flat → `legacy_flat_preserved` |
| `heightModel` | solid：`solid-single-height`；混合：`continuous-candidate-per-finish` |
| `finish` | 兼容字段 = `baseFinish`（**不再是**「本次画面的实际工艺」；看 `finishesUsed` / `effectiveFinish`） |
| `runId` | v1.5：调用方（charm）生成的本轮随机 token（`--run-id`），只写进回执用于「这份回执是不是本轮写的」；不进种子、不影响画面；独立调用渲染器时为 `null` |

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
| 2 | `pad` 紧凑宽金属区 | ① 最大内切圆直径 `thick ≥ 1.2mm`；② 紧凑度 `fill = 4A/(π·thick²) ≤ 3.0`；③ 宽区域占比 `wideShare ≥ 0.35`（宽区域 = 以内切半径达标像素为核、向外恢复一个半径的开运算近似）。三条同时成立才算 | HASL | 实心圆盘 / 近方形紧凑块上厚锡橘皮最出效果。只有 ① 会把粗长线、粗节点连细线也吞掉；② 挡住长粗线（`fill≈4L/(πw)`），③ 挡住「圆点连长细线」。**它不等于「矩形焊盘必命中」**：长矩形（如 1.25×3.6mm，fill≈3.67）、环形（厚度 t 时 fill≈4(Ro+Ri)/t）、C/L/十字形通常过不了 `fill≤3`；它们是 main 或按邻接分工。连续近似下半径≥0.6mm 的圆盘 `wideShare≈1`，两边≥1.2mm 的矩形 ≈ `1−(4−π)r²/(ab)`（1.25×3.6mm 约 0.93）。阈值是视觉启发式初值（在夹具与两张真实图上试出来的），不是 DFM 标准 |
| 3 | `main` 主轮廓 | 面积最大且 ≥ 2.0mm² 的连通块（若它已经是 ring/pad 则不再另设主轮廓，`mainComponent: null`） | ENIG | boundary 模式的最大块就是角色外轮廓 + 主结构线，给最出彩的沉金 |
| 4 | `silk` 贴白油细线 | 其余金属块的**环内像素**里可见 `silk` 最多。环内像素 = 不属于任何金属、到最近金属的距离 ≤ `ring_mm`、且**最近金属块就是本块**（Voronoi 归属：同时落在两块金属环内的背景像素只计给更近的那一块，不重复计数——这是对「每块外扩环」的近似，密集并行线稿里会出现「更近的邻块把中间丝印计走」） | ENIG | 金线在白油（脸、毛、蕾丝）上对比最清晰 |
| 5 | `pale` 贴浅色阻焊细线 | 同一环内像素里可见 `pale` 最多 | OSP | 暖铜在浅蓝高光块上做点缀 |
| 6 | `copper` 贴深色阻焊细线 | 同一环内像素里可见 `copper` 最多 | HASL | 银白线在深蓝底上对比最强 |
| 7 | `base` 兜底 | **剩余块**（未被 ring/pad/main 选中）的环内没有任何可见图层（`raw_total == 0`） | `--finish`（默认 enig） | 可预期、可重放。注意最大块即使无邻接也是 `main`，不会落 base |

- **平票顺序显式固定**：`TIE_BREAK = ("silk", "pale", "copper")`，写进回执 `tieBreakOrder`，不依赖字典构造顺序。
- 每块只有一种工艺；`labels` 与 `role_map` 覆盖同一组金属像素。`roles` 面积为「自动角色图 × 最终工艺标签」的交集（被显式改写的区域保留其自动角色，例如白油下的宽金属被改成 OSP 后记为 `osp × pad`）。
- 阈值写进 `finish.json.zones.*.thresholds`（`padMinMm` / `padMaxFill` / `wideShareMin` / `ringMm` / `mainMinMm2`）；`S` 或阈值非有限数、负数等直接 `ValueError`（渲染器映射为退 2）。
- `zones.*.componentStats` 逐块记录 `index/areaMm2/role/finish/thickMm/fill/wideShare`（展示精度 3 位小数，原始值未舍入参与判定）：用于回答「这块为什么是这个角色」，也是跨尺度复核的入口。它是**自动分配阶段**的逐块诊断：未被显式覆盖时在顶层；有 `--zones-file` 覆盖时只保留在 `automatic.componentStats`，最终归属看按最终标签重算的 `zones`。
- 跨栅格尺度注意：`thick` 由离散 EDT 估计（n 像素宽的轴对齐条带 `thick=2·ceil(n/2)/S`），1.2mm 阈值在 S=14 与 S=28 之间可能让个别近阈值块翻转角色；视觉启发式不承诺亚像素平移不变。
- 两面独立计算；背面挂环仍用同一块板的通孔坐标（不镜像）。
- 想改分工：改 `finish_zones.py` 的 `DEFAULT_RULES` 或用 `--zones-file` 显式覆盖；**没有**要求「每种工艺都必须出现」，一张图只分到 2 种是正常结果。

### 11.4 产物与回执（v1.6.0）

| 文件 | 说明 |
|---|---|
| `preview_front.png` / `preview_back.png` / `preview_real.png` | 拟真预览；混合示意时**三张都**在画面上叠加说明条（`annotation.perFile` 记录实际文字、语言、行数、bbox、字号）。中文字体可用 → `MIXED-FINISH PREVIEW · 混合工艺示意 · 非嘉立创标准工艺`（`zh-CN`）；不可用 → ASCII `MIXED-FINISH PREVIEW - NOT FABRICABLE ON JLC STANDARD`（`en`）。小图自动缩字号/折行 |
| `preview_zones.png` / `preview_zones_back.png` | 分区示意图：金=ENIG、银白=HASL、铜橙=OSP、浅银=沉银、蓝灰=沉锡（`zoneLegend` 给出 RGB），不是拟真图 |
| `zones.json` | `schema: "finish-zones/2"`；`policy` / `feasibility` / `scheme` / `baseFinish` / `effectiveFinish` / `finishesUsed` / `visibleFinishesUsed` / `appearance` / `policyId` / `policyVersion` / `rules` / `thresholds` / `tieBreakOrder` / `roleSemantics` / `annotation` / `sides`（每面含 `componentStats`） |
| `finish.json` | 渲染回执（见 §5 与 §11.1）；`outputs.zones`（前分区图）、`outputs.zonesBack`（背分区图）、`outputs.zonesJson`（`{file, sha256, bytes}`）只在本次确实生成它们时出现。`charm.mjs:collectOutputs` 对这些键**逐项严格校验**：必须是对象、`file` 等于约定文件名、`sha256` 为 64 位 hex 且与磁盘字节一致，并且 `finish.json.inputSha256` 等于同目录 `design.json` 的 sha256；主预览 `front/back/real` 同样按回执哈希校验（valid 时逐项校验；invalid 时主预览与派生产物全部 null；missing 仅显式 `allowWithoutReceipt` 才放主预览，见 §11.4 收集契约） |
| `upstream_previews.json`（charm 写） | design 阶段刚结束时记下上游平涂三图的 sha256 与 `designSha256`，并带 `method:"design-stage-isolated"`；`flat` 只认与清单一致的三图。**强来源的前提**：charm 在 design 开始前把旧三图 + 旧清单移进隐藏备份目录 `.upstream_old_<pid>_<ts>/`，所以根目录里存在的三图只可能是本轮 design 写出的。design 失败/缺产物时**尝试移回**（见 §11.7「来源证明的边界」：不保证完整恢复旧状态）；成功后丢弃备份。mtime 只作 sanity。独立调用 Python 渲染器没有清单 → `legacySource:"unverified"` |

每面 `zones.front/back` 的内容：

- 自动或自动+显式：`policy: "component-adjacency"`、`policyVersion: "2.2.0"`、`rules`、`thresholds`、`tieBreakOrder`、`roleSemantics`、`goldComponents`、`totalAreaMm2`、`zones[].{finish, areaMm2, share, visibleAreaMm2, components, roles[{role, roleZh, areaMm2}]}`、`componentStats`、`finishesUsed`、`visibleFinishesUsed`；`mainComponent` 在显式覆盖后按最终标签重算（被切成多种工艺时 `finish: null` 并给 `split`）。有显式覆盖时 `overridden: true`、`explicitZones` 列出名称/坐标系，并把覆盖前的自动决策原样保存在 `automatic`（不再冒充最终统计）。
- 纯显式（`scheme=solid` + `--zones-file`）：`policy: "explicit"`、`policyVersion: "<渲染器版本>"`（v1.6.0 起为 `"1.6.0"`；历史上是 `"1.3.0"`）、`zones[].roles` 为空数组、`overridden: true`、`explicitZones`、`roleSemantics` 说明「纯显式分区没有自动角色」。
- `components` 是最终标签图里该工艺的 8 连通块数（按最终画面重算，不沿用覆盖前的数字）。

**水印失败不发布**：`_add_watermark` 失败会抛异常；渲染器退 2，不写任何图、不提交回执。整组产物（三张图 + 分区图 + `zones.json` + `finish.json`）先在内存备齐，再全部写到同目录临时文件（**mkstemp 后立刻登记**，写中途失败也能清理），最后逐个 `os.replace`，**回执最后提交**。

**发布失败状态机（v1.5）**：替换前把每个目标的旧字节读进内存（旧时不存在记 None）；替换中任一 `os.replace` 抛 OSError 时，把已替换的文件按旧字节恢复、旧时不存在的删除、清理全部临时文件。错误信息里保留**真正失败的目标名**，并区分四种状态：

| state | 含义 | 目录状态 |
|---|---|---|
| `snapshot_failed` | 读某个旧文件的快照就失败（例如目标是个目录） | 未做任何替换，原有文件未被本函数改动 |
| `tmp_failed` | 写临时文件失败（磁盘满/不可序列化） | 未做任何替换，临时文件已清理 |
| `rolled_back` | 替换中失败，已按旧字节恢复（共恢复 N 个） | 旧字节全部恢复，临时文件已清理 |
| `rollback_failed` | 替换中失败且回滚也有失败项 | **目录可能新旧混杂，不要当成有效一组**；错误里列出失败目标与回滚失败项 |

回滚只恢复**字节**，不恢复权限/mtime/硬链接身份。`os.replace` 阶段被强杀/断电不会进入 except——见 §11.7。

**清理失败是可见警告（v1.5）**：新结果提交成功后，旧派生物（本次未产出的 `preview_zones*.png` / `zones.json`）的删除是 best-effort；某个 `unlink` 失败时新回执仍有效（`finish.json` 是唯一凭据，`collectOutputs` 只认回执里哈希一致的文件），但 stderr 会打印「警告：新结果已提交…但以下旧派生物清理失败、目录里仍可能残留旧文件：…」，不再静默成功。

**输入/输出冲突保护（v1.4）**：`--design` 或 `--zones-file` 若与任何写入/清理目标（三张预览、两张分区图、`zones.json`、`finish.json`）是同一文件身份（规范化路径相同或 `samefile`，涵盖硬链接/大小写别名），在**任何写入或清理之前**退 2，输入字节不被改动。`--design OUT/design.json`（与 out-dir 同目录但文件名不同）是安全的、允许的；`--zones-file OUT/zones.json` 这种同名冲突会被拒绝。成功切换到 solid/flat 后，旧的 `preview_zones*.png` / `zones.json` 会被清掉（失败则按上段警告）；`charm.json.outputs` 的渲染产物按下面的严格契约收集。

`elapsedMs` 是**发布前**的处理耗时（渲染、水印、分区图、PNG 编码、回执组装），不含 `os.replace` 发布与旧派生物清理。

**charm 侧收集契约（v1.5，`core/charm.mjs` 导出的 `collectOutputs(outDir, opts)`）**：

- `readFinishReceipt(outDir)` 三态：`missing`（没有 `finish.json`）/ `invalid`（坏 JSON、结构不对、`inputSha256` 不是 64 hex、同目录缺 `design.json` 或设计哈希对不上）/ `valid`。
- `valid`：三张主预览（front/back/real）与派生产物（zones/zonesBack/zonesJson）**都**按回执条目校验——条目必须是对象、`file` 等于约定文件名、`sha256` 为 64 位 hex 且等于磁盘字节；任一不满足 → 该产物为 `null`。
- `invalid`：主预览与派生产物**全部 `null`**（校验失败不放宽信任，不会因为回执坏了就退回存在性检查）。
- `missing`：默认也全部 `null`；仅当调用方显式传 `{ allowWithoutReceipt: true }`（兼容旧 out-dir / 只跑上游的调用方）时主预览退回存在性检查，派生产物仍为 `null`。
- `{ expectedRunId }`：给出时要求回执 `runId` 与之相等，否则视为 invalid。`charmOp` 把 render 阶段生成的 `runId` 传下去，所以正常 charm 成功路径证明的是「**本轮运行**写的回执」；直接调用 `collectOutputs(dir)` 不带 `expectedRunId` 时证明的是「**目录中当前自洽**的结果」，不是运行身份。
- 其余文件（design/preprocess/report/eda/gerber 等）不由渲染回执管辖，仍按存在性给出。

`--finish flat` 的来源校验：charm 跑过 design 阶段会写 `upstream_previews.json`。`flat` 校验 `designSha256` 与三图 sha256：一致 → `legacySource: "upstream-design-stage"`；不一致 → 退 2（提示这三张图可能已被拟真渲染改写过，要回退就重跑 charm）；没有清单（例如独立调用 python 渲染器）→ 字节原样保留但 `legacySource: "unverified"` 并在 `legacyWarning` 里明说不能证明是上游平涂。无论哪种情况，`flat` 都**不改写**图像字节。

### 11.5 渲染高度模型（混合路径）

- `solid` 路径（含 `scheme=solid` + `--zones-file`？否——带 zones 走混合路径）：
  - 无 zones 的 solid：与 v1.0 同一算法、同一 RNG 调用顺序，只对整块 gold 求一次高度；`heightModel: "solid-single-height"`。
- 混合路径：`heightModel: "continuous-candidate-per-finish"`。
  1. 金属边界只由完整金属几何（`gold > 0.5`）决定：`d_gold = EDT(gold)`，**不把材质标签当金属边缘**；
  2. 每种实际出现的工艺用同一个 `d_gold` 生成自己的连续候选高度（HASL 圆顶+团块、ENIG 拉丝等，噪声仍只对该工艺生成、RNG 顺序固定）；
  3. 每种工艺的候选高度各自平滑求法线/AO，再用**该工艺的材质**只对属于它的像素着色（GGX 复杂计算从「每种工艺一次全图」降到「各自像素数」）；阻焊/丝印用共享的几何参考表面。
  - 效果：同一块连续铜/金走线被显式分区切成两半时，颜色/粗糙度在边界切换，但不会因为高度拼接求导多出一条假的几何沟槽或 AO 暗线；真实外边缘的 HASL 圆顶仍在（d_gold 在真实边缘归零）。
  - 候选工艺只有一种时（例如 solid + zones 全覆成单一工艺）：直接复用已算出的 `_fields(h)`，不重复高斯/梯度着色场（v1.4）。真实噪声下各工艺候选表面的噪声本不相同，颜色边界两侧的法线会有细微差异——那是材质各自的微表面起伏，不是把材质标签当金属边缘造成的阶跃。
  - 这是「连续铜面上的材质与微表面比较」近似，不模拟真实选择性处理交界的镀层台阶、侧蚀或掩膜痕；HASL 的 `0.24mm` 级圆顶是视觉参数，**不是**工厂镀层厚度声明。
- v1.2 的混合路径是对每种工艺各自的 `EDT(该工艺标签)` 求高度再拼起来统一求导——会在**显式切分**的连续金属内部产生假沟槽；v1.3 已替换。自动分区按整块分配时不触发该问题。

### 11.6 确定性

- `seed = sha256(design.json 字节 + "|" + finish + "|" + VERSION + "|" + maskHex [+ "|" + salt])`；混合或带 zones 时 `salt = "<--seed 或空>|<scheme>|<zones 规范化 sha256>"`。噪声全由该种子驱动的 `numpy.random.default_rng` 产生。
- 同机、同环境、同版本、同输入与参数：两次运行的**图像与分区内容**（`preview_front/back/real.png`、`preview_zones*.png`、`zones.json` 的 sides/annotation/watermark）在测试锁定的字段上一致。`finish.json` 整体**不保证逐字节相同**：`elapsedMs` 每次不同，`runId` 每次由 charm 生成新 UUID（独立调用渲染器时 `runId` 恒为 `null`）。`zones.json` 顶层 `annotation.watermark` 等字段不含 `elapsedMs/runId`。`VERSION` 进种子，所以改版本号会改变 solid 的噪声种子（与 v1.0/v1.2 非逐字节相同，但算法一致）；跨 numpy/Pillow 版本不作字节保证。
- `elapsedMs` 不进确定性对比。

### 11.7 局限与边界（诚实清单）

- **发布不是强杀/断电安全的整组事务**：正常 OSError（目标被占用/权限）会按状态机回滚并恢复旧字节（有注入测试：空目录替换第 2 个失败、旧结果回执替换失败、回滚再失败），回滚失败时错误信息明确说目录可能混杂；`os.replace` 序列被强杀/断电时仍可能新旧混杂（未实现不可变运行目录 + 指针切换）。回滚只恢复字节，不恢复权限/mtime/硬链接身份。旧派生物清理失败会 stderr 警告但新结果仍有效（best-effort）。
- **混合图不可据此下单**：`feasibility: not_fabricable_jlc_standard` 是保守标记；不要拿 `--finish-scheme mixed` 的图配 `fabcheck orderable=true` 当成可制造证据（Gerber 没变，仍是整板单一工艺的几何）。
- **`jlc-standard` 过 = 本项目的策略约束过**，不是工厂认证；银/锡等工艺开放情况未核验。
- **来源证明的边界**：强来源（`legacySource:"upstream-design-stage"`）依赖 charm 在 design 前把旧三图移进隐藏备份目录 `.upstream_old_<pid>_<ts>/` 并**无并发写入**的受控编排（测试里只重写 front 的 design 拿不到清单）。design 失败/缺产物时 `restoreUpstreamPreviews` **尝试**移回旧图，但不保证完整恢复旧状态：① 恢复某张图的 `rename` 再失败 → 该图旧字节保留在备份目录、不删，stderr 与失败信封的 `upstreamRestore`（`failed[]` 含 `backup` 路径与错误）给出定位；② 根目录已有同名新图（design 部分写出后失败）→ 不覆盖新文件，旧字节保留在备份目录并在 `upstreamRestore.conflicts[]` 报告。备份目录在存在失败/冲突时保留，需手动取回；只有全部恢复成功才删空目录。旧来源清单保持撤销，不随文件恢复。进程若在 design 中途被杀，旧三图留在 `.upstream_old_*` 里（根目录缺图 → flat 退 2 或清单缺文件 → 不会误用）。mtime 检查是 −2s 容差的 sanity，不是安全边界。**独立调用 Python 渲染器的 flat 没有强来源证明**（无清单 → `unverified`）；旧版无 `method` 字段的清单仍按原哈希校验（向后兼容）。
- **collectOutputs 的语义**：带非空 `expectedRunId` 才是「本轮运行」——它优先于 `allowWithoutReceipt`：给出 `expectedRunId` 时回执缺失/非法/runId 不符一律视为 invalid，兼容开关不能绕过；不带 `expectedRunId` 时只证明「与当前 design 字节自洽」。`readFinishReceipt` 只有路径不存在才是 `missing`；`finish.json` 存在但不是普通文件（目录/不可读）归 `invalid`，`invalid` 时任何开关都不放行主预览。`missing` 仅在显式 `allowWithoutReceipt:true` 且未要求 runId 时放主预览（派生产物仍 null）。
- **分区与显示是视觉启发式**：`pad` 只认紧凑宽金属（见 §11.3）；跨栅格尺度近阈值角色可能翻转；**未完成**全面性能矩阵（1/3/5 工艺 × 稀疏/高覆盖 × 两档分辨率的分段计时与峰值内存）、**未自动证明**字体渲染可读性（只验证水印确实改像素、bbox 在画幅内、文本与语言元数据真实），只做了一次 `F==1` fields 复用与逐像素着色；上述均为已知局限，不构成性能或可读性承诺。
- **componentStats** 是自动阶段诊断：有显式覆盖时只在 `automatic.componentStats`，不要拿它当最终归属。
- **水印是叠加在画面底部说明条**（占底部约 2mm 边距 / 小图会折行），不是另加页脚画布；极端宽高比或极小画幅（缩到 6px 仍放不下）会让混合渲染明确失败（退 2），不会静默出无水印图。
- **分区是视觉启发式**：`pad` 只认「紧凑宽金属」（圆盘/近方形紧凑块）；长矩形、环形、C/L/十字形、细长带孔焊盘可能不命中而落 main 或按邻接分工。跨栅格尺度下近阈值块可能翻转。centerline 等密集粗网格线稿里，`main` 可能是整张网 → 整板几乎全 ENIG（v2.2 实测：舞狮女孩 centerline 模式 ENIG 877.3mm² 含 main 873.5、HASL 23.3 贴深底细线、OSP 12.4 贴浅底细线；v2.0 曾因只看厚度把 98% 判成 HASL pad）。它不是「智能理解语义」，是规则可解释的启发式。
- **`preview_zones.png` 是色块示意**，按最终标签着色（不表现丝印遮挡）；拟真图才带水印。
- **交叉平台**：CJK 字体路径只列了 Windows / 常见 Linux / macOS 的若干位置；找不到时自动 ASCII 文案并记 `language: "en"`。

### 11.8 验证（2026-12-19 本机实测，v1.6.0 复跑）

```bash
# 单元 + 集成（29 项）：分区策略、回执口径、水印/失败不发布、发布状态机、输入冲突、显式覆盖、flat 来源、清理、holes/board-local、单候选等价、componentStats 位置
vendor/anime-pcb-charm/.venv/Scripts/python.exe -m unittest core/render/test_finish_zones.py -v
# 旧渲染器单测（11 项，确定性/ΔE/flat/非法参数）仍须全过
vendor/anime-pcb-charm/.venv/Scripts/python.exe -m unittest core/render/test_finish_render.py
node --test test/finish-render.test.mjs          # 12 项（含 mixed/CLI 参数/collectOutputs 三态/runId/来源隔离/目录型回执/恢复失败保留备份）
node scripts/check-finish-gates.js               # 原闸门 17/17
node test/charm-gate.mjs && node test/cli-contract.mjs   # 21/21、25/25
```

实测（2026-12-19，同一台机器，`vendor/anime-pcb-charm/.venv` 的 python；分母/口径写清）：

- **舞狮女孩 55mm / 2 层 / mask `#2C4E8A` / `--line-mode boundary --gold-dense 0.75 --preprocess=false`**，v1.5.0 `--finish enig --finish-scheme mixed`：总开窗金属 **443.575 mm²**（495 块），`finishesUsed=[enig,hasl,osp]`、`visibleFinishesUsed=[enig,hasl,osp]`；ENIG **104.536 mm²**（`main` 98.096 + `silk` 6.44，36 块；可见 103.972）、HASL **300.158 mm²**（`ring` 2.101 + `copper` 298.057，381 块；可见 299.328）、OSP **38.881 mm²**（`pale`，78 块）；`heightModel=continuous-candidate-per-finish`；`elapsedMs` 见 `out/charm-lion-girl-mixed/finish.json`（发布前处理耗时；单次实测有波动，不构成性能承诺）。`mainComponent.index=2`。
- **同一设计 centerline 线稿**（`--line-mode centerline --gold-dense 0.65`，其余同上）v1.3.0：ENIG **877.286 mm²**（`main` 873.546 + `silk` 3.74，17 块）、HASL **23.344 mm²**（`copper`，82 块）、OSP **12.36 mm²**（`pale`，67 块）；elapsed **28.6 s**。对比 v2.0 曾报 HASL 896.819mm²（`pad` 873.546）——参数/策略改了，见 §11.9。
- **夹具** `test/fixtures/finish/design.json`（合成几何；v1.3.0 测值，`ppmm=14, renderPpmm=14`）：总开窗 178.735mm²（8 块），`finishesUsed=[hasl,osp]`；HASL **151.974 mm²**（`ring` 4.959 + `pad` 147.015，4 块；可见 151.704）、OSP **26.760 mm²**（`pale`，4 块）；`mainComponent: null`（最大块先被判成 pad）；elapsed **1.2 s**。`annotation.perFile.preview_real.png`：`lines: 2, fontPx: 9, language: zh-CN`（小图自动折行）。v1.4：舞狮女孩 front `bbox [324,1069,831,1106] fontPx 18 lines 1`；`real` 为 `2 行 fontPx 9`。
- e2e（**v1.6.0** 复跑，2026-12-19）：舞狮女孩 mixed exit 0、8 阶段全 0、`fabcheck.orderable=true`、`version=1.6.0`、回执 `runId` 非空、`warnings=[]`、`outputs` 含 `previewZones/previewZonesBack/zonesJson/upstreamPreviews`、`elapsedMs=31447`；分区数字与 v1.4/v1.5 相同（见上）。夹具脸 mixed exit 0、8 阶段全 0、`finishesUsed=[enig,hasl,osp]`、`elapsedMs=19315`、`warnings=[]`。舞狮女孩整板 ENIG（`--finish enig`，无 scheme）exit 0、8 阶段全 0、`orderable=true`、`finishesUsed=visibleFinishesUsed=[enig]`、`effectiveFinish=enig`、`elapsedMs=25646`、`outputs` 无 zones 系列。夹具脸 flat exit 0、`legacySource=upstream-design-stage`、`outputs` 无 zones 系列、`warnings=[]`。四条 e2e 的 `upstream_previews.json` 均为 `method=design-stage-isolated`、`previews={front,back,real}`，`out/` 下无 `.upstream_*` 残留。
- 旧的 11 项单测与闸门 17/17 在 v1.5.0 下仍全过（ΔE 等读数见闸门日志；`version` 参与种子，所以 PNG 字节与 v1.2/v1.0 不同，属预期）。

### 11.9 变更文件与回滚（v1.1 → v1.5）

| 文件 | 角色 |
|---|---|
| `core/render/finish_zones.py` | v2.2.0：连通块级角色（挂环/紧凑宽金属三条件/主轮廓/可见邻接三分法/平票/兜底）、EDT 最近块邻接、LUT 上色、`return_roles`、阈值校验、`componentStats` 逐块诊断 |
| `core/render/finish_render.py` | v1.5.0：mixed 别名、策略校验、水印（中文/ASCII/折行/统一 pad·gap 布局/失败即失败）、整组临时文件发布 + 替换失败回滚、输入/输出重名拦截、`zones.json` schema 2、显式分区先到优先 + board-local(平移 +minx,+miny) + holes、最终标签统一生成报告/整数计数可见集合（solid 空金属/全遮挡也按真实像素）、连续候选表面高度模型、逐像素着色、单候选复用 fields、flat 来源校验、旧派生物清理、`outputs.zonesBack`、`--run-id`/回执 `runId`、发布状态机（snapshot_failed/tmp_failed/rolled_back/rollback_failed + 失败目标名）、清理失败 stderr 警告 |
| `core/charm.mjs` / `core/ops.mjs` | `--finish` / `--mask-color` / `--finish-scheme` / `--finish-policy` / `--zones-file`；`upstream_previews.json` 原子写入 + **design 前隔离旧三图**（`isolateUpstreamPreviews`/`recordUpstreamManifest`/`restoreUpstreamPreviews`，失败撤旧清单并记 `UPSTREAM_MANIFEST` warning）；导出的 `collectOutputs` 三态回执 + `expectedRunId` + `allowWithoutReceipt`；`--run-id` 透传；CLI 参数表 |
| `docs/finish-rendering.md` | §1–§10 v1.0 原理；§11 v1.3 混合示意 |
| `docs/research/jlc-finish-mixing.md` | 嘉立创查证记录（证据强度分级） |
| `docs/review/*` | GPT-6.1 Sol × Lead 的迭代记录与决定 |
| 测试 | `core/render/test_finish_render.py`（11）、`core/render/test_finish_zones.py`（29）、`test/finish-render.test.mjs`（10）、`scripts/check-finish-gates.js` |

v1.6.0 复跑：`test_finish_zones.py` 29/29 OK（33.9s）、`test_finish_render.py` 11/11 OK（35.4s）、`node --test test/finish-render.test.mjs` 12/12 pass、`check-finish-gates.js` exit 0、`charm-gate.mjs` 21/21、`cli-contract.mjs` 25/25。

回滚：回到整板单工艺用 `--finish <enig|hasl|osp|silver|tin> --finish-scheme solid`（默认即是）；`--finish flat` 回到上游平涂（需来源清单）。代码回滚按上表文件逐轮回退；v1.3 的混合算法变更只在 `finish_render.py`，`finish_zones.py` v2.2 可独立替换为旧版（但回执/测试契约按版本对应）。
