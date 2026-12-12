# CLI 参考

`node cli/pcb.mjs` 是零依赖薄壳，全部操作**只在一处实现**（`core/ops.mjs` 的 `OPS` 表）：
本页的用法与退出码来自 `node cli/pcb.mjs list` 与 `node cli/pcb.mjs describe <op>` 的真实输出，
MCP 工具名是同名加 `pcb_` 前缀。**本页只记最终形态**，能力状态与数字分别见 [STATUS](../STATUS.md)
与 [MEASUREMENTS](../MEASUREMENTS.md)。操作个数不写死 —— 以 `node cli/pcb.mjs list` 与 `OPS` 表为准。

通用约定：

- 参数一律 `--flag`；`--dry` 这类布尔开关只写名字。未知操作与未知参数都退 **2**，不许降级成警告。
- stdout 只有一行摘要 JSON，日志走 stderr。`--help` 退 0；完全不给子命令退 2。
- `node cli/pcb.mjs list` 打印自描述表；`node cli/pcb.mjs describe <op>` 打印单个操作（`--human` 附可复制示例）。

## `idea-to-design`

用法：`node cli/pcb.mjs idea-to-design "<中文想法>" [--out <路径>] [--dry] [--allow-partial]`

| 参数 | 必填 | 说明 |
|---|---|---|
| `idea`（位置参数） | 是 | 中文想法，例如「做一个 SHT30 温湿度采集板，I2C 经排针引出」 |
| `--out` | 否 | 输出路径，默认 `designs/gen-<slug>.json` |
| `--dry` | 否 | 只打印，不写盘 |
| `--allow-partial` | 否 | 接受「点名了但配方装不上」的器件（默认拒绝，避免静默做出少料的板） |

退出码：`0` 已生成 / `1` 想法被拒绝（点名了但装不上）/ `2` 缺参数或脚本没能运行。
示例：`node cli/pcb.mjs idea-to-design "做一个 SHT30 温湿度采集板" --dry`
失败时先看什么：stderr 里被点名的器件；确认 `designs/_catalog.json` 里有对应 LCSC 号与引脚。

## `charm`

用法：`node cli/pcb.mjs charm <图片> [--width 55] [--mask "#2C4E8A"] [--layers 2] [--gerber] [--fabcheck] [--push] [--dry-run] [--install]`

| 参数 | 必填 | 说明 |
|---|---|---|
| `image`（位置参数） | 是 | 角色图（相对仓库根或绝对路径） |
| `--width` / `--mask` / `--layers` | 否 | 成品宽度（默认 55 mm）/ 阻焊底色 hex / `2` 或 `6`（默认 `2`） |
| `--out` | 否 | 产物目录，默认 `out/charm-<slug>-<YYYYMMDD-HHmmss>` |
| `--dry-run` | 否 | 只打印计划：零写盘、零子进程（也不探活 `uv`） |
| `--install` | 否 | 技能目录缺失时从 Gitee clone 到 `vendor/anime-pcb-charm/` 并 `uv sync` |
| `--push` | 否 | 灌进嘉立创 EDA 专业版（V4.1.70+，需要客户端在跑；**本仓库未验证**） |

其余参数（`--gold-dense` / `--line-mode` / `--back-image` / `--no-skin-silk` / `--tab` / `--tab-xy` / `--preprocess` / `--clear` / `--project` / `--cli-path` / `--charm-dir`）见 [挂件](../../.agents/skills/pcb-auto/references/CHARM.md)。

退出码与 `build` 同构 —— **导出失败算结论，跑不起来算没量成**：`0` 产物齐全（要求 `fabcheck` 时它判可下单）/ `1` 结论为否（`design` / `export` / `gerber` 任一阶段非 0，或 `fabcheck` `orderable=false`；**同一次里两者都有时报 1**）/ `2` 没能测（缺 `uv`、技能目录找不到且没给 `--install`、图片不存在、超时或取消、空 GTP 补包 / zip 追加 / 改名没做成、`fabcheck` 输出不可解析或它自己退 2、`--push` 失败）。
示例：`node cli/pcb.mjs charm test/fixtures/charm-face.png --width 55 --layers 2 --mask "#2C4E8A"`（退 0；随后 `fabcheck` 退 0，0 阻断 / 2 警告）
失败时先看什么：`stages[]` 里哪一段退出非 0；`charm.json` 的 `compat` / `fabcheck` / `push`；缺 `uv` 或技能目录时看 `error.detail` 与 `nextAction`。
**边界**：离线 `--gerber` 不替代 EDA 的 DRC / 导出；`--push` 灌板未在本机验证；离线包不含钢网层，集成层补的是**合法空 GTP**（只声明空层，不是伪造铜 / 丝印）。详见 [CHARM](../../.agents/skills/pcb-auto/references/CHARM.md)。

## `build`

用法：`node cli/pcb.mjs build <设计 JSON 路径>`

| 参数 | 必填 | 说明 |
|---|---|---|
| `design`（位置参数） | 是 | 设计 JSON 路径（相对仓库根或绝对路径） |

退出码：`0` 流水线跑完且产物齐（`_run.json.ok=true`，**仍不是可下单**）/ `1` 跑完但有闸门没过 / `2` 没能运行（缺 pwsh、设计文件不存在、超时或取消）。
示例：`node cli/pcb.mjs build designs/d1-sht30.json`
失败时先看什么：`out/<run>/_run.json` 的 `gates` 与日志 JSON；**能不能下单要另跑 `fabcheck`**，两者不是一回事。

## `fabcheck`

用法：`node cli/pcb.mjs fabcheck <产物目录> [--review]`

| 参数 | 必填 | 说明 |
|---|---|---|
| `dir`（位置参数） | 是 | 产物目录（相对仓库根或绝对路径） |
| `--review` | 否 | 附加一份静态评审（kicad-happy），写在结果信封的 `review` 字段里；**不改变 fabcheck 自己的结论 / 退出码** |

退出码：`0` 可下单（0 条阻断）/ `1` 不可下单（≥1 条阻断，**这是结论不是错误**）/ `2` 调用错误（缺 dir、目录不存在、给的不是目录）。
示例：`node cli/pcb.mjs fabcheck examples/d1`（该样例退 1，1 条 `gerber.copper.thin`）
失败时先看什么：输出里的 `blockerIds` 与 `blockers`；完整四数组明细用 `node scripts/fabcheck.js <dir>`（别用正则数 `"id"`，那是四个数组的总和）。

**板类声明（可选）**：产物目录下可以放 `board-manifest.json`，声明这块板是什么类、
按板类不需要哪些产物。契约与三种板类的判据见 [板类声明](../BOARD-MANIFEST.md)，
形状真源是 `schemas/board-manifest.schema.json`。声明**只能抑制与它一一对应的阻断**，
抑制一律进 `notes` 的 `declared.absent.<name>`（**不进 `passes`**）；声明与事实不符会记
`manifest.declaration.stale` 并按未声明处理。没有这个文件时行为与引入前等价。

新增的机器可读字段（纯增量）：

| 字段 | 内容 |
|---|---|
| `facts.boardManifest` | `{ boardClass, declaredAbsent, source, sha256_12 }`；`source` 是 `board-manifest.json` 或 `default`，`sha256_12` 是声明文件哈希（default 时为 `null`） |
| `summary.line` | 点明板类（PASS 也点），例：`可打样（decorative：按声明缺失 bom,pnp,netlist）：0 阻断 / …` |
| `notes` | `declared.absent.<name>` / `declared.empty.<layer>` / `manifest.declaration.stale` |
| `blockers` | 新增 `manifest.invalid` / `manifest.class.contradiction` / `manifest.rationale.missing`（都是**声明本身**有问题，修声明，不要改判据） |

**退出码语义不变**：`0` / `1` / `2` 三个码的含义与上面表格一致，板类声明不新增第四个码。

## `review`

用法：`node cli/pcb.mjs review <目录> [--stages gerbers,schematic,pcb,cross,emc,thermal,spice,bom] [--strict] [--online]`

| 参数 | 必填 | 说明 |
|---|---|---|
| `dir`（位置参数） | 是 | 目标目录：含 `.kicad_sch` / `.kicad_pcb` / 含 Gerber 的 zip / 散装 Gerber + 钻孔 |
| `--stages` | 否 | 逗号分隔的 stage（不写 = 默认集，缺输入的 stage 记 `skipped` + `reason`，**不算失败**） |
| `--strict` | 否 | warning > 0 也退 1（默认只让 error 级发现退 1） |
| `--online` | 否 | 允许 online 组（`bom`，要分销商 key）跑；默认离线 |

退出码：`0` 所有**执行的** stage 完成且 error 级发现 0（warning 允许）/ `1` 有 error 级发现、`--strict` 下 warning>0、或自动模式下有 stage 失败 —— **这是结论不是错误** / `2` 没能测（缺 Python ≥ 3.10、目录不存在、没有可评审产物、显式点名的 stage 跑不起来）。
示例：`node cli/pcb.mjs review examples/d1`（退 0，`status=warn`，1 条 warning `GR-003`）
失败时先看什么：`summary` 里的 `stagesRequested / stagesRun / stagesSkipped / stagesFailed` 与各 stage 的 `reason`；**`skipped` 不是通过**。
**边界**：这是**静态规则评审，不是电气验证** —— 规则本体是 vendored 的 kicad-happy v3.0.2（MIT），误报漏报归上游；它不测短路 / 间距 / 连通性，也不主张能下单。详见 [REVIEW](../../.agents/skills/pcb-auto/references/REVIEW.md)。

## `place-audit`

用法：`node cli/pcb.mjs place-audit <产物目录> [--seeds 1,2,3] [--maxNets 200]`

| 参数 | 必填 | 说明 |
|---|---|---|
| `dir`（位置参数） | 是 | 产物目录（含 `_design.snapshot.json` 或 `Netlist.json` + `PnP.csv` + `Gerber.zip`） |
| `--seeds` | 否 | 随机打乱基线的整数 seed，默认 `1,2,3`（固定 seed 可复现） |
| `--maxNets` | 否 | 最多分析多少条信号网（默认 200；截断写进 `notes`） |

退出码：`0` 量具跑完（读数在信封里）/ `1` **保留不用**：它不产生「结论为否」/ `2` 没能测（缺输入、目录不存在、读不到 `SIZES` 表）。
示例：`node cli/pcb.mjs place-audit examples/d1`（退 0；退化输入 —— 可分析信号网为 0，所以 0 交叉是 0/0，不是「完美布局」）
失败时先看什么：`inputs`（四个输入各自的 sha256_12 与来源）与 `metrics.*.denominator`；**任何读数都要连分母一起读**。
**边界**：**全是代理指标** —— 交叉数不是布线成本；MST 与去耦距离是器件中心→中心不是引脚→引脚；courtyard 用 `SIZES` 碰撞盒近似（未命中器件单独计分母，是下界）。多大的交叉算要紧要拿它自己的打乱基线当分母看。11 条原则见 [PLACEMENT-PRINCIPLES](../PLACEMENT-PRINCIPLES.md)。

## `census`

用法：`node cli/pcb.mjs census [--settle <秒>]`

| 参数 | 必填 | 说明 |
|---|---|---|
| `--settle` | 否 | 目录要静默多少秒才算沉淀，默认 180 |

**输出落点：`out/fab-census.last.json`（一次测量，不入库，随便覆盖）。**
它**不会**碰入库的发布证据 `out/_probe/fab-census.json` —— 那是随仓库发布的冻结测量，
也是 `docs/MEASUREMENTS.md` / `README.md` 等入口的唯一数字真源。

为什么必须分开：2026-12-07 夜，同一份一个字都没改的文档在 28 分钟内给出四个相反结论
（21:07 PASS → 21:16 FAIL → 21:41 PASS → 23:1x FAIL），因为每次普查都覆盖了那份证据。
红的不是「内容错了」，是「量的时候对象在动」。

退出码：`0` 普查跑完（`dirs: 0` 是**没有样本**，不是全部通过）/ `1` 保留不用（普查不产生「结论为否」）/ `2` 没能测（缺 Python、量具超时或退出非 0）。
示例：`node cli/pcb.mjs census --settle 180`
失败时先看什么：`source`（`live` 还是 `snapshot`）与 `refreshed`；缺 Python 时按 `nextAction` 设 `PCB_AUTO_PYTHON`。

## `census publish`

用法：`node cli/pcb.mjs census publish [--from <路径>] [--dry-run]`

把一次测量提升为**已发布的证据**。这是一次**显式动作**，不是普查的副作用。

| 参数 | 必填 | 说明 |
|---|---|---|
| `--from` | 否 | 要发布的测量，默认 `out/fab-census.last.json`。迁移旧快照时传 `out/_probe/fab-census.json` 就地补戳记 |
| `--dry-run` | 否 | 只预演校验与 id，不写盘 |

发布前会校验测量是否**完整到可以当证据**，任一项不过就拒绝发布（退 2）：
样本数 `n > 0`、`measured_at` 是带时区的 ISO-8601、`dirs_timed_out == 0`、
`rows` 条数与 `all.n` 一致、有 `reproduce` 复算命令。
**宁可没有新证据，也不要把「没量成」盖上发布戳** —— 盖上之后下游 8 个入口会当权威引用，
而且没有任何迹象表明它不完整。

发布时写入两个戳记：`published_at`（时刻）与 `measurement_id`
（**测量内容的哈希，不含这两个字段**）。id 可被任何人重算核对，所以不需要信任发布者。

退出码：`0` 已发布 / `2` 拒绝发布或写盘失败（测量不完整不是「结论为否」，是没量成）。

## `census verify-published`

用法：`node cli/pcb.mjs census verify-published [--from <路径>]`

重算 `measurement_id` 并与证据文件里的戳记比对。**这是「不认自述」的落点**：
不信任发布者时跑一次就够了。内容被改一个字而戳记没更新，会立刻被抓住。

退出码：`0` 可核对 / `1` 核对不上（证据的内容与戳记矛盾 —— 这是**发现了失败**，不是没量成）。
示例：`node cli/pcb.mjs census verify-published --human`

## `verify`

用法：`node cli/pcb.mjs verify [--skip-census] [--review]`

| 参数 | 必填 | 说明 |
|---|---|---|
| `--skip-census` | 否 | 跳过 DFM 普查（约 17 s → 6 s） |
| `--review` | 否 | 附加一份对仓库根的静态评审（写在结果信封的 `review` 字段里）；**不改变 verify 自己的结论 / 退出码** |

退出码：`0` 全部判据通过 / `1` 有判据没过（结论不是错误）/ `2` 没能测（缺 pwsh、语料为空 NOSAMPLE）。
示例：`node cli/pcb.mjs verify --skip-census`
失败时先看什么：`verify-delivery.ps1` 的 `PASS / INFO / WARN / FAIL / ERROR / NOSAMPLE` 逐项读数；`NOSAMPLE` 既不算通过也不算失败。

## `doctor`

用法：`node cli/pcb.mjs doctor`（无参数；只读，不写盘）

退出码：`0` 全部就绪 / `1` 有阻塞项（例如没有 EDA，则 `build` 不可用）/ `2` 自检器自己没能运行。
示例：`node cli/pcb.mjs doctor`
失败时先看什么：输出里的 `blockers` 与 `nextAction`；`warnCount` 只提醒，不阻断。

## 本页只记最终形态

能力**状态**（哪些 verified / limited / not-run）在 [STATUS](../STATUS.md)；
**数字**（分母、settle、as-of）在 [MEASUREMENTS](../MEASUREMENTS.md)；平台矩阵在 [SUPPORT](../SUPPORT.md)。
本页不复述状态与数字，改参数时只改这里与 `core/ops.mjs` 的自描述表。
