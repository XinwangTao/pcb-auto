# 实测数字 · 唯一权威页

> **铁律：本页是全部实测数字的唯一维护位置。** 仓库里其他任何文档（[根 README](../README.md)、
> [llms.txt](../llms.txt)、[STATUS](STATUS.md)、MCP 工具描述、发布说明）提到这些数字时，只许链接本页
> 并带出本页的 as-of，**不许抄一份数值** —— 抄出来的第二份一定会漂移。
>
> 一个数字要成立，必须同时给三样：**分母**（哪个集合）、**settle 窗口**（或明确写「不设窗口」）、
> **as-of（ISO 8601）**。缺一样就不是测量，是口号。规则来源见 [AGENTS.md](../AGENTS.md) 的「三条不许」。

## 总表

| 指标 | 值 | 分母 | settle 窗口 | as-of (ISO 8601) | 复算命令 |
|---|---|---|---|---|---|
| 产物目录 `dirs`（= 本次快照的 `all.n`） | 159 | `out/` 下带 `_run.json` 的目录 | 180 s | 2026-12-05T17:04:17+08:00 | `node cli/pcb.mjs census --settle 180` |
| 可下单 `fabOk` / 有阻断 `blocked` / 解析失败 `parseErrors` | 114 可下单 / 45 有阻断 / 0 解析失败 | 159 目录 | 180 s | 同上 | 同上 |
| 可下单率 / 有阻断占比 | 71.7 % / 28.3 % | 114 ÷ 159、45 ÷ 159 | 180 s | 同上 | 同上（两个计数相除） |
| 自评 `ok=true` / 其中真可下单 | 106 / 106 | 159 | 180 s | 同上 | 同上（输出字段 `selfOkTrue` / `selfOkTrueOk`） |
| 危险方向分歧（自评 ok 但不可下单） | 0 | 106 | 180 s | 同上 | 同上（106 − 106） |
| 悲观方向分歧（自评失败但可下单） | 8 | 53 | 180 s | 同上 | 同一次 census 输出：`selfOkFalse = dirs − selfOkTrue`（159 − 106 = 53），其中 8 个其实可下单 |
| 阻断实例分类 | `drc.leaves.open` 45 · `gerber.coord.outside` 33 · `pnp.outside` 7 · `file.missing` 6 · `drill.outside` 5 · `gerber.copper.thin` 2 · `antenna.keepout.copper` 2 · `netlist.parse` 1 | 实例数（一个目录可有多条；合计 101 > 45 个目录，因为同一目录可有多条阻断） | 180 s | 2026-12-05T17:04:17+08:00 | 快照的 `blocker_ids` |
| `fabcheck examples/d1` | 退出 1 · 1 条阻断 `gerber.copper.thin`（27 < 40 图元） | 1 个目录 | 不设窗口 | 2026-12-05T06:54:18.808Z | `node cli/pcb.mjs fabcheck examples/d1` |
| `doctor` | 退出 0 · 7 通过 / 3 提醒 / 0 阻塞（**前提：仓库根已 `npm install`**；干净 clone 里会多一条 acorn/eslint-scope 缺失，正确地报成阻塞，退出 1） | 10 项前置检查 | 不设窗口 | 2026-12-05T06:51:25.939Z | `node cli/pcb.mjs doctor` |
| `npm test` 串起来的闸门数 | 38 | `package.json` 的 `scripts.test` 按 `&&` 分段 | 不设窗口 | 2026-12-05T06:57:55.795Z | `node -e "console.log(require('./package.json').scripts.test.split('&&').length)"` |
| CLI 契约测试 | 25 项全过 | 25 个 `check()` | 不设窗口 | 2026-12-05T06:56:10.788Z | `node test/cli-contract.mjs` |
| 插件装载测试 | 10 项全过 | 10 项 | 不设窗口 | 2026-12-05T14:30:03+08:00 | `node test/plugin-harness.mjs` |
| `fabcheck` 判据突变测试 | 16 / 16 命中 · 覆盖 15 / 72 = 20.8 % | 16 个突变 / 72 个注册判据 | 不设窗口 | 2026-12-05T06:55:08.807Z | `node test/mutants.mjs` |
| `npm pack --dry-run` | 394 文件 · 打包 1.12 MB · 解包 3.32 MB | `package.json` 的 `files` 白名单 | 不设窗口 | 2026-12-05T17:46:59+08:00（**在干净 worktree 里量的**；主工作树会因并行会话的未跟踪文件偏大到 455 文件 / 1.93 MB） | `npm pack --dry-run --json` |
| 无人值守记录 | 83 条（4 轮）/ ok 70、not ok 13 | `logs/overnight-summary.json` 的条目 | 不设窗口 | 2026-11-26T01:56:18+08:00 – 2026-11-26T09:22:02+08:00 | `node -e "const a=require('./logs/overnight-summary.json');console.log(a.length, new Set(a.map(r=>r.round)).size)"` —— **此命令只能在作者机器上跑**：`logs/` 被 `.gitignore` 忽略（见 `.gitignore` 的 `/logs/`），裸 clone 里没有这个文件，`require` 会 `MODULE_NOT_FOUND`。与 T6/T7 同一口径：**缺语料 = 跑不了，不写进「通过」的分母** |

`npm pack` 从 v1.2.0 的 **6.4 MB 打包 / 589 文件**（`files` 含 `test/ scripts/ designs/ api/`，
打出去的是源码快照）收敛到 **1.12 MB 打包 / 394 文件**（`files` 白名单 + `.npmignore`，在干净 worktree 量的）。
**文件数会随文档增长，打包体积基本不变** —— 引用时带上 as-of；
判据是「买包的人拿到它能不能跑这 6 个操作」，不是「文不文档齐全」。

> **⚠ 上表那行 `npm pack` 不是 GitHub Release 的发布物。**
> Release 资产由 `tools/pack-release.mjs` 构建（**另一套白名单**；它在 v1.3.0 是 306 文件 / 972,728 B，会随文档变 —— **具体数不在此写死，用下面的复算命令现量**），
> 两者内容不同，**不要互相引用**：
> - `npm pack` = npm 安装包：`package.json` 的 `files` 白名单，**不含** `out/_probe/`（census 量具）、
>   也不含 `INSTALL-NOTE.md`，所以装完跑不了 `census`；
> - `pack-release` = Release 资产：额外带 `out/_probe/` 与 `INSTALL-NOTE.md`，**明确不含** `test/`
>   与 `tools/`（`release-check` / `pack-release` 自身被排除）。
>
> v1.3.0 曾一度让 `release.yml` 跑 `npm pack`，导致真实资产缺 census 量具而文档说走
> `pack-release` —— **两套包共存时，必须写清哪一行说的是哪一个**。
> 复算：`node tools/pack-release.mjs --out dist` 后数 `tar -tzf`。

## 分母为什么会变

同一份 `out/`，几个数**都成立**，差值全部来自「什么时候扫」与「哪个 `fabcheck` 版本在跑」。
下面这组是**同一天内**三次读数，可见分母怎么动、以及哪个量其实很稳：

| 口径 | 目录数 | 可下单 | 扫描时刻（as-of） | 依据 |
|---|---|---|---|---|
| settle 180 s（**本页权威读数**，跑的是本版提交里的 `fabcheck.js` sha12 `30CBAC29A8FC`） | **159** | **114** | 2026-12-05T17:04:17+08:00 | 快照文件 `out/_probe/fab-census.json` 已随本版入库；0 解析错 |
| settle 180 s（同日更早，同一份 `fabcheck`） | 158 | 114 | 2026-12-05T08:13:01.951Z | 又沉淀了 1 个目录 |
| settle 180 s（同日更早，工作树里的 `fabcheck` 多一版「修复指引」输出，sha12 `FA5D001397BD`） | 156 | 114 | 2026-12-05T06:48:14.728Z | 当时 1 个在飞（`AI_闭环步进驱动板_51p9fc0-20261205-143132`，age 129.4 s < 180 s） |

**读法**：三次读数里 `fabOk` **一直是 114** —— 从 156 涨到 159 的那 3 个目录全都不可下单
（`drc.leaves.open` 由 42 涨到 45）。所以「可下单数」很稳，而「占比」由 73.1 % 降到 71.7 %。
**占比会动，绝对数更稳**；引用时两者都要带 as-of。
这也说明另一件事：**`out/_probe/fab-census.json` 会被两个东西重写** ——
`node cli/pcb.mjs census`，以及 `verify-delivery.ps1`（它内部会跑 `out/_probe/fab-census.py`，
见脚本 L133-145；加 `-SkipCensus` 才跳过、沿用上一次的 JSON）。
所以任何「复算：读快照」的说法都必须同时说**哪一版快照**。

**随本版入库的那一版是谁写的**：是 **T7 的 `node cli/pcb.mjs census --settle 180`** 写的 ——
`measured_at = 2026-12-05T17:04:17+08:00` 是那次普查**开始扫描**的时刻（`fab-census.py` 在扫描
开头打时间戳），该次命令在 `17:04:36` 返回。产出的 `fabcheck` 是 `30CBAC29A8FC`，与提交里的一致。

T6 的 `verify-delivery.ps1` **也会**在其内部跑一次普查（脚本 L133-145），但它那一次是
`16:25:19` 写的；随后 T7 的 census 覆盖了同一个文件。所以：

| 时刻 | 谁写的 | 去哪了 |
|---|---|---|
| `2026-12-05T16:25:19+08:00` | T6 的 `verify-delivery.ps1` 内部普查 | 被 T7 覆盖，未入库 |
| `2026-12-05T17:04:17+08:00` | **T7 的 `census --settle 180`** | **随本版入库（本页锚的就是这一版）** |

本页锚的是**入库的那一版**，不是「某次随便跑的结果」。两个写者用同一个 `fabcheck`、
同一份语料，所以读数互相一致 —— 但**时间戳必须归给真正最后写它的那一个**，
否则就变成「数字对、出处错」。

两者 `fabcheck` 的差异是**纯输出**的（只给 `blockers[]` 附加一个 `fix` 文案字段），
`git diff` 里唯一的逻辑行是 `blockers: blockers.map((b) => (FIX[b.id] ? { ...b, fix: … } : b))`，
不碰 `verdict` / 计数 / 退出码。所以 114 这个数在两个版本下相同，不是巧合。

另两条口径规则：

- **`dirs: 0` 不是「全部通过」，是没有样本。** `0/0` 读成 100 % 是同一类错误的另一种形状。
- `census` 输出里 `source` 与 `refreshed` 回答**两个不同问题**：`source` 说 headline 描述的是本机现在（`live`）
  还是磁盘上的旧数据（`snapshot`）；`refreshed` 单独说报告文件这次有没有被重写。别把两者挤成一个判断。

## 已过期、不要再引用

v1.3.0 起，这些页面**已经改成引用本页**，不再各存一份数值。它们历史上写过的旧数字记在这里，
只为让「为什么以前会不一致」可查 —— **不要拿它们当现值**：

| 曾经出现在 | 当时写的数字 | 当时的 as-of | 现状 |
|---|---|---|---|
| [llms.txt](../llms.txt) 的 Published measurements | 56 目录 / 53 可下单 | 2026-11-26T10:08+08:00（v1.2.0 前的快照） | v1.3.0 已改为引用本页 |
| [根 README](../README.md) 的「实测数字」一节 | 80 目录 / 54 可下单 | 2026-11-26T10:08+08:00（正文）/ 2026-11-27T10:03:46Z（表下注） | v1.3.0 已改为引用本页 |
| [STATUS](STATUS.md) / [llms.txt](../llms.txt) / `mcp/server.mjs` 的 instructions | 156 目录 / 114（73.1 %）/ 42 | 2026-12-05T06:48:14.728Z | v1.3.0 已改为引用本页 |

不改写旧页面里的历史结论 —— 它们是当时的测量；本页只声明：**引用请用本页的读数与 as-of。**

## 跑之前知道副作用

`census` 会重写 `out/_probe/fab-census.json`；`verify-delivery.ps1` 会重写 `out/_probe/` 下的已发布证据。
只想看数字、不想改证据时，读现值（[快照文件](../out/_probe/fab-census.json) 的 `measured_at`）而不是重跑。
