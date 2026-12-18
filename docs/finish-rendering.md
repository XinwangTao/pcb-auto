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
| `finish` | 实际渲染工艺 id（`flat` 时为 `"flat"`） |
| `renderer` / `version` | 渲染器标识与版本（`finish_render.py` / 版本号） |
| `seed` | 确定性种子（sha256 hex，算法见 §6） |
| `maskColor` | 本次渲染用的阻焊色（规范化 `#rrggbb`） |
| `ppmm` / `renderPpmm` | 预览像素密度（默认 14）/ 内部渲染密度（默认 28，即 2× 超采样） |
| `inputSha256` | `design.json` 字节的 sha256 |
| `outputs.front` / `.back` / `.real` | `{file, sha256, width, height}`，逐文件与磁盘实测一致 |
| `vendorDesignFinish` | 上游 `design.json` 里记的 `finish`（`enig` / `osp`；见 §7） |
| `scheme` / `policy` / `feasibility` | v1.2.0：`solid`（整板单工艺）或 `auto`（混合分区）；策略 `hypothetical` / `jlc-standard`；`feasibility` 混合时为 `not_fabricable_jlc_standard` |
| `finishesUsed` / `materials` / `zoneLegend` | v1.2.0：本次实际用到的工艺、各自材质参数、分区示意图配色 |
| `zones.front` / `zones.back` | v1.2.0：每面的分区报告（`policy` / `policyVersion` / `rules` / `thresholds` / `zones[].finish/areaMm2/share/components/roles`） |
| `outputs.zones` / `outputs.zonesJson` | v1.2.0：混合模式下多出的分区示意图与 `zones.json` 元数据（sha256 / 尺寸或字节数） |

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
