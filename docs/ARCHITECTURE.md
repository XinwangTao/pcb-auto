# 架构

本文只写能从代码与产物里直接核实的事实。带 `文件:行号` 的地方都指向当前文件内容；数字都给了分母与测时。

## 0. 一句话

一个实现，三个薄壳。`core/ops.mjs` 是唯一的业务实现，`cli/`、`mcp/`、`plugin/` 只做协议转换，`scripts/` 是它调用的流水线本体（子进程）。

## 1. 三层结构

| 层 | 路径 | 形态 | 职责 |
|---|---|---|---|
| 实现层 | `core/ops.mjs` | ESM（`.mjs`），零第三方依赖 | 13 个操作的全部逻辑（含只读自检 `doctor`）；参数校验、子进程、结果整形、退出码 |
| 适配层 | `cli/pcb.mjs` | ESM，零依赖 | 通用命令行：解析 `--flag`，打一行 JSON 到 stdout，日志到 stderr |
| 适配层 | `mcp/server.mjs` | ESM，零依赖 | MCP stdio JSON-RPC 2.0，工具名 `pcb_<op>` |
| 适配层 | `plugin/index.js` | DSH Cordis bundle | 把 13 个操作注册成 DSH 工具 |
| 流水线本体 | `scripts/` | CommonJS | 真正跟 EDA 打交道的步骤；只被 `build` / `fabcheck` / `census` 以子进程调用 |
| 数据 | `designs/`、`out/` | JSON | 输入设计与产物目录；`out/_probe/` 是量具 |

`core/ops.mjs` 里导出的表 `OPS` 是全部操作的自描述源（`core/ops.mjs:2186 "export const OPS = {"`；条数以 `node cli/pcb.mjs list` 为准，不在此记数）。CLI 的 `--help` / `list` / `describe` 与 MCP 的 `tools/list` 都从这张表生成，所以不存在「文档说有、接口里没有」。

## 2. 为什么这么分

三条理由都写在仓库自己的契约文件里，不是本文的推断。

| 理由 | 原文位置 | 内容 |
|---|---|---|
| 复制实现必然漂移 | `AGENTS.md:71` | 「**不要在 `cli/` `mcp/` `plugin/` 里复制业务逻辑。** 它们是适配层，从 `core/ops.mjs` 转发。复制出来的两份实现一定会漂移，然后就会出现『文档说 A、插件做 B』」 |
| `.js` 不能混入 ESM | `AGENTS.md:9` | 仓库根 `package.json` 故意没有 `"type": "module"`，`scripts/` 下的 `.js` 全是 CommonJS；要 ESM 就用 `.mjs` |
| 适配层要跟着仓库走 | `plugin/index.js:99` | 插件**动态** `import(pathToFileURL(corePath).href)`，不打包 core —— 打包会冻住一份旧实现 |

`package.json:45` 只声明 `"engines": { "node": ">=18.17" }`，**不声明 `"os"`**。下限 18.17 不是随手写的：`core/ops.mjs` 的 `run()` 用了 `AbortSignal.any`（Node 18.17 / 20.3 才有），更低版本会在第一次跑子进程时抛 `TypeError`。

## 3. 操作与调用者

| 操作 | core 函数 | 实际执行的子进程 | 谁能调用 |
|---|---|---|---|
| `idea-to-design` | `core/ops.mjs:422 "export async function ideaToDesign("` | `node scripts/idea2design.js <想法>` | CLI、MCP、插件 |
| `charm` | `core/charm.mjs` 的 `charmOp`（在 `OPS` 表里注册为 `charm`） | `uv run --no-sync python scripts/pcb_charm.py …`（工作目录 = 第三方技能目录） | CLI、MCP、插件 |
| `build` | `core/ops.mjs:468 "export async function build("` | `pwsh -File run-all.ps1 -Design <abs>` | CLI、MCP、插件 |
| `build-board` | `core/ops.mjs:657 "export async function buildBoard("` | `node scripts/build-board.mjs <design>` → 流水线 → 安装孔 → 外壳 | CLI、MCP、插件 |
| `fabcheck` | `core/ops.mjs:895 "export async function fabcheck("` | `node scripts/fabcheck.js <dir>` | CLI、MCP、插件 |
| `census` | `core/ops.mjs:1058 "export async function census("` | `python out/_probe/fab-census.py --quiet [--settle N]` | CLI、MCP、插件 |
| `verify` | `core/ops.mjs:1270 "export async function verify("` | `pwsh -File verify-delivery.ps1 [-SkipCensus]` | CLI、MCP、插件 |
| `doctor` | `core/ops.mjs:1856 "export async function doctor("` | `node scripts/preflight.mjs` | CLI、MCP、插件 |

> 行号后面跟的那对双引号是**内容锚点**：`doc-refs` 闸门会核对「这一行现在还含这段文字」。
> 没有锚点的行号只能挡住「指针落进空行」，一旦整体位移落到**另一个有意义的行**上，
> 它一个字都不会说。这张表 2026-12-07 之前全部无锚点且全部失效（实测
> census 指向 470、真实 927；verify 614/1122；doctor 888/1183），闸门却一直绿。
>
> `build` 与 `build-board` 是**两个不同的问题**，不是别名：
> `build` 只跑 pipeline3.js（产出不含 3.2mm NPTH 安装孔、不含外壳）；
> `build-board` 才是完整链（实测注入前 NPTH 只有 0.6mm 孔、
> 注入后多出 `;Hole size (mounting) = 3.20000`，外壳闸门从红转 32/32 PASS）。

三个入口的操作名一致，只有拼写形态不同：

- CLI 子命令：`node cli/pcb.mjs fabcheck examples/d1`
- MCP 工具名：`pcb_fabcheck`（`-` 换 `_`）
- 插件工具名：同样 `pcb_fabcheck`

`build` 是唯一的长跑（自述 2–20 分钟）。它的两处预算：

| 预算 | 值 | 位置 |
|---|---|---|
| 子进程调用上限 | `DEFAULT_TIMEOUT = 45 * 60 * 1000` | `core/ops.mjs` / `plugin/index.js:54` |
| `run-all.ps1` 内部管道预算 | `$PipelineBudgetMs = $InvokeTimeoutMs - 60000`（默认 590000 − 60000 = 530000） | `run-all.ps1:71` |
| 流水线自用预算 | `BUDGET = Number((A && A.budgetMs) \|\| 530000)` | `scripts/pipeline3.js:26` |

## 4. 退出码契约

三个码，含义互斥，脚本可以直接依赖。

| 码 | 含义 | 方向 |
|---|---|---|
| `0` | 成功 / 可下单 / 通过 | 结论是「是」 |
| `1` | 判定为否 —— 跑完了，结论是「不行」 | **这是结果，不是错误** |
| `2` | 调用错误：参数不对、路径不存在、缺依赖、环境不对 | 一次都没开始跑 |

`fabcheck` 是这个契约最纯的形状：`orderable: r.code === 0`（`core/ops.mjs:935 "orderable: r.code === 0"`），`scripts/fabcheck.js` 侧是 `exit: blockers.length ? 1 : 0`。参数缺失、目录不存在都直接返回 `exitCode: 2`，**不进** `scripts/fabcheck.js`。

CLI 侧的收尾是一行 `process.exit(code)`，`code` 优先取结果里的 `exitCode`，其次 `ok === false` 时给 1，异常一律 2。`--help` / `-h` 退 **0**（要帮助是成功的），完全不给子命令才退 2（`cli/pcb.mjs:126`）。未知子命令退 2（`cli/pcb.mjs:152`）。

未知 `--flag` 也退 2，并且**不许被降级成警告后继续跑**：一个要跑 2–20 分钟、要写盘、要占 EDA 进程的操作，用户以为传了个开关而实际什么都没发生，是最坏的宽容。历史上有一次 `--dry` 漏进了 `allowPartial`，就是这条规则的由来。

## 5. MCP 里 `isError` 只在退 2 时为真

```js
// mcp/server.mjs:135-137
// isError 只在**调用失败**时为 true；判定为「否」不是错误，
// 它是一个正常结果，模型必须能读出 isError=false + orderable=false。
const isError = result.exitCode === 2
```

理由是消费方不同：MCP 客户端会把 `isError: true` 当成「工具坏了」并可能重试或改道，而「这块板不能下单」需要模型**读懂并继续推理**，不是换条路再问一次。若把退 1 标成 `isError`，可下单性问题就被降级成传输层故障，模型的处置全错。

这条有断言钉着：`test/smoke.mjs` 的「`tools/call pcb_fabcheck` 返回退出码 1 且 `isError=false`」与「对不存在的目录返回退出码 2 且不崩」。

## 6. `fabcheck` 退出码 ≠ `_run.json.ok`

两个问题，两个答案：

| 字段 | 回答的问题 |
|---|---|
| `_run.json.ok` | 流水线**自己**跑完了没有 |
| `fabcheck` 退出码 | 这个目录**能不能下单** |

实测（`out\` 语料 56 个含 `_run.json` 的目录，快照 `out/_probe/fab-census.json`，settle 180 s，测于该文件 `measured_at` = 2026-11-26 10:08 +08:00）：

| | `fabcheck` 可下单 | `fabcheck` 有阻断 | 合计 |
|---|---|---|---|
| `ok = true` | 48 | **0** | 48 |
| `ok = false` | 5 | 3 | 8 |
| 合计 | 53 | 3 | 56 |

- 危险方向（自称 `ok` 但不可下单）**0 次**。
- 悲观方向（`ok = false` 但可下单）**5 次**。
- 两个 48 相等是**巧合**，两个集合不同。

这是一次测量，不是保证。所以规则是硬的：**可下单性只认 `fabcheck` 退出码**，`_run.json.ok` 只能用来判断「这一轮流水线是不是跑完了」。

## 7. 流水线阶段顺序

`scripts/pipeline3.js` 每进入一个阶段就写一条 `PHASE` 日志：`const phase = n => log('PHASE', { n, ms: Date.now() - T0 })`（`scripts/pipeline3.js:16`）。当前共有 18 处调用，顺序如下。

| # | 阶段 | 位置 | 做什么 |
|---|---|---|---|
| 1 | `resolveParts` | `scripts/pipeline3.js:357` | 按 LCSC 号解析器件 |
| 2 | `createProject` | `scripts/pipeline3.js:402` | 建工程 |
| 3 | `createBoard` | `scripts/pipeline3.js:421` | 建板 |
| 4 | `placeParts` | `scripts/pipeline3.js:484` | 放器件 / 应用 `_placement` |
| 5 | `connect` | `scripts/pipeline3.js:2705` | 连线 + 网络符号（首个 `sch_SourcePrimitiveWire.add`；网络符号 `addNetFlag` 在 2959 起。**注意**：当前源码无独立的 `phase('connect')` 标记，本行按内容锚在真正的画线调用上） |
| 6 | `netlistCheck` | `scripts/pipeline3.js:3101` | 网表一致性 |
| 7 | `pcbImport` | `scripts/pipeline3.js:3716` | 原理图 → PCB |
| 8 | `autoLayout` | `scripts/pipeline3.js:3747` | 自动布局 |
| 9 | `preVia` | `scripts/pipeline3.js:4398` | 布线前打过孔 |
| 10 | `copperPour` | `scripts/pipeline3.js:4518` | 铺铜（布线前一次） |
| 11 | `autoRouting` | `scripts/pipeline3.js:4676` | 自动布线 |
| 12 | `snapEnds` | `scripts/pipeline3.js:5154` | 端点吸附（1.5 mil 阈值，治浮点断连） |
| 13 | `stitchGaps` | `scripts/pipeline3.js:5358` | 补线缝合 |
| 14 | `fixClearance` | `scripts/pipeline3.js:5664` | 间距修复 |
| 15 | `restitchEp` | `scripts/pipeline3.js:7535` | **条件执行**：`epViaRecs.length && left() > 120000` |
| 16 | `patchDrc` | `scripts/pipeline3.js:7623` | 按 DRC 结果打补丁（会整轮撤回，见 `docs/FAILURES.md` 第 23 条） |
| 17 | `drc` | `scripts/pipeline3.js:8017` | 详细 DRC + 布尔 DRC |
| 18 | `export` | `scripts/pipeline3.js:8386` | Gerber / BOM / PnP / Netlist / TestPoints / PDF |

两点容易读错：

- **第 15 步不是必经**。它只在「有 EP 过孔记录且剩余预算 > 120 s」时跑。
- **铺铜跑两次**。布线前铺一次，布完清掉、DRC 前再铺一次；日志里 `copperPour` 只出现在第 10 步，第二次是函数复用，不是新阶段。

## 8. 运行时矩阵

依赖按操作分，不按包分（这也是 `package.json` 不写 `"os"` 的原因）。

| 操作 | Node 下限 | 还要什么 | 哪能跑 |
|---|---|---|---|
| `idea-to-design` | ≥ 18.17 | 无（只用 Node 内置模块） | 任何系统 |
| `charm` | ≥ 18.17 | `uv`（Python 3.9+，依赖由 `uv sync` 装）+ 本机第三方技能目录（GPL-3.0，不入库）；`--push` 另需嘉立创 EDA Pro V4.1.70+ | 任何系统（`--push` 还要求有客户端） |
| `fabcheck` | ≥ 18.17 | 无（只用 Node 内置模块） | 任何系统 |
| `census` | ≥ 18.17 | Python 3 | 任何系统 |
| `verify` | ≥ 18.17 | `pwsh` + Python 3（含普查时） | 任何装了 `pwsh` 的系统 |
| `build` | ≥ 18.17 | `pwsh` + 嘉立创 EDA Pro **4.1.111** | **仅 Windows** |
| `doctor` | ≥ 18.17 | 无（只用 Node 内置模块；只是**报告**缺什么） | 任何系统 |

`build` 在 Linux/macOS 上退 **2**（没能运行），不退 1。退 1 会被读成「这块板有问题」，而真相是「这台机器没有画板的工具」，处置完全相反。

## 9. 解释器定位与环境变量

查找顺序（`scripts/tool-paths.ps1:13`）：环境变量 → 常见安装位置 → 通配路径 → PATH 上的命令。全都不中就直接停下，并打印试过的每一条。

| 环境变量 | 作用 | 定义处 |
|---|---|---|
| `PCB_AUTO_ROOT` | 覆盖仓库根。默认 `core/` 的上一级 | `core/ops.mjs:27 "process.env.PCB_AUTO_ROOT"`、`plugin/locate-root.mjs:42`、`install/install.mjs:40` |
| `PCB_AUTO_NODE` | 指定 Node 可执行文件。默认就是跑 `core/ops.mjs` 的那个 | `core/ops.mjs:264 "export const nodeBin"`、`scripts/tool-paths.ps1:108` |
| `PCB_AUTO_PWSH` | 指定 `pwsh`。`build` / `verify` 用 | `core/ops.mjs:267 "export const pwshBin = () => process.env.PCB_AUTO_PWSH"` |
| `PCB_AUTO_PYTHON` | 指定 Python。`census` 用 | `core/ops.mjs:273 "function pythonBin("`、`scripts/tool-paths.ps1:132` |
| `PCB_CHARM_DIR` | 指定 `charm` 的第三方技能目录（优先于 `vendor/anime-pcb-charm` 与 `~/.dsh/skills/anime-pcb-charm`） | `core/charm.mjs` |
| `PCB_AUTO_LCEDA` | 指向 `lceda-pro.exe`（与 `LCEDA_PRO_EXE` 同义，前者优先） | `scripts/tool-paths.ps1:91` |
| `PCB_AUTO_GIT` | 指定 `git`。`test/_git.mjs` 用它把「缺 git」造成退出码 2 | `test/_git.mjs:52` |
| `PCB_AUTO_VERBOSE` | 打开插件的详细日志 | `plugin/index.js:102` |
| `PCB_AUTO_FFMPEG` | 指定 ffmpeg。只有录制/合成视频时需要 | `scripts/record-final.ps1:28` |
| `PCB_AUTO_FFPROBE` | 指定 ffprobe。同上 | `scripts/record-final.ps1:34` |

Python 的解析顺序在 `tool-paths.ps1` 里被刻意排在 PATH 之前的两档是「环境变量 → DSH 自带运行时」。原因写在源码注释里：本机 PATH 上的 python 是 Anaconda，而量具历来跑在 DSH 自带那个上；顺序一变，量具输出会悄悄变，且没人会注意到（两者都能跑）。

## 10. 设计 JSON 结构

最小例子 `designs/d1-sht30.json`（3 器件 / 11 连接）：

```json
{
  "name": "SHT30_I2C_TempHumidity",
  "boardWidthMil": 800,
  "boardHeightMil": 600,
  "components": [{ "des": "U1", "lcsc": "C86346" }],
  "connections": [["U1", "5", "VDD"], ["U1", "8", "GND"]]
}
```

| 字段 | 类型 | 语义 | 依据 |
|---|---|---|---|
| `name` | string | 工程名。同名已存在时 `createProject` **静默返回 undefined**，所以流水线自动加时间戳后缀 | `README.md` |
| `friendly` | string | 展示名，可选 | `designs/d1-sht30.json` |
| `_idea` / `_why` | string | 想法原文与选型理由，可选。下划线前缀表示流水线不读 | `designs/d1-sht30.json` |
| `boardWidthMil` / `boardHeightMil` | number | 声明板框，单位 **mil** | `README.md` |
| `components[]` | `{des, lcsc, value?}` | 位号 + LCSC 号 + 可选值 | 同上 |
| `connections[]` | `[位号, **引脚号**, 网络名]` | 只写要连的引脚；引脚号是字符串 | `designs/d1-sht30.json` |
| `noConnect[]` | `"位号.**引脚名**"` | 声明「有意不接」 | `scripts/audit-design.js:155` |
| `_placement` | **对象（dict）**，不是数组 | `{位号: {x, y, rot?}}`，钉死坐标；`rot` 单位是度 | `designs/mic-esp32s3-v4.json` |
| `_antennaKeepout` | object | 天线净空带 `{x0,x1,y0,y1,allowDesignators,minGapMilToOthers,why}` | `scripts/pipeline3.js` 的 `antennaKeepout` 段 |

三个容易写错的点：

1. **`_placement` 是对象不是数组。** 键是位号，值是 `{x, y, rot?}`。写成数组会静默失效。
2. **`connections` 用引脚号，`noConnect` 用引脚名。** 两者不可互换：`["U1","5","VDD"]` 里 `5` 是引脚号；`"U1.IO1"` 里 `IO1` 是引脚名。`scripts/audit-design.js` 按 `${des}.${引脚名}` 查 `noConnect` 集合。
3. **单位是 mil，坐标系是笛卡尔、y 向上**，与 `getState_X/Y` 同源。**不要写 mm。** 1 mm = 39.37 mil。板框与器件坐标必须同一套单位，混用不会被任何闸门拦住，只会得到一块尺寸离谱的板。

`_placement` 会把 `outlineFit` 逼进 `explicitFixed` 分支：只放大板框、**器件一个都不动**。此时扩大板框在几何上不可能改变任何一条 DRC —— 实测面积 +56% 而 DRC 直方图逐位相同（`docs/FAILURES.md` 第 26 条）。

## 11. `_run.json` 字段

一次成功的构建（`out\SHT30_I2C_TempHumidity-20261126-050157\_run.json`，测于 `generatedAt` = 2026-11-25T21:08:54.684Z）：

| 字段 | 值 | 含义 |
|---|---|---|
| `kind` | `"pipeline"` | 文件种类 |
| `ok` | `true` | 流水线自述跑完 —— **不是可下单性** |
| `boardWidthMil` / `boardHeightMil` | `1000` / `750` | **布局前的声明值**，扩板后不回写 |
| `designName` | `"SHT30_I2C_TempHumidity"` | 设计名。**没有** design 文件路径字段 |
| `components` / `connections` | `3` / `11` | 数量 |
| `elapsedMs` | `194455` | 本次耗时 |
| `projectUuid` | 64 hex | 工程 id |
| `generatedAt` | ISO 8601（UTC） | 落盘时刻 |
| `gates.drcPassed` | `true` | 布尔 DRC |
| `gates.drcLeafCount` / `drcTotalCount` | `0` / `0` | 详细 DRC 叶子数 / 总数 |
| `gates.exportsOk` / `exportsTotal` / `artifacts` | `6` / `6` / `6` | 导出产物 |
| `gates.routeState` / `layoutState` | `"completed"` | 布线 / 布局作业自报状态 |
| `gates.pouredCount` | `2` | 重建的铜皮块数 |

`gates.routeState = "completed"` 只说明「作业怎么结束的」，不说明「板子通没通」。这两件事在 `docs/FAILURES.md` 第 16 条里被分开讨论过：布线器把「这份配置布不通」也报成 `completed`。

## 12. 测试闸门

入口 `npm test` 串行跑 **38 道**闸门（段数由 `package.json` 的 `scripts.test` 按 `&&` 分隔得出，
别把 38 抄成常量 —— 它会变）。下表只挑**有代表性的若干道**说明「它们各自证明什么」，不是全集（表比这句长，是因为它还会继续加）。

| # | 闸门 | 证明什么 | 退出码 |
|---|---|---|---|
| 1 | `test/syntax-gate.mjs` | 每个文件按**它真实的执行形式**能解析（`.js` 先 CommonJS、再包成 invoke 函数体、再 ESM） | 0 / 1 / 2 |
| 2 | `test/dev-path-scan.mjs` | 功能级文件里没有开发者本机痕迹，且豁免表没有失效条目 | 0 / 1 |
| 3 | `test/doc-refs.mjs` | 发布文档里每个 `文件:行号` 还能指到非空行 | 0 / 1 |
| 4 | `test/placement-rules.mjs` | `audit-placement.mjs` **会失败，也只会为自己失败**（每条判据配定向变异 + 阴性对照） | 0 / 1 / 2 |
| 5 | `test/capability-gate.mjs` | 未验证能力不许出现在无人值守依赖链上 | 0 / 1 / 2 |
| 6 | `test/smoke.mjs` | 三层外壳把参数送到同一个实现、退出码语义一致、`census` 的 `live`/`snapshot` 分辨 | 0 / 1 |
| 7 | `test/plugin-harness.mjs` | `plugin/index.js` 被 `apply()` 后真往工具表里放下 13 个工具 | 0 / 1 |
| 8 | `test/mutants.mjs` | `fabcheck` 的每条判据都能被一个具体故障点亮 | 0 / 1 / 2 |
| 9 | `test/cli-contract.mjs` | 13 个 op 的 access 元数据 / `describe` / 错误信封 / MCP 版本单源都对得上契约（含大小写、`__proto__`、`constructor` 三类负样本） | 0 / 1 / 2 |
| 10 | `test/numbers-consistency.mjs` | 若干个对外入口（README 中/英、llms.txt、MCP instructions、AGENTS、STATUS、MEASUREMENTS、CHANGELOG、test-report 等；**清单在闸门的 SURFACES 里，别在这儿数**）里的目录数 / 可下单数 / 可下单率 / 阻断数 / 阻断分类 / as-of / fabcheck sha 与**随仓库入库的** `out/_probe/fab-census.json` 同源；过期值与未来 as-of 也会红 | 0 / 1 / 2 |
| 11 | `test/numbers-consistency-adversarial.mjs` | 上面那条闸门**自己**站得住：每条用例做「注入→要求变红或保持绿→逐字节还原」，全过才算 PASS（条数以套件输出为准，会随修订增长）| 0 / 1 |
| 12 | `test/tz-consistency.mjs` | 同一份文档在**不同时区**必须给出同一结论：把元闸门在 Asia/Shanghai 与 UTC 各跑一次，要求退出码与总结行逐字一致 | 0 / 1 / 2 |

退出码契约（`test/` 下通用）：

| 码 | 含义 | 处置 |
|---|---|---|
| `0` | 通过 | —— |
| `1` | **发现了失败**（这是一个结论） | 去修被测对象 |
| `2` | **没能测量**（缺 git / python / pwsh、输入为空、JSON 坏） | 去修输入或环境 |

2 与 1 的处置完全相反，所以不许合并。这条契约曾经被违反过：三个闸门直接 `execFileSync('git', ...)`，把 `git` 从 PATH 去掉后全部崩成 1，CI 上没人分得清「代码有语法错误」和「runner 没装 git」。统一入口现在是 `test/_git.mjs` 的 `gitLines()`。

三条与「闸门可信度」直接相关的规则，都写进了闸门自身：

- **别把「没检」写进「通过」的分母。** `syntax-gate` 分开报「解析了 M 个有可检语法的文件」与「另 K 个没有可检语法 —— 不算通过」。
- **量具读不到输入时不许沉默。** `census` 的 `source` 字段区分 `live`（刚真扫过）与 `snapshot`（脚本没写新报告，读到的是旧数据）。`dirs: 0` 是**没有样本**，不是全部通过。
- **闸门必须扫「未跟踪」文件。** 否则它对新文件是瞎的 —— `dev-path-scan` 曾经在 `scripts/tool-paths.ps1` 还没 commit 时对它报 PASS，而那个文件里正好写着两条作者机器路径。

## 13. 运行与运维细节（原 README 下沉）

> v1.3.0 起根 README 只留门面，工程细节集中到本节 —— **是从 README 移过来的，不是删除**。
> 能力状态见 [STATUS](STATUS.md)，数字见 [MEASUREMENTS](MEASUREMENTS.md)，参数与退出码见 [CLI 参考](cli/README.md)。

### 13.1 板框面积优化：只能在布局前缩，不能布局后剪

板框尺寸是按 `$estArea = compCount*120000 + connCount*12000` **估**出来的，宁大勿小。但估大了器件就挤在中间、四周大片空白 —— 面积虚高、打样多花钱、看着不专业。

实测 d6：估出 4716×3600，实际器件只占 717×2167，**填充率仅 0.09**。

**死路：布局后剪板框。** 试着在 `autoLayout` 之后把板框收到器件外框 + 余量，结果 **68 个网络全部断开**：

```
Connection Error | Common | (GND): C4_2   ← 每个焊盘都"未连接"
```

原因：布局引擎按大板框把器件排成**细长条**（span 717×2167），剪成 1237 宽后扇出空间不足 → 布线产出的走线被 `fixClearance` 全部删除 → 只剩覆铜。把余量从 120 提到 260 mil 仍然全断。**问题不在余量，在顺序。**

**正解：布局前用小板框重跑。** `run-all.ps1` 里加 `compact-fit` 阶段：首轮通过独立校验后，若 `outlineFillRatio < 0.5`，按 `sqrt(fillRatio)×1.15` 收缩初始板框**重新跑一遍**（至少不缩到 0.45 以下）。紧凑方案也须通过 17 项校验且面积更小才替换正式产物，否则保留原方案 —— 紧凑版先输出到 `out/.../compact/` 子目录，不会覆盖已验证的产物。

d6 实测效果：

| | 板框 | 面积 | 校验 |
|---|---|---|---|
| 原方案 | 3144×2400 | 7,545,600 mil² | 17/17 |
| **compact-fit** | **2123×1620** | **3,439,260 mil²** | **17/17** |

省 54% 面积，顶层铜图元 2084→2369、铜区 50→46，布线更紧凑且 DRC 仍为 0。

### 13.2 原理图网格随器件数自适应

原来固定 4 列 / 间距 160×150，14 个器件会纵向溢出图页触发 `OBJECTOUTSIDESHEET`（导致 `schDrcErrors` 非 0、DRC 阶段根本没跑）。现在列数按 `min(7, max(4, ceil(sqrt(n×1.4))))` 自适应，间距 `min(160, 1050/列数)`。

### 13.3 长期无人值守（含自动清理与 session 自恢复）

```powershell
pwsh -NoProfile -File .\run-overnight.ps1 -Until "2026-11-26 10:00"   # 跑到指定时间
pwsh -NoProfile -File .\run-overnight.ps1 -Rounds 5                   # 只跑 5 轮
```

每轮遍历 `designs\d*.json` 全跑一遍（含自愈 + 独立校验 + 全局锁），结果写 `logs\overnight-<stamp>.log` 与 `logs\overnight-summary.json`。单次失败不中断；**连续 3 轮全盘失败才停下**（避免空转烧资源）。

**自动清理（必需）。** 实测跑 3 小时就积累 **143 个 out 目录(52MB) + 191 个 EDA 工程(112MB)**、进程内存 5.3GB；20 小时不清理会到 GB 级并拖慢 EDA。守护循环每 3 轮自动调 `scripts\cleanup.ps1 -Apply`。

```powershell
pwsh -NoProfile -File .\scripts\cleanup.ps1          # 预演，只报告不删
pwsh -NoProfile -File .\scripts\cleanup.ps1 -Apply   # 真删
```

安全策略：默认预演；**每个设计名保留最新 1 份产物**便于复查；EDA 工程只删 `AI_*` 前缀（用户自建工程绝不触碰）；保留最近 10 个 AI 工程。实测一轮释放 136 MB（out 52→16.5MB，工程 112→11.9MB）。

**session 自恢复。** `.session` 里的 id 失效时会自动检测并重建 headless session（实测篡改成无效 id 后自动新建并继续跑通）。新 session 冷启动时首次布局可能失败一次，自愈机制会兜住。

### 13.4 已实现的自动化修复

- **断连** → 覆铜（GND 两层 + 电源顶层）自动连接同网焊盘
- **浮点端点** → 端点吸附到最近同网焊盘/过孔（1.5mil）
- **间距违规** → 冲突过孔先缩到规则最小值（孔 11.8mil/外径 19.7mil），仍冲突则删除（覆铜保连通）
- **布线不全** → 最多 3 轮「布线 → DRC → 重建覆铜 → 再布」

### 13.5 关键 API 速查

| 用途 | 调用 |
|------|------|
| 建工程 | `dmt_Project.createProject(name, null,null,null, desc)` → 64hex |
| 建板 | `dmt_Board.createBoard()`（**无参数**） |
| 放器件 | `sch_SourcePrimitiveComponent.add({projectId,schematicName,pageName,libraryUuid,name,x,y,designator?,properties?})` |
| 引脚几何 | `sch_SourcePin.getGeometry({projectId,schematicName,pageName,primitiveId})` → `side/length/x/y` |
| 画导线 | `sch_SourcePrimitiveWire.add({...,line:[x1,y1,x2,y2],net})` 仅 H/V |
| 放网络符号 | `sch_SourcePrimitiveComponent.addNetFlag({...,type:'Power'\|'Ground',net,x,y,rotation})` |
| 覆铜 | `pcb_PrimitivePour.create(net, layer, polygon, 'solid', false, name, prio, lineWidth, lock)` |
| 重建铜皮 | `pcb_PrimitivePour.rebuildAllCopperRegions()` |
| 改图元 | `pcb_PrimitiveLine.modify(id,{startX,startY,endX,endY})` / `pcb_PrimitiveVia.modify(id,{diameter,holeDiameter})` |
| 自动布局 | `pcb_Document.startAutoLayout()` → `getAutoJobStatus(jobId)` |
| 自动布线 | `pcb_Document.startAutoRouting({optimization:ULTRA_FAST, existingPrimitiveMode, engineConfig})` |
| DRC | `pcb_Drc.check(strict, ui, verbose)` |
| 导出 | `pcb_ManufactureData.getGerberFile/getBomFile/getPickAndPlaceFile/getTestPointFile/getPdfFile` |

### 13.6 8 条硬约束（踩过的坑，违反必挂）

1. **工程名必须唯一** — 同名已存在时 `createProject` **静默返回 undefined**，不抛错。流水线已自动加时间戳后缀。
2. **引脚必须按 `side` 引出** — 同边多引脚若都垂直引出，走线重叠会被源数据层合并成同一网络。用 `SCH_SourcePin.getGeometry` 取 `side`。
3. **连通靠「引脚 → 短导线 → 导线端点放网络符号」** — 只放网络符号不连线**完全无效**（引脚仍为 none）。
4. **`Sch*`/`Pcb*` 画布 API 必须先激活文档** — `dmt_EditorControl.openDocument(uuid)` + `waitForDocumentReady`，否则报「请先打开文档」。
5. **GND/电源必须用 `PCB_PrimitivePour` + `rebuildAllCopperRegions()`** — 用 `PrimitiveFill` 只是画了块死铜，**不连网络**；不 rebuild 也不生成铜皮。这是 DFN 散热焊盘（EP）能通的关键。
6. **布线端点有浮点误差** — 极速引擎输出 `363.101` 而焊盘在 `363.3`，DRC 判「未连接」。必须用 `PCB_PrimitiveLine.modify` 把端点吸附到焊盘中心（阈值 1.5mil）。
7. **图元改属性只能用 `modify(id, props)`** — `toAsync()` + `setState_*` + `done()` 会报「对象参数不正确，无法应用到画布」。
8. **DRC 必须显式执行** — `getDrcResult()` 单独调用返回 `state:'notChecked'`。要 `pcb_Drc.check(true,false,true)`（详细树）和 `check(true,false,false)`（布尔）。

### 13.7 历史构建记录（原 README「当前状态」，as-of 2026-11-27T10:52+08:00）

> **这不是当前状态。** 它记录 2026-11-27 那一轮构建；当前能力状态看 [STATUS](STATUS.md)，当前语料数字看 [MEASUREMENTS](MEASUREMENTS.md)。换版本后不要拿这张表当现值。

| # | 设计 | 器件 | 网络 | 器件品类 / 复杂度 | PCB DRC | 耗时 |
|---|------|------|------|------------------|---------|------|
| d1 | SHT30 温湿度 | 1 | 3 | IC | **0 违规** | 47.0s |
| d2 | SHT30 完整模块 | 4 | 4 | IC + 阻容 | **0 违规** | 60.3s |
| d3 | SHT30+LDO+LED | 9 | 6 | IC + 阻容 + 双电源域 | **0 违规** | 54–69s |
| d4 | SHT30+8P 排针 | 5 | 4 | IC + 阻容 + **连接器** | **0 违规** | 61.1s |
| d5 | LED 指示灯（纯分立） | 5 | 4 | 无 IC，纯分立器件 | **0 违规** | 61.4s |
| d6 | RP2040 最小系统 | 12 | 27 | 57 脚 QFN + 4 电源域 + 9 GND + QSPI + USB 差分 + SWD | **0 违规** | 77.6s |
| **d7** | **RP2040 + QSPI Flash** | **10** | **12** | **RP2040 ↔ W25Q16 六线 QSPI 总线 + 双电源域** | **0 违规** | 83.3s |
| gen-rp2040-v2（想法生成） | 14 | 16 | 一句话 → RP2040+Flash+LDO+USB+LED | **0 违规** | 81.9s |

- 一条命令跑全量：`pwsh -NoProfile -File .\run-batch.ps1` → 当时读数 **7/7 通过**
- 稳定性：d3 连跑 3 次，pass/DRC 策略完全一致（67–69s）
- **规模上限已验证到 RP2040 + 外挂 Flash（14 器件、58 连接、16 网络）**
- 当时 7 个设计同时通过 PCB DRC 0 违规 + 14 项独立产物校验（判据数随版本变，现值见 [STATUS](STATUS.md)）

**最新一轮（同一 as-of）：ESP32-S3 无线麦克风（28 器件 / 115 连接 / 27 网络）**

| 测量 | 结果 | 说明 |
|---|---|---|
| `_run.json.ok` | `true` | 流水线**自述**跑完，不是下单判据 |
| PCB DRC 叶子 | **0** | `drcLeafCount.passed = true` |
| 独立 DRC 复核 | 通过 | `_gates.independent.json` 六道闸门全 `true`；该文件由 **`run-all.ps1`（运行器，独立进程）** 写 |
| 独立产物校验 | **19 / 19** | 只读导出文件，不复用流水线结论 |
| `fabcheck` | exit 0 / PASS / **0 阻断** | **唯一的下单权威** |
| 耗时 | **410 s** | attempt 1 一次过，未走重试阶梯 |

产物：`out/ESP32S3_Wireless_Mic_V5-20261127-005256/`（Gerber.zip / BOM.xlsx / PnP.csv / Netlist.json / TestPoints.xlsx / Board.pdf + 打样清单 / 装配说明 / 成本估算）。四个测量的**分工**必须说清：`ok=true` 只说「流水线跑完了」；`fabcheck` 才回答「能不能下单」；两者都不回答「焊出来能不能用」—— **没有一块板被制造过**。

### 13.8 想法 → 设计：`scripts/idea2design.js`

不做「凭空生成」，而是**基于已实测通过的配方做模式匹配 + 参数填充**：

```
自然语言 ──关键词──> designs/_catalog.json 里的真实器件 ──配方──> design JSON
```

- `designs/_catalog.json` — 14 条真实器件，每条都经 `lib_Device.getByLcscIds` 校验存在，带 `trusted`/`designator`/`pins`/`netHints`
- 三套配方：**RP2040 系统**（自动展开全部电源域/GND/QSPI/USB/SWD）、**传感器模块**（I2C 上拉+去耦，可选 LDO/LED/排针）、**纯分立**
- 位号用目录里的真实前缀递增（注意连接器是 `H` 不是 `J`）
- 认不出器件时**明确失败**（exit 1），不瞎编

```powershell
node scripts\idea2design.js "做一块 RP2040 主控板，USB 供电，带 LDO 稳压和状态指示灯" --dry
```

实测：RP2040 想法 → 13 器件/56 连接/16 网络 → PCB DRC 0 违规（79.3s，2026-11-26 的那次读数）。

> 扩展方式：往 `_catalog.json` 加一条器件（lcsc + pins + tags），关键词表里加一条正则即可。
> 不要用 `lib_Device.search` —— 它在 4.1.111 上对所有查询都抛 `Cannot read properties of undefined (reading 'lists')`。

### 13.9 一条命令的两种入口、产物与单位

**从一句中文想法直接出板（推荐）**

```powershell
cd pcb-auto
pwsh -NoProfile -File .\run-all.ps1 -Idea "做一个 SHT30 温湿度传感器，带 LED 指示和排针引出"
```

`-Idea` 会先调 `scripts/idea2design.js` 把想法编译成 design JSON，再走同一条流水线，全程零人工。

**从现成 design JSON 出板**

```powershell
pwsh -NoProfile -File .\run-all.ps1 -Design designs\d3-sht30-ldo.json
```

产物落到 `out\<name>-<timestamp>`：`Gerber.zip`、`BOM.xlsx`、`PnP.csv`、`Netlist.json`、`TestPoints.csv`、`Board.pdf`。退出码 0 = 全绿。日志 JSON 在 `logs`。

环境与单位（原 README「环境」一节）：

- CLI：**嘉立创 EDA Pro 4.1.111** 的 `lceda-pro.exe`（GUI 与 CLI 是同一个 exe）。脚本不写死它的位置，按「环境变量 `PCB_AUTO_LCEDA` → 常见安装位置 → PATH」解析；解析不到会直接停下并打印试过的每一条路径。同理 `PCB_AUTO_NODE`、`PCB_AUTO_PYTHON`（完整变量表见第 9 节）。
- session id 存 `pcb-auto\.session`；所有调用带 `--ext-uuid eda`
- `--code` 有 32KB 命令行上限 → 一律用 `--code-file`
- PCB 内部单位 **mil**（1mm = 39.37mil）；DRC 规则配置单位却是 **mm**
- PowerShell 抓 stdout 要 `| Out-String`

设计 JSON 的最小结构与三个易错点见第 10 节。

### 13.10 自愈机制与器件可信度分级

`run-all.ps1` 内置失败自动重试：`smart-fit` → `expand-1.5x` → `expand-2.0x` → `expand-1.5x-retry`。板框过小或器件跨度超出板框时，布线器会**静默放弃**（1.2s 返回 `completed` 但零铜）—— 放大板框即可救回。`smart-fit` 先按 `器件数×120000 + 连接数×12000` 估面积，给足 1.9x/1.45x 宽高冗余，实测能让 RP2040 首轮即通过。报告里显示实际生效策略。

> 已知反作用：这条阶梯**会让结果变差** —— 见 [FAILURES](FAILURES.md) 第 16 / 17 / 22 / 26 条与上方「历史构建记录」前的口径说明。

器件可信度分级：

- `errors`（阻断）：查不到 LCSC 器件 —— 拿不到 symbol/footprint，流程无法继续。
- `warns`（不阻断）：社区上传件无原厂/datasheet（连接器常见）—— 流程照跑，报告提示下单前人工复核。

### 13.11 在新机器上部署（含四个只有装完才知道的坑）

```bash
git clone <repo> && cd pcb-auto
npm install                # 不装的话契约闸门会**静默跳过**（见下方第 1 条）
node cli/pcb.mjs doctor    # 把下面四个坑提前查出来
```

`doctor` 检查 10 项，区分「阻塞」与「提醒」（退码 0 可跑 / 1 有阻塞项 / 2 检查器跑不起来）：Node ≥ 18.17、`acorn`+`eslint-scope`、pwsh 7、git、LCEDA 4.1.111、WMIC、控制台编码、仓库位置、`.pipeline.lock`、python（可选）。`npm run doctor` 等价于直接跑 `node scripts/preflight.mjs`。

**四个只有装完才知道的坑**（实测 2026-11-27，一台干净的 Windows，前四次尝试全部失败）：

1. **只 `git clone` 不 `npm install`** ⇒ `staticcheck` 报「解析器不可用，本关跳过」。这意味着「返回对象引用了不可见标识符」这类闸门**静默关闭**而没有一处会红。
2. **仓库装在该机写不进去的分区** ⇒ 六个导出全 `ok:false` 却各自带着真实 size，跑满 336 秒、产物目录只剩几个文件。EDA 的可写白名单**不写在任何文档里**、各机器不同，不要猜规律；先试用户 `Documents` 下（开工前的写盘探针会 5 秒内告诉你是这一类）。
3. **该机没有 WMIC** ⇒ `open --headless true` 报 `SPAWN_OWNER_FAILED`。先手动起一次客户端再开 headless：`Start-Process lceda-pro.exe` → 等 25 s → `lceda-pro.exe open --headless true` → 把 `sessionId` 写进 `.session`。
4. **中文版 Windows 的控制台编码** ⇒ 子进程中文 JSON 解析失败，被报成「fabcheck 输出不是 JSON」。触发条件不是「中文版」本身，而是**进程没有附加控制台或输出被重定向**时落到 ANSI 代码页；同一台机器交互时是 utf-8、spawn 出来就是 gb2312。`run-all.ps1` 已自动切 UTF-8。

验收口径：完整跑通一轮应得到 `退出码 0 = 六道独立闸门都测过且通过`，`_gates.independent.json` 里 `finalOk:true` 且 `exitCode:0`。参考实测：`out/_probe/INSTALL-ON-ANOTHER-MACHINE.md`。

### 13.12 演示片与项目故事

演示片的重出细节（分镜、逐条读数、成片闸门、总片母版）见 [video/reel/README.md](../video/reel/README.md) 与 [DEMO-REFS.md](DEMO-REFS.md)；「这个项目到底怎么工作」见 [PROJECT-STORY.md](PROJECT-STORY.md)。根 README 只保留「不是动画示意、不是桌面录屏」那条自我约束与海报。