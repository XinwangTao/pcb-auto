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
| 产物目录 `dirs`（= 本次快照的 `all.n`） | 237 | `out/` 下带 `_run.json` 的目录 | 180 s | 2026-12-07T18:50:05+08:00 | `node cli/pcb.mjs census --settle 180` |
| 可下单 `fabOk` / 有阻断 `blocked` / 解析失败 `parseErrors` | 174 可下单 / 63 有阻断 / 0 解析失败 | 237 目录 | 180 s | 同上 | 同上 |
| 可下单率 / 有阻断占比 | 73.4 % / 26.6 % | 174 ÷ 237、63 ÷ 237 | 180 s | 同上 | 同上（两个计数相除） |
| 自评 `ok=true` / 其中真可下单 | 150 / 150 | 237 | 180 s | 同上 | 同上（输出字段 `selfOkTrue` / `selfOkTrueOk`） |
| 危险方向分歧（自评 ok 但不可下单） | 0 | 150 | 180 s | 同上 | 同上（150 − 150） |
| 悲观方向分歧（自评失败但可下单） | 24 | 87 | 180 s | 同上 | 同一次 census 输出：`selfOkFalse = dirs − selfOkTrue`（237 − 150 = 87），其中 24 个其实可下单 |
| 阻断实例分类 | `drc.leaves.open` 62 · `gerber.coord.outside` 38 · `file.missing` 18 · `pnp.outside` 8 · `drill.outside` 6 · `netlist.parse` 3 · `gerber.copper.thin` 3 · `antenna.keepout.copper` 2 · `gerber.layer.missing` 1 · `antenna.keepout.unmeasured` 1 · `gerber.copper.empty` 1 · `bom.empty` 1 · `gerber.mask.top.empty` 1 · `gerber.silk.top.empty` 1 | 实例数（一个目录可有多条；合计 146 > 63 个目录，同一目录可有多条阻断） | 180 s | 2026-12-07T18:50:05+08:00（产出这组数的是本版提交里的 `fabcheck` 脚本，sha12 `FA5D001397BD`） | 快照的 `blocker_ids` |
| `fabcheck examples/d1` | 退出 1 · 1 条阻断 `gerber.copper.thin`（27 < 40 图元） | 1 个目录 | 不设窗口 | 2026-12-07T09:53:49.208Z | `node cli/pcb.mjs fabcheck examples/d1` |
| `doctor` | 退出 0 · 8 通过 / 2 提醒 / 0 阻塞（**前提：仓库根已 `npm install`**；干净 clone 里会多一条 acorn/eslint-scope 缺失，正确地报成阻塞，退出 1） | 10 项前置检查 | 不设窗口 | 2026-12-07T09:51:55.173Z | `node cli/pcb.mjs doctor` |
| `npm test` 串起来的闸门数 | 104 | `scripts/run-gates.mjs` 的 `GATES` 清单 | 不设窗口 | 2026-12-09T15:37:13+08:00 | 见下面「闸门数口径」 |
| CLI 契约测试 | 25 项全过 | 25 个 `check()` | 不设窗口 | 2026-12-07T17:52:28+08:00 | `node test/cli-contract.mjs` |
| 插件装载测试 | 10 项全过 | 10 项 | 不设窗口 | 2026-12-07T17:52:40+08:00 | `node test/plugin-harness.mjs` |
| `fabcheck` 判据突变测试 | 16 / 16 命中 · 覆盖 15 / 72 = 20.8 % | 16 个突变 / 72 个注册判据 | 不设窗口 | 2026-12-07T17:53:13+08:00 | `node test/mutants.mjs` |
| `npm pack --dry-run` | 790 文件 · 打包 3.68 MiB · 解包 11.52 MiB | `package.json` 的 `files` 白名单 | 不设窗口 | 2026-12-07T18:19:05+08:00（**在主工作树量的**；含并行会话的未跟踪探针文件，干净 worktree 会偏小） | `npm pack --dry-run --json` |
| 无人值守记录 | 83 条（4 轮）/ ok 70、not ok 13 | `logs/overnight-summary.json` 的条目 | 不设窗口 | 2026-11-26T01:56:18+08:00 – 2026-11-26T09:22:02+08:00 | `node -e "const a=require('./logs/overnight-summary.json');console.log(a.length, new Set(a.map(r=>r.round)).size)"` —— **此命令只能在作者机器上跑**：`logs/` 被 `.gitignore` 忽略（见 `.gitignore` 的 `/logs/`），裸 clone 里没有这个文件，`require` 会 `MODULE_NOT_FOUND`。与 T6/T7 同一口径：**缺语料 = 跑不了，不写进「通过」的分母** |
| 首个 fabcheck 退出码 0 的产物 | **1 个** （`out/AI_ESP32_C3_最小系统_13pc12u-20261208-005227`） | `scripts/fabcheck.js <dir>` 退出码；分母 = 全部产物目录 | 新构建会改变 —— 这是**某一次构建的读数**，不是通过率 | 2026-12-08T00:56+08:00（构建 235.9 s） | 三处复核一致：fabcheck exit 0、`cli/pcb.mjs fabcheck` orderable:true、`verify` PASS 21/21 |
| 最近 40 个产物目录的可下单截面 | **30 / 40** | `out/_probe/live-orderability.mjs 40` 逐个跑 `scripts/fabcheck.js`，权威 = 退出码；分母 = 最近 40 个**目录**（受 cleanup.ps1「保留最新 40 **+ 每设计最新 1**」影响） | ⚠ **这个分母会混入旧账**：那「每设计最新 1」可能比修复还旧。**不要把它读成「当前可下单率」** | 2026-12-08T01:07:13+08:00（耗时 4.5 s） | 10 个阻断**全部**早于最新的可下单产物（最新阻断 16:41:07Z ＜ 最新可下单 16:55:57Z），即时间顺序单调改善、无近期回归；见 `test/blocked-artifact-staleness.mjs` |
| 阻断产物的新旧分布 | **10 个阻断里 0 个是「最新」** | 同上分母；判据 = 最新阻断产物的 `generatedAt` 是否早于最新可下单产物 | 新构建会改变；**这是「有没有回归」的读数，不是通过率** | 2026-12-08T01:15+08:00 | `BLOCKED-STALENESS=PASS`；反向证明 3 处注入全抓（时间改到 2099 / 删 generatedAt / 提交 sha 不存在） |
| esp32-usbc 连续构建可下单 | **2 / 2 次构建**（均 exit 0、0 阻断、0 DRC 叶子） | 分母 = 同一设计（`designs/esp32-usbc.json`）在修复后的**连续两次** `build-board`；每次都用 `scripts/fabcheck.js` 退出码判定 | **n=2 不是「率」**，只证明可复现，不证明长期稳定；设计改动会让它归零重算 | 2026-12-08T01:07:13+08:00（235.9 s）与 01:14:58+08:00（214.2 s） | 产物 `…005227` 与 `…011126`；`orderable:true`、`blockerCount:0`、`drcLeafCount:0`；两次流水线段 206 s / 186 s |




**读这行 as-of 的口径**：`census` 的 `measured_at` 是**扫描开始**的时刻（量具在扫描开头打戳），
不是命令返回的时刻。同一份快照被 `node cli/pcb.mjs census` 或 `verify-delivery.ps1`（它内部也会跑一次
`out/_probe/fab-census.py`；`verify-delivery.ps1` 只在带 `-WriteCensus` 时写本次测量，且写的是 `out/fab-census.last.json`，**不碰**入库证据）任意一次运行时**重写**。所以「复算：读快照」这句话，
必须同时说清**哪一版快照** —— 本页锚的就是上面那行 as-of 的那一版。

**闸门数口径**：v1.4.0 起 `package.json` 的 `scripts.test` 只有一条命令（`node scripts/run-gates.mjs`），
它按 `GATES` 清单**全跑上面那一行记的闸门数**并汇总 0/1/2（不再用 `&&` 短路）。所以「闸门数」的真源是
`scripts/run-gates.mjs` 的 `GATES` 数组，不是 `scripts.test` 的段数。复算：
`node -e "const s=require('fs').readFileSync('scripts/run-gates.mjs','utf8');..."` 数 `GATES` 条目；
更直接的做法是全跑一次 `npm test`，输出里会打印每道闸门的 PASS/FAIL 与汇总。

**`npm pack` 与 Release 资产不是同一个包。** `npm pack` 打的是 `package.json` 的 `files` 白名单
（本版新增 `vendor`，这是体积从 v1.3.0 的 1.12 MiB 涨到 3.66 MiB 的主因）；Release 资产由
`tools/pack-release.mjs` 用**另一套白名单**构建，带 `out/_probe/` 与 `INSTALL-NOTE.md`、不含 `test/` 与 `tools/`。
两者内容不同，**不要互相引用**。

**阻断分类怎么读**：一个目录可同时命中多条阻断，所以实例合计（153）大于有阻断的目录数（64）；
两者之间没有固定倍数。要数阻断请 `ConvertFrom-Json` 后取 `@($j.blockers)`，**别用正则数 `"id"`**
（那是 blockers / warnings / notes / passes 四个数组之和）。

## 原理图（d14b 闭环步进驱动板）排版与布线实测

**样本**：`designs/d14b-stepper-closed-loop.json`（58 器件 / 210 连接 / 56 网，A2 图幅），
产物目录 `out/AI_闭环步进驱动板_58pha76-20261207-185000/`，
`scripts/pipeline3.js` sha12 = `1428f4d5f9ed`。**分母 = 该目录下 1 份 `Schematic.pdf`**
（另附「4 次构建」一组，分母写明 4）。本板**从未物理制造、未经电气验证**。

| 指标 | 值 | 分母 | settle 窗口 | as-of (ISO 8601) | 复算命令 |
|---|---|---|---|---|---|
| 线宽 < 0.5 pt（「发丝线」）的描边 | **0** 条 | 1530 条描边 | 不设窗口 | 2026-12-07T19:08:52+08:00 | `python scripts/_sch-weight-audit.py <Schematic.pdf>` |
| 加粗后的线宽分布 | 0.60 pt **1107** · 0.85 pt **410** · 2.16 pt **13** | 同上 1530 | 同上 | 同上 | 同上 |
| 文字 span / 竖排 / 倒字(180°) | 713 / 109 / **0** | 713 个文字 span | 同上 | 同上 | `python scripts/_pdf-text-audit.py <Schematic.pdf>` |
| 互相压字对数（相交 ≥ 较小者 12 %） | 76 | 713 span 两两比较 | 同上 | 同上 | 同上 |
| 文字压线处数 | 527 | 713 span × 图面描边 | 同上 | 同上 | 同上 |
| 导线 / 网络标志 / 折点数 | 19 / 172 / 46 | 56 个网 | 同上 | 同上 | `_log.json` 的 `schWiring` |
| 长绿线改善（`_avoidFlags: true`） | 导线 **16** / 标志 178 / 超半页段 **2**（基线 5）/ PDF 导线总长 **10084 pt**（基线 12583，**−20%**）/ PDF 超半页段 **1**（基线 3） | 1 次构建 `…-224357` 对比基线 `…-220554` | 不设窗口 | 2026-12-07T14:53:13Z | `_log.json` 的 `schAvoidFlags` + `schWiring` + `schWireRuns` |
| 开启避让后的网表 | `mismatches` **0** · `fabcheck` 退出 **0** · `cmp` 逐脚一致 | 1 次构建 | 不设窗口 | 2026-12-07T14:53:13Z | `pcb fabcheck` / `scripts/_cmp-netlist.mjs` |
| 默认路径不受影响 | 设计未启用时 `schWiring` 与改动前**全等**（`…-220554` vs `…-223555`） | 2 次构建对比 | 不设窗口 | 2026-12-07T22:35:55+08:00 | 同上 |
| 0.4pt 标签贴合（`TMC_TX`/`TMCUART` 文字框相交） | 基线 **1 对** → 开避让 **0 对**（两次独立构建均 0） | 3 次构建：`…-220554` / `…-224357` / `…-235232` | 不设窗口 | 2026-12-08T00:10+08:00 | 从 `Schematic.pdf` 取 `get_text('dict')` 的 bbox 求相交 |
| 文字压字对数（开避让的副作用） | 基线 76 → 开避让 **80**（**略增**，如实记录） | 2 次构建 | 不设窗口 | 2026-12-08T00:02+08:00 | `scripts/_pdf-text-audit.py` |
| 网络标签属性（`key:"Name"`） | 315 条（`(value,x,y)` 去重后仍 315）；`fontSize` 真实值 **6.75** | 1 次构建 `…-234212` | 不设窗口 | 2026-12-08T00:10+08:00 | `_log.json` 的 `labelAttrs` |
| 同行异网相邻候选对（水平距离 ≤40） | **30 对**（最近 0 / 12 / 15 / 16 / 20） | 1 次构建 | 不设窗口 | 2026-12-08T00:10+08:00 | 同上 `labelAttrs.netLabels.closePairs` |
| 最长单段导线（布局单位） | **1185** | 19 条布线 | 同上 | 同上 | `_log.json` 的 `schWireRuns.maxRun` |
| 超半页宽的线段数（> 905 单位） | 5 | 19 条布线 | 同上 | 同上 | 同上（`overHalfPage`） |
| 导线总长 / 段数 / 最长段（PDF，pt） | 12583 pt / 218 段 / **853 pt** | 1 份 PDF 的绿色导线段 | 同上 | 同上 | 见下「复算：长导线」 |
| 标签建不出来（回落电源符号） | 27 | 172 个标志 | 同上 | 同上 | `_log.json` 的 `netLabelFallback` 条数 |
| 功能块名 | 13 个，**13 个唯一**（0 重复） | 13 个块 | 同上 | 同上 | `_log.json` 的 `blockNames` |

**4 次构建的稳定性对照**（分母 = 4 次同 `sha12` 构建，同一份设计 JSON）：
几何四项（`wires=19 / flags=172 / pts=46 / netLabelFailed=27`）**逐次逐字节相同**，
但 `mismatches` 为 `0 / 0 / 0 / 2`。**所以「绿」当时不是可复现属性** —— 机制见
[FAILURES §33](FAILURES.md#33-wireok-算了记了但从未据此处置--引出线失败后标志悬空引脚净空且全程静默)。

**净空引脚自动修复的验证结果**（分母 = 2 次自检构建，夹具 `designs/_d14b-repair-selftest.json`
注入 `U4#8` 必坏；`pipeline3.js` sha12 = `1dc6df715ec6`，as-of 2026-12-07T20:36:31+08:00）：

| 轮次 | 修前净空脚 | 其中注入 / 自然 | 修后 | 退出码 | `fabcheck` |
|---|---|---|---|---|---|
| `…-201657` | 3 | 1 / **2** | 0 | 0 | 0 |
| `…-202805` | 2 | 1 / **1** | 0 | 0 | 0 |

两轮「自然净空脚」分别 2 个和 1 个 —— 即**这两轮不修都会是红的**。
重复标签检查（同串同框）：两轮均 **0 组**。

**加修复后连续 6 次构建全绿**（分母 = 6 次同 sha12 构建，as-of 2026-12-07T22:14:14+08:00）：
`…-201657` / `…-202805` / `…-210726` / `…-214229` / `…-215132`（以上 5 次带 `U4#8` 注入，
前 3 次修复均触发）+ `…-220554`（**纯基线、无注入**，`netlistRepair=0` 未触发但 `mismatches=0`）。
每次 `fabcheck` 退出码均为 0。

**「标签贴合是否会造成短路」的全语料核对**（分母 = `out/` 下 66 个 d14b 产物目录，
其中 30 个留有 `Schematic.pdf` 可量几何；as-of 2026-12-07T22:20+08:00）：

| 指标 | 值 |
|---|---|
| 有 PDF 的构建 | 30 |
| 其中存在 `TMC_TX`/`TMCUART` 贴合对的 | **29** |
| 这 29 个里网表 `mismatches=0` 的 | **29（全部）** |
| 因贴合对变红的 | **0** |
| 语料里出现「短路」类不一致的构建 | 3（`…-104340`、`…-121309`、`…-131135`） |
| 这 3 个的共同点 | 全部带 `schBlockCol` 或自适应档差标记 ⇒ 都是**偏离基线**的实验构建 |

**所以 0.4pt 标签贴合是观感问题，不是电气风险。** 把它当短路来源是从一次实验构建的现象
反推出来的过度解读，已在 [FAILURES #34](FAILURES.md) 更正。
仍未覆盖 `got=别的网`（短路）的自动修复；基线下也从未观测到它。


**复算：长导线**（PDF 侧，与 `schWireRuns` 的单位口径不同，**两者不可互相换算后比较**）：
```powershell
py -X utf8 -c "import fitz;pg=fitz.open(r'out\<run>\Schematic.pdf')[0];s=[abs(i[1].x-i[2].x)+abs(i[1].y-i[2].y) for d in pg.get_drawings() if d.get('color') and abs(d['color'][1]-0.53)<0.06 for i in d.get('items',[]) if i[0]=='l'];s.sort(reverse=True);print(len(s),round(sum(s)),[round(x) for x in s[:3]])"
```

## 分母为什么会变


同一份 `out/`，几个数**都成立**：settle 0 / 180 / 实时扫描给出三个不同的目录数；`out/` 每多沉淀
一个目录，占比也变。所以引用时必须带 as-of 与 settle —— 本页锚的是**入库的这一版快照**，
不是「某次随便跑的结果」。

两条容易读错的输出字段：

- **`dirs: 0` 不是「全部通过」，是没有样本。** `0/0` 读成 100 % 是同一类错误的另一种形状。
- `census` 输出里 `source` 与 `refreshed` 回答**两个不同问题**：`source` 说 headline 描述的是本机现在
  （`live`）还是磁盘上的旧数据（`snapshot`）；`refreshed` 单独说报告文件这次有没有被重写。
  别把两者挤成一个判断。

## 已过期、不要再引用

v1.3.0 起，这些页面**已经改成引用本页**，不再各存一份数值。它们历史上写过的旧数字记在这里，
只为让「为什么以前会不一致」可查 —— **不要拿它们当现值**：

| 曾经出现在 | 当时写的数字 | 当时的 as-of | 现状 |
|---|---|---|---|
| [llms.txt](../llms.txt) 的 Published measurements | 56 目录 / 53 可下单 | 2026-11-26T10:08+08:00（v1.2.0 前的快照） | 旧值，已过期；v1.3.0 起该页改为引用本页 |
| [根 README](../README.md) 的「实测数字」一节 | 80 目录 / 54 可下单 | 2026-11-26T10:08+08:00（正文）/ 2026-11-27T10:03:46Z（表下注） | 旧值，已过期；v1.3.0 起改为引用本页 |
| [STATUS](STATUS.md) / [llms.txt](../llms.txt) / `mcp/server.mjs` 的 instructions | 156 目录 / 114（73.1 %）/ 42 | 2026-12-05T06:48:14.728Z | 旧读数，已过期；v1.3.0 起改为引用本页 |

不改写旧页面里的历史结论（v1.2.0 曾报 80 目录） —— 它们是当时的测量；本页只声明：**引用请用本页的读数与 as-of。**

## 跑之前知道副作用

**`census` 现在只写 `out/fab-census.last.json`（一次测量，不入库），不会碰入库的发布证据。**
（2026-12-08 之前不是这样：那时每次普查都覆盖 `out/_probe/fab-census.json`，
于是同一份没改过的文档在 28 分钟内给出四个相反结论。见 `docs/cli/README.md` 的 `census publish`。）

要让新读数成为证据，必须显式 `node cli/pcb.mjs census publish`；
它会把测量校验一遍（样本数 / as-of 时区 / 无超时 / 明细条数一致 / 有复算命令），
不过就拒绝发布，不会把「没量成」盖上发布戳。

想核对某份证据是不是原来那份，用 `node cli/pcb.mjs census verify-published`：
它重算 `measurement_id`（测量内容的哈希，不含 `published_at`/`measurement_id` 两个戳记字段）
并与文件里的值比对。**不需要信任发布者。**

### 别把 `census` 的 snapshot 当现值

`node cli/pcb.mjs census` 的输出里有 `source` 字段。本次实测是
`source:"snapshot", refreshed:false` —— 它**读的是 `out/_probe/fab-census.json`
那份随仓库发布的旧快照**，不是刚扫的。把它当现值引用，就会得到一个
「看起来正常、其实是旧的」数字。

要现值：跑 `out/_probe/live-orderability.mjs <N>`（逐产物调 `fabcheck.js`，权威 = 退出码），
或者先确保 `census` 真的写出了新报告（`refreshed:true`）。

### 截面 ≠ 通过率：`cleanup.ps1` 会给你混入旧账

`cleanup.ps1` 的策略是「保留最新 40 个 + **每个设计名最新 1 个**」。
后者可能比任何修复都旧。于是「最近 40 个目录里有几个可下单」这个读数
**必然混入旧账**，它不是「当前通过率」。

实测（2026-12-08T01:15+08:00，分母 40 个目录）：30 可下单 / 10 阻断，
而那 10 个阻断**全部**早于最新的可下单产物（16:41:07Z ＜ 16:55:57Z）。

要看「有没有回归」，用 `test/blocked-artifact-staleness.mjs`：
它判的是**时间顺序单调性**（最新阻断是否早于最新可下单），不自称因果。

<!-- 探针：验证输入漂移检测 -->
