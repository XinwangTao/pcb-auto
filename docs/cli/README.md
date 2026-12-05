# CLI 参考

`node cli/pcb.mjs` 是零依赖薄壳，6 个操作**只在一处实现**（`core/ops.mjs` 的 `OPS` 表）：
本页的用法与退出码来自 `node cli/pcb.mjs list` 与 `node cli/pcb.mjs describe <op>` 的真实输出，
MCP 工具名是同名加 `pcb_` 前缀。**本页只记最终形态**，能力状态与数字分别见 [STATUS](../STATUS.md)
与 [MEASUREMENTS](../MEASUREMENTS.md)。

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

## `build`

用法：`node cli/pcb.mjs build <设计 JSON 路径>`

| 参数 | 必填 | 说明 |
|---|---|---|
| `design`（位置参数） | 是 | 设计 JSON 路径（相对仓库根或绝对路径） |

退出码：`0` 流水线跑完且产物齐（`_run.json.ok=true`，**仍不是可下单**）/ `1` 跑完但有闸门没过 / `2` 没能运行（缺 pwsh、设计文件不存在、超时或取消）。
示例：`node cli/pcb.mjs build designs/d1-sht30.json`
失败时先看什么：`out/<run>/_run.json` 的 `gates` 与日志 JSON；**能不能下单要另跑 `fabcheck`**，两者不是一回事。

## `fabcheck`

用法：`node cli/pcb.mjs fabcheck <产物目录>`

| 参数 | 必填 | 说明 |
|---|---|---|
| `dir`（位置参数） | 是 | 产物目录（相对仓库根或绝对路径） |

退出码：`0` 可下单（0 条阻断）/ `1` 不可下单（≥1 条阻断，**这是结论不是错误**）/ `2` 调用错误（缺 dir、目录不存在、给的不是目录）。
示例：`node cli/pcb.mjs fabcheck examples/d1`（该样例退 1，1 条 `gerber.copper.thin`）
失败时先看什么：输出里的 `blockerIds` 与 `blockers`；完整四数组明细用 `node scripts/fabcheck.js <dir>`（别用正则数 `"id"`，那是四个数组的总和）。

## `census`

用法：`node cli/pcb.mjs census [--settle <秒>]`

| 参数 | 必填 | 说明 |
|---|---|---|
| `--settle` | 否 | 目录要静默多少秒才算沉淀，默认 180 |

退出码：`0` 普查跑完（`dirs: 0` 是**没有样本**，不是全部通过）/ `1` 保留不用（普查不产生「结论为否」）/ `2` 没能测（缺 Python、量具超时或退出非 0）。
示例：`node cli/pcb.mjs census --settle 180`
失败时先看什么：`source`（`live` 还是 `snapshot`）与 `refreshed`；缺 Python 时按 `nextAction` 设 `PCB_AUTO_PYTHON`。

## `verify`

用法：`node cli/pcb.mjs verify [--skip-census]`

| 参数 | 必填 | 说明 |
|---|---|---|
| `--skip-census` | 否 | 跳过 DFM 普查（约 17 s → 6 s） |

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
