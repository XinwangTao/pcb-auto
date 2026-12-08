# EDA 驱动入口 × `.pipeline.lock` 判定表

> 只读审计。产出仅本文件。**未运行** `run-all.ps1` / `build` / `build-board` / `verify-drc.js` / 任何 `lceda-pro invoke|open|session`；
> 未 `git add/commit`；未读当前 `.pipeline.lock` 内容、未枚举当前 EDA 进程（另有构建在跑，避免干扰）。
> 取证口径：源码逐文件读完再下结论；凡不是从代码直接读到的，标「**推断**」。行号对本次读到的磁盘版本有效。
> 本次跑过的命令都不驱动 EDA，见 §6。

> ⚠️ **审计期间仓库被并行改动**（文件 mtime 2026-12-07 22:18–22:20）：新增了 `core/eda-lock.mjs`（22:18 创建，含 heartbeat/接管）
> 与 `test/eda-lock.test.mjs`，并改了 `cli/pcb.mjs`（加 `eda-lock` 子命令）、`scripts/pipeline3.js`。
> 本表的判定针对**这些改动接入之前**的既有入口；已用 grep 确认 **13 个绕开入口没有一个 import `core/eda-lock.mjs`**，
> 所以 §1/§2 结论不变；但 §5 的 H2/H3 修复已有人在写，合并时请按该模块的最终形态复核（见 §5 末注）。

---

## 1. 一句话结论

**不能保证。** 现在的跨进程互斥是一把**opt-in（自愿加入）**的锁：只有 `run-all.ps1` 这一条路径会真正去抢 `.pipeline.lock`，
而仓库里**至少 13 个入口**能直接 `lceda-pro invoke` 或 `open/close session` 驱动 EDA。

> **进展（2026-12-07 夜，审计之后）**：已接锁 2 条 —— `scripts/run.ps1`（最危险那条）与
> `scripts/eda-parts.mjs`；公共件是 `scripts/eda-lock.ps1`（可重入，令牌 `PCB_AUTO_EDA_LOCK_TOKEN`）。
> **剩余 11 条仍是 opt-in**，见下表标「绕开」的行 —— 这份欠账没有被抹掉。
> 判据由 `test/eda-lock-gate.mjs` 的 ②b/②c 层钉住（含 PowerShell helper 的独立行为验证）。
更糟的是权威锁自己有两个缺陷：**持锁期间从不刷新 mtime**，所以 90 分钟陈旧阈值会在大构建跑到一半时把锁判死；
并且陈旧锁清理是「先判后删」的非原子操作。所以「两个会话不同时驱动 EDA」目前**依赖操作者自觉**，不依赖机制。

缺的三件事：
1. **覆盖**：锁是自愿的。`scripts/run.ps1`（通用 invoke 封装）、`scripts/verify-drc.js`、`scripts/eda-parts.mjs`、
   `scripts/audit-run.ps1`、`scripts/d7d8-*.ps1`、`scripts/record-*.ps1`、`out/film-eda/**` 下的脚本都能绕开它。
2. **存活语义**：锁文件只在创建时写一次（`run-all.ps1:300-305`），此后再无写入；陈旧判据却是「pid 不在 **或** mtime > 90 分钟」（`run-all.ps1:313-322`）。
   按代码路径上限算，一次 `run-all` 最坏可超过 90 分钟（见 §5 H2），此时第二个 `run-all` 会**删掉活锁并接管**。
3. **原子性**：少数入口（`record-film-eda.ps1`、`out/film-eda/zoom-*.ps1`）用「检查锁是否存在」代替「持有锁」，检查与真正 invoke 之间是开着的窗口（TOCTOU）。

---

## 2. 判定表

「会驱动 EDA」= 调用 `lceda-pro invoke`（跑函数体：建工程/放器件/布线/DRC/导出），或 `open`/`close`/`abort session`
（会起/杀 EDA 会话与服务端；`accept.ps1:237-240` 明确记过「第二个 `--owner` 就是打挂端点的故障」）。
「判定」三档：**安全** = 驱动 EDA 的那段在锁下（自己持锁，或经 `run-all.ps1` 间接持锁）；**绕开** = 直接驱动且不持锁、也无检查；
**TOCTOU** = 有检查但不原子/检查后不持锁。

| # | 入口 | 会驱动 EDA | 是否持 `.pipeline.lock` | 判定 | 证据（文件:行号 + 关键代码） |
|---|---|---|---|---|---|
| 1 | `run-all.ps1` | 是（invoke + 起会话） | **是**（`Acquire-Lock`，`finally` 释放） | **安全**（权威取锁者） | `run-all.ps1:300` `[IO.File]::Open($LockFile, CreateNew, Write, None)`；`:303-304` 写 `start=`/`design=`；`:430` `$locked = Acquire-Lock`；`:1804` `finally { Release-Lock }` |
| 2 | `core/ops.mjs` `build` | 是（间接） | **是**（间接：spawn 的是 run-all） | **安全** | `core/ops.mjs:512-514` `run(pwshBin(), [… '-File', join(root,'run-all.ps1'), …])`；全文无 `pipeline3` 直调 |
| 3 | `core/ops.mjs` `build-board` | 是（间接） | **是**（间接：build-board → run-all） | **安全** | `core/ops.mjs:693` `argv=[…'scripts/build-board.mjs'…]`；`:703-704` spawn node |
| 4 | `scripts/build-board.mjs` | 否（自己不 invoke；阶段 1 调 run-all） | 只在**等**锁，不持有 | **安全**（结论：不构成保护，但也不绕开） | `:41-51` `waitLock()` 只 `existsSync` + 睡 15s；`:122-125` 等不到 900s 退 2；`:138-139` `run(… 'run-all.ps1' …)`；阶段 2/3 是 `fabcheck.js`/`mounting-holes.mjs`/`enclosure.mjs`（`:206`、`:223`、`:243`） |
| 5 | `cli/pcb.mjs` | 否（薄壳） | 不涉及 | **安全** | `cli/pcb.mjs:30` 只 `import … from '../core/ops.mjs'`；全文 0 处 `spawn/invoke/lceda`（grep 实测） |
| 6 | `mcp/server.mjs` | 否（薄壳） | 不涉及 | **安全** | `mcp/server.mjs:19` import OPS；`:161` `dispatch(opName, …)`；无 `spawn/invoke` |
| 7 | `plugin/index.js` | 否（薄壳） | 不涉及 | **安全** | `plugin/index.js:113` 动态 `import(corePath)`；`:142` `dispatch(opName, …)`；无 `spawn/invoke` |
| 8 | `run-batch.ps1` | 是（间接） | **是**（间接，逐个调 run-all） | **安全** | `run-batch.ps1:17` `& pwsh -NoProfile -File run-all.ps1 -Design …`（循环内串行） |
| 9 | `scripts/regress-all.ps1` | 是（间接） | **是**（间接） | **安全** | `regress-all.ps1:25` `$raw = & pwsh … run-all.ps1 -Design $d` |
| 10 | `accept.ps1` | 默认间接；`-RecheckDrc` 时**直接** | 默认间接持有；`-RecheckDrc` 时**不持有** | **安全（默认）/ 绕开（`-RecheckDrc`）** | `:68` 调 run-all；`:244-253` `if ($RecheckDrc) { … & $NodeExe $vdp … }`；`:237-240` 自述「verify-drc.js … 自己拉起一个 lceda-pro 会话 … 正好复现把端点打挂的故障」 |
| 11 | `run-overnight.ps1` | 否（不 invoke；只杀进程 + 启 run-all） | **是**：2026-12-08 起点源 `scripts/eda-lock.ps1`，用非阻塞入口 `Try-EnterEdaLock` + `Exit-EdaLock`，自己那份实现已删除 | **安全**（口径漂移 H6 已消除） | `:88-93` `CreateNew` + 写 `pid/start/design=overnight-cleanup`；`:106-116` 抢到才清、`finally` 释放；`:198-204` `Start-Process pwsh … run-all.ps1` |
| 12 | `run-all.prev.ps1` / `run-overnight.prev.ps1` / `accept.prev.ps1`（根目录 3 个旧副本） | 是（同现版） | **是**（prev 版里同一套 Acquire-Lock） | **安全**（但与现版是两份实现） | `run-all.prev.ps1:182-222` 与现版同构；`:188` `CreateNew`；`:209` `> 90` 判陈旧；`:1146` `finally { Release-Lock }`；`:20` 硬编码本机 EDA 可执行文件绝对路径（**不在此复述具体路径**——`dev-path-scan` 会把它算成本机路径，正确做法是引述而不抄写） |
| 13 | `scripts/pipeline3.js`（及 `pipeline3-rec.js` / `pipeline3-rec-zoom.js` / `pipeline3.prev.js`） | 否（**不能直接启动**） | 不涉及 | **安全（不是入口，是载荷）** | `pipeline3.js:13` `const A = __CLI__.args`（变量只由 EDA 注入）；实测 `node scripts/pipeline3.js` → `SyntaxError: await is only valid in async functions…`（`:199`），**exit 1**；只能由某个调用方经 `--code-file` 送进 EDA |
| 14 | `scripts/run.ps1`（通用 invoke 封装） | **是**（任意 `-Script`） | **是**（`Enter-EdaLock`/`Exit-EdaLock`，可重入） | **安全**（2026-12-07 已接；仍然可送任意代码，但现在必须持锁） | `run.ps1:14` `& $cli invoke --session $sid --ext-uuid eda --code-file $Script …`；全文无 `.pipeline.lock` |
| 15 | `scripts/verify-drc.js` | **是**（不带 session 参数时 CLI 自开会话） | **否** | **绕开** | `:168-170` `args=['invoke','--ext-uuid','eda','--code-file',tmp,…]`，`if (session) args.push('--session',session)`；`:172` `spawnSync(CLI,args…)`；全文无锁 |
| 16 | `scripts/eda-parts.mjs` | **是**（`open` + `invoke`） | **否**（自己的会话文件 `out/_probe/.eda-session`） | **绕开** | `:99-122` `ensureSession()`：复用或 `open --headless true`，写 `SESSION_FILE`；`:125-132` `invoke`；`isMain` 分支现已整段包在 `acquire`/`release` 里（可重入） |
| 17 | `scripts/audit-run.ps1` | **是**（自建会话 + invoke） | **否**（自己的 `scripts/.audit-session`） | **绕开** | `:34` `& $CLI open --headless true`；`:37` 写 `.audit-session`；`:59` `& $CLI invoke … --code-file $CodeFile`；无锁 |
| 18 | `scripts/d7d8-run.ps1` | **是**（自建会话 + invoke pipeline3.js） | **否**（`scripts/.d7d8-session`） | **绕开** | `:49` `& $CLI open --headless true`；`:53` 写会话文件；`:73` `& $CLI invoke … --code-file …pipeline3.js…`；无锁 |
| 19 | `scripts/d7d8-verify.ps1` | **是**（每案例新建会话 + invoke） | **否** | **绕开** | `:91-92` `& $CLI open --headless true`；`:107` `& $CLI invoke … --code-file $Code …`；无锁 |
| 20 | `scripts/d7d8-repro-ghost.ps1` | **是**（自建会话 + 多次 invoke pipeline3.js） | **否** | **绕开** | `:31` `& $CLI open --headless true`；`:44` `& $CLI invoke … pipeline3.js …`（还要故意制造超时幽灵调用）；无锁 |
| 21 | `scripts/record-real.ps1` | **是**（**close 所有会话** + invoke pipeline3.js） | **否** | **绕开**（且会杀别人的会话） | `:57-58` `foreach (… '"sessionId":"([^"]+)"' …) { & $cli session close … }`；`:102` 预热 invoke；`:137` `& $cli invoke … pipeline3.js …`；无锁 |
| 22 | `scripts/record-full.ps1` | **是**（invoke pipeline3.js） | **否** | **绕开** | `:56` 预热 invoke；`:81` `& $cli invoke … scripts\pipeline3.js …`；无锁 |
| 23 | `scripts/record-final.ps1` | **是**（invoke pipeline3.js） | **否**（`$lockFile` 是 `out\.rec-board.json`，不是流水线锁） | **绕开** | `:87` `$lockFile='out\.rec-board.json'`；`:68` 预热 invoke；`:103` `& $cli invoke … scripts\pipeline3.js …`；无 `.pipeline.lock` |
| 24 | `scripts/record-gui.ps1` | **是**（invoke `_demo_view.js`） | **否** | **绕开** | `:80` `& $cli invoke --session $sid … --code-file scripts\_demo_view.js …` |
| 25 | `scripts/record-film-eda.ps1` | **是**（`open` 会话 + 预热 invoke + 正式 invoke） | **否**（只有「检查」，另持 `video/film-v2/.lock/desktop` 目录锁） | **TOCTOU 窗口（结论：会绕开 —— 检查 ≠ 持有）** | `:199-200` `if (Test-Path $plock) { … exit 3 }`；`:201-204` 查别的 `invoke` 进程；`:211` 建的是**目录锁** `New-Item -ItemType Directory $lockDir`；`:225` `& $cli open`；`:374`/`:457` `& $cli invoke … $Pipeline …`；`:331` `Start-Process pwsh -File $runScript`（子进程里再 invoke） |
| 26 | `scripts/diag-drc.js` / `diag-drc-deep.js` / `reheal.js` / `try-stitch.js` / `probe-padshapes.js`（5 个） | **是**（invoke；`--session` 可选，不给就用默认） | **否** | **绕开** | `diag-drc.js:100-103`；`diag-drc-deep.js:87-89`；`reheal.js:200-202`；`try-stitch.js:186-188`；`probe-padshapes.js:70-72`（均 `spawnSync(CLI, ['invoke', …])`，全文无锁） |
| 27 | `scripts/d7d8-make-patches.ps1` | 否 | 「有 `$LockFile`」是**假象** | **安全（不驱动 EDA）** | `:231-243` `$LockFile = Join-Path $Root '.pipeline.lock'` 出现在 `@'…'@` **补丁文本**里；实跑只做 `ReadAllText`/`node --check`/`git diff`（`:14-27,:215-225,:333-376`） |
| 28 | `scripts/preflight.mjs` | 否 | 否（只 warn） | **安全（只告警）** | `:220-224` `if (fs.existsSync(lock)) { warn('.pipeline.lock 存在（可能有人正在跑）…') }` |
| 29 | `verify-delivery.ps1` | 否（跑 fab-census/fabcheck，不碰 EDA） | 否（只读 `design=` 作 INFO） | **安全（只读）** | `:450-453` `if (Test-Path $lock) { … Where-Object { $_ -match 'design=' } }`；`:145` 跑的是 `fab-census.py` |
| 30 | `out/_probe/fab-census.py` | 否（跑 `fabcheck.js`） | 否（只读 `start=`） | **安全（只读）** | `:56` `LOCK=…'.pipeline.lock'`；`:59-79` `lock_start()` 只取 `start=`；`:52` `FAB=scripts/fabcheck.js` |
| 31 | `out/film-eda/**/run-*.ps1`（**12 个**，分母=`out/film-eda/**/run-*.ps1` 实测计数） | **是**（第 1 行就是硬编码 invoke） | **否** | **绕开** | 例 `out/film-eda/zoom1/run-zoom1.ps1:1` `$invokeLineText='& ''…lceda-pro.exe'' invoke --session … --code-file ''scripts\pipeline3-rec-zoom.js''…'`；`:16` `Invoke-Expression`；全文无锁 |
| 32 | `out/film-eda/zoom-*.ps1`（**7 个**，分母 = `out/film-eda/*.ps1` 里 `zoom-*` 族的实测计数） | 是（会话 close/open；其余经 25 号脚本间接 invoke） | 否（只「检查」；`orchestrator` 等锁消失也不等于持锁） | **TOCTOU（主）/ 绕开（4 个无自检或降级）** | 分三类：① `out/film-eda/zoom-launcher3.ps1` 的 L15、`out/film-eda/zoom-orchestrator2.ps1` 的 L14 检查后即交给下游 → TOCTOU；`out/film-eda/zoom-orchestrator.ps1` 的 L10-11 等锁 →`:13-14` `session close` **全部**会话 → 等锁与 close 之间仍是窗口；② `zoom-launcher4/5/6.ps1` **无任何锁检查**（grep 实测 0 命中）→ 绕开；③ `out/film-eda/zoom-launcher7.ps1` 的 L9 检查降级为 `WARN: … continue anyway` → 绕开。注：②③ 最终都交给 `record-film-eda.ps1`，后者 `:199-200` 还会挡一次，所以**实际窗口仍是 TOCTOU**（见 #25） |
| 33 | `scripts/dump-api.ps1` / `dump-api2.ps1` | 否（`lceda-pro doc api`，只导文档） | 否 | **安全（不建工程/不 invoke）** | `dump-api.ps1:9`/`:32` `& $cli doc api …`；`dump-api2.ps1:18`/`:67` 同（无 `invoke/open/session`） |
| 34 | `core/build-semaphore.mjs` | 否 | 否（**进程内**限流，不是跨进程互斥） | **安全（但别当锁用）** | `:2`「进程内并发闸门」；`:11-12`「在 spawn 之前就在本进程里排队」；`:16-18`「真正的瓶颈是 EDA session 只有一个」 |
| 35 | `scripts/{prep-record,focus-editor,position-editor,esc-watchdog,kill-popup}.ps1` | 否（只查进程/摆窗口/发键） | 否 | **安全（不驱动）** | `prep-record.ps1:56` `if ($edaProcs.Count -eq 0) { … "LCEDA not running" }`（只探测） |

**计数（分母 = 上表 35 行）**：会驱动 EDA 的 **22 行**（#1-3、#8-10、#12、#14-26、#31、#32）。
其中：**安全 6 行**（#1-3 各自或其间接路径、#8、#9、#12）+ #10（默认安全，仅 `-RecheckDrc` 绕开）；
**绕开 13 行**（#14-24、#26、#31）+ #10 的 `-RecheckDrc` 分支 + #32 的 v7 变体；**TOCTOU 2 行**（#25、#32 多数变体）。6+1+13+2 = 22。
按**文件**计：绕开侧 **13 个入口 / 28 个文件** = 11 个单文件入口（`run.ps1`、`verify-drc.js`、`eda-parts.mjs`、`audit-run.ps1`、`d7d8-run.ps1`、`d7d8-verify.ps1`、`d7d8-repro-ghost.ps1`、`record-real.ps1`、`record-full.ps1`、`record-final.ps1`、`record-gui.ps1`）+ 5 个诊断 JS + 12 个 `run-*.ps1`。

---

## 3. 锁格式契约（改格式 = 一次性打断下面 11 处消费方）

文件位置：**仓库根** `.pipeline.lock`。路径拼接点在本审计基线时有 **11 处**（`run-all.ps1:104`、`run-all.prev.ps1:28`、
`run-overnight.ps1:26`、`run-overnight.prev.ps1:26`、`core/ops.mjs:285`、`out/_probe/fab-census.py:56`、`verify-delivery.ps1:450`、
`test/runall-exitcode-gate.mjs:73`、`scripts/build-board.mjs:42`、`scripts/preflight.mjs:220`、`scripts/record-film-eda.ps1:199`），
审计期间并行新增 `core/eda-lock.mjs:45 "export const LOCK_NAME"`（第 12 处）—— 文件名/位置一改，这些要一起改。
格式：**多行 `key=value` 纯文本**，`run-all` 系写者只写 3 行：`pid=`、`start=`（ISO-8601，`Get-Date -Format o` 带 7 位小数）、`design=`。
写者共 **3 处**（同一套 3 行格式）：`run-all.ps1:302-304`、`run-overnight.ps1:90-92`（清理期）、`run-all.prev.ps1:188-190`（旧副本）；
审计期间新增的 `core/eda-lock.mjs` 会**追加** `heartbeat=`/`label=`/`host=`/`cmd=`/`expect_min=`/`took_over_from=`（只增不改既有键）。
**`run-all` 持锁期间没有任何「刷新」写入** —— 这一点是下文 H2 的根。

> **已修（审计之后）**：`run-all.ps1` 现在抢到锁就起心跳 job，每 60s 同时刷新
> `heartbeat=` 字段与文件 mtime；判陈旧前会看到这份活动证据。
> 改这段代码前先读 `AGENTS.md` 的「四条硬规则」，并跑 `node test/eda-lock-gate.mjs`。

| 消费方 | 读哪些字段 | 读法 | 用途 | 改格式的后果 |
|---|---|---|---|---|
| `run-all.ps1:313-322` | 首行 `pid=` + 文件 mtime | `-replace 'pid='` → `[int]`；`(Get-Date)-(Get-Item).LastWriteTime` | 互斥 + 陈旧判定 | 抢锁彻底失效或永远判陈旧 |
| `run-all.prev.ps1:204-213` | 同上 | 同上（逐字同构） | 同一功能（旧副本） | 同上 |
| `run-overnight.ps1:63-72` | 首行 `pid=` | `-replace 'pid='` → `[int]` → `Get-Process -Id` | 决定是否清理 lceda 进程 | 清理逻辑会误杀/漏清 |
| `core/ops.mjs:284-298` | 全量 `k=v`，取 `pid`/`design`/`start` | 每行 `indexOf('=')`；`start` 用 `Date.parse` → `/1000` | `build()` 返回 `lockSeen`（仅信息） | `lockSeen` 变 `?`（不致命） |
| `out/_probe/fab-census.py:59-79` | `start=` | `startswith('start=')` + `datetime.fromisoformat().timestamp()` | **在飞目录护栏**（写盘晚于锁 start 的目录算在飞） | 护栏失效 ⇒ 在飞目录被算成已沉淀，统计虚高 |
| `verify-delivery.ps1:450-453` | `design=` | `Get-Content` 后过滤 `design=` | INFO 输出 | 只少一行信息 |
| `test/runall-exitcode-gate.mjs:72-90` | 首行 `pid=`（正则 `pid=(\d+)`）+ mtime | `process.kill(pid,0)` 判活 + `mins<=90` | 活锁时退 2（防「没量成」被记成失败） | 闸门在构建期误红 |
| `scripts/build-board.mjs:41-51` | 只看**存在性** | `existsSync` | 预等（不保护） | 陈旧锁会白等 900s 后退出 2 |
| `scripts/record-film-eda.ps1:199-200` | 只看存在性（全文仅为报错信息） | `Test-Path` | 挡录制 | 陈旧锁会永久挡住录制（保守） |
| `scripts/preflight.mjs:220-224` | 全文（脱敏成一行） | `readFileSync` + `replace(/\s+/g,' ')` | warn | 只影响提示文本 |
| `core/eda-lock.mjs:79-111`（**审计期间新增，WIP**） | 全量 `k=v`，取 `pid/start/design/label/host/cmd/heartbeat/expect_min/took_over_from` | 每行 `indexOf('=')`；`start`/`heartbeat` 用 `Date.parse` | Node 侧唯一实现 + `cli pcb.mjs eda-lock` 观察面；判活/判卡死/接管 | 该模块承诺「只加键、不改既有键」；改格式会同时打断它 |

**兼容性硬约束（改格式前必须同时改上面 11 处 + 3 个写者）**：
- `start=` 必须同时能被 Node `Date.parse` 与 Python `datetime.fromisoformat` 解析。实测本机 Python 3.11.7 能解析 `Get-Date -Format o` 的 7 位小数（`2026-12-07T22:17:23.1234567+08:00` → `1796653043.123456`），
  所以**当前**格式是能工作的；改成 epoch 整数或带换行的多行值会打断 `fab-census.py` 与本表第 4 个消费方。
- 首行必须仍是 `pid=`（4 处按「第一行」读：`run-all.ps1`、`run-all.prev.ps1`、`run-overnight.ps1`、`test/runall-exitcode-gate.mjs`；前两个用 `Get-Content -TotalCount 1`）；把 `pid=` 挪到第 2 行会让 `run-all`/`run-overnight` 的陈旧判定直接抛异常（catch 分支当陈旧处理）。
- `design=` 是唯一带业务语义的字段（`ops.mjs`/`verify-delivery.ps1` 读），不要挪作他用。

---

## 4. 重复实现清单（同一套逻辑写了几份，口径是否一致）

| 逻辑 | 实现位置 | 与权威口径（`run-all.ps1`）是否一致 |
|---|---|---|
| 原子取锁（`CreateNew` + 写 3 行） | `run-all.ps1:294-311`；`run-all.prev.ps1:182-200`；`run-overnight.ps1:85-103` | **取锁手法一致**（都是 `[IO.File]::Open(...,CreateNew,...,None)`）。差异：overnight 只重试 **3 次且不 sleep**，且等不到就放弃（不排队）；run-all 每 10s 重试、最长 90 分钟 |
| 判陈旧 | `run-all.ps1:313-322`（pid 不在 **或** mtime>90min）；`run-overnight.ps1:63-72`（**只判 pid**）；`test/runall-exitcode-gate.mjs:81-89`（pid 活 **且** ≤90min 才算活锁） | **不一致**：overnight 缺 90 分钟判据 ⇒ 同一个「活 pid 但已挂死 >90min」的锁，run-all 判死要删、overnight 判活要跳过清理。闸门与 run-all 等价（互为镜像） |
| 等锁 | `run-all.ps1:296-329`（10s × ≤90min）；`build-board.mjs:41-51`（15s × ≤900s，只看存在性）；`run-overnight.ps1:86`（3 次即刻） | **不一致**：后两者都没有「陈旧」概念，死锁会被当活锁（保守，但会把 900s/整轮循环耗光） |
| 读锁 | `core/ops.mjs:284-298`（全量 k=v）；`fab-census.py:59-79`（只 start）；`verify-delivery.ps1:452`（只 design）；`record-film-eda.ps1:200`（全文） | **字段口径一致**（都按 `k=v` 行读）；差别只是取哪些键 |
| 会话自愈/重建 | `run-all.ps1:814-821` `Reset-Session`（`session abort` + 重建）；`d7d8-run.ps1:36-55` 自建会话；`d7d8-verify.ps1:90-95` 每案例新开；`audit-run.ps1:25-39` 独立 `.audit-session`；`eda-parts.mjs:99-122` 独立 `.eda-session` | **设计上有意分家**（各自 session），但**都不参与全局锁** —— 这正是「第二个 --owner」风险的来源（`accept.ps1:237-240` 的注释自己写过） |
| 误以为是第二实现（实际不是） | `scripts/d7d8-make-patches.ps1:231-243` 的 `$LockFile = Join-Path $Root '.pipeline.lock'` | 处在 `@'…'@` here-string 里，是**要生成的补丁文本**，本脚本实跑从不取锁。审计时容易误判成「第二把锁」——建议在该行旁加一句「这是补丁文本，不是本脚本的锁」 |
| 判活/判卡死/接管（Node 侧） | `core/eda-lock.mjs:182-256` `assess()` | 三档判据：① `process.kill(pid,0)` 抛 ESRCH ⇒ 陈旧（`:193`）；② 有 `heartbeat` 字段时（`:197`）「15 分钟无心跳」算卡死（`:218`），**但 mtime 新鲜则仍判活的**（`:224`，纵深防御 —— 见下）；③ 无 `heartbeat`（`run-all` 写的锁）时退回 mtime 90 分钟（`:234`-`:246`）；④ 缺 `pid=` 的坏锁终判陈旧（`:253`）。<br>**「mtime 新鲜仍判活」是踩过事故后加的**：`run-all.ps1` 的心跳 job 第一版只 touch mtime、不重写 `heartbeat=` 字段，本模块看着停在创建那一刻的旧字段说卡死，而进程其实活着 ⇒ 被判陈旧并接管 ⇒ 两个进程同时驱动 EDA。现在两条活动证据取「任一新鲜即活着」，因为误判「活着」的代价（多等一会儿）远小于误判「卡死」。<br>**H2 已闭合**：`run-all.ps1` 现在同时写字段与 mtime，且这两个分支由 `test/eda-lock-format-gate.mjs` 逐条钉住 |

---

## 5. 必须修的洞（按严重度排序；只写建议，未改代码）

### H1（高）13 个入口可直接驱动 EDA 而完全不参与锁
- **洞**：上表 #14-24、#26、#31 这些入口在 `run-all` 正在跑时照样 `invoke`/`open`。轻则同板两个布线器写铜、DRC 互相污染，重则第二个 `--owner` 打挂端点（`accept.ps1:237-240` 记过同类故障）。
- **触发**：任何会话手工执行 `node scripts/verify-drc.js <projectUuid>`、`pwsh scripts/run.ps1 -Script scripts\pipeline3.js -Json <args>`、`pwsh scripts/record-real.ps1`，或双击 `out/film-eda/**/run-*.ps1`。
- **最小修法建议**：把这套逻辑收成一个可复用入口（例如 `scripts/eda-lock.ps1` 暴露 `Enter-EdaLock`/`Exit-EdaLock`，或直接点源 `run-all.ps1` 的 `Acquire-Lock` 函数体），
  在这 13 个入口的**整段 invoke 期间**持有 `.pipeline.lock`、`finally` 释放；`scripts/run.ps1` 与 `verify-drc.js` 优先级最高（前者可送任意代码，后者是 `accept.ps1 -RecheckDrc` 的依赖）。

### H2（高）锁无心跳 + 90 分钟陈旧阈值 ⇒ 长构建会被第二个 run-all 抢走（**推断**，按代码算术）
- **洞**：锁只在创建时写一次；`LastWriteTime` 永不刷新；陈旧判据含 `>90 分钟`（`run-all.ps1:320-322`）。一次 `run-all` 的最坏时长按代码路径算：
  4 档 `healPlans`（`run-all.ps1:1005-1042 "$healPlans = @("`）× 每档最多 3 次 invoke（首跑 `:1027`、重建后 `:1044`、会话失效后 `:1057`）× 单次 590s（`$InvokeTimeoutMs` 默认值，`run-all.ps1:22`；减去预算余量见 `:113`）= **≈118 分钟 > 90 分钟**；
  另有紧凑板框重跑（`:1426`）与离线闸门时间未计入。期间第二个 `run-all` 会判「陈旧」→ `Remove-Item`（`:325`）→ `CreateNew` 抢到 → 两条流水线同时驱动 EDA。
- **触发**：任一设计走满 4 档且多次重建会话（重试作为失败路径存在，不是理论分支）。
- **最小修法建议**：持锁期间起心跳刷新 mtime（每 60s `(Get-Item $LockFile).LastWriteTime = Get-Date`，或写独立 `heartbeat=` 字段）；
  陈旧阈值改为「pid 不在 **且** 心跳超时」，阈值取得比单次最长构建更长（或用 `boot=`+进程启动时间校验 PID 复用，见 H6）。

### H3（中高）陈旧锁清理是 check-then-delete，可互相删掉对方刚建的锁（**推断**，代码竞态）
- **洞**：`run-all.ps1:313-326` 先判 `$stale`，再 `Remove-Item`。两个等待者在同一窗口都判陈旧：A 删、B 删并 `CreateNew`，随后 A 的 `Remove-Item` 落在 B 新建的文件上 → A 再 `CreateNew` → **两个持有者**。
- **触发**：两条 run-all 同时等一把死锁（例如崩溃后残留），窗口是毫秒级但真实。
- **最小修法建议**：删除前先原子改名抢占（`Move-Item $LockFile "$LockFile.stale.$PID"`，谁 rename 成功谁负责删），或 `[IO.File]::Open($LockFile, Open, ReadWrite, None)` 拿到独占句柄后再判内容并 `SetLength(0)` 复用同一 inode（避免「删-建」两步）。

> **并行进展（合并时必看）**：审计期间另一切片新增的 `core/eda-lock.mjs` 已经实现了 H2/H3 的修法形态 ——
> `heartbeat` 字段 + 「15 分钟无心跳判卡死」（`:154-162`）+ 陈旧锁先 `renameSync` 到 `.stale.<pid>` 再接管（`:276-288`）。
> 但它**只服务 Node 侧新调用方**：`run-all.ps1` 仍是旧的「一次性写 + mtime 90 分钟 + 先判后删」，且 13 个绕开入口一个都没接入。
> 所以 H2/H3 对**权威路径**仍然成立；做完时请让 `run-all.ps1` 也写 `heartbeat=`，否则同一个问题会有两个答案。

### H4（中高）`record-film-eda.ps1` 检查与 invoke 之间的 TOCTOU，且全程不持锁
- **洞**：`record-film-eda.ps1:199-204` 检查通过后，还要 `session list`/`open`（`:220-232`）、快照/摆窗（`:236-276`）、写 args（`:278-290`）、6s 采集探针、预热 invoke（`:374`）…… 才到正式 invoke（`:457`）。
  这几十秒里任何 run-all 都能取走 `.pipeline.lock`；而且它**自己从不建** `.pipeline.lock`，所以 run-all 也永远不会被它挡住。
- **触发**：录制启动与另一会话 `build` 同时发生（本仓库夜间循环每 3-10 分钟起一个设计，窗口很容易命中）。
- **最小修法建议**：把 `Test-Path $plock` 换成「检查 + **立刻原子 CreateNew 同一把 `.pipeline.lock`**，`try/finally` 释放」；目录锁 `video/film-v2/.lock/desktop` 解决的是桌面采集互斥，不能替代 EDA 锁。
  若担心 90 分钟阈值，录制超时（`$PipelineTimeoutSec` 默认 1100s）远小于阈值，风险低。

### H5（中）会话级操作完全不受锁约束，且存在「关掉别人会话」的实现
- **洞**：`record-real.ps1:57-58` 与 `out/film-eda/zoom-orchestrator.ps1:13-14` 会遍历 `session list` 并 `session close` **所有**会话。
  即使它们不 invoke，也能把另一条流水线在飞的 invoke 打断（render 里的代码仍在跑，返回非 JSON → 该轮作废）。
- **触发**：先 `session list` 再 close 的窗口里，另一会话刚 `open` 了一个会话。
- **最小修法建议**：只关自己创建的 session（把 pid→sid 记进会话文件，close 前比对）；或 `session close` 前必须持 `.pipeline.lock`。

### H6（中）两处判陈旧口径漂移（僵尸清理被跳过）
- **洞（已修，2026-12-08）**：`run-overnight.ps1` 原来只判 `pid` 存活、不判 90 分钟，与 `run-all.ps1` 对同一个锁给出相反结论。现在它**不再有自己的实现** —— 点源 `scripts/eda-lock.ps1`（判据单一实现），并由 `test/eda-lock-gate.mjs` 的 ②d 断言钉住「本地取锁函数不许回来 / 必须点源 / 必须用非阻塞入口 / 放锁必须走 Exit-EdaLock」，反向证明 R6/R7/R8 三条退化都会让它变红（共 9/9）。
  后果：一个「pid 活着但已挂死 >90min」的锁，run-all 会删掉并接管（H2 的触发面），overnight 却认为有人在跑而**跳过** lceda 进程清理 ⇒ 进程越攒越多（`run-overnight.ps1:43-59` 记录的实测退化：干净 151s/DRC 0 → 6 进程 742s/52 违规）。
- **最小修法建议**：把「是否陈旧」抽成一个函数（同一份判据），或让 overnight 直接调用与 run-all 相同的 `Test-LockStale`。
  同一修法顺带解决 H2 的第二半：判陈旧时校验「pid 的进程启动时间晚于锁的 `start=`」（Windows 可用 `Get-Process -Id … .StartTime`），防 PID 复用误判。

### H7（低）`zoom-launcher7.ps1` 把锁检查写成 WARN 后继续
- **洞**：`out/film-eda/zoom-launcher7.ps1:9` `if (Test-Path '.pipeline.lock') { L 'WARN: … continue anyway (Lead cleared it)' }` —— 检查存在但不阻断。
- **说明（重要）**：它随后启动的 `record-film-eda.ps1` 在 `:199-200` 仍会因锁存在而 `exit 3`，所以这一行**目前不构成实际绕过**；但它是「把检查降级成日志」的先例，且 `out/` 会被清理策略滚动，**推断**未来变体可能删掉下游检查。
- **最小修法建议**：`out/film-eda/` 下生成物不必进版本控制；若保留，把 WARN 改成 `exit 4`，与 `out/film-eda/zoom-launcher3.ps1` 的 L15 对齐。

---

## 6. 本次取证的可复算命令（都不驱动 EDA）

| 命令 | 结果 | 用途 |
|---|---|---|
| `node scripts/pipeline3.js`（在 `pcb-auto/`） | `SyntaxError: await is only valid in async functions…`（`pipeline3.js:199`），**exit 1** | 证明 `pipeline3.js` **不能**直接启动，只能当 `--code-file` 载荷 |
| `pwsh -File <临时脚本>`：`try { exit 7 } finally { 写文件 }` | 子进程 `CHILD_EXIT=7`，`finally` 文件存在（`finally-ran`） | 证明「try 内 exit 仍执行 finally」；由此**推断** `run-all.ps1:245`（函数内 `exit 2`）也会走到 `:1803 finally { Release-Lock }`，**不构成锁泄漏**（函数调用栈形态未单独实测） |
| `python -c "datetime.fromisoformat('2026-12-07T22:17:23.1234567+08:00')"` | Python **3.11.7** → `1796653043.123456` | 证明 `start=` 的 7 位小数格式对 `fab-census.py` 可解析（§3 兼容性结论的事实基础） |
| `(Get-ChildItem out/film-eda -Recurse -Filter 'run-*.ps1').Count` / `(Get-ChildItem out/film-eda -Filter 'zoom-*.ps1').Count` | `12` / `7` | §2 行 #31/#32 的分母 |

**没做/不能核**（诚实边界）：
- 没有测「两个 run-all 真的并发」这一现象（会驱动 EDA，明令禁止）。H2/H3 是**按代码路径与竞态时序的推断**，不是实测。
- 没有核 `pipeline3-rec.js` / `pipeline3-rec-zoom.js` 与 `pipeline3.js` 的行为差异（与锁无关）。
- 没有统计历史上「多尝试目录」里有多少次真的超过 90 分钟（那要读 `out/**/_log.json` 的 ms 总和；本审计只做锁，未展开）。
- `run-all.ps1:245` 的 `exit 2` 只在**函数被 try 包住**时才安全；本次实测覆盖「try 内 exit」这一形态，未覆盖「函数内 exit 再跨函数栈」的形态。
- 审计期间新增的 `core/eda-lock.mjs` / `test/eda-lock.test.mjs` **不是我写的**，也未运行它们的测试；本表只按源码确认「13 个绕开入口未接入它」（grep `eda-lock` 只命中该模块自身）。
- `scripts/pipeline3.js` 在审计期间被并行修改（`git status` 显示 `M`）；本审计只在 §2 #13 用它证明「函数体不能直接启动」，未评价其改动。
