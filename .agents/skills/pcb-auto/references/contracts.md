# 契约（各操作 + `list`）

> 与 `node cli/pcb.mjs list` 的输出同源（`core/ops.mjs` 的 `OPS` 表是唯一自描述源）。
> 复核：`node cli/pcb.mjs list` → 退出 0。

## 退出码三态（唯一稳定契约，脚本可以直接依赖）

| 码 | 含义 | 方向 | 处置 |
|---|---|---|---|
| `0` | 成功 / 可下单 / 判定通过 | 结论是「是」 | 继续 |
| `1` | 判定为否（跑完了，结论是「不行」） | **结果，不是错误** | 读结果，改设计或改输入 |
| `2` | 调用错误：参数缺失、路径不存在、缺依赖、环境不对、超时 / 取消 | 一次都没测成 | 修参数或修环境 |

- **非零退出码是数据不是异常。** MCP 的 `isError` 只在退出码 **2** 时为真；退出 1 必须能被模型当正常结果读。
- **超时 / 取消归 2，不归 1。** `build` 超时若报 1，会被读成「板子有问题」，而真相是「这一轮没测完」。

## 参数（位置参数按声明顺序绑定）

| op | 参数 | 类型 / 必填 | 默认 |
|---|---|---|---|
| `idea-to-design` | `idea` | string / 必填 | — |
| | `out` | string | `designs/gen-<slug>.json` |
| | `dry` | boolean | false（只打印，不写盘） |
| | `allowPartial` | boolean | false（默认拒绝「点名了但配方装不上」的器件） |
| `charm` | `image` | string / 必填 | — |
| | `out` / `width` / `mask` / `layers` / `gold-dense` / `line-mode` / `back-image` / `tab` | string / number / integer | 见 [挂件](CHARM.md)（全部 kebab-case，CLI 参数名与 `OPS` 键名逐字符一致） |
| | `gerber` / `fabcheck` / `push` / `clear` / `install` / `dry-run` | boolean | `gerber`、`fabcheck` 默认 true；`push` / `clear` / `install` / `dry-run` 默认 false |
| | `project` / `cli-path` / `charm-dir` | string | 仅 `--push` 相关（`charm-dir` 也可单独用来指技能目录） |
| `build` | `design` | string / 必填 | — |
| `fabcheck` | `dir` | string / 必填 | — |
| `census` | `settle` | integer | 180（秒） |
| `verify` | `skipCensus` | boolean | false |
| `doctor` | （无参数） | — | — |

> `OPS` 表是唯一自描述源，**操作集合会变**；引用 op 名 / 个数前先跑 `node cli/pcb.mjs list`。

- 不认识的 `--flag` → 退出 **2**，**不降级成警告后继续跑**（曾有 `--dry` 漏进 `allowPartial` 的实事故）。
- `list` 不接受任何参数；`--help` / `-h` 退 0，什么都不给退 2；未知子命令退 2。
- 全局开关 `--human` 把同一结果渲染成人读文本；JSON 仍是默认输出。

## 输出信封

- CLI：**stdout 一行 JSON**，日志走 stderr（`pcb … | jq` 永远可用）；收尾 `process.exit(result.exitCode)`。
- 每个结果都带 `exitCode`（整数）与 `at`（ISO 8601）。失败形状：`{ok:false, exitCode:2, at, reason|detail}`。
- `idea-to-design`：`{ok, complexity, components, connections, nets, netsList, parts, path}`。
- `charm`：`{ok, exitCode, at, dir, image, stages[], outputs, compat, fabcheck, push?, hint}`。
  `stages[]` 每项是 `{name, cmd, exitCode, elapsedMs, ok}`；`fabcheck` 为 `null` 表示没要求跑或没跑到；
  完整回执落盘在产物目录的 `charm.json`。
- `build`：`{ok, exitCode, runDir, designName, strategy, drcPassed, drcViolations, exportsOk, exportsTotal,
  artifacts, elapsedSec, lockSeen, queueMs, timedOut, aborted, detail, logPath}`。
  `ok` 只说「流水线自己跑完了」；能不能下单看 `fabcheck`。
- `fabcheck`：`{orderable, exitCode, at, dir, blockerCount, warningCount, blockerIds, blockers, raw}`。
- `verify`：`{ok, exitCode, verdict, pass, info, warn, fail, error, nosample, failures}`。
- `doctor`：`{ok, exitCode, at, checks[{status, message}], okCount, warnCount, blockerCount, blockers, warns, reason?, nextAction?, raw}`。
  - `checks[]` 里 `status` 三态：`ok` / `warn` / `blocker`；`blockers` / `warns` 是把对应项拼好的**字符串**（人读用），
    要数个数看 `blockerCount` / `warnCount` / `okCount`，别去 split 字符串。

## `doctor` 的口径（开工前的自检）

- **只读**：不建工程、不写产物、不占 EDA session；秒级。
- 退出码：`0` 就绪（可能有 `warn`，提醒不等于阻塞）/ `1` 有阻塞项（`blockerCount > 0`）/ `2` 自检本身没跑成。
- 检查项按「换机器最先坏的东西」排：Node 版本、`acorn` + `eslint-scope`（缺了契约闸门会静默跳过）、
  `pwsh` 7、`git`、嘉立创 EDA、WMIC、控制台编码、仓库位置、`.pipeline.lock`、Python。
- 典型判决：本机 `7 通过 / 3 提醒 / 0 阻塞` → 退出 0；把 `PCB_AUTO_LCEDA` 指向不存在的路径后
  恰好 **1 个阻塞**（「EDA 不可用 ⇒ `pcb build` 无法运行，其余操作不受影响」）→ 退出 1。
- 阻塞项的 `nextAction` 是给人看的处置建议；`warn` 项不需要处理也能跑，但要知道它存在。

## `fabcheck` 的口径（唯一权威）

- 「能不能下单」= `fabcheck` 退出码：0 可 / 1 阻断 / 2 调用错误。**不是** `_run.json.ok`。
- 它**不查**电气间距 / 短路 / 网表连通性，每次输出都带一条 `scope.electrical` 明说这件事 ——
  所以 `PASS` **不能**被读成「没有短路」。电气由 EDA 自己的 DRC + `scripts/verify-drc.js` 负责。
- 流水线自述 DRC 还有叶子时它**单向**阻断（`drc.leaves.open`：只用「有」否决，绝不用「没有」背书）。
- `scripts/fabcheck.js` 的输出有 4 个数组：`blockers` / `warnings` / `notes` / `passes`，
  每个条目恰好一个 `id`。用正则数 `"id"` 数到的是**四个数组之和**，不是阻断数 —— 解析 JSON 后取 `blockers`。
- `scripts/fabcheck.js --quiet` 只打一行摘要，**不是 JSON**；`--selftest` 需要一个位置参数（好样本目录）。
- `cli/pcb.mjs fabcheck` 打**摘要对象**；`scripts/fabcheck.js <dir>` 打**完整对象**（四数组）。两个入口形状不同。

## `census` 的口径

字段：`dirs` / `fabOk` / `blocked` / `parseErrors` / `inFlight` / `settle` / `source` / `refreshed` /
`localDirs` / `emptyNote?` / `sourceNote?` / `corpusNote?`。

- `source:"live"` = headline 描述的是本机现在；`"snapshot"` = 读到磁盘上的旧报告（此时 `at` 是那份文件的 mtime）；
  `"none"` = 量具没跑成（退出 2）。
- `refreshed` 单独回答「报告文件有没有被这次运行重写」—— 与 `source` 是两个问题。
- `dirs: 0` 是**没有样本**，不是「全部通过」；这时一定带 `emptyNote`。`0/0` 读成 100% 是同一类错。
- 空克隆里它**拒绝**用随仓库发布的快照冒充本机测量：`localDirs:0` + `corpusNote`，且不覆盖证据文件。

## `verify` 的口径

- `verify-delivery.ps1`：9 组判据；退出 0 全过 / 1 判据没过 / 2 没能测量。
- `NOSAMPLE` 单独报，既不算过也不算不过。`fail:0` 不等于「全都过了」—— 要看 `nosample`。

## `charm` 的口径

- 退出码与 `build` 同构（**导出失败算结论，跑不起来算没量成**）：`0` 产物齐全（要求 `fabcheck` 时它判可下单）/
  `1` 结论为否（`design` / `export` / `gerber` 任一阶段非 0，或 `fabcheck` `orderable=false`；**1 优先于 2**）/
  `2` 没能测（缺 `uv`、技能目录找不到且没给 `--install`、图片不存在、超时或取消、适配层没做成、
  `fabcheck` 输出不可解析或它自己退 2、`--push` 失败）。
- **能不能下单仍只认 `fabcheck`**：它随 `--fabcheck`（默认开）跑，结论写在信封的 `fabcheck` 字段与
  `charm.json` 里；`charm` 自己不产生第二个权威。
- 产物目录固定含 `Gerber.zip`（由上游 `<name>-Gerber.zip` 改名复制）与 `board-manifest.json`
  （`boardClass: "decorative"`）。空钢网层是集成层补的**合法空 `GTP`**，记录在
  `charm.json` 的 `compat.addedLayers` —— 不是伪造铜 / 丝印。
- `--push` 默认关、也**未在本机验证过完整灌板**；离线 `--gerber` 是备选，不替代 EDA 的 DRC / 导出。

## `build` 的口径

- 只有 Windows + 嘉立创 EDA 4.1.111 能跑。缺 `pwsh` / 缺 EDA 都退 **2**（没能运行），不退 1。
- 自述耗时 2–20 分钟；`core/ops.mjs` 的子进程上限 45 分钟，`run-all.ps1` 的内部管道预算 530 秒（`$PipelineBudgetMs`）。
- 产物落 `out/<设计名>-<yyyymmdd>-<hhmmss>/`；唯一副本**不要**放 `out/`（会被自动清理）。
