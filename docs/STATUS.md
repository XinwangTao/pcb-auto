# 能力状态

更新于 **2026-12-12** · 版本 **v1.6.0** · 基线提交 **见本次提交**（本版由 Lead 统一提交；本页不写尚未产生的 sha）

> 本页多数读数仍是 v1.4.0 那次测量的结果；只有新增行（如 `charm`）带自己的实测时刻。
> 换机器 / 换版本要重测，`verified` 只对行内写明的时刻与环境成立。

**此次测量的环境**：Windows 11 专业工作站版（NT 10.0.26200.0）· Node v24.19.0 · pwsh 7.7.0 ·
Python 3.11.7 · git 2.55.0 · 嘉立创 EDA **在**（[doctor](cli/README.md) 能解析到安装位置；唯一受支持版本是
Pro 4.1.111，本次读数未核验安装版本）·
无 WMIC · 控制台编码 gb2312（`run-all.ps1` 自行切 UTF-8）。

本页只维护**能力状态**；数字在 [MEASUREMENTS](MEASUREMENTS.md)，参数与退出码在 [CLI 参考](cli/README.md)。

## 五态词表

| 状态 | 含义 |
|---|---|
| `verified` | 现场真跑过，有回读证据，表里给出可复跑的复跑命令 |
| `limited` | 能用，但边界明确；边界写在「边界」列 |
| `not-run` | 没测过。**不是**通过 |
| `failed` | 测过且没过。保留失败，不许改写成通过 |
| `not-applicable` | 前提不成立；写明为什么（本页目前没有此状态的行） |

## 能力表

| 能力 | 状态 | 证据（命令 + 读数 + 时刻） | 边界 |
|---|---|---|---|
| `idea-to-design` | verified | `node cli/pcb.mjs idea-to-design "做一个 SHT30 温湿度采集板，I2C 经排针引出" --dry` → 退出 0，5 器件 / 15 连接 / 4 网络，2026-12-05T06:54:18.556Z | 基于已实测配方的模式匹配；点名的器件装不上时退 1，不瞎编 |
| `charm`（图 → 挂件，离线 Gerber 路线） | limited | `node cli/pcb.mjs charm test/fixtures/charm-face.png --width 55 --layers 2 --mask "#2C4E8A"` → 退出 0，成品 55.90 × 92.95 mm、沉金 19.2 / 3923 mm²（0.49 %）、线稿 1263 条曲线；随后 `node cli/pcb.mjs fabcheck <产物目录>` → 退出 0（0 阻断 / 2 警告，分母 = 该目录这一批产物），2026-12-11T22:19:33+08:00 | 需要 `uv` + 本机第三方 **GPL-3.0** 技能目录（**不入库**，`--install` 可 clone）；**`--push` 灌 EDA 未验证（not-run）**；离线 Gerber 不替代 EDA 的 DRC / 导出；离线包不含钢网层，集成层补的是**合法空 GTP**（只声明空层，不是伪造铜 / 丝印）。详见 [CHARM](../.agents/skills/pcb-auto/references/CHARM.md) |
| `build` | limited | 现场构建证据在 `out/` 产物与 [历史构建记录](ARCHITECTURE.md) 的 §13.7 表（as-of 2026-11-27T10:52+08:00）（如 ESP32-S3 那次：`_run.json.ok=true`、PCB DRC 叶子 0、`fabcheck` 退出 0） | 仅 Windows + EDA Pro 4.1.111；2–20 分钟；**v1.3.0 起把现场 EDA 构建列为 deferred**（见[发布证据](releases/README.md)），v1.4.0 也未重跑 |
| `fabcheck` | verified | `node cli/pcb.mjs fabcheck examples/d1` → 退出 1，1 条阻断 `gerber.copper.thin`（27 < 40 图元），2026-12-07T09:53:49.208Z | 只判**产物可制造性**；不查电气间距 / 短路 / 连通性；`--review` 只附加评审、不改退出码 |
| `fabcheck`（板类声明 / `board-manifest.json`） | limited | `node test/board-class-gate.mjs` → 退出 0（83 条断言，含每个抑制场景的「拿掉声明 ⇒ 阻断回来」反证）；装饰板产物目录带声明 → `node scripts/fabcheck.js <dir>` 退 0、`summary.line` 点明 `decorative`、`facts.boardManifest` 带声明文件 sha12；同一份产物拿掉声明 → 退 1、6 条阻断（`file.missing` ×5 + `drill.empty`），2026-12-09T14:2x+08:00 | 声明**只能抑制「声明的缺失」这一类阻断**，不能救空板 / 未布线 / 超框 / 板框未闭合；`declared.*` 只进 `notes`、**不进 `passes`**；`emptyLayers` 只对 `structural` 生效；**未验证**：`run-all.ps1` 不会自动产出 manifest，真实 EDA 构建路径没有带声明的样本；退出码 0 / 1 / 2 语义不变。契约见 [板类声明](BOARD-MANIFEST.md) |
| `review` | limited | `node cli/pcb.mjs review examples/d1` → 退出 0，`status=warn`，1 条 warning（`GR-003`：gerber 集合里没有钻孔文件），7 个 stage 只跑了 `gerbers`、其余 6 个记 `skipped` 并写 `reason`；同一输入连跑两次 stdout 的 sha256_12 相同（`02DC81EF718F`），2026-12-07T17:58:34+08:00 | **静态规则评审，不是电气验证**：不测短路 / 间距 / 连通性（那归 EDA DRC 与 `scripts/verify-drc.js`），不主张能下单；只读、不联网（分销商查询与 BOM 抓取故意不做）；规则本体是 vendored 的上游 kicad-happy v3.0.2（MIT），误报漏报归上游。详见 [REVIEW](../.agents/skills/pcb-auto/references/REVIEW.md) |
| `place-audit` | limited | `node cli/pcb.mjs place-audit examples/d1` → 退出 0（退化输入：0 条可分析信号网 ⇒ 0 交叉是 0/0，不是「完美布局」）；58 器件样本 `out/AI_闭环步进驱动板_58pha76-20261207-162230` → MST 1985.949 mm（53 条信号网 / 76 条边），交叉 45，三个 seed 的打乱基线 282 / 444 / 370（中位 370，实际/基线 = 0.122），去耦中位 28.033 mm（分母 51 对），courtyard 631.752 / 8987.079 mm²（只命中 32 / 58 个器件的 `SIZES`），2026-12-07T10:25:44.946Z | **全是代理指标**：交叉数不是布线成本；MST 与去耦是**器件中心→中心**不是引脚→引脚；courtyard 用 `SIZES` 碰撞盒近似、未命中器件单独计分母（是下界）；**从不产生 exit 1**，多大的交叉算要紧要拿它自己的打乱基线当分母看。11 条原则见 [PLACEMENT-PRINCIPLES](PLACEMENT-PRINCIPLES.md) |
| `census` | verified | `node cli/pcb.mjs census --settle 180` → 237 目录 / 174 可下单 / 63 阻断 / 0 解析失败，`source=live`，2026-12-07T18:50:05+08:00（跑的是本版提交里的 `fabcheck.js` sha12 `FA5D001397BD`） | 分母随 settle 与在飞目录变（见 [MEASUREMENTS](MEASUREMENTS.md)）；会重写 `out/_probe/fab-census.json` |
| `verify` | verified | `pwsh -NoProfile -File verify-delivery.ps1 -WriteCensus` → 退出 0，`VERDICT=PASS`，PASS 18 / INFO 12 / WARN 3 / FAIL 0 / ERROR 0 / SKIP 1，66 秒，2026-12-07T18:50:05+08:00（该次读数的完整记录见 [v1.3.0 发布证据](releases/evidence/v1.3.0/test-report.md) T6；**v1.4.0 未重跑，脚本本身有改动，现值以你自己那次运行为准**） | 需 pwsh 7 **且需要两类语料**：`out/` 产物目录 + `video/out` 成片（后者 gitignore）。缺语料时它给 `VERDICT=NOSAMPLE` + 退出 2 = 没法判定，**不是通过也不是失败**；**不带 `-SkipCensus` 会重写入库的 `out/_probe/fab-census.json`**（复跑一律带它，保护被测证据）；`--review` 只附加评审、不改退出码 |
| `doctor` | verified | `node cli/pcb.mjs doctor` → 退出 0，8 通过 / 2 提醒 / 0 阻塞，2026-12-07T09:51:55.173Z（**前提：仓库根已 `npm install`**；干净 clone 里会多一条 acorn/eslint-scope 缺失并被正确报成阻塞 → 退出 1）。模拟无 EDA（`PCB_AUTO_LCEDA` 指向不存在的路径）→ 退出 1，**EDA 在阻塞项里**；阻塞项总数取决于本机是否装过 devDependencies，所以此处不钉具体条数 | 只读；WMIC / 编码 / 锁 三项是提醒，不阻断；输出里带 `review` 的 `stageAvailability`（本机：`spice=false`，其余 stage 可用） |
| 平台支持（接入协议） | limited | `node install/install.mjs --list` 列出 19 个客户端；MCP 握手 + CLI 契约由 `node test/cli-contract.mjs` 的 25 项覆盖（2026-12-07T18:50:05+08:00，退出 0） | 接入不挑系统 ≠ 运行不挑：`build` 仅 Windows，`census` 需 Python，`verify` 需 pwsh，`review` 需 Python ≥ 3.10；矩阵见 [SUPPORT](SUPPORT.md) |
| 无人值守（overnight） | limited | `logs/overnight-summary.json`（**被 `.gitignore` 忽略，裸 clone 里没有**）83 条记录 / 4 轮 / ok 70、not ok 13（2026-11-26T01:56:18+08:00 – 09:22:02+08:00）；`test/capability-gate.mjs` 把守「未验证能力不得进入无人值守依赖链」 | 本版未跑 overnight；连续 3 轮全盘失败会停 |
| 并发保护 | limited | 机制在 `core/build-semaphore.mjs`（build 默认 ≤3 / census ≤1）、`.pipeline.lock`、`core/proc-utils.mjs`（杀整棵进程树）；doctor 时刻锁被持有（`pid=21656`，`design` 指向闭环步进板），说明互斥正在生效 | 没有专门测「并发不污染」的闸门；2026-12-03 提交内存打满说明进程上限仍要人工盯 |
| 独立产物校验 | verified | `scripts/verify-artifacts.js` 只读导出文件重判；`logs/overnight-summary.json`（**被 `.gitignore` 忽略，裸 clone 里没有**）的 83 条记录里：70 条成功的 `checkPass` 为 18（40 条）或 19（30 条）；另 1 条 `checkPass=21 / checkFail=33` 是那次失败的记录；余 12 条未做该项校验 | 判据数随设计与版本变（语料读数 18–19），别当常量；电气三项只覆盖网表自洽 |
| `compact-fit`（布局前缩板框） | limited | `run-all.ps1` 的 compact-fit 分支；[ARCHITECTURE](ARCHITECTURE.md) §13.1 记录 d6 实测 7,545,600 → 3,439,260 mil²（省 54 %） | 只在首轮通过且填充率 < 0.5 时触发；紧凑版须再通过校验才替换正式产物。**触发条件本身有口径问题**：`worthCompact` 用「面积 ≥ 1969² mil²」，而 0.62 的缩放下限推出「长边 > 80.645 mm 的板永远进不了最便宜档」—— 全库 168 块属这一类，读数见 [out/_probe/cost/REPORT.md](../out/_probe/cost/REPORT.md) |
| Skill 包 / llms.txt 入口 | verified | [Agent 入口](AGENT-ENTRY.md) 的 B 检查（`SKILL.md` 有 name + description）与 C 检查（`llms.txt` 含 Operations 段）均退出 0，2026-12-05 | 只证明入口存在，不证明内容正确 |

## EDA 互斥：每个入口的实际状态（2026-12-08 逐文件核对）

EDA 专业版是**单客户端**程序：两个进程同时驱动它 → 导出挂死 + EDA 未响应
（仓库里记过「一夜 28 个 lceda-pro 进程把端点打挂」）。所以「谁能驱动 EDA」必须是一份明确的名单，
不能靠「大家记得用锁」。

下表是**逐文件读代码**的结果，不是从文档推断的。判据：文件里有没有真的 acquire/hold，
以及**持有期间会不会刷新心跳**（没有心跳的锁，超过陈旧阈值就等于没锁）。

| 入口 | 能驱动 EDA | 持锁 | 备注 |
|---|---|---|---|
| `run-all.ps1` | 是（invoke + 起会话） | **是** | 心跳 60s、原子接管、所有权放锁、令牌可重入。`test/eda-lock-gate.mjs` 5/5 反向证明 |
| `scripts/run.ps1` | 是（可送**任意脚本**进 EDA） | **是** | 最危险的一条。默认必须持锁；`-NoLock` 只给「已在锁内」的调用方，且会留 Warning |
| `scripts/eda-parts.mjs` | 是（缓存未命中就打 CLI） | **是** | `isMain` 分支整段包在 `acquire`/`release` 里 |
| `scripts/build-board.mjs` | 否（自己不 invoke） | 不抢，但**认令牌** | 靠等 `.pipeline.lock`；带令牌时判「祖先已持锁」立刻放行（否则白等 900 秒） |
| `cli/pcb.mjs`（`eda-lock` 子命令） | 否 | 不适用 | 薄壳，转发 `core/eda-lock.mjs` |
| `core/ops.mjs` `build` / `build-board` | 间接（spawn 的是 run-all / build-board） | 不自己抢 | 锁在被 spawn 的下游；`build` 另有信号量控制并发数（不是 EDA 锁） |
| MCP `pcb_build` | 间接 | 同上 | 走 `core/ops.mjs`，无独立路径 |
| `run-overnight.ps1` | 否（调 run-all） | **是**（点源 `scripts/eda-lock.ps1`，非阻塞入口） | 2026-12-08 合并：**自己那份取锁实现已删除**。原来两个洞——放锁不校验所有权（会删掉接管者的锁）、判旧只看 pid（卡死的锁永不接管）——都随合并消失。它用 `Try-EnterEdaLock` 而**不是** `Enter-EdaLock`：卫生清理绝不能排队，等锁会把整晚的循环拖死 |
| `scripts/verify-drc.js` | **是**（不带 session 时 CLI 自开） | **否** | 由 `run-all` 在锁内调用。直调前自己套 `eda-lock run` |
| `scripts/audit-run.ps1` / `d7d8-*.ps1` / `record-*.ps1` | **是** | **否** | 同上：手工诊断入口，直调前自己套 `eda-lock run` |
| `out/film-eda/**` 下 12 个 `run-*.ps1` | **是** | **否** | 同上。它们在 `out/` 里，会被自动清理滚动 |

### 两个 DSH 会话同时驱动 EDA 会怎样（实测，不是推演）

上表是**组件视角**（每个入口持不持锁）。goal 要的是**会话视角**：两个独立会话各自跑入口时会发生什么。
这两件事必须分开答 —— 一个会话里可以起多条入口，而真正的危险是「两个会话各自以为自己独占」。

| 时刻 | 会话 A | 会话 B | 结果 |
|---|---|---|---|
| 2026-12-08T03:00 | `run-all.ps1`（label `r22-15pl29e`）持锁中 | `eda-lock run --wait-min 0` | **退 2，未启动命令**：`pid=42104 存活，心跳 13s 前` |
| 2026-12-08T03:56 | `eda-lock run` 持锁（`expect_min=30`） | 同左，第二个会话 | **退 2**：`pid=32996 存活，心跳 4s 前`；锁里六项字段全部可读 |

**结论：`eda-lock run` 这条路径下两个会话不可能同时驱动 EDA。** 第二个会话拿到的是退出码 **2**
（「没量成」），而不是 1（「发现失败」）—— 这个区分很重要：看到 2 的人会去等，看到 1 的人会去改代码。

**但这句话有边界，必须说清：**

1. **生产路径上没有绕过 —— 这是本轮精确核实过的结论，不是推测。**
   五个生产入口（`run-all.ps1`、`run-overnight.ps1`、`scripts/run.ps1`、`core/ops.mjs`、
   `scripts/build-board.mjs`）共引用 16 个 `scripts/` 下的文件；其中**真的会驱动 EDA 的只有 2 个**：
   `pipeline3.js` 与 `verify-drc.js`，而这两个都是 `run-all` 在**锁内**调用的
   （下游靠 `PCB_AUTO_EDA_LOCK_TOKEN` 继承，不需要自己抢 —— 自己抢会与父进程自我死锁）。

2. **真正的风险面是「手工直调」，不是「生产路径」。** 两类手工入口：

   | 类别 | 例子 | 是否在生产路径上 | 直调时的保护 |
   |---|---|---|---|
   | 手工诊断脚本 | `audit-run.ps1`、`d7d8-*.ps1`、`record-*.ps1` | 否 | **无锁**，需自己套 `eda-lock run` |
   | `verify-drc.js` | 也是生产路径上的一员 | 是（锁内） | 直调时**打印醒目警告**并给出可复制命令；`pipeline3.js` 只被 `invoke`、不能独立跑 |

   > 上一版本这里写「11 个入口仍未改造」。**那个数字是错的** —— 它把一个手工诊断脚本
   > 和 200 多个历史一次性探针（`scripts/_probe*.js` 之类，根本不是入口）混在了一起。
   > 错误的分母会让人对风险面产生完全错误的估计，所以这轮按「生产流水线实际调用」重新分了一遍。

3. **`core/ops.mjs` 的 `build` / `build-board` 是间接持锁**（spawn 的下游持锁）。
   它们有自己的信号量，但那管的是**同进程**并发数，不是跨进程互斥 ——
   不能把信号量当成锁。
   `audit-run.ps1`、`d7d8-*`、`record-*`、`out/film-eda/**`）**仍然绕开锁** —— 手工直调它们，
   两个会话确实能同时驱动 EDA。改造它们要处理与 `run-all` 的可重入，否则自我死锁（实测白等 900 秒）。
2. `core/ops.mjs` 的 `build` / `build-board` 是**间接**持锁（spawn 的下游持锁）。它们自己有信号量，
   但那管的是**同进程**并发数，不是跨进程互斥 —— 不能把信号量当成锁。
3. 崩溃后能接管（`took_over_from` 留痕），所以「一次崩溃永久锁死 EDA」不会发生；
   代价是接管窗口内理论上存在一个极短的竞态（见 `docs/EDA-LOCK-AUDIT.md` §6 风险）。

**诚实的结论：锁仍然是 opt-in。** 上表里标「否」的那些入口**没有**改造成持锁 ——
改它们要处理与 `run-all` 的可重入，否则会自我死锁（已实测踩过：白等 900 秒，
而报错是「别的会话在跑同一仓库」这句看起来完全合理的话）。
完整判定表（28 个文件、35 行）在 [EDA-LOCK-AUDIT.md](EDA-LOCK-AUDIT.md)。

**要驱动 EDA 就跑在锁内，不要自己判：**

```powershell
node cli/pcb.mjs eda-lock status          # 谁在跑、多久了、在做什么
node cli/pcb.mjs eda-lock run --label <你是谁> -- <你的命令>
```

`run` 是推荐形态（语义同 `flock`）：把「抢锁 → 跑命令 → 每 15s 心跳 → finally 放锁」
收在**一个存活的进程**里。已实测两个进程并发时第二个会等、锁可读出 `label`/`pid`/`心跳`。

## 已知限制（不是 issue 列表）

本仓库对外 issue 区当前 **0 个 open issue**（2026-12-05 记录），所以这一节不列 issue 链接，
改列「限制 → 证据路径 → 为什么还没修」。被公开的错误**不隐藏**，见 [NOTICE](../NOTICE.md)。

| 限制 | 证据路径 | 为什么还没修 |
|---|---|---|
| 没有任何一块板被真正制造过 | [NOTICE](../NOTICE.md) §一 | 需要真实打样 + 焊接 + 上电测量；离线仓库做不到 |
| `build` 仅 Windows，仅 EDA Pro 4.1.111 | [SUPPORT](SUPPORT.md) §五 | 驱动 `lceda-pro.exe --owner` 的 headless session；没有跨平台替代依赖 |
| 只支持嘉立创 EDA 一家 | [WHY](WHY.md)「我明确不如别人的地方」 | 换 EDA = 重做整条 API 逆向与调用序列 |
| 自动布线不够可靠，重试阶梯常让结果更差 | [FAILURES](FAILURES.md) 第 16 / 17 / 22 / 26 条 | 变体阶梯按作业自报 state 判去留；改按真实新增走线判定会烧满预算（第 17 条） |
| 同一设计多次运行结果不完全一致 | [NOTICE](../NOTICE.md) §三 | 工程 UUID 与布线引擎的非确定性；报一次结果必须同时报这件事 |
| `fabcheck` 不查电气间距 / 短路 / 连通性 | [README](../README.md) 已知限制第 7 条、[NOTICE](../NOTICE.md) §三 | 分工：电气归 EDA DRC 与 `scripts/verify-drc.js`，产物可制造性归 `fabcheck` |
| `review` 是静态规则评审，不是电气验证 | [REVIEW](../.agents/skills/pcb-auto/references/REVIEW.md)、[README](../README.md) 已知限制第 9 条 | 规则本体是上游 kicad-happy 的；本仓库不重写规则，也不把静态规则当电气结论 |
| `place-audit` 只有代理指标（中心距 / 交叉数 / 碰撞盒面积） | [PLACEMENT-PRINCIPLES](PLACEMENT-PRINCIPLES.md)、[README](../README.md) 已知限制第 9 条 | 输入里没有逐引脚坐标与布线成本模型；Method 原文自己也写着「Nothing on this page was measured on a bench」 |
| 布局器 `SIZES` 是碰撞盒而不是焊盘跨距 | [README](../README.md) 已知限制第 8 条 | 由闸门钉住不变量；改成跨距表要实测全部封装 |
| `charm` 的 EDA 灌板路线（`--push`）未验证 | [CHARM](../.agents/skills/pcb-auto/references/CHARM.md)、[板类声明](BOARD-MANIFEST.md) | 需要本机嘉立创 EDA 专业版 V4.1.70+ 且已打开工程 + PCB 文档；本仓库没有把 `--push` 当默认路径，也没有完成过一次完整灌板 |
| 文档里有 13 个已确认错误，公开未修 | [交付-README](../交付-README.md) 的已知限制 | 修生成器要重跑整套产物并重新验证；写清楚哪里不可靠比悄悄改一半安全 |

## 本页不证明什么

- **不是健康检查，也不是实时状态。** `verified` 只对表里写明的时刻与环境成立；换机器、换 EDA 版本要重测。
- **不是「能下单」的结论。** 能不能下单只认 `fabcheck` 退出码；且它只判产物可制造性。
- **不证明任何板被制造过或焊出来能用**，也不证明电气正确性；`review` 退 0 与 `place-audit` 的读数都不是电气验证。
- 本页的数字全部引用 [MEASUREMENTS](MEASUREMENTS.md)；不要在这里另存一份数值。
