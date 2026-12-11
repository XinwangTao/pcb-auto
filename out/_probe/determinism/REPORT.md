# 确定性探针 · out/ 历史产物首轮读数

> 本文件由 `test/determinism-probe.mjs` 生成，**不要手改**：所有数字都从 `out/` 现场算出，
> 与同目录 `readings.json` 一一对应。改口径请改探针，然后重跑。

- **as-of**：2026-12-09 15:40:21（扫描时刻，Asia/Shanghai / UTC+8）
- **扫描对象**：`D:\dsh\ws\pcb-auto\out` 快照（只读，未跑任何构建、未启动 EDA）
- **复跑**：`cd D:\dsh\ws\pcb-auto ; node test/determinism-probe.mjs`（退出码 1 = A 组不变键存在不一致，这是结论）
- **自检**：`node test/determinism-probe.mjs --selftest`（合成样本上分别验证「一致→0」「不一致→1」「跨版本→证据不足」「缺键→不一致」）
- **主结论口径**：只看**不变键**（语义读数 / 判据结论）。**应变键**（时间戳、版本 uuid、重试阶梯的尝试书）排除并逐条列出；**不定键**单列，不并入任何一边。见「判据三分类」一节。

## 分母 / 窗口 / 结论

| 项 | 值 |
|---|---|
| 分母 · out/ 顶层目录 | 348 个（其中 302 个是可解析的运行目录，46 个不是） |
| 分母 · 设计组（设计名+hash+设计快照 sha） | 110 组；≥2 次运行 39 组，只有 1 次 71 组 |
| 分母 · 配对 | 全配对 3445 对 = **受控配对 82 对**（同设计+同 pipeline3.js sha）+ 跨版本 2656 对 + 版本未知 443 对 + 至少一侧无 gate 数据 264 对 |
| 分母 · 键 | gate 键清单 77 个 = 不变键 66 + 应变键 10 + 不定键 1；受控配对里实际比过的键 75 个 |
| 分母 · A 组键比较 | 不变键 4555 次比较（其中 3563 次相同）；全部键 5294 次（含应变/不定，仅作对照） |
| 分母 · 运行完整度 | 缺 `_design.snapshot.json` 13 次；缺 `_run.json` 29 次；缺 `_gates.independent.json` 37 次；完全没有 gate 数据 13 次 |
| 窗口 · 运行时间 | 20261125-004304 → 20261208-104825（目录名时间戳，共 302 次运行） |
| 窗口 · 代码版本 | 133 个不同的 pipeline3.js sha；47 次运行没记录版本；pipeline3.js 字节数 227659 → 574534 |
| 窗口 · 同版本配对的间隔 | 中位 31 分钟，最大 7.50 小时（同版本配对共 82 对） |

### 结论（一行，以「不变键」为准）

**A 组 3/7 组全一致；A 组不变键一致率 78.22%（4555 次比较，76 对受控配对）；不变键出现不一致的配对 54/76 对；B 组不变键一致率中位 83%（6 对）；C 组 71 组因样本不足（只有 1 次运行）未参与；D 组 27 组有多次运行但 0 个受控配对（跨代码版本），同样未进入 A/B 分母。**

A 组判据：**不通过** —— 在 76 对「同设计 + 同代码版本」的显式摆放运行里，有 54 对出现**不变键**不一致（判据级键不一致 48 对）。这 54 对里，22 对能看到「预算耗尽/崩溃」痕迹，**32 对两侧都正常、产物里没有任何此类痕迹**（0 对因缺 `_run.json` 不可判）。逐条见「A 组不变键不一致项」，硬例子见前一节。

> **样本量警告**：A 组只有 7 组 / 76 对受控配对，n 很小。本节的百分比是「这批快照里这些配对」的读数，**不能**外推成「全库确定性 = 某个百分比」：它既不是「全库确定率」，也不能把它的反面读成「确定性 = 某百分比」的全库结论；它是「手上这 n 对里，语义读数重复了几次」的分母明确读数。

> 注：`A 组` = 设计 JSON 里 `_placement` 非空的**显式摆放**设计；`B 组` = 无 `_placement` 的自动布局设计（只报读数、不设阈值）；
> `C` = 组内 <2 次运行（样本不足，不进 A/B 分母）；`D` = 组内 ≥2 次运行但全部跨代码版本（可比性不足，同样不进 A/B 分母）。

### 和既有文档措辞的关系

- `docs/STATUS.md` 已知限制表写着「同一设计多次运行结果不完全一致」（证据 `NOTICE.md` §三）。**本报告不推翻这句话，也不声称已修复**；
  它做的是把这句话变成一个带分母的读数：**在这批快照、这些受控配对里，不一致出现在哪些键上、出现多少对、其中多少对能用「预算/崩溃」解释**。
- `NOTICE.md` §三 写「实测四次：3 次 0 叶子、1 次 7 叶子」。本报告在同一代码版本、同一设计快照的受控配对里复现到同类现象（例 1：`drcPassed` true→false、`drcLeafCount` 0→7），
  并补上那条措辞没有的分母（多少对里出现多少次）。两者不冲突。
- 本报告**不**给出「确定性百分比」这种全库判据，也不会把 A 组的组级比例当成项目级结论 —— 见上面的样本量警告与「这不证明什么」。

## 判据三分类（排除清单，这是本报告的判据边界）

把每个 gate 键按**语义**分三类，分类只看键的含义，不看它在数据里是否真的变过（否则就是用结果反推判据）：

| 分类 | 键数 | 判据地位 | 判定依据 |
|---|---|---|---|
| 不变键 | 66 | **进判据**：一处不同 = 该配对不一致 | 语义读数 / 结论（DRC 叶子数、违例数、网表不一致数、各闸门 bool、清单内容…） |
| 应变键 | 10 | **排除**：按设计就该变 | 时间戳、工程/代码版本身份、重试阶梯的尝试书（第 N 次尝试 / 命中哪一档 / 那一档的板尺寸） |
| 不定键 | 1 | **单列**：不并入任何一边 | 分不清差异是语义变化还是字节里内嵌的时间戳/UUID |

### 被排除的「应变键」（逐条列，带理由）

| 依据 | 键 |
|---|---|
| 时间戳：每次落盘必然不同 | —（这些字段不进 gates 比较，见下方元字段表） |
| 工程/代码版本身份：uuid、sha、mtime 每次不同（pipelineRev.sha 另作「同代码版本」分层变量用） | —（这些字段不进 gates 比较，见下方元字段表） |
| 重试阶梯的尝试书：第 N 次尝试 / 命中哪一档 / 那一档的板尺寸，由循环位置决定（不是设计属性） | `indep.boardAreaMil2`、`indep.healPlans`、`indep.healPlans.guardApplies`、`indep.healPlans.healPlanSkipped`、`indep.healPlans.note`、`indep.healPlans.plannedCount`、`indep.healPlans.skipped`、`indep.healPlans.tried`、`indep.healPlans.triedCount`、`indep.strategy` |

另有 4 个**元字段根本不进 gates 比较**，但同样属于「按设计就该变」，单独量化以便排除可审计：

| 元字段 | 依据 | 可比次数 | 不同次数 | 相同率 |
|---|---|---|---|---|
| `projectUuid` | NOTICE §三 记载的工程 UUID（每次不同） | 2715 | 2715 | 0% |
| `generatedAt` | _run.json 落盘时刻 | 2715 | 2715 | 0% |
| `elapsedMs` | 跑批耗时 | 2715 | 2715 | 0% |
| `indepGeneratedAt` | _gates.independent.json 落盘时刻 | 2753 | 2753 | 0% |

> 这些字段差异率再高也不进 A 组判据：把它们算成不确定性，等于把时钟和 uuid 算成缺陷。
> 它们被单独量化，是为了让本报告和 `NOTICE.md` §三 的既有说法对齐，而不是绕开它。

### 单列的「不定键」（不并入上面任何一边）

| 键 | 为什么分不清 |
|---|---|
| `run.gates.addExports` | 导出文件的字节尺寸：可能反映几何差异，也可能只是 STEP/ZIP 内嵌时间戳/UUID 造成的长度差 —— 分不清，不并入任何一边 |

## 键清单（实测取到的，不假设键名）

键一律从 `_run.json.gates` 与 `_gates.independent.json` 两个文件里取，拍平成 leaf 路径后加前缀（`run.gates.` / `indep.`）。
本轮共取到 **77** 个键。「携带运行数」= 有多少次运行带这个键；「判据分类」才决定它进不进判据。

| 键 | 来源 | 携带运行数 | 判据分类 | 细类 |
|---|---|---|---|---|
| `indep.boardAreaMil2` | _gates.independent.json | 265 | varying（应变键） | plan |
| `indep.exitCode` | _gates.independent.json | 208 | invariant（不变键） | verdict |
| `indep.exitWhy` | _gates.independent.json | 208 | invariant（不变键） | content |
| `indep.finalOk` | _gates.independent.json | 265 | invariant（不变键） | verdict |
| `indep.gates.artifactsFormat` | _gates.independent.json | 265 | invariant（不变键） | verdict |
| `indep.gates.deliverableDocs` | _gates.independent.json | 265 | invariant（不变键） | verdict |
| `indep.gates.drcIndependent` | _gates.independent.json | 265 | invariant（不变键） | verdict |
| `indep.gates.drcIndependentNote` | _gates.independent.json | 213 | invariant（不变键） | verdict |
| `indep.gates.fabcheck` | _gates.independent.json | 265 | invariant（不变键） | verdict |
| `indep.gates.pipelineSelfOk` | _gates.independent.json | 265 | invariant（不变键） | verdict |
| `indep.gates.verifyArtifacts` | _gates.independent.json | 265 | invariant（不变键） | verdict |
| `indep.healPlans` | _gates.independent.json | 10 | varying（应变键） | plan |
| `indep.healPlans.guardApplies` | _gates.independent.json | 204 | varying（应变键） | plan |
| `indep.healPlans.healPlanSkipped` | _gates.independent.json | 204 | varying（应变键） | plan |
| `indep.healPlans.note` | _gates.independent.json | 204 | varying（应变键） | plan |
| `indep.healPlans.plannedCount` | _gates.independent.json | 204 | varying（应变键） | plan |
| `indep.healPlans.skipped` | _gates.independent.json | 204 | varying（应变键） | plan |
| `indep.healPlans.tried` | _gates.independent.json | 204 | varying（应变键） | plan |
| `indep.healPlans.triedCount` | _gates.independent.json | 204 | varying（应变键） | plan |
| `indep.reachedFinal` | _gates.independent.json | 265 | invariant（不变键） | verdict |
| `indep.strategy` | _gates.independent.json | 255 | varying（应变键） | plan |
| `run.gates.addExports` | _run.json.gates | 115 | indeterminate（不定键） | artifact |
| `run.gates.addExportsOk` | _run.json.gates | 115 | invariant（不变键） | count |
| `run.gates.addExportsTotal` | _run.json.gates | 115 | invariant（不变键） | count |
| `run.gates.antennaKeepout` | _run.json.gates | 42 | invariant（不变键） | other |
| `run.gates.antennaKeepout.allowSeen` | _run.json.gates | 174 | invariant（不变键） | other |
| `run.gates.antennaKeepout.box` | _run.json.gates | 175 | invariant（不变键） | other |
| `run.gates.antennaKeepout.built` | _run.json.gates | 175 | invariant（不变键） | other |
| `run.gates.antennaKeepout.intruders` | _run.json.gates | 175 | invariant（不变键） | other |
| `run.gates.antennaKeepout.layer` | _run.json.gates | 175 | invariant（不变键） | other |
| `run.gates.antennaKeepout.overhangDetail` | _run.json.gates | 174 | invariant（不变键） | other |
| `run.gates.antennaKeepout.overhangMil` | _run.json.gates | 175 | invariant（不变键） | other |
| `run.gates.antennaKeepout.padsInBox` | _run.json.gates | 172 | invariant（不变键） | other |
| `run.gates.antennaKeepout.padsInBoxSample` | _run.json.gates | 172 | invariant（不变键） | other |
| `run.gates.antennaKeepout.ruleType` | _run.json.gates | 175 | invariant（不变键） | other |
| `run.gates.artifacts` | _run.json.gates | 266 | invariant（不变键） | count |
| `run.gates.clearanceRevertDangling` | _run.json.gates | 266 | invariant（不变键） | count |
| `run.gates.clearanceRevertOk` | _run.json.gates | 266 | invariant（不变键） | verdict |
| `run.gates.copperVoids.built` | _run.json.gates | 203 | invariant（不变键） | other |
| `run.gates.copperVoids.declared` | _run.json.gates | 203 | invariant（不变键） | other |
| `run.gates.copperVoids.list` | _run.json.gates | 203 | invariant（不变键） | content |
| `run.gates.copperVoids.skipped` | _run.json.gates | 203 | invariant（不变键） | other |
| `run.gates.drcLeafCount` | _run.json.gates | 266 | invariant（不变键） | count |
| `run.gates.drcPassed` | _run.json.gates | 265 | invariant（不变键） | verdict |
| `run.gates.drcTotalCount` | _run.json.gates | 266 | invariant（不变键） | count |
| `run.gates.envFaultList` | _run.json.gates | 210 | invariant（不变键） | content |
| `run.gates.envFaults` | _run.json.gates | 210 | invariant（不变键） | count |
| `run.gates.errorList` | _run.json.gates | 214 | invariant（不变键） | content |
| `run.gates.errors` | _run.json.gates | 266 | invariant（不变键） | count |
| `run.gates.exportsOk` | _run.json.gates | 266 | invariant（不变键） | count |
| `run.gates.exportsTotal` | _run.json.gates | 266 | invariant（不变键） | count |
| `run.gates.imported` | _run.json.gates | 266 | invariant（不变键） | verdict |
| `run.gates.layoutState` | _run.json.gates | 266 | invariant（不变键） | verdict |
| `run.gates.mismatches` | _run.json.gates | 266 | invariant（不变键） | count |
| `run.gates.netlistFinal.components` | _run.json.gates | 115 | invariant（不变键） | count |
| `run.gates.netlistFinal.list` | _run.json.gates | 115 | invariant（不变键） | content |
| `run.gates.netlistFinal.listSample` | _run.json.gates | 110 | invariant（不变键） | content |
| `run.gates.netlistFinal.measurable` | _run.json.gates | 116 | invariant（不变键） | count |
| `run.gates.netlistFinal.mismatches` | _run.json.gates | 115 | invariant（不变键） | count |
| `run.gates.netlistFinal.source` | _run.json.gates | 116 | invariant（不变键） | content |
| `run.gates.netlistFinal.why` | _run.json.gates | 1 | invariant（不变键） | content |
| `run.gates.outlineOk` | _run.json.gates | 266 | invariant（不变键） | verdict |
| `run.gates.placementMode` | _run.json.gates | 217 | invariant（不变键） | verdict |
| `run.gates.placementOk` | _run.json.gates | 217 | invariant（不变键） | verdict |
| `run.gates.placements` | _run.json.gates | 40 | invariant（不变键） | plan |
| `run.gates.placements.maxErrMil` | _run.json.gates | 177 | invariant（不变键） | plan |
| `run.gates.placements.missed` | _run.json.gates | 177 | invariant（不变键） | plan |
| `run.gates.placements.moved` | _run.json.gates | 177 | invariant（不变键） | plan |
| `run.gates.placements.notFound` | _run.json.gates | 177 | invariant（不变键） | plan |
| `run.gates.placements.requested` | _run.json.gates | 177 | invariant（不变键） | plan |
| `run.gates.pouredCount` | _run.json.gates | 266 | invariant（不变键） | count |
| `run.gates.pourRebuildOk` | _run.json.gates | 266 | invariant（不变键） | verdict |
| `run.gates.routeRecovered` | _run.json.gates | 263 | invariant（不变键） | verdict |
| `run.gates.routeState` | _run.json.gates | 266 | invariant（不变键） | verdict |
| `run.gates.schDrcErrors` | _run.json.gates | 266 | invariant（不变键） | count |
| `run.gates.warnList` | _run.json.gates | 214 | invariant（不变键） | content |
| `run.gates.warns` | _run.json.gates | 214 | invariant（不变键） | count |

## A 组（显式摆放）· 不变键读数

- A 组设计 **21** 个（组内全部运行的 `_placement` 非空）；其中 **7** 个存在受控配对，**76** 对。
- **不变键一致率 78.22%**（4555 次比较，3563 次逐字节相同）。
- **不变键出现不一致的配对：54/76**；其中判据级键（bool / exitCode / indep.gates.*）不一致 **48** 对。
- 组级读数：**3/7** 组在其全部受控配对的不变键上一处不一致都没有。
- 只差非不变键（应变/不定）的配对：**17** 对；不定键有差异的配对：**53** 对（单列，不计入上面的判据）。
- 对照：如果连应变键与不定键一起算，全部键一致率 75.88%（5294 次比较）—— 这个数**不是**主结论。
- 敏感性：只取**两侧 `_run.json` 与 `_gates.independent.json` 都齐**的配对（67 对，排除「产物不完整」这种数据质量问题）：不变键一致率 85.99%，不变键不一致 46/67 对。

| A 组（目录前缀） | 设计快照 sha | 摆放来源 | 运行数 | 代码版本数 | 受控配对 | 不变键不一致的配对 |
|---|---|---|---|---|---|---|
| `AI_ESP32_C3_最小系统_13pc12u` | `0caefff74899` | `_placement` 13 键（快照无 _placementBy） | 2 | 1 | 1 | 0 |
| `AI_ESP32_C3_最小系统_13pc12u` | `458f7b8c9b38` | `_placement` 13 键（快照无 _placementBy） | 2 | 2 | 0 | 0 |
| `AI_ESP32_C3_最小系统_13pc12u` | `59bbb5d1c48a` | `_placement` 13 键（快照无 _placementBy） | 2 | 2 | 0 | 0 |
| `AI_ESP32_C3_最小系统_15pl29e` | `37550df537fc` | `_placement` 15 键（快照无 _placementBy） | 2 | 2 | 0 | 0 |
| `AI_闭环步进驱动板_55p9fk4` | `22bd4cd674d4` | `scripts/_place-d14b.js（显式摆放，跳过自动布局）` | 4 | 3 | 0 | 0 |
| `AI_闭环步进驱动板_58pha76` | `0c67811ef3c6` | `scripts/_place-d14b.js（显式摆放，跳过自动布局）` | 2 | 2 | 0 | 0 |
| `AI_闭环步进驱动板_58pha76` | `1cba03a75fc2` | `scripts/_place-d14b.js（显式摆放，跳过自动布局）` | 3 | 3 | 0 | 0 |
| `AI_闭环步进驱动板_58pha76` | `3685b06a293b` | `scripts/_place-d14b.js（显式摆放，跳过自动布局）` | 4 | 4 | 0 | 0 |
| `AI_闭环步进驱动板_58pha76` | `583e3ae1f4c3` | `scripts/_place-d14b.js（显式摆放，跳过自动布局）` | 44 | 32 | 47 | 36 |
| `AI_闭环步进驱动板_58pha76` | `c89ffa72e9ed` | `scripts/_place-d14b.js（显式摆放，跳过自动布局）` | 4 | 4 | 0 | 0 |
| `AI_闭环步进驱动板_58pha76` | `cb396d7da08c` | `scripts/_place-d14b.js（显式摆放，跳过自动布局）` | 2 | 2 | 0 | 0 |
| `ESP32S3_Wireless_Mic_V2` | `24c1ae04b0bc` | `_placement` 26 键（快照无 _placementBy） | 3 | 0 | 0 | 0 |
| `ESP32S3_Wireless_Mic_V3` | `088843bbcbe3` | `_placement` 26 键（快照无 _placementBy） | 9 | 6 | 4 | 0 |
| `ESP32S3_Wireless_Mic_V3` | `3940d6b6ee0e` | `_placement` 26 键（快照无 _placementBy） | 2 | 1 | 0 | 0 |
| `ESP32S3_Wireless_Mic_V4` | `31e62744fbea` | `_placement` 26 键（快照无 _placementBy） | 4 | 2 | 1 | 1 |
| `ESP32S3_Wireless_Mic_V5` | `43323651ae1f` | `_placement` 28 键（快照无 _placementBy） | 5 | 2 | 3 | 2 |
| `ESP32S3_Wireless_Mic_V5` | `5cc541d3acfd` | `_placement` 28 键（快照无 _placementBy） | 68 | 44 | 19 | 15 |
| `ESP32S3_Wireless_Mic_V5` | `ad6ccbdfdc22` | `_placement` 28 键（快照无 _placementBy） | 3 | 0 | 0 | 0 |
| `ESP32S3_Wireless_Mic_V5` | `c035633e53b7` | `_placement` 28 键（快照无 _placementBy） | 5 | 0 | 0 | 0 |
| `ESP32S3_Wireless_Mic_V6a` | `20c7a7e9e7bf` | `_placement` 28 键（快照无 _placementBy） | 2 | 1 | 1 | 0 |
| `ESP32S3_Wireless_Mic_V6a_V4` | `50282ff392bc` | `_placement` 36 键（快照无 _placementBy） | 4 | 4 | 0 | 0 |

### 机制归因（只报产物里能看到的证据）

A 组 54 对「有不变键不一致」的配对，按产物自述字段再切一刀：

| 项 | 配对数 |
|---|---|
| 至少一侧带「预算耗尽 / 崩溃」标记 | 22 |
| 两侧都有 `_run.json` 且**没有任何标记**（纯语义漂移） | 32 |
| 一侧缺 `_run.json`，标记字段拿不到（不可判） | 0 |

标记明细（同一个配对可能带多个标记）：

| 标记 | 波及配对 |
|---|---|
| `reachedFinal=false` | 21 |
| `exitCode=2` | 19 |
| `addExports.skipped=budget` | 11 |
| `routeState=budgetNeverRan` | 9 |

> 标记只来自 gates 自述字段（routeState / addExports.skipped / reachedFinal / exitCode / envFaults）；没有标记不等于没有机制，只等于产物里没留下证据。
> 这一刀的意义：如果所有不一致都能被「预算耗尽/崩溃」解释，那结论只是「机器忙的时候结果不同」；
> 但上面那一行「没有任何标记」的配对数如果 > 0，说明**两侧都正常跑完、同一份设计、同一个代码版本，语义读数仍然不同**。

### 最硬的 3 个例子（自己核）

挑选规则：受控配对里「判据级不变键」不一致的配对，优先选两侧都正常、产物里没有任何预算/崩溃痕迹的（这类最难用「机器忙」解释），
再按判据级不一致键数、时间间隔排序，按组去重取前 3 对。每条给出两个运行目录名、键名、两次取值 —— 打开对应目录的 `_run.json` / `_gates.independent.json` 即可复核。

**例 1** · 组 `ESP32S3_Wireless_Mic_V5` · 间隔 0.17 小时

- 运行 A：`ESP32S3_Wireless_Mic_V5-20261201-150356`
- 运行 B：`ESP32S3_Wireless_Mic_V5-20261201-151421`
- 机制：两侧都有 `_run.json`，且标记字段里没有任何「预算耗尽 / 崩溃」痕迹 → **不能用「机器忙」解释**

| 键 | 运行 A 的取值 | 运行 B 的取值 |
|---|---|---|
| `run.gates.drcPassed` | `true` | `false` |
| `run.gates.clearanceRevertOk` | `null` | `true` |
| `indep.finalOk` | `true` | `false` |
| `indep.exitCode` | `0` | `1` |
| `indep.gates.pipelineSelfOk` | `true` | `false` |
| `indep.gates.verifyArtifacts` | `true` | `false` |
| `indep.gates.drcIndependent` | `true` | `null` |
| `indep.gates.fabcheck` | `true` | `null` |

**例 2** · 组 `AI_闭环步进驱动板·58pha76` · 间隔 0.1 小时

- 运行 A：`AI_闭环步进驱动板_58pha76-20261207-064532`
- 运行 B：`AI_闭环步进驱动板_58pha76-20261207-065148`
- 机制：两侧都有 `_run.json`，且标记字段里没有任何「预算耗尽 / 崩溃」痕迹 → **不能用「机器忙」解释**

| 键 | 运行 A 的取值 | 运行 B 的取值 |
|---|---|---|
| `indep.finalOk` | `true` | `false` |
| `indep.exitCode` | `0` | `1` |
| `indep.gates.pipelineSelfOk` | `true` | `false` |
| `indep.gates.verifyArtifacts` | `true` | `false` |
| `indep.gates.drcIndependent` | `true` | `null` |
| `indep.gates.fabcheck` | `true` | `null` |
| `indep.gates.artifactsFormat` | `true` | `null` |
| `indep.gates.deliverableDocs` | `true` | `null` |

**例 3** · 组 `ESP32S3_Wireless_Mic_V5` · 间隔 0.25 小时

- 运行 A：`ESP32S3_Wireless_Mic_V5-20261126-230443`
- 运行 B：`ESP32S3_Wireless_Mic_V5-20261126-231945`
- 机制：至少一侧带标记：`reachedFinal=false`

| 键 | 运行 A 的取值 | 运行 B 的取值 |
|---|---|---|
| `run.gates.routeState` | `"TIMEOUT"` | `"completed"` |
| `run.gates.routeRecovered` | `true` | `false` |
| `indep.finalOk` | `false` | `true` |
| `indep.reachedFinal` | `false` | `true` |
| `indep.gates.verifyArtifacts` | `null` | `true` |
| `indep.gates.drcIndependent` | `null` | `true` |
| `indep.gates.fabcheck` | `null` | `true` |
| `indep.gates.artifactsFormat` | `null` | `true` |

### A 组不变键不一致项（逐条）

A 组受控配对里有 **101** 个「组 × 不变键」组合出现过不一致，波及 54/76 对配对。
「值（前）/ 值（后）」是该键出现过的取值对（最多列 3 组不同取值，附出现次数）；完整逐对明细见 `readings.json` 的 `pairing`。

| # | A 组 | 不变键 | 细类 | 波及配对 | 值（前） | 值（后） |
|---|---|---|---|---|---|---|
| 1 | `AI_闭环步进驱动板·58pha76` | `run.gates.netlistFinal.list` | content | 36 | `[25 项]` 首项 `{"des":"U1","got":"","pinKey":"4","want":"3V3"}…` | `[]` |
| 1 |  |  |  |  | `[]` | `[{"des":"R3","got":"","pinKey":"2","want":"ENC_A"},{"des":"U4","got":"","pinKey":"8","want":"TMCUART"},{"des":"U4","got":"","pinKey":"12","want":"ENC_A"}]` |
| 1 |  |  |  |  | `[5 项]` 首项 `{"des":"R3","got":"","pinKey":"2","want":"ENC_A"}…` | `[]` |
| 1 |  |  |  |  | ↳ 另有 17 组不同取值（见 readings.json） |  |
| 2 | `AI_闭环步进驱动板·58pha76` | `run.gates.netlistFinal.listSample` | content | 36 | `[25 项]` 首项 `{"des":"U1","got":"","pinKey":"4","want":"3V3"}…` | `[]` |
| 2 |  |  |  |  | `[]` | `[{"des":"R3","got":"","pinKey":"2","want":"ENC_A"},{"des":"U4","got":"","pinKey":"8","want":"TMCUART"},{"des":"U4","got":"","pinKey":"12","want":"ENC_A"}]` |
| 2 |  |  |  |  | `[5 项]` 首项 `{"des":"R3","got":"","pinKey":"2","want":"ENC_A"}…` | `[]` |
| 2 |  |  |  |  | ↳ 另有 17 组不同取值（见 readings.json） |  |
| 3 | `AI_闭环步进驱动板·58pha76` | `run.gates.netlistFinal.mismatches` | count | 35 | `25` | `0` |
| 3 |  |  |  |  | `0` | `1` |
| 3 |  |  |  |  | `1` | `0` |
| 3 |  |  |  |  | ↳ 另有 11 组不同取值（见 readings.json） |  |
| 4 | `AI_闭环步进驱动板·58pha76` | `run.gates.mismatches` | count | 34 | `25` | `0` |
| 4 |  |  |  |  | `0` | `1` |
| 4 |  |  |  |  | `1` | `0` |
| 4 |  |  |  |  | ↳ 另有 10 组不同取值（见 readings.json） |  |
| 5 | `AI_闭环步进驱动板·58pha76` | `indep.exitCode` | verdict | 30 | `0` | `1` |
| 5 |  |  |  |  | `1` | `0` |
| 5 |  |  |  |  | `2` | `0` |
| 5 |  |  |  |  | ↳ 另有 1 组不同取值（见 readings.json） |  |
| 6 | `AI_闭环步进驱动板·58pha76` | `indep.exitWhy` | content | 30 | `"六道独立闸门都测过且通过"` | `"测过且不通过：流水线自述、产物校验"` |
| 6 |  |  |  |  | `"测过且不通过：流水线自述、产物校验"` | `"六道独立闸门都测过且通过"` |
| 6 |  |  |  |  | `"未能跑完（崩溃），不是「板子不行」"` | `"六道独立闸门都测过且通过"` |
| 6 |  |  |  |  | ↳ 另有 1 组不同取值（见 readings.json） |  |
| 7 | `AI_闭环步进驱动板·58pha76` | `indep.gates.pipelineSelfOk` | verdict | 30 | `true` | `false` |
| 7 |  |  |  |  | `false` | `true` |
| 7 |  |  |  |  | `null` | `true` |
| 7 |  |  |  |  | ↳ 另有 1 组不同取值（见 readings.json） |  |
| 8 | `AI_闭环步进驱动板·58pha76` | `indep.gates.verifyArtifacts` | verdict | 30 | `true` | `false` |
| 8 |  |  |  |  | `false` | `true` |
| 8 |  |  |  |  | `null` | `true` |
| 8 |  |  |  |  | ↳ 另有 1 组不同取值（见 readings.json） |  |
| 9 | `AI_闭环步进驱动板·58pha76` | `indep.finalOk` | verdict | 25 | `false` | `true` |
| 9 |  |  |  |  | `true` | `false` |
| 10 | `AI_闭环步进驱动板·58pha76` | `indep.gates.artifactsFormat` | verdict | 25 | `null` | `true` |
| 10 |  |  |  |  | `true` | `null` |
| 11 | `AI_闭环步进驱动板·58pha76` | `indep.gates.deliverableDocs` | verdict | 25 | `null` | `true` |
| 11 |  |  |  |  | `true` | `null` |
| 12 | `AI_闭环步进驱动板·58pha76` | `indep.gates.drcIndependent` | verdict | 25 | `null` | `true` |
| 12 |  |  |  |  | `true` | `null` |
| 13 | `AI_闭环步进驱动板·58pha76` | `indep.gates.fabcheck` | verdict | 25 | `null` | `true` |
| 13 |  |  |  |  | `true` | `null` |
| 14 | `ESP32S3_Wireless_Mic_V5` | `indep.exitCode` | verdict | 12 | `2` | `0` |
| 14 |  |  |  |  | `1` | `2` |
| 14 |  |  |  |  | `1` | `0` |
| 14 |  |  |  |  | ↳ 另有 3 组不同取值（见 readings.json） |  |
| 15 | `ESP32S3_Wireless_Mic_V5` | `indep.exitWhy` | content | 12 | `"未能跑完（崩溃），不是「板子不行」"` | `"六道独立闸门都测过且通过"` |
| 15 |  |  |  |  | `"测过且不通过：流水线自述、产物校验"` | `"未能跑完（崩溃），不是「板子不行」"` |
| 15 |  |  |  |  | `"测过且不通过：流水线自述、产物校验"` | `"六道独立闸门都测过且通过"` |
| 15 |  |  |  |  | ↳ 另有 3 组不同取值（见 readings.json） |  |
| 16 | `ESP32S3_Wireless_Mic_V5` | `indep.gates.pipelineSelfOk` | verdict | 12 | `null` | `true` |
| 16 |  |  |  |  | `false` | `null` |
| 16 |  |  |  |  | `false` | `true` |
| 16 |  |  |  |  | ↳ 另有 3 组不同取值（见 readings.json） |  |
| 17 | `ESP32S3_Wireless_Mic_V5` | `indep.gates.verifyArtifacts` | verdict | 12 | `null` | `true` |
| 17 |  |  |  |  | `false` | `null` |
| 17 |  |  |  |  | `false` | `true` |
| 17 |  |  |  |  | ↳ 另有 3 组不同取值（见 readings.json） |  |
| 18 | `ESP32S3_Wireless_Mic_V5` | `run.gates.routeRecovered` | verdict | 12 | `<缺键>` | `false` |
| 18 |  |  |  |  | `true` | `false` |
| 19 | `ESP32S3_Wireless_Mic_V5` | `run.gates.routeState` | verdict | 12 | `<缺键>` | `"completed"` |
| 19 |  |  |  |  | `"TIMEOUT"` | `"completed"` |
| 20 | `ESP32S3_Wireless_Mic_V5` | `run.gates.drcLeafCount` | count | 11 | `<缺键>` | `0` |
| 20 |  |  |  |  | `3` | `<缺键>` |
| 20 |  |  |  |  | `3` | `0` |
| 20 |  |  |  |  | ↳ 另有 3 组不同取值（见 readings.json） |  |
| 21 | `ESP32S3_Wireless_Mic_V5` | `run.gates.drcPassed` | verdict | 11 | `<缺键>` | `true` |
| 21 |  |  |  |  | `false` | `<缺键>` |
| 21 |  |  |  |  | `false` | `true` |
| 21 |  |  |  |  | ↳ 另有 1 组不同取值（见 readings.json） |  |
| 22 | `ESP32S3_Wireless_Mic_V5` | `run.gates.drcTotalCount` | count | 11 | `<缺键>` | `0` |
| 22 |  |  |  |  | `6` | `<缺键>` |
| 22 |  |  |  |  | `6` | `0` |
| 22 |  |  |  |  | ↳ 另有 3 组不同取值（见 readings.json） |  |
| 23 | `AI_闭环步进驱动板·58pha76` | `indep.reachedFinal` | verdict | 10 | `false` | `true` |
| 24 | `AI_闭环步进驱动板·58pha76` | `run.gates.addExportsOk` | count | 10 | `0` | `2` |
| 25 | `AI_闭环步进驱动板·58pha76` | `run.gates.artifacts` | count | 10 | `0` | `8` |
| 26 | `ESP32S3_Wireless_Mic_V5` | `run.gates.clearanceRevertOk` | verdict | 10 | `<缺键>` | `null` |
| 26 |  |  |  |  | `null` | `true` |
| 26 |  |  |  |  | `true` | `<缺键>` |
| 26 |  |  |  |  | ↳ 另有 1 组不同取值（见 readings.json） |  |
| 27 | `AI_闭环步进驱动板·58pha76` | `run.gates.drcLeafCount` | count | 10 | `150` | `0` |
| 27 |  |  |  |  | `null` | `0` |
| 28 | `AI_闭环步进驱动板·58pha76` | `run.gates.drcPassed` | verdict | 10 | `false` | `true` |
| 28 |  |  |  |  | `null` | `true` |
| 29 | `AI_闭环步进驱动板·58pha76` | `run.gates.drcTotalCount` | count | 10 | `300` | `0` |
| 29 |  |  |  |  | `null` | `0` |
| 30 | `AI_闭环步进驱动板·58pha76` | `run.gates.exportsOk` | count | 10 | `0` | `6` |
| 31 | `ESP32S3_Wireless_Mic_V5` | `run.gates.mismatches` | count | 10 | `<缺键>` | `0` |
| 31 |  |  |  |  | `2` | `<缺键>` |
| 31 |  |  |  |  | `2` | `0` |
| 31 |  |  |  |  | ↳ 另有 2 组不同取值（见 readings.json） |  |
| 32 | `AI_闭环步进驱动板·58pha76` | `run.gates.routeState` | verdict | 10 | `"budgetNeverRan"` | `"completed"` |
| 32 |  |  |  |  | `"failed"` | `"completed"` |
| 33 | `ESP32S3_Wireless_Mic_V5` | `indep.finalOk` | verdict | 9 | `false` | `true` |
| 33 |  |  |  |  | `true` | `false` |
| 34 | `ESP32S3_Wireless_Mic_V5` | `indep.gates.artifactsFormat` | verdict | 9 | `null` | `true` |
| 34 |  |  |  |  | `true` | `null` |
| 35 | `ESP32S3_Wireless_Mic_V5` | `indep.gates.deliverableDocs` | verdict | 9 | `null` | `true` |
| 35 |  |  |  |  | `true` | `null` |
| 36 | `ESP32S3_Wireless_Mic_V5` | `indep.gates.drcIndependent` | verdict | 9 | `null` | `true` |
| 36 |  |  |  |  | `true` | `null` |
| 37 | `ESP32S3_Wireless_Mic_V5` | `indep.gates.fabcheck` | verdict | 9 | `null` | `true` |
| 37 |  |  |  |  | `true` | `null` |
| 38 | `ESP32S3_Wireless_Mic_V5` | `indep.reachedFinal` | verdict | 9 | `false` | `true` |
| 38 |  |  |  |  | `true` | `false` |
| 39 | `AI_闭环步进驱动板·58pha76` | `run.gates.warnList` | content | 9 | `[13 项]` 首项 `"low-trust part C9900022454 for C1 (社区上传件，无原厂/datasheet，下单前建议人工复核)"…` | `[12 项]` 首项 `"low-trust part C9900022454 for C1 (社区上传件，无原厂/datasheet，下单前建议人工复核)"…` |
| 40 | `AI_闭环步进驱动板·58pha76` | `run.gates.warns` | count | 9 | `13` | `12` |
| 41 | `ESP32S3_Wireless_Mic_V5` | `run.gates.antennaKeepout.allowSeen` | other | 8 | `<缺键>` | `["U1"]` |
| 42 | `ESP32S3_Wireless_Mic_V5` | `run.gates.antennaKeepout.box` | other | 8 | `<缺键>` | `[276,-3700,1024,-3690]` |
| 43 | `ESP32S3_Wireless_Mic_V5` | `run.gates.antennaKeepout.built` | other | 8 | `<缺键>` | `true` |
| 44 | `ESP32S3_Wireless_Mic_V5` | `run.gates.antennaKeepout.intruders` | other | 8 | `<缺键>` | `[]` |
| 45 | `ESP32S3_Wireless_Mic_V5` | `run.gates.antennaKeepout.layer` | other | 8 | `<缺键>` | `12` |
| 46 | `ESP32S3_Wireless_Mic_V5` | `run.gates.antennaKeepout.overhangDetail` | other | 8 | `<缺键>` | `{"boardMinY":-3705,"des":"U1","partMaxX":1024,"partMaxY":-2936.3,"partMinX":276,"partMinY":-3966.5}` |
| 47 | `ESP32S3_Wireless_Mic_V5` | `run.gates.antennaKeepout.overhangMil` | other | 8 | `<缺键>` | `261` |
| 48 | `ESP32S3_Wireless_Mic_V5` | `run.gates.antennaKeepout.padsInBox` | other | 8 | `<缺键>` | `0` |
| 49 | `ESP32S3_Wireless_Mic_V5` | `run.gates.antennaKeepout.padsInBoxSample` | other | 8 | `<缺键>` | `[]` |
| 50 | `ESP32S3_Wireless_Mic_V5` | `run.gates.antennaKeepout.ruleType` | other | 8 | `<缺键>` | `[5,6,7]` |
| 51 | `ESP32S3_Wireless_Mic_V5` | `run.gates.artifacts` | count | 8 | `<缺键>` | `6` |
| 52 | `ESP32S3_Wireless_Mic_V5` | `run.gates.clearanceRevertDangling` | count | 8 | `<缺键>` | `[]` |
| 53 | `ESP32S3_Wireless_Mic_V5` | `run.gates.copperVoids.built` | other | 8 | `<缺键>` | `1` |
| 54 | `ESP32S3_Wireless_Mic_V5` | `run.gates.copperVoids.declared` | other | 8 | `<缺键>` | `1` |
| 55 | `ESP32S3_Wireless_Mic_V5` | `run.gates.copperVoids.list` | content | 8 | `<缺键>` | `[1 项]` 首项 `{"box":[642,-260,658,-243],"built":true,"i":0,"inflateMil":12,"keepoutBox":[630,-272,670,-231],"owner":"U4","ownerBox":[571,-295,714,-128],"ownerCheck":"inside"…` |
| 56 | `ESP32S3_Wireless_Mic_V5` | `run.gates.copperVoids.skipped` | other | 8 | `<缺键>` | `0` |
| 57 | `ESP32S3_Wireless_Mic_V5` | `run.gates.envFaultList` | content | 8 | `<缺键>` | `[]` |
| 58 | `ESP32S3_Wireless_Mic_V5` | `run.gates.envFaults` | count | 8 | `<缺键>` | `0` |
| 59 | `ESP32S3_Wireless_Mic_V5` | `run.gates.errorList` | content | 8 | `<缺键>` | `[]` |
| 60 | `ESP32S3_Wireless_Mic_V5` | `run.gates.errors` | count | 8 | `<缺键>` | `0` |
| 61 | `ESP32S3_Wireless_Mic_V5` | `run.gates.exportsOk` | count | 8 | `<缺键>` | `6` |
| 62 | `ESP32S3_Wireless_Mic_V5` | `run.gates.exportsTotal` | count | 8 | `<缺键>` | `6` |
| 63 | `ESP32S3_Wireless_Mic_V5` | `run.gates.imported` | verdict | 8 | `<缺键>` | `true` |
| 64 | `ESP32S3_Wireless_Mic_V5` | `run.gates.layoutState` | verdict | 8 | `<缺键>` | `null` |
| 65 | `ESP32S3_Wireless_Mic_V5` | `run.gates.outlineOk` | verdict | 8 | `<缺键>` | `true` |
| 66 | `ESP32S3_Wireless_Mic_V5` | `run.gates.placementMode` | verdict | 8 | `<缺键>` | `"explicit"` |
| 67 | `ESP32S3_Wireless_Mic_V5` | `run.gates.placementOk` | verdict | 8 | `<缺键>` | `true` |
| 68 | `ESP32S3_Wireless_Mic_V5` | `run.gates.placements.maxErrMil` | plan | 8 | `<缺键>` | `0` |
| 69 | `ESP32S3_Wireless_Mic_V5` | `run.gates.placements.missed` | plan | 8 | `<缺键>` | `[]` |
| 70 | `ESP32S3_Wireless_Mic_V5` | `run.gates.placements.moved` | plan | 8 | `<缺键>` | `28` |
| 71 | `ESP32S3_Wireless_Mic_V5` | `run.gates.placements.notFound` | plan | 8 | `<缺键>` | `[]` |
| 72 | `ESP32S3_Wireless_Mic_V5` | `run.gates.placements.requested` | plan | 8 | `<缺键>` | `28` |
| 73 | `ESP32S3_Wireless_Mic_V5` | `run.gates.pouredCount` | count | 8 | `<缺键>` | `2` |
| 74 | `ESP32S3_Wireless_Mic_V5` | `run.gates.pourRebuildOk` | verdict | 8 | `<缺键>` | `true` |
| 75 | `ESP32S3_Wireless_Mic_V5` | `run.gates.schDrcErrors` | count | 8 | `<缺键>` | `0` |
| 76 | `ESP32S3_Wireless_Mic_V5` | `run.gates.warnList` | content | 8 | `<缺键>` | `[15 项]` 首项 `"low-trust part C2832146 for SW1 (社区上传件，无原厂/datasheet，下单前建议人工复核)"…` |
| 77 | `ESP32S3_Wireless_Mic_V5` | `run.gates.warns` | count | 8 | `<缺键>` | `15` |
| 78 | `ESP32S3_Wireless_Mic_V5` | `indep.finalOk` | verdict | 2 | `false` | `true` |
| 79 | `ESP32S3_Wireless_Mic_V5` | `indep.gates.artifactsFormat` | verdict | 2 | `null` | `true` |
| 80 | `ESP32S3_Wireless_Mic_V5` | `indep.gates.deliverableDocs` | verdict | 2 | `null` | `true` |
| 81 | `ESP32S3_Wireless_Mic_V5` | `indep.gates.drcIndependent` | verdict | 2 | `null` | `true` |
| 82 | `ESP32S3_Wireless_Mic_V5` | `indep.gates.fabcheck` | verdict | 2 | `null` | `true` |
| 83 | `ESP32S3_Wireless_Mic_V5` | `indep.gates.verifyArtifacts` | verdict | 2 | `null` | `true` |
| 84 | `ESP32S3_Wireless_Mic_V5` | `indep.reachedFinal` | verdict | 2 | `false` | `true` |
| 85 | `ESP32S3_Wireless_Mic_V5` | `run.gates.routeRecovered` | verdict | 2 | `true` | `false` |
| 86 | `ESP32S3_Wireless_Mic_V5` | `run.gates.routeState` | verdict | 2 | `"TIMEOUT"` | `"completed"` |
| 87 | `ESP32S3_Wireless_Mic_V4` | `indep.exitWhy` | content | 1 | `"测过且不通过：流水线自述、产物校验"` | `"测过且不通过：流水线自述、产物校验、产物格式"` |
| 88 | `ESP32S3_Wireless_Mic_V4` | `indep.gates.artifactsFormat` | verdict | 1 | `null` | `false` |
| 89 | `ESP32S3_Wireless_Mic_V4` | `run.gates.addExportsOk` | count | 1 | `2` | `0` |
| 90 | `ESP32S3_Wireless_Mic_V4` | `run.gates.artifacts` | count | 1 | `8` | `0` |
| 91 | `ESP32S3_Wireless_Mic_V4` | `run.gates.clearanceRevertOk` | verdict | 1 | `true` | `null` |
| 92 | `ESP32S3_Wireless_Mic_V4` | `run.gates.drcLeafCount` | count | 1 | `6` | `3` |
| 93 | `ESP32S3_Wireless_Mic_V4` | `run.gates.drcTotalCount` | count | 1 | `12` | `6` |
| 94 | `AI_闭环步进驱动板·58pha76` | `run.gates.errorList` | content | 1 | `["iterDrc: undefined","drc: Error: 指定的主题消息在对应的画布内没有相关订阅"]` | `[]` |
| 95 | `AI_闭环步进驱动板·58pha76` | `run.gates.errors` | count | 1 | `2` | `0` |
| 96 | `ESP32S3_Wireless_Mic_V4` | `run.gates.exportsOk` | count | 1 | `6` | `0` |
| 97 | `AI_闭环步进驱动板·58pha76` | `run.gates.netlistFinal.components` | count | 1 | `<缺键>` | `58` |
| 98 | `AI_闭环步进驱动板·58pha76` | `run.gates.netlistFinal.measurable` | count | 1 | `false` | `true` |
| 99 | `AI_闭环步进驱动板·58pha76` | `run.gates.netlistFinal.why` | content | 1 | `"all-reads-failed"` | `<缺键>` |
| 100 | `AI_闭环步进驱动板·58pha76` | `run.gates.pouredCount` | count | 1 | `null` | `2` |
| 101 | `AI_闭环步进驱动板·58pha76` | `run.gates.pourRebuildOk` | verdict | 1 | `false` | `true` |

### A 组不定键差异（单列，不计入判据）

不定键 `run.gates.addExports` 记录的是导出文件的字节尺寸。它可能反映几何差异，也可能只是 STEP/ZIP 内嵌时间戳/UUID 造成的长度差 —— 本探针分不清，所以**既不判它通过，也不判它失败**。

| 不定键 | 波及配对 | 值（前） | 值（后） |
|---|---|---|---|
| `run.gates.addExports` | 47 | `[{"name":"Schematic.zip","ok":true,"size":298763},{"name":"Board.step","ok":true,"size":39261983}]` | `[{"name":"Schematic.zip","ok":true,"size":299011},{"name":"Board.step","ok":true,"size":39290945}]` |
| `run.gates.addExports` | 47 | `[{"leftMs":-50000,"name":"Schematic.zip","ok":false,"skipped":"budget"},{"leftMs":-50000,"name":"Board.step","ok":false,"skipped":"budget"}]` | `[{"name":"Schematic.zip","ok":true,"size":299308},{"name":"Board.step","ok":true,"size":39254903}]` |
| `run.gates.addExports` | 4 | `[{"name":"Schematic.zip","ok":true,"size":217111},{"name":"Board.step","ok":true,"size":20026688}]` | `[{"name":"Schematic.zip","ok":true,"size":217957},{"name":"Board.step","ok":true,"size":20022393}]` |
| `run.gates.addExports` | 4 | `[{"name":"Schematic.zip","ok":true,"size":217382},{"name":"Board.step","ok":true,"size":20040979}]` | `[{"name":"Schematic.zip","ok":true,"size":216979},{"name":"Board.step","ok":true,"size":20059679}]` |
| `run.gates.addExports` | 1 | `[{"name":"Schematic.zip","ok":true,"size":170044},{"name":"Board.step","ok":true,"size":16259848}]` | `[{"name":"Schematic.zip","ok":true,"size":170761},{"name":"Board.step","ok":true,"size":17060392}]` |
| `run.gates.addExports` | 1 | `[{"name":"Schematic.zip","ok":true,"size":217281},{"name":"Board.step","ok":true,"size":20027724}]` | `[{"leftMs":4282,"name":"Schematic.zip","ok":false,"skipped":"budget"},{"leftMs":4282,"name":"Board.step","ok":false,"skipped":"budget"}]` |

- 其中「文件名与 ok 状态完全相同、只有字节尺寸不同」：42/53 对（有差异的配对数 / 全部 A 受控配对 76 对）。
- 这只能说明「导出的文件尺寸不稳」，不能推出「Gerber 内容不一致」，也不能推出「Gerber 内容一致」。

### A 组受控配对逐对读数（判据 = 不变键）

| 组 | 运行 A | 运行 B | 间隔(h) | 不变键比较 | 相同 | 不变键一致率 | 判据级不一致 | 结论 |
|---|---|---|---|---|---|---|---|---|
| `AI_ESP32_C3_最小系统·13pc12u` | `AI_ESP32_C3_最小系统_13pc12u-20261208-005227` | `AI_ESP32_C3_最小系统_13pc12u-20261208-011126` | 0.32 | 63 | 63 | 100% | 0 | 一致 |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261206-191832` | `AI_闭环步进驱动板_58pha76-20261206-211142` | 1.89 | 63 | 63 | 100% | 0 | 一致 |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-002819` | `AI_闭环步进驱动板_58pha76-20261207-004927` | 0.35 | 63 | 40 | 63.49% | 11 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-002819` | `AI_闭环步进驱动板_58pha76-20261207-063333` | 6.09 | 63 | 45 | 71.43% | 6 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-002819` | `AI_闭环步进驱动板_58pha76-20261207-064532` | 6.29 | 63 | 40 | 63.49% | 11 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-002819` | `AI_闭环步进驱动板_58pha76-20261207-065148` | 6.39 | 63 | 45 | 71.43% | 6 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-002819` | `AI_闭环步进驱动板_58pha76-20261207-070325` | 6.58 | 63 | 40 | 63.49% | 11 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-002819` | `AI_闭环步进驱动板_58pha76-20261207-071247` | 6.74 | 63 | 45 | 71.43% | 6 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-002819` | `AI_闭环步进驱动板_58pha76-20261207-072424` | 6.93 | 63 | 40 | 63.49% | 11 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-002819` | `AI_闭环步进驱动板_58pha76-20261207-074648` | 7.31 | 63 | 45 | 71.43% | 6 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-002819` | `AI_闭环步进驱动板_58pha76-20261207-075837` | 7.5 | 63 | 40 | 63.49% | 11 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-004927` | `AI_闭环步进驱动板_58pha76-20261207-063333` | 5.74 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-004927` | `AI_闭环步进驱动板_58pha76-20261207-064532` | 5.93 | 63 | 63 | 100% | 0 | 一致 |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-004927` | `AI_闭环步进驱动板_58pha76-20261207-065148` | 6.04 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-004927` | `AI_闭环步进驱动板_58pha76-20261207-070325` | 6.23 | 63 | 63 | 100% | 0 | 一致 |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-004927` | `AI_闭环步进驱动板_58pha76-20261207-071247` | 6.39 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-004927` | `AI_闭环步进驱动板_58pha76-20261207-072424` | 6.58 | 63 | 63 | 100% | 0 | 一致 |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-004927` | `AI_闭环步进驱动板_58pha76-20261207-074648` | 6.96 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-004927` | `AI_闭环步进驱动板_58pha76-20261207-075837` | 7.15 | 63 | 63 | 100% | 0 | 一致 |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-063333` | `AI_闭环步进驱动板_58pha76-20261207-064532` | 0.2 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-063333` | `AI_闭环步进驱动板_58pha76-20261207-065148` | 0.3 | 63 | 59 | 93.65% | 0 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-063333` | `AI_闭环步进驱动板_58pha76-20261207-070325` | 0.5 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-063333` | `AI_闭环步进驱动板_58pha76-20261207-071247` | 0.65 | 63 | 59 | 93.65% | 0 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-063333` | `AI_闭环步进驱动板_58pha76-20261207-072424` | 0.85 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-063333` | `AI_闭环步进驱动板_58pha76-20261207-074648` | 1.22 | 63 | 59 | 93.65% | 0 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-063333` | `AI_闭环步进驱动板_58pha76-20261207-075837` | 1.42 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-064532` | `AI_闭环步进驱动板_58pha76-20261207-065148` | 0.1 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-064532` | `AI_闭环步进驱动板_58pha76-20261207-070325` | 0.3 | 63 | 63 | 100% | 0 | 一致 |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-064532` | `AI_闭环步进驱动板_58pha76-20261207-071247` | 0.45 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-064532` | `AI_闭环步进驱动板_58pha76-20261207-072424` | 0.65 | 63 | 63 | 100% | 0 | 一致 |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-064532` | `AI_闭环步进驱动板_58pha76-20261207-074648` | 1.02 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-064532` | `AI_闭环步进驱动板_58pha76-20261207-075837` | 1.22 | 63 | 63 | 100% | 0 | 一致 |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-065148` | `AI_闭环步进驱动板_58pha76-20261207-070325` | 0.19 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-065148` | `AI_闭环步进驱动板_58pha76-20261207-071247` | 0.35 | 63 | 61 | 96.83% | 0 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-065148` | `AI_闭环步进驱动板_58pha76-20261207-072424` | 0.54 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-065148` | `AI_闭环步进驱动板_58pha76-20261207-074648` | 0.92 | 63 | 59 | 93.65% | 0 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-065148` | `AI_闭环步进驱动板_58pha76-20261207-075837` | 1.11 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-070325` | `AI_闭环步进驱动板_58pha76-20261207-071247` | 0.16 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-070325` | `AI_闭环步进驱动板_58pha76-20261207-072424` | 0.35 | 63 | 63 | 100% | 0 | 一致 |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-070325` | `AI_闭环步进驱动板_58pha76-20261207-074648` | 0.72 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-070325` | `AI_闭环步进驱动板_58pha76-20261207-075837` | 0.92 | 63 | 63 | 100% | 0 | 一致 |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-071247` | `AI_闭环步进驱动板_58pha76-20261207-072424` | 0.19 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-071247` | `AI_闭环步进驱动板_58pha76-20261207-074648` | 0.57 | 63 | 59 | 93.65% | 0 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-071247` | `AI_闭环步进驱动板_58pha76-20261207-075837` | 0.76 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-072424` | `AI_闭环步进驱动板_58pha76-20261207-074648` | 0.37 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-072424` | `AI_闭环步进驱动板_58pha76-20261207-075837` | 0.57 | 63 | 63 | 100% | 0 | 一致 |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-074648` | `AI_闭环步进驱动板_58pha76-20261207-075837` | 0.2 | 63 | 50 | 79.37% | 8 | **不一致** |
| `AI_闭环步进驱动板·58pha76` | `AI_闭环步进驱动板_58pha76-20261207-104340` | `AI_闭环步进驱动板_58pha76-20261207-121309` | 1.49 | 64 | 42 | 65.63% | 7 | **不一致** |
| `ESP32S3_Wireless_Mic_V3` | `ESP32S3_Wireless_Mic_V3-20261208-042737` | `ESP32S3_Wireless_Mic_V3-20261208-044256` | 0.26 | 63 | 63 | 100% | 0 | 一致 |
| `ESP32S3_Wireless_Mic_V3` | `ESP32S3_Wireless_Mic_V3-20261208-060546` | `ESP32S3_Wireless_Mic_V3-20261208-063502` | 0.49 | 63 | 63 | 100% | 0 | 一致 |
| `ESP32S3_Wireless_Mic_V3` | `ESP32S3_Wireless_Mic_V3-20261208-060546` | `ESP32S3_Wireless_Mic_V3-20261208-070557` | 1 | 63 | 63 | 100% | 0 | 一致 |
| `ESP32S3_Wireless_Mic_V3` | `ESP32S3_Wireless_Mic_V3-20261208-063502` | `ESP32S3_Wireless_Mic_V3-20261208-070557` | 0.52 | 63 | 63 | 100% | 0 | 一致 |
| `ESP32S3_Wireless_Mic_V4` | `ESP32S3_Wireless_Mic_V4-20261208-094323` | `ESP32S3_Wireless_Mic_V4-20261208-104825` | 1.08 | 63 | 55 | 87.3% | 2 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261126-230443` | `ESP32S3_Wireless_Mic_V5-20261126-231945` | 0.25 | 53 | 44 | 83.02% | 9 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261126-230443` | `ESP32S3_Wireless_Mic_V5-20261127-005256` | 1.8 | 53 | 44 | 83.02% | 9 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261126-231945` | `ESP32S3_Wireless_Mic_V5-20261127-005256` | 1.55 | 53 | 53 | 100% | 0 | 一致 |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261130-165244` | `ESP32S3_Wireless_Mic_V5-20261130-165446` | 0.03 | 55 | 1 | 1.82% | 9 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261130-170958` | `ESP32S3_Wireless_Mic_V5-20261130-171147` | 0.03 | 55 | 1 | 1.82% | 9 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261130-175129` | `ESP32S3_Wireless_Mic_V5-20261130-180414` | 0.21 | 55 | 6 | 10.91% | 4 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261130-175129` | `ESP32S3_Wireless_Mic_V5-20261130-180601` | 0.24 | 55 | 42 | 76.36% | 9 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261130-180414` | `ESP32S3_Wireless_Mic_V5-20261130-180601` | 0.03 | 55 | 1 | 1.82% | 9 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261130-190119` | `ESP32S3_Wireless_Mic_V5-20261130-192127` | 0.34 | 55 | 42 | 76.36% | 11 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261130-211820` | `ESP32S3_Wireless_Mic_V5-20261130-214237` | 0.4 | 55 | 53 | 96.36% | 2 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261130-225413` | `ESP32S3_Wireless_Mic_V5-20261130-231823` | 0.4 | 55 | 55 | 100% | 0 | 一致 |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261201-083346` | `ESP32S3_Wireless_Mic_V5-20261201-083533` | 0.03 | 55 | 6 | 10.91% | 4 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261201-123732` | `ESP32S3_Wireless_Mic_V5-20261201-125320` | 0.26 | 55 | 53 | 96.36% | 2 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261201-123732` | `ESP32S3_Wireless_Mic_V5-20261201-130922` | 0.53 | 55 | 53 | 96.36% | 2 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261201-125320` | `ESP32S3_Wireless_Mic_V5-20261201-130922` | 0.27 | 55 | 55 | 100% | 0 | 一致 |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261201-150356` | `ESP32S3_Wireless_Mic_V5-20261201-151421` | 0.17 | 55 | 42 | 76.36% | 10 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261201-150356` | `ESP32S3_Wireless_Mic_V5-20261201-152758` | 0.4 | 55 | 1 | 1.82% | 9 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261201-150356` | `ESP32S3_Wireless_Mic_V5-20261201-153424` | 0.51 | 55 | 55 | 100% | 0 | 一致 |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261201-151421` | `ESP32S3_Wireless_Mic_V5-20261201-152758` | 0.23 | 55 | 6 | 10.91% | 4 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261201-151421` | `ESP32S3_Wireless_Mic_V5-20261201-153424` | 0.33 | 55 | 42 | 76.36% | 10 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261201-152758` | `ESP32S3_Wireless_Mic_V5-20261201-153424` | 0.11 | 55 | 1 | 1.82% | 9 | **不一致** |
| `ESP32S3_Wireless_Mic_V5` | `ESP32S3_Wireless_Mic_V5-20261201-165032` | `ESP32S3_Wireless_Mic_V5-20261201-170333` | 0.22 | 55 | 55 | 100% | 0 | 一致 |
| `ESP32S3_Wireless_Mic_V6a` | `ESP32S3_Wireless_Mic_V6a-20261127-195501` | `ESP32S3_Wireless_Mic_V6a-20261127-200328` | 0.14 | 11 | 11 | 100% | 0 | 一致 |

## B 组（自动布局：只报读数，不设阈值）

- B 组设计 **18** 个；其中 **5** 个存在受控配对，**6** 对。
- 不变键：260 次比较，189 次相同，合计一致率 72.69%。
- **配对级不变键一致率：中位 83%**，区间 14.29% ~ 100%（6 对）。
- 不给阈值：自动布局本身带搜索/启发式，「这次和上次一样」不是它的合同；报告只给读数，供后续比较用。

| B 组（目录前缀） | 设计快照 sha | 运行数 | 代码版本数 | 受控配对 |
|---|---|---|---|---|
| `AI_ESP32_C3_最小系统_12pvch8` | `b4dbbf978c48` | 2 | 1 | 1 |
| `AI_ESP32_C3_最小系统_13pc12u` | `1aa8dde52763` | 2 | 2 | 0 |
| `AI_OLED_底板_5p5g6m` | `661ea2ade1ce` | 2 | 2 | 0 |
| `AI_RP2040_系统_15pqy38` | `0dca7bca51e2` | 2 | 2 | 0 |
| `AI_RP2040_系统_15pqy38` | `409d4c73e21c` | 3 | 2 | 1 |
| `AI_USB_C_入口板_8pvva6` | `efa232f46568` | 2 | 2 | 0 |
| `AI_传感器___充电___显示_20pvd4t` | `ed734ee92ccd` | 13 | 11 | 2 |
| `AI_传感器模块_7pfcbz` | `926ab38540ff` | 2 | 2 | 0 |
| `AI_按键板_4p4rpj` | `4e4d46d6fb63` | 2 | 2 | 0 |
| `AI_有源振荡器板_4psyuq` | `ba5afa2173d8` | 3 | 2 | 1 |
| `AI_纯分立_6p7j98` | `ca8b9f6c9f7d` | 2 | 2 | 0 |
| `AI_闭环步进驱动板_51p9fc0` | `e078ce5236b5` | 2 | 1 | 0 |
| `Crystal_RTC_Clock` | `53089446277a` | 4 | 3 | 1 |
| `ESP32C3_Minimal` | `2b8d7fb583ff` | 2 | 2 | 0 |
| `ESP32S3_Wireless_Mic` | `f833f9d7628d` | 2 | 0 | 0 |
| `SHT30_I2C_TempHumidity` | `24cde6e7faad` | 6 | 4 | 0 |
| `USBC_Power_ESD` | `62fe4dc9e010` | 2 | 2 | 0 |
| `USBC_Power_ESD` | `bf8b3e2800b1` | 2 | 0 | 0 |

B 组受控配对里出现过的差异键（只列读数，不判定）：

| 键 | 判据分类 | 波及配对 |
|---|---|---|
| `indep.exitCode` | invariant | 2 |
| `indep.exitWhy` | invariant | 2 |
| `indep.gates.pipelineSelfOk` | invariant | 2 |
| `indep.gates.verifyArtifacts` | invariant | 2 |
| `run.gates.artifacts` | invariant | 2 |
| `run.gates.drcLeafCount` | invariant | 2 |
| `run.gates.drcPassed` | invariant | 2 |
| `run.gates.drcTotalCount` | invariant | 2 |
| `run.gates.errorList` | invariant | 2 |
| `run.gates.errors` | invariant | 2 |
| `run.gates.exportsOk` | invariant | 2 |
| `run.gates.pouredCount` | invariant | 2 |
| `run.gates.pourRebuildOk` | invariant | 2 |
| `indep.boardAreaMil2` | varying | 1 |
| `indep.boardAreaMil2` | varying | 1 |
| `indep.boardAreaMil2` | varying | 1 |
| `indep.exitCode` | invariant | 1 |
| `indep.exitCode` | invariant | 1 |
| `indep.exitWhy` | invariant | 1 |
| `indep.exitWhy` | invariant | 1 |
| `indep.finalOk` | invariant | 1 |
| `indep.finalOk` | invariant | 1 |
| `indep.finalOk` | invariant | 1 |
| `indep.gates.artifactsFormat` | invariant | 1 |
| `indep.gates.artifactsFormat` | invariant | 1 |
| `indep.gates.artifactsFormat` | invariant | 1 |
| `indep.gates.deliverableDocs` | invariant | 1 |
| `indep.gates.deliverableDocs` | invariant | 1 |
| `indep.gates.drcIndependent` | invariant | 1 |
| `indep.gates.drcIndependent` | invariant | 1 |
| `indep.gates.fabcheck` | invariant | 1 |
| `indep.gates.fabcheck` | invariant | 1 |
| `indep.gates.pipelineSelfOk` | invariant | 1 |
| `indep.gates.verifyArtifacts` | invariant | 1 |
| `indep.reachedFinal` | invariant | 1 |
| `indep.strategy` | varying | 1 |
| `indep.strategy` | varying | 1 |
| `indep.strategy` | varying | 1 |
| `run.gates.addExports` | indeterminate | 1 |
| `run.gates.addExports` | indeterminate | 1 |
| `run.gates.addExports` | indeterminate | 1 |
| `run.gates.antennaKeepout` | invariant | 1 |
| `run.gates.clearanceRevertDangling` | invariant | 1 |
| `run.gates.clearanceRevertOk` | invariant | 1 |
| `run.gates.clearanceRevertOk` | invariant | 1 |
| `run.gates.copperVoids.built` | invariant | 1 |
| `run.gates.copperVoids.declared` | invariant | 1 |
| `run.gates.copperVoids.list` | invariant | 1 |
| `run.gates.copperVoids.skipped` | invariant | 1 |
| `run.gates.drcLeafCount` | invariant | 1 |
| `run.gates.drcPassed` | invariant | 1 |
| `run.gates.drcTotalCount` | invariant | 1 |
| `run.gates.envFaultList` | invariant | 1 |
| `run.gates.envFaults` | invariant | 1 |
| `run.gates.exportsTotal` | invariant | 1 |
| `run.gates.imported` | invariant | 1 |
| `run.gates.layoutState` | invariant | 1 |
| `run.gates.mismatches` | invariant | 1 |
| `run.gates.outlineOk` | invariant | 1 |
| `run.gates.placementMode` | invariant | 1 |
| `run.gates.placementOk` | invariant | 1 |
| `run.gates.placements` | invariant | 1 |
| `run.gates.routeRecovered` | invariant | 1 |
| `run.gates.routeState` | invariant | 1 |
| `run.gates.schDrcErrors` | invariant | 1 |
| `run.gates.warnList` | invariant | 1 |
| `run.gates.warns` | invariant | 1 |

## C 组（样本不足）与 D 组（可比性不足）

- **C 组：71 个设计只有 1 次运行**（共 71 次运行），无法构成配对，单独计数，不进入 A/B 分母。
  - 名单：`AIGLASS_HeadEnd_PWR_V0@3db497a79ea7`、`AI_ESP32_C3_最小系统_10ps7kv@7eece29b9d65`、`AI_ESP32_C3_最小系统_13pc12u@8acbf93dd6dd`、`AI_ESP32_C3_最小系统_13pc12u@e6e9d2ecb260`、`AI_ESP32_C3_最小系统_13pmys5@d9d7fd35d3a2`、`AI_ESP32_C3_最小系统_13pxa9o@e13712723418`、`AI_ESP32_C3_最小系统_15pganm@7ff2610dccae`、`AI_ESP32_C3_最小系统_15pl29e@98d834911f3b`、`AI_I2S_功放板_5pqysd@2d31a49585d6`、`AI_I2S_麦克风板_4ph8in@0a61bea0afa7`、`AI_IMU_板_8pnvkp@f8c58b2dc743`、`AI_RP2040_系统@NO-DESIGN-SNAPSHOT`、`AI_RP2040_系统_13pefer@1e40b5a1bbae`、`AI_USB_C_入口板_8pvva6@cf9e3a308f7d`、`AI_传感器___LDO_10pus72@4f6f2d30801c`、`AI_传感器___LDO_11p4flb@2f7d74801be5`、`AI_传感器___LDO_16p2sh2@5b65abafa116`、`AI_传感器___LDO_9pq32s@NO-DESIGN-SNAPSHOT`、`AI_传感器___充电___显示_16pck03@NO-DESIGN-SNAPSHOT`、`AI_传感器___充电___显示_18p4sgg@4a85f27b2752`、`AI_传感器___充电___显示_19pia69@NO-DESIGN-SNAPSHOT`、`AI_传感器___充电___显示_19ptbuz@cc6c2f5fa008`、`AI_传感器模块@NO-DESIGN-SNAPSHOT`、`AI_传感器模块_6peia7@02b503d96674`、`AI_传感器模块_6psjho@NO-DESIGN-SNAPSHOT`、`AI_传感器模块_7pfcbz@f42133bb4af2`、`AI_时钟源板_4pu2gj@ac783650619a`、`AI_有源振荡器板_4pi9mv@e47f9f5665e6`、`AI_有源振荡器板_7pmlk9@80d71b68db80`、`AI_电机驱动板_10pj4ml@59f3576fbd2f`、`AI_稳压板_6pe2os@4210e9724e80`、`AI_稳压板_7pf5gw@dc39b42826da`、`AI_纯分立@NO-DESIGN-SNAPSHOT`、`AI_纯分立_17py4dl@2840a5258453`、`AI_纯分立_19pl4cd@NO-DESIGN-SNAPSHOT`、`AI_纯分立_20p4chz@33c06fdeafa9`、`AI_纯分立_3pnlif@a6d2412d0ddc`、`AI_纯分立_4pm9kw@dd8157aa8dba`、`AI_纯分立_9p271i@73f947570b7f`、`AI_锂电池充电板_10prplo@1d4aa69a2098`、`AI_锂电池充电板_7pbt8q@NO-DESIGN-SNAPSHOT`、`AI_锂电池充电板_7pepkp@NO-DESIGN-SNAPSHOT`、`AI_锂电池充电板_8pynvf@8dd2894b072d`、`AI_闭环步进驱动板_50pafnc@6bfd1566d7ad`、`AI_闭环步进驱动板_55p9fk4@08dc0897901e`、`AI_闭环步进驱动板_55p9fk4@127359e92e6a`、`AI_闭环步进驱动板_55p9fk4@74338e2a281a`、`AI_闭环步进驱动板_58pha76@2eee7ac55fdd`、`AI_闭环步进驱动板_58pha76@549ca1d2496e`、`AI_闭环步进驱动板_58pha76@91c92e2496a9`、`AI_闭环步进驱动板_58pha76@f46cb4d4578a`、`ESP32S3_Wireless_Mic@f42159c3bc62`、`ESP32S3_Wireless_Mic_V3@155e8fbd26b3`、`ESP32S3_Wireless_Mic_V3@62cfaa4bda7a`、`ESP32S3_Wireless_Mic_V3@8363baa73ce5`、`ESP32S3_Wireless_Mic_V3@dcbb54a80df2`、`ESP32S3_Wireless_Mic_V5@176c73b9e449`、`ESP32S3_Wireless_Mic_V6a@d30a7b057bdd`、`ESP32S3_Wireless_Mic_V6a_V4@ca7ee1263c51`、`LED_RGB_Indicator@bc13876b604d` …
- **D 组：27 个设计有 ≥2 次运行，但 0 个受控配对**（组内每次运行的 pipeline3.js 版本都不同，共 74 对未受控配对），同样不进入 A/B 分母。
  - `AI_ESP32_C3_最小系统_13pc12u@1aa8dde52763`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 B）
  - `AI_ESP32_C3_最小系统_13pc12u@458f7b8c9b38`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 A）
  - `AI_ESP32_C3_最小系统_13pc12u@59bbb5d1c48a`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 A）
  - `AI_ESP32_C3_最小系统_15pl29e@37550df537fc`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 A）
  - `AI_OLED_底板_5p5g6m@661ea2ade1ce`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 B）
  - `AI_RP2040_系统_15pqy38@0dca7bca51e2`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 B）
  - `AI_USB_C_入口板_8pvva6@efa232f46568`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 B）
  - `AI_传感器模块_7pfcbz@926ab38540ff`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 B）
  - `AI_按键板_4p4rpj@4e4d46d6fb63`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 B）
  - `AI_纯分立_6p7j98@ca8b9f6c9f7d`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 B）
  - `AI_闭环步进驱动板_51p9fc0@e078ce5236b5`：2 次运行 / 1 个代码版本 / 1 对未受控配对（类别 B）
  - `AI_闭环步进驱动板_55p9fk4@22bd4cd674d4`：4 次运行 / 3 个代码版本 / 6 对未受控配对（类别 A）
  - `AI_闭环步进驱动板_58pha76@0c67811ef3c6`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 A）
  - `AI_闭环步进驱动板_58pha76@1cba03a75fc2`：3 次运行 / 3 个代码版本 / 3 对未受控配对（类别 A）
  - `AI_闭环步进驱动板_58pha76@3685b06a293b`：4 次运行 / 4 个代码版本 / 6 对未受控配对（类别 A）
  - `AI_闭环步进驱动板_58pha76@c89ffa72e9ed`：4 次运行 / 4 个代码版本 / 6 对未受控配对（类别 A）
  - `AI_闭环步进驱动板_58pha76@cb396d7da08c`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 A）
  - `ESP32C3_Minimal@2b8d7fb583ff`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 B）
  - `ESP32S3_Wireless_Mic@f833f9d7628d`：2 次运行 / 0 个代码版本 / 1 对未受控配对（类别 B）
  - `ESP32S3_Wireless_Mic_V2@24c1ae04b0bc`：3 次运行 / 0 个代码版本 / 1 对未受控配对（类别 A）
  - `ESP32S3_Wireless_Mic_V3@3940d6b6ee0e`：2 次运行 / 1 个代码版本 / 1 对未受控配对（类别 A）
  - `ESP32S3_Wireless_Mic_V5@ad6ccbdfdc22`：3 次运行 / 0 个代码版本 / 3 对未受控配对（类别 A）
  - `ESP32S3_Wireless_Mic_V5@c035633e53b7`：5 次运行 / 0 个代码版本 / 10 对未受控配对（类别 A）
  - `ESP32S3_Wireless_Mic_V6a_V4@50282ff392bc`：4 次运行 / 4 个代码版本 / 6 对未受控配对（类别 A）
  - `SHT30_I2C_TempHumidity@24cde6e7faad`：6 次运行 / 4 个代码版本 / 15 对未受控配对（类别 B）
  - `USBC_Power_ESD@62fe4dc9e010`：2 次运行 / 2 个代码版本 / 1 对未受控配对（类别 B）
  - `USBC_Power_ESD@bf8b3e2800b1`：2 次运行 / 0 个代码版本 / 1 对未受控配对（类别 B）

## 未受控配对里的差异键（只作参照）

跨代码版本的 2656 对配对一律不进判据，但它们能说明「代码改了」和「同输入重跑」必须分开报。出现最多的差异键：

| 键 | 判据分类 | 波及配对 |
|---|---|---|
| `indep.boardAreaMil2` | varying | 1377 |
| `indep.strategy` | varying | 1331 |
| `indep.gates.pipelineSelfOk` | invariant | 1330 |
| `indep.gates.verifyArtifacts` | invariant | 1329 |
| `indep.exitCode` | invariant | 1307 |
| `indep.exitWhy` | invariant | 1307 |
| `indep.gates.drcIndependent` | invariant | 1197 |
| `indep.gates.fabcheck` | invariant | 1197 |
| `indep.gates.deliverableDocs` | invariant | 1197 |
| `indep.gates.artifactsFormat` | invariant | 1196 |
| `indep.finalOk` | invariant | 1195 |
| `indep.healPlans.triedCount` | varying | 1194 |
| `indep.healPlans.tried` | varying | 1194 |
| `run.gates.mismatches` | invariant | 1169 |
| `indep.healPlans.skipped` | varying | 1143 |
| `indep.healPlans.healPlanSkipped` | varying | 1143 |
| `run.gates.addExports` | indeterminate | 914 |
| `run.gates.drcLeafCount` | invariant | 830 |
| `run.gates.drcTotalCount` | invariant | 830 |
| `run.gates.drcPassed` | invariant | 736 |

## 分组与配对口径（为什么分母要这么切）

1. **分组不按目录名前缀单独切。** 目录名前缀（设计名 + 6~8 位 hash 片段）在同一设计反复运行时是稳定的，
   但同一前缀下的 `_design.snapshot.json` 内容会变：73 个前缀里 13 个出现过 ≥2 份不同设计快照（最多 10 份）。
   把设计内容已经改过的运行算成「同一设计」，会让 A 组的「必须 100% 一致」变成伪命题。
   所以本轮分组键 = **目录名前缀 + 设计快照内容 sha256[:12]**。
2. **配对必须按代码版本分层。** 产物里能读到的代码版本只有 `pipeline3.js`（嘉立创 EDA 驱动）的 sha。
   out/ 快照横跨 133 个版本，全配对中只有 2.38% 是同版本。
   跨版本配对是「代码换了」，不是「同一输入重跑」—— 只作参照，不进判据。
3. **受控配对** = 同设计快照 + 同 `pipeline3.js` sha。A 组判据只吃这一层。
4. **值比较**：一律归一为「键排序后的紧凑 JSON 字节」再逐字节比较（两个 writer 生成的键序不同，不代表取值不同）。

## 这不证明什么

1. **它比的是历史产物的自述 gates，不是重跑。** 每条读数都来自 `out/` 里已经落盘的 `_run.json` / `_gates.independent.json`。
   它证明不了「同一输入今天再跑一次仍一致」—— 要证那件事必须真跑一次构建，而本轮不跑（离线、零 EDA 启动）。
2. **它是 n 很小的读数，不是全库确定率。** A 组只有
   7 组 / 76 对受控配对；这 76 对里有多少对一致，就是本报告能说的全部。
   不要把「不变键一致率 xx%」读成「确定性 = xx%」，也不要把剩下那部分的占比反推成任何全库比例。
3. **不变键清单本身是判断，不是测量。** 哪个键算「语义读数」、哪个键算「按设计就该变」，是我按键名与语义人工分类的结果，
   清单与理由在「判据三分类」一节逐条列出。换一套分类可以得出不同的分母 —— 所以分类必须和读数一起被引用。
4. **它证明不了 B 组「应该」一致或不一致。** B 组只给读数、不设阈值，任何「B 组一致率 xx% 所以合格/不合格」的读法都超出本探针。
5. **受控配对只控住了 pipeline3.js。** 产物里没有记录 Node 侧 `core/` 与 `scripts/` 的版本（无 build sha 字段），
   所以「同 rev」只能保证嘉立创 EDA 驱动同源；同版本配对里的差异仍可能混入 Node 侧代码变更。这是本轮**没能控住**的变量。
6. **不变键一致 ≠ 产物一致。** 本探针比较的是 gates 键值；`Gerber.zip` / `Board.step` 的字节是否一致没有逐字节比对，
   只在 `run.gates.addExports` 的文件尺寸变化上间接可见，而那被单列为不定键。
7. **分母是这批快照的分母。** 换一台机器、换 EDA 版本、或 `out/` 再来一批新产物，读数都可能变；引用时必须带 as-of。

## 探针自己怎么证明它不是恒绿

`node test/determinism-probe.mjs --selftest` 用合成样本跑同一套分组/配对/判定/渲染代码，要求：

1. 「两次运行 gates 完全一致」的 A 组样本 → 判定 `pass`（对应退出码 0）；
2. 「两次运行只差一个不变键」的 A 组样本 → 判定 `fail`（对应退出码 1），且不一致项能在报告里定位到那个键；
3. 「只差 projectUuid / generatedAt」的样本 → 仍判 `pass`（证明应变元字段没有误伤判据）；
4. 「只差应变键 healPlans.triedCount」的样本 → 仍判 `pass`，但该差异会被记进应变桶（证明排除清单真的在起作用）；
5. 「跨代码版本」的样本 → 判 `insufficient`（不冒充通过，也不冒充失败）；
6. 「只有 1 次运行」的样本 → 只进 C 组，不进 A/B 分母；
7. 「一边缺键」的样本 → 记为不一致（缺键也是不一致，不能静默跳过）。

任一条不成立，自检退出 2。

---

生成器：`test/determinism-probe.mjs`（纯 Node 内置模块，无第三方依赖）· 机器读数：`out/_probe/determinism/readings.json`
