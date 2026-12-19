# 图片 → 挂件（`charm`）—— 装饰性 PCB，不是第二条「画板」路径

> 这是 `pcb-auto` 的**第三条入口**：`idea-to-design` 吃一句话，`build` 吃设计 JSON，`charm` 吃**一张图**。
> 它产出的是 **0 器件装饰板**（铜 / 阻焊 / 丝印都是画出来的），所以「器件齐不齐、有没有网表」
> 这类问题在它这里不成立；但**能不能下单仍然只认 `fabcheck` 的退出码**，与其它入口同一条权威。

实现层：`core/charm.mjs`（MIT：技能目录解析、子进程编排、产物适配、`charm.json` 回执）+ `core/ops.mjs`
的 `charm` 信封。上游技能是第三方 **GPL-3.0**（Gitee `xuelianer1218/anime-pcb-charm`，作者挽洲），
**不入库**，只以子进程方式调用 —— 许可边界见 [NOTICE](../../../../NOTICE.md) §四。

## 用法

```bash
node cli/pcb.mjs charm art.png --width 55 --mask "#2C4E8A"
node cli/pcb.mjs charm art.png --width 55 --dry-run      # 只打印计划：零写盘、零子进程
node cli/pcb.mjs charm art.png --push                    # 灌进嘉立创 EDA 专业版（V4.1.70+）
node cli/pcb.mjs charm art.png --install                 # 技能目录缺失时从 Gitee clone 并 uv sync
node cli/pcb.mjs describe charm                          # 完整契约（参数 / 退出码 / 依赖）
```

**技能目录发现顺序**：`--charm-dir` > `PCB_CHARM_DIR` > `vendor/anime-pcb-charm` >
`~/.dsh/skills/anime-pcb-charm`。判据是目标目录里**同时**存在 `scripts/pcb_charm.py` 与 `pyproject.toml`
（只看目录名会把装了一半的目录当成可用）。

## 参数（kebab-case；`describe charm` 是唯一真源）

| 参数 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `image`（位置参数） | 是 | — | 输入图片（相对仓库根或绝对路径） |
| `--out` | 否 | `out/charm-<slug>-<YYYYMMDD-HHmmss>` | 产物目录 |
| `--width` | 否 | `55` | 成品主体宽度（mm） |
| `--mask` | 否 | 由上游按图推荐 | 阻焊底色，hex，如 `#2C4E8A` |
| `--finish` | 否 | `enig` | 表面处理工艺的拟真预览：`enig` 沉金 / `hasl` 喷锡 / `osp` 裸铜 / `silver` 沉银 / `tin` 沉锡 / `flat` 旧平涂（原样保留上游三图）。详见 [拟真工艺渲染](../../../../docs/finish-rendering.md) |
| `--mask-color` | 否 | 跟随 `--mask` / `design.json` | 仅渲染用的阻焊色覆盖 hex（如 `"#2C4E8A"`），不改 Gerber |
| `--finish-scheme` | 否 | `solid` | `solid` 基准单一工艺（可被 zones 覆盖）；`auto` / `mixed` 按 `core/render/finish_zones.py` v2.2 的通用策略把开窗金属自动分区（宽金属区/挂环/贴深色阻焊→HASL，主轮廓/贴白油→ENIG，贴浅色阻焊→OSP；视觉启发式）。只要最终分配 >1 种金属工艺就是**示意**：三张拟真预览加说明条、`finish.json` 写 `feasibility=not_fabricable_jlc_standard`、`previewRepresentation=mixed-preview`、`manufacturerCapability=unverified`（嘉立创标准打样按整单选一种表面处理） |
| `--finish-policy` | 否 | `hypothetical` | `hypothetical` 允许混合示意；`jlc-standard` = 本项目的单一表面处理约束，只接受 `solid` 且无 zones-file（配 mixed/auto/zones-file 退 2 BAD_ARGS）；过策略≠工厂确认可下单 |
| `--zones-file` | 否 | 空 | 显式分区 JSON `{zones:[{finish,name?,coordinateSystem?,polygons:[[[x,y],...]]}]}`（mm，默认 design.json 原始坐标 x 右 y 上；`coordinateSystem:"board-local"` 才以板框左下角为原点；polygons 支持 `{ext,holes}`）；**先出现的优先**，只作用于开窗金属；可叠加在 `auto` 上；`flat` 不能配 |
| `--layers` | 否 | `2` | `2` 或 `6` |
| `--gold-dense` | 否 | `0.65` | 沉金线稿的挖空强度：越大 = 金区越大，越小 = 线更细 |
| `--line-mode` | 否 | `auto` | `auto` / `skeleton` / `boundary` / `centerline` |
| `--back-image` | 否 | 不传 = 背面镜像正面 | 背面图路径（双面独立图案） |
| `--tab` | 否 | `auto` | `auto` / `left` / `right` / `none`（挂孔位置） |
| `--tab-xy` | 否 | 不传 = 由 `--tab` 决定 | 显式钉住挂孔中心，形如 `"32.9,7"`（mm；原点 = 图片左上角，y **向下**）。与 `--tab` 的 `left` / `right` / `none` **互斥**（同给会被拒）；`--tab auto` 偏了就改用它 |
| `--preprocess` | 否 | `true` | 设计前先跑上游 `preprocess.py`：去投影 / 水印并紧裁主体，产物 `<out>/preprocessed.png`，design 用该图；`--preprocess=false` 用原图（见下面「为什么默认先 preprocess」） |
| `--no-skin-silk` | 否 | `false` | 关掉上游默认的「肤色打白油」：卡通角色大片奶油色（肚子/脸）会印成一整块白油，预览上像挖空；开了它改归无铜浅色（透基材底色）。实测（2026-12-12，500×500 卡通图，`--line-mode boundary --gold-dense 0.75`，分母=整板 2678 mm²）白油 218 → 14 mm² |
| `--gerber` | 否 | `true` | 导出离线 `Gerber.zip` |
| `--fabcheck` | 否 | `true` | Gerber 出完后跑 `fabcheck`（依赖 `--gerber`） |
| `--push` | 否 | `false` | 灌进嘉立创 EDA 专业版（需要客户端在跑） |
| `--clear` | 否 | `false` | 与 `--push` 同用：先清空目标工程 |
| `--project` | 否 | 不传 | 与 `--push` 同用：新建工程名 |
| `--cli-path` | 否 | 自动探测 | `lceda-pro` 可执行文件路径 |
| `--charm-dir` | 否 | 见发现顺序 | 显式指定技能目录 |
| `--install` | 否 | `false` | 技能目录缺失时从 Gitee clone 到 `vendor/anime-pcb-charm/` 并 `uv sync` |
| `--dry-run` | 否 | `false` | 只解析路径与命令、打印计划；不执行、不写盘、不探活 `uv` |

## 产物

| 文件 | 是什么 |
|---|---|
| `preprocessed.png` | preprocess 的输出（`--preprocess` 默认开时才写）：去投影 / 水印 + 紧裁后的图，design 用的就是它 |
| `design.json` | 挂件几何（曲线 / 区域 / 配色） |
| `preview_front.png` / `preview_back.png` / `preview_real.png` | 正面 / 背面 / 拟真预览（`render` 阶段按 `--finish` 重画；`flat` 时是上游平涂原图） |
| `finish.json` | 拟真渲染回执：`finish`(=基准) / `baseFinish` / `effectiveFinish` / `finishesUsed`（分配） / `visibleFinishesUsed`（可见） / `appearance` / `previewRepresentation` / `finishPolicyConformance` / `manufacturerCapability` / `version` / `seed` / `maskColor` / `outputs` / `annotation`（水印实际文字/语言/bbox）/ `zones`；flat 另有 `legacySource` |
| `preview_zones.png` / `zones.json` | 自动或显式分区时生成：分区示意图（金=ENIG、银白=HASL、铜橙=OSP）与分区报告（`schema: finish-zones/2`，策略 `component-adjacency` v2.2）；`charm.json.outputs.previewZones/zonesJson` 只在本次回执列出且哈希一致时收集 |
| `upstream_previews.json` | design 阶段刚结束时写入的上游平涂三图来源清单（`designSha256` + 三图 sha256）；`flat` 只认清单一致的三图 |
| `report.txt` | 上游技能的量：成品尺寸、面积、曲线条数 |
| `eda_payload.json` | 灌进 EDA 的 payload（只有 `--push` 用） |
| `Gerber.zip` | 离线 Gerber 包（8 层 + 钻孔；文件头见下面第 2 条适配） |
| `board-manifest.json` | 板类声明：`boardClass: "decorative"` + `declaredAbsent` + 非空 `rationale` |
| `charm.json` | 回执：参数、每阶段命令与退出码、`outputs`、`compat`、`fabcheck`、`push` |

`board-manifest.json` 的契约（三种板类、`declaredAbsent` 能抑制什么、反作弊六条）在
[板类声明](../../../../docs/BOARD-MANIFEST.md)；本文只说明 `charm` 为什么用 `decorative`：
0 器件板按板类不需要 BOM / PnP / 网表 / PDF / 测试点，**声明只把这些从阻断降成 `notes`，不进 `passes`**。

## 两处集成适配（必须知道，否则会读成「伪造产物」）

1. **包名**：上游离线包叫 `<name>-Gerber.zip`，`fabcheck` 只认 `Gerber.zip` —— 集成层复制改名，
   原件保留。这不是「改了别人的产物」，只是补上本仓库的命名约定。
2. **空钢网层**：上游 0 器件板**不产钢网层**，而 `fabcheck` 要求 8 层齐全（`GTL/GBL/GTS/GBS/GTO/GBO/GTP/GKO`）。
   集成层补一个**只含文件头的合法空 `GTP`**（0 图元，文件名 `Gerber_charm_TopSteelPaste.GTP`），
   并写进 `board-manifest.json` 的 `rationale` 与 `charm.json` 的 `compat.addedLayers`。
   它声明的是「这一层确实为空」；**不是**伪造铜 / 阻焊 / 丝印。

## 为什么默认先 preprocess（第三处适配：设计前先洗图）

`--preprocess`（默认 `true`）在 design **之前**先跑上游的 `preprocess.py`：去投影 / 去水印、紧裁到主体，
产物落在 `<out>/preprocessed.png`，design 用的就是它；`--preprocess=false` 直接用原图。

**为什么默认开**：design 阶段是「照图找轮廓和配色」的，投影和水印也是像素 —— 先不洗，它们就会跟主体
一起参与描边与配色（上游 `preprocess.py` 存在的理由就是这个）。集成层不替它判断「哪些像素算主体」，
只负责按顺序调用、把读数写进回执。实测对照只有三行，每行都带命令 / as-of / 分母（输入同一张 500×500
`cute.jpg`：白底 + 左下灰色投影 + 右下角水印；分母 = 该次产物的整板面积）：

1. **默认**（preprocess 开）+ `--tab-xy "32.9,7"`，as-of **2026-12-12T09:54:35+08:00**
   （`_tmp/charm-real/def-xy/`）：成品 **55.90 × 60.68 mm**、挂孔 **(32.90, 7.00) mm**（顶部居中）、
   金区 **20.4 mm² = 1.09 %**（÷ 整板 1870 mm²）。
2. **推荐档**（再加 `--line-mode boundary --gold-dense 0.75 --no-skin-silk`），as-of **2026-12-12T09:53:31+08:00**
   （`_tmp/charm-real/opt-final/`）：同一尺寸、同一挂孔、金区 **90.6 mm² = 4.85 %**（÷ 整板 1870 mm²）
   —— 这是「金线更密」的那一档，**不是**默认开关的结果。
3. **不给 `--tab-xy`**（`--tab auto`，同一推荐档参数），as-of **2026-12-12T09:48:15+08:00**
   （`_tmp/charm-real/opt2/`）：成品 **55.90 × 58.45 mm**、挂孔 **(14.68, 50.15) mm**（左下），
   信封 `warnings` 出现 `charm.tab.not_top`（该次金区 90.4 mm² = 4.81 %，÷ 整板 1880 mm²）。

preprocess 的读数（三次独立运行一致）：输出 532×532，`preprocess.py` 打印的主体 bbox = **(22,24)–(453,477)**
（**原图坐标**；输出图另外带 16 px 留白，两套坐标别混用），`whitenedPx` = 0（涂白的边缘墨迹 0）。

**它仍然是上游的代码**：集成层只以子进程调用 `preprocess.py`，不重写图像处理 ——
GPL-3.0 边界与前面两处一样不变（技能目录不入库，见 [NOTICE](../../../../NOTICE.md) §四）。

## 退出码（三态，处置相反）

| 码 | 含义 | 处置 |
|---|---|---|
| 0 | 产物齐全；跑了 `fabcheck` 时它判可下单 | 继续 |
| 1 | **结论为否**：`design` / `export` / `gerber` 任一阶段非 0（图被拒或没转出产物），或 `fabcheck` `orderable=false`（有阻断）。**同一次里 1 与 2 都成立时报 1** | 读 `stages` 与 `fabcheck`，改图 / 改参数 / 改 `board-manifest.json` 的声明范围 |
| 2 | **没能测**：缺 `uv`、技能目录找不到且没给 `--install`、图片不存在 / 不是文件、超时或取消、**适配层没做成**（空 GTP 补包 / zip 追加 / 改名）、`fabcheck` 输出不可解析或它自己退 2、`--push` 失败 | 修环境或修调用；`error.code` 会告诉你是哪一类 |

**这与 `build` 同构：导出失败算结论（1），跑不起来算没量成（2）。** `--push` 失败归 2：已产出的文件
不删，`charm.json` 里写 `push.ok=false` 与 stderr 尾部；但同一次里 `fabcheck` 若有阻断，按
**1 优先于 2** 报 1。

## 边界：离线 vs EDA

- **`--gerber`（默认）是离线备选**：它出的 Gerber 能被 `fabcheck` 检查，但**不替代** EDA 的 DRC 与导出。
  上游自述推荐的主路线是把 payload 灌进嘉立创 EDA 专业版客户端（**V4.1.70+**，`--push`），
  再在 EDA 里做 DRC 与导出。
- **`--push` 不是默认路径，也没有在本机验证过完整灌板。** 探活失败（找不到可执行文件 /
  `lceda-pro doctor` 不过）与灌板阶段失败都归 **2**（"没能测"），**已产出的文件不删**，
  `charm.json` 里如实写 `push.ok=false` 与原始 stderr 尾部；同一次里 `fabcheck` 有阻断时按
  **1 优先于 2** 报 1。
- **不替代 `fabcheck`。** 能不能下单只认它的退出码；`charm` 只是把它的结论带回信封。
- **不证明任何挂件被制造过。** 与其它入口同一条免责：全部结论是文件层面的。

## 常见失败与处置

| 现象 | 原因 | 处置 |
|---|---|---|
| exit 2 `ENV_MISSING`（uv） | PATH 里没有 `uv` | 按 `nextAction` 装 `uv`；装完 `uv sync` 由 `--install` 或首次运行负责 |
| exit 2 `ENV_MISSING`（技能目录） | 四个候选位置都没有合法技能目录 | 看 `detail.searched`（试过的每条路径），加 `--install`，或手工 clone 到 `~/.dsh/skills/anime-pcb-charm/` |
| exit 2 `MISSING_INPUT` | `image` 不存在或不是文件 | 用相对仓库根的路径再试；**`--dry-run` 也会做这项检查** |
| exit 2 `ENV_MISSING`（`--push`） | 没有嘉立创 EDA 专业版可用的客户端 | 起 V4.1.70+ 客户端、**打开工程 + PCB 文档**；或去掉 `--push` 走离线 Gerber |
| exit 1（`fabcheck.orderable=false`） | 产物有阻断 | 读 `blockerIds` / `blockers`；先判断是不是「按板类不需要」（那属于 `board-manifest.json` 的声明范围），再决定改图还是改声明 |
| exit 1 但 `fabcheck.orderable=true` | `design` / `export` / `gerber` 阶段非 0 | 看 `stages` 里哪一段退出非 0：这是「图被拒 / 没转出产物」，属结论，不是环境问题 |
| `push.ok=false`（exit 2） | `--push` 阶段失败：EDA 侧没完成 | 产物保留；看 `charm.json` 的 `push` 与 stderr 尾部，修 EDA 侧再重跑 `--push`；若同一次 `fabcheck` 有阻断，按 **1 优先** 报 1 |
| `--dry-run` 什么都没产出 | 设计行为 | 它只打印 `plan.charmDir` 与 `plan.commands`；确认计划对了再去掉 `--dry-run` |
| 挂孔不在顶部（信封 `warnings` 里有 `charm.tab.not_top`） | `--tab auto` 在外形不对称（帽子 / 歪头 / 侧脸）或紧裁后主体偏移时会算偏 | 用 `--tab-xy "32.9,7"` 显式钉住（mm；原点 = 图片左上角，y 向下）；它与 `--tab` 的 `left` / `right` / `none` 互斥，二选一 |
| preprocess 误裁（主体被裁掉一块 / 该留的留丢了） | 上游把背景或细节当成要去的部分 | 加 `--preprocess=false` 用原图（图已自己洗过时也走这条）；两边都不满意就先手工出一张干净的图再传 |

## 实测（2026-12-11T22:19:33+08:00，本机）

- 输入 `test/fixtures/charm-face.png`（900×900 PNG 平涂卡通夹具），
  `--width 55 --layers 2 --mask "#2C4E8A"`：成品 **55.90 × 92.95 mm**；板 3923 mm²、
  沉金 19.2 mm²（= 19.2 ÷ 3923 = **0.49 %**）、白油 618 mm²、有铜 3157 mm²；
  线稿 1263 条曲线 / 5518 控制点。
- 随后 `node cli/pcb.mjs fabcheck <该产物目录>` → 退出 **0**（0 阻断 / 2 警告，
  分母 = 该目录这一批产物）。
- **`--push` 未跑**：本机没有完成过完整 EDA 灌板，别把本文读成「灌板已验证」。

## 可复跑验证（一条命令 + 一条复算）

```bash
node cli/pcb.mjs charm test/fixtures/charm-face.png --width 55 --layers 2 --mask "#2C4E8A"
echo EXIT:$?                                  # 期望 0
node cli/pcb.mjs fabcheck out/charm-<slug>-<时间戳>
echo EXIT:$?                                  # 期望 0（0 阻断 / 2 警告）
python -c "import zipfile,sys;print([n for n in zipfile.ZipFile(sys.argv[1]).namelist() if n.upper().endswith('.GTP')])" out/charm-<slug>-<时间戳>/Gerber.zip
```

最后一条应打印出那一层空 `GTP` —— 它在，才说明第 2 条适配真的生效，而不是被 `fabcheck` 跳过。
