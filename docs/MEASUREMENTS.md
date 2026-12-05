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
| 产物目录 `dirs` / `localDirs` / `inFlight` | 156 / 157 / 1 | `out/` 下带 `_run.json` 的目录 | 180 s | 2026-12-05T06:48:14.728Z | `node cli/pcb.mjs census --settle 180` |
| 可下单 `fabOk` / 有阻断 `blocked` / 解析失败 `parseErrors` | 114 / 42 / 0 | 156 | 180 s | 同上 | 同上 |
| 可下单率 / 有阻断占比 | 73.1 % / 26.9 % | 114 ÷ 156、42 ÷ 156 | 180 s | 同上 | 同上（两个计数相除） |
| 自评 `ok=true` / 其中真可下单 | 106 / 106 | 156 | 180 s | 同上 | 同上（输出字段 `selfOkTrue` / `selfOkTrueOk`） |
| 危险方向分歧（自评 ok 但不可下单） | 0 | 106 | 180 s | 同上 | 同上（106 − 106） |
| 悲观方向分歧（自评失败但可下单） | 8 | 50 | 180 s | 2026-12-05T14:47:39+08:00 | 读 `out/_probe/fab-census.json` 的 `self_ok_false` |
| 阻断实例分类 | `drc.leaves.open` 42 · `gerber.coord.outside` 23 · `file.missing` 6 · `pnp.outside` 5 · `drill.outside` 3 · `gerber.copper.thin` 2 · `antenna.keepout.copper` 2 · `netlist.parse` 1 | 实例数（一个目录可有多条） | 180 s | 2026-12-05T06:48:14.728Z | census 输出的 `blockerMap` |
| `fabcheck examples/d1` | 退出 1 · 1 条阻断 `gerber.copper.thin`（27 < 40 图元） | 1 个目录 | 不设窗口 | 2026-12-05T06:54:18.808Z | `node cli/pcb.mjs fabcheck examples/d1` |
| `doctor` | 退出 0 · 7 通过 / 3 提醒 / 0 阻塞 | 10 项前置检查 | 不设窗口 | 2026-12-05T06:51:25.939Z | `node cli/pcb.mjs doctor` |
| `npm test` 串起来的闸门数 | 34 | `package.json` 的 `scripts.test` 按 `&&` 分段 | 不设窗口 | 2026-12-05T06:57:55.795Z | `node -e "console.log(require('./package.json').scripts.test.split('&&').length)"` |
| CLI 契约测试 | 25 项全过 | 25 个 `check()` | 不设窗口 | 2026-12-05T06:56:10.788Z | `node test/cli-contract.mjs` |
| 插件装载测试 | 10 项全过 | 10 项 | 不设窗口 | 2026-12-05T14:30:03+08:00 | `node test/plugin-harness.mjs` |
| `fabcheck` 判据突变测试 | 16 / 16 命中 · 覆盖 15 / 72 = 20.8 % | 16 个突变 / 72 个注册判据 | 不设窗口 | 2026-12-05T06:55:08.807Z | `node test/mutants.mjs` |
| `npm pack --dry-run` | 442 文件 · 打包 1.9 MB · 解包 5.6 MB | `package.json` 的 `files` 白名单 | 不设窗口 | 2026-12-05T06:57:06.716Z | `npm pack --dry-run --json` |
| 无人值守记录 | 83 条 / 4 轮 / ok 70、not ok 13 | `logs/overnight-summary.json` 的条目 | 不设窗口 | 2026-11-26T01:56:18+08:00 – 2026-11-26T09:22:02+08:00 | `node -e "console.log(require('./logs/overnight-summary.json').length)"` |

`npm pack` 的发布前基线是 **429 文件 / 打包 1.9 MB / 解包 5.5 MB**（2026-12-05 白名单收敛后）；
本页复算变成 442 / 5.6 MB，是因为并行切片又新增了文档（`docs/**/*.md` 在白名单里）。
**文件数会随文档增长，打包体积基本不变** —— 引用时带上 as-of。

## 分母为什么会变

同一份 `out/`，三个数**都成立**，差值全部来自「那 1 个还没沉淀的目录」和「什么时候扫」：

| 口径 | 目录数 | 依据 |
|---|---|---|
| settle 180 s（census 权威读数） | **156** | 1 个在飞目录被 settle 过滤掉 |
| settle 0（不设静默窗口） | **157** | 把在飞目录 `AI_闭环步进驱动板_51p9fc0-20261205-143132` 也算进来（它当时 age 129.4 s，小于 180 s） |
| 实时扫描（2026-12-05T06:53:12.169Z 直接数 `out/*/_run.json`） | **157** | 同一个目录已落盘（mtime 14:48:22 +08:00），settle 窗口已过 |

另两条口径规则：

- **`dirs: 0` 不是「全部通过」，是没有样本。** `0/0` 读成 100 % 是同一类错误的另一种形状。
- `census` 输出里 `source` 与 `refreshed` 回答**两个不同问题**：`source` 说 headline 描述的是本机现在（`live`）
  还是磁盘上的旧数据（`snapshot`）；`refreshed` 单独说报告文件这次有没有被重写。别把两者挤成一个判断。

## 已过期、不要再引用

| 数字 | 出现在 | 当时的 as-of | 现状 |
|---|---|---|---|
| 56 目录 / 53 可下单 | [llms.txt](../llms.txt) 的 Published measurements | 2026-11-26T10:08+08:00（v1.2.0 前的快照） | **已过期**，以本页为准 |
| 80 目录 / 54 可下单 | [根 README](../README.md) 的「实测数字」一节 | 2026-11-26T10:08+08:00（正文）/ 2026-11-27T10:03:46Z（表下注） | **已过期**，以本页为准 |

不改写旧页面里的历史结论 —— 它们是当时的测量；本页只声明：**引用请用本页的读数与 as-of。**

## 跑之前知道副作用

`census` 会重写 `out/_probe/fab-census.json`；`verify-delivery.ps1` 会重写 `out/_probe/` 下的已发布证据。
只想看数字、不想改证据时，读现值（[快照文件](../out/_probe/fab-census.json) 的 `measured_at`）而不是重跑。
