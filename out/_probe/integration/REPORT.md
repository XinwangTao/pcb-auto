# 集成与红项收敛 · 证据（pcb-auto v1.4.0 本轮）

- 执行者：pcb-integrate（Lead 派出的集成/红项收敛 worker）
- as-of：2026-12-09T15:56+08:00（Asia/Shanghai）
- 全程**离线**：没有启动 EDA、没有跑 `run-all.ps1`、没有一次真实构建。
- 本文件里每个数字都能被下面列出的命令复算；复算命令写在每节里。

---

## 1. 本轮的 6 个新测试：单条读数 + 在全量闸门里的条目名

「单条」= 在最终工作树上**单独跑一次**（spawnSync 计时），原始读数在
`out/_probe/integration/timing.json`。「全量里」= 同一棵树跑 `node scripts/run-gates.mjs` 时那一条的耗时，
两者不同是正常的（全量有并发负载）。

| # | 测试 | 单条退出码 | 单条耗时 | 全量里耗时 | 全量闸门里的条目 |
|---|---|---|---|---|---|
| 1 | `test/board-class-gate.mjs` | 0（83 条断言全过） | 4.02 s | 10.8 s | `test/board-class-gate.mjs`（第 35 条） |
| 2 | `test/monotonic-ladder-gate.mjs` | 0 | 7.03 s（`--selftest` 7.45 s） | 13.7 s | `test/monotonic-ladder-gate.mjs`（第 42 条） |
| 3 | `test/monotonic-ladder-wire-gate.mjs` | 0（24 条断言全过） | 1.40 s | 1.8 s | `test/monotonic-ladder-wire-gate.mjs`（第 43 条） |
| 4 | `test/determinism-probe.mjs` | **主入口 1**（读数；`--selftest` 0，35/35） | 0.41 s（`--selftest` 0.10 s） | 0.1 s | `test/determinism-probe.mjs --selftest`（第 102 条） |
| 5 | `test/judgment-recall.mjs` | **主入口 1**（结论；`--selftest` 0） | 49.77 s（另一次 62.02 s）／`--selftest` 0.34 s | 0.3 s | `test/judgment-recall.mjs --selftest`（第 103 条） |
| 6 | `test/cost-tier.mjs` | 0 | 2.87 s | 2.5 s | `test/cost-tier.mjs --no-write`（第 104 条） |

**「主入口 1」为什么不算红项**：这三条是**量具/探针**，它们的 1 是「读数」而不是「回归」。

- `determinism-probe` 主入口：受控配对里不变键一致率 78.22% ⇒ 把「同一设计同代码两次运行
  不完全一致」这句文档措辞量成了数字（受控配对 82 / 全配对 3445 = 2.38%）。
- `judgment-recall` 主入口：假阴性率超过记录在案的基线阈值 ⇒ 判定层扔掉了一些今天其实能下单的产物。
- 把主入口挂进全量闸门会让套件**长期红着**（本仓库自己的规矩：长期红着的闸门只会教人忽略它），
  所以注册 `--selftest`（钉住判据代码本身），主入口留作手工读数。**没有**把条目从清单里删掉 ——
  条目名 / 命令 / 耗时都写在这里，可复算。

注册位置按 Lead 的分组要求：`board-class-gate` 在 fabcheck 组（`test/fabcheck-selftest.mjs` 之后）；
`monotonic-ladder-*` 在 `runall-*` 组旁；`determinism-probe` / `judgment-recall` / `cost-tier`
单独成「量具与探针」组，组标题写明「它们不判定好坏，只把『未知/退化/成本』变成带分母的读数」。
每条新条目上方都写了「为什么它必须被执行」（删掉它会失去什么保证）。

### 全量闸门总数

**104 条 = 旧 98 + 新 6。**

复算：`node scripts\run-gates.mjs --list` → 末行 `共 104 条`；新条目在第 35 / 42 / 43 / 102 / 103 / 104 条。

---

## 2. 全量闸门一次跑完（`node scripts/run-gates.mjs`）

- 退出码：**1**
- 通过 **98 / 跑了 104 / 清单 104**
- 环境问题 **1 条**：`test/smoke.mjs`（ENV，见 §3）
- 失败 **5 条**：`test/doc-refs.mjs`、`test/numbers-consistency-adversarial.mjs`、
  `test/fabcheck-matrix.mjs`、`test/gates-degrade-safely.mjs`、`test/blocked-artifact-staleness.mjs`
- 输入被中途改写（ENV*）：0；超时/信号：0
- 耗时：**721.0 s**（12 分 01 秒）
- 新注册的 6 条在全量里全部 PASS。

复算：`node scripts\run-gates.mjs *> out\_probe\integration\_run-gates-full.log ; $LASTEXITCODE`，
原始日志 `out/_probe/integration/_run-gates-full.log`。

---

## 3. 红项归因表（5 条 FAIL + 1 条 ENV）

先说明口径：Lead 交办时点名的「两个红项」是 **A（numbers-consistency）** 与 **B（fabcheck-matrix）**。
全量跑完多出 3 条红 + 1 条 ENV，逐条归因如下 —— 其中 **2 条是本轮引入的连带**、
**1 条是级联**、**1 条是存量活语料**、**1 条是环境**。没有一条是本片「新写功能」引入的。

| # | 红项 | 症状 | 归因 | 依据（可复算） | 处置 |
|---|---|---|---|---|---|
| A | `test/numbers-consistency.mjs` | `artifacts[A1]` 的 sha256_12 与现算不符（现算 d872461238a4，索引写 FA5D001397BD） | **本轮引入**：本轮 `scripts/fabcheck.js` 加了板类声明（+372 行），文件内容变了。A1 的语义是「**现算核对**这个产物文件」（契约 7b），不是冻结的历史值 | `git show HEAD:scripts/fabcheck.js` 存到临时文件后算 sha256_12 = **FA5D001397BD**（正是索引旧值）；工作树现算 = **D872461238A4** ⇒ 旧值 = HEAD 版本，索引过期 | 把 A1 的 `sha256_12` 改成现算值 D872461238A4，`note` 追加「本轮 fabcheck 加板类声明后重算」。**没有**改 `numbers-consistency.mjs` 的规则。结果：**PASS / 16 个入口，退出 0** |
| B1 | `test/fabcheck-matrix.mjs` | `⚠ 基线里有 1 条已经不再失败…esp32-usbc` | **存量活语料**（不是本轮引入）：该设计最新产物已重建并修好，基线条目过期 | 最新产物 `out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126`：fabcheck exit 0、leaf=0、NPTH=3/3，且有 `_mounting-holes.json` + `enclosure/`（= build-board 链产物）。基线 `asOf=2026-12-07T21:24+08` 早于该产物 `generatedAt`（UTC 2026-12-07T17:14:35Z = +08 2026-12-08 01:14） | 按闸门自己的提示从 `docs/FABCHECK-MATRIX-BASELINE.json` **删除这一条**（缩小基线，不是掩盖）；删除后该 ⚠ 消失 |
| B2 | `test/fabcheck-matrix.mjs` | `✗ esp32-usbc-esd … NPTH=0/3`（判据 = 规划孔数 === 钻孔文件孔数） | **存量活语料 / 被测产物的生产方式**：该设计最新产物是 **`run-all.ps1` 直出的**，而安装孔注入是 `build-board.mjs` 的第 2 阶段；`run-all.ps1` 里**没有任何**注入安装孔的代码。不是本轮引入，也不是规划器缺陷 | ① `out/AI_ESP32_C3_最小系统_15pl29e-20261208-030155` 既无 `_mounting-holes.json` 也无 `enclosure/`（对照 13pc12u 两者都有）；② `_gates.independent.json` 的 `writer` 是 `run-all.ps1`；③ `Select-String -Path run-all.ps1 -Pattern '安装孔\|mounting\|NPTH'` → **0 处**；④ 该产物 `Drill_NPTH_Through.DRL` 里 Ø3.2 孔 = **0 个**，当前 `planWithKeepout` 规划 = **3 个**；⑤ 同一产物 fabcheck exit 0（安装孔不参与 fabcheck） | **如实报红**：不伪造钻孔、不改判据、**没有**塞进基线当免罪符。正确处置是**用 `scripts/build-board.mjs` 重建该设计**（需 EDA，本片禁止）。最小复现见 §3.2 |
| C | `test/doc-refs.mjs` | `✗ docs/FAILURES.md → scripts/fabcheck.js:415 端点那一行是空的`（2 处） | **本轮引入（fabcheck.js 那个 slice，不是本片）**：fabcheck.js 前面插了 +372 行，`docs/FAILURES.md` 里指向 `scripts/fabcheck.js:415` 的行号锚点漂了；现在第 415 行是空行 | 当前 `scripts/fabcheck.js:415` 是空行；`function check(dir, opts)` 从 HEAD 的 417 行移到 **731 行**，`/* 检查主体 */` 段头从 415 移到 **729**。文档引用的是「检查主体」段的位置 | **不在本片写域**（`docs/FAILURES.md` 不属允许写的 4 个目标）。建议把两处 `scripts/fabcheck.js:415` 改为 `:729`（段头）或直接改指 `:731`（`function check`），并顺手核对该文件其它 `fabcheck.js:<行号>` 引用 |
| D | `test/numbers-consistency-adversarial.mjs` | `L2 ANCHOR-MISS docs/releases/evidence/v1.4.0/test-report.md ← 锚点是 ""sha256_12": "FA5D001397BD"…"` ⇒ `洞 = 1`，退出 1 | **本片修复 A1 的必然连带**：L2 的注入锚点是从**普查快照**的 `fabcheck_sha256_12`（FA5D001397BD）派生的（`test/numbers-consistency-adversarial.mjs:89,457-458`），它假定「证据索引 A1 == 快照里那次 fabcheck 的 sha」。而契约 7b 要求 A1 == **当前工作树文件的现算 sha**。本轮 fabcheck 改了、census 没重跑（离线）⇒ 两个 sha 必然分叉 ⇒ A1 一改，L2 锚点就必然找不到。**这不是「洞被漏过」，是「用例没测到任何东西」（ANCHOR-MISS 计为失败，见该文件 625-629 行）** | 修 A1 前 `L2` 能命中（锚点就是旧值），修完必 miss。**不在本片写域**（`test/` 本体不许改）。建议把 L2 的 `from` 改成**现算当前文件**的 sha（`sha256(readFileSync('scripts/fabcheck.js')).slice(0,12)`），而不是从快照派生 |
| E | `test/gates-degrade-safely.mjs` | `FAIL fabcheck-matrix 正常态 exit=0 且输出 PASS — exit=1` ⇒ `✗ 1 条对照判据不过` | **级联**：这条闸门的对照判据要求「fabcheck-matrix 在正常输入下必须 PASS」，而 B2 让它 exit=1。它报的「闸门本身坏了或被测语料回归了」正是 B2 | 该闸门自己的输出就写着「先看该闸门自己的输出，不要来改本文件的保护判据」；B2 的归因见上 | **不单独处置**：B2 被正确处理（重建产物）后自动转绿。不要为了让这条绿去改它的对照判据 |
| F | `test/blocked-artifact-staleness.mjs` | `FAIL ② 最新的阻断产物早于最新的可下单产物（无近期回归）— 最新阻断 2026-12-08T03:09:27 < 最新可下单 2026-12-08T01:22:59` | **存量活语料**：语料里最新的产物（03:09）是**阻断**的，且晚于最新的可下单产物（01:22）⇒ 这台机器上确实存在「比最近一次可下单更晚的失败构建」。两个时刻都在 **2026-12-08**，早于本会话（2026-12-09 15:20 起），本片没有跑过任何构建 | 该闸门自己的读数；`determinism-probe` 同时读到 `out/` 顶层 348 个目录 / 302 个运行目录 ⇒ 语料是并行会话的过夜构建在长 | **不在本片能修的范围**：要么有一次干净构建把它推过去，要么等并行会话的语料停稳。本片不删语料、不改判据（删产物会让「通过率」分母失真） |
| G | `test/smoke.mjs`（**ENV，不是 FAIL**） | `SMOKE=ENVSKIP 95 过 / 1 跳过`；跳过原因 `量具没有「模块级用了却从未导入」的名字 — 没有可用的 Python（python3: ENAMETOOLONG）` | **环境**：这台机器的 `python3` 不可用（PATH 解析成超长路径）。run-gates 把它记成 ENV（2），语义正确：不是代码坏了 | 输出原文 `没有可用的 Python（python3: ENAMETOOLONG）`；同一台机器上 `fabcheck-matrix` 的 python 调用是走 `python`（可用），所以这是 `python3` 这个**别名**不可用 | 备环境：修 `python3` 的 PATH 别名；不属于本片 |

### 3.1 归因是怎么做出来的（不假设）

**先确认本轮 `fabcheck.js` 改动有没有参与 B1/B2。** 没有动工作区文件、没有 stash：

```
cmd /c "git show HEAD:scripts/fabcheck.js > %TEMP%\fabcheck-head.js"
node %TEMP%\fabcheck-head.js out\AI_ESP32_C3_最小系统_13pc12u-20261208-011126 --quiet   → exit 0
node %TEMP%\fabcheck-head.js out\AI_ESP32_C3_最小系统_15pl29e-20261208-030155 --quiet   → exit 0
node scripts\fabcheck.js     out\AI_ESP32_C3_最小系统_13pc12u-20261208-011126 --quiet   → exit 0
node scripts\fabcheck.js     out\AI_ESP32_C3_最小系统_15pl29e-20261208-030155 --quiet   → exit 0
```

四个退出码全 0 ⇒ **换回 HEAD 的 fabcheck，这两块板的 `fc` 一分不差**；B2 唯一不成立的那条判据
（NPTH）不读 fabcheck.js（只读产物 `Gerber.zip`、`_run.json` 与当前 `scripts/mounting-holes.mjs`），
B1 的「不再失败」只与**产物被重建**有关。所以 B 的两条红都不是本轮 fabcheck 改动造成的。
（`--quiet` 之外还看到：两块板都是「可打样：0 阻断」，只是兜底措辞多了本轮新增的
「（active：无 board-manifest.json，按默认板类）」后缀 —— 那是 B1/A1 同一个改动的可见面。）

### 3.2 B2 的最小复现（本片不执行，交接用）

```
cd D:\dsh\ws\pcb-auto
node scripts\fabcheck-matrix.mjs          # → exit 1，仅 esp32-usbc-esd NPTH=0/3
# 期望的正确处置（需要 EDA，本片禁止）：
node scripts\build-board.mjs designs\esp32-usbc-esd.json
node scripts\fabcheck-matrix.mjs          # → 应 exit 0（新产物会带 _mounting-holes.json，NPTH=3/3）
```

**这不是「规划器缺陷」**：规划器对这块板算 3 个孔是当前行为；同批 9 块板 `NPTH=Y(n/n)` 全部对上
（含 `esp32-usbc` 3/3）。缺陷在「matrix 取最新产物时不区分生产链」这一口径上：
`run-all.ps1` 直出的产物永远不会有安装孔记录，只要它比 build-board 产物新，就会被判 NPTH 不合格。
这条口径问题属于矩阵本身，本片不改矩阵（不在写域），留作 Lead 派单。

### 3.3 为什么 D 是「本片修复的必然代价」而不是「本片引入了缺陷」

契约 7b（`test/numbers-consistency.mjs`）：`artifacts` 的 `file` 必须存在、`sha256_12` 必须**现算核对**。
契约要求 A1 跟随当前 `scripts/fabcheck.js`。而 L2 的注入锚点取的是**快照**里的
`fabcheck_sha256_12`（`out/_probe/fab-census.json` 的 `FA5D001397BD`）。两者只有在
「快照是用当前 fabcheck 普查出来的」时才相等；本轮改了 fabcheck 但**没有**（离线，禁止）重跑普查，
于是修 A1 必然让 L2 的锚点 miss。可选的两条路都不在本片写域：
① 改 L2 的锚点为现算值；② 重跑普查让快照与工作树同源（需 EDA/全库普查，离线禁止）。
在 Lead 处置之前，D 会一直是红 —— **这是如实报红**，不是「把判据改松」。

---

## 4. 本片实际改了什么

| 文件 | 改动 | 现 sha256 |
|---|---|---|
| `scripts/run-gates.mjs` | 注册 6 条新闸门 + 每条「为什么必须被执行」注释 + 「量具与探针」分组 | 769b8f0cc58d69c70f8bc563a0f4a859a0f3258cd6511e9bd38c2798bd02571d |
| `docs/releases/evidence/v1.4.0/test-report.md` | **仅** `artifacts` 的 A1 一行：`sha256_12` → D872461238A4，`note` 追加一句（无时间戳/裸 hash） | 2b1180896524eb81d9a5e7d45a08885a54a69ae4b4b5b90c7b890de706d5a9a7 |
| `docs/FABCHECK-MATRIX-BASELINE.json` | 按矩阵提示删除 `esp32-usbc` 一条（`knownFailures` 现为 `[]`），并写明「esp32-usbc-esd 的 NPTH 存量**没有**加进来，归因见本文件」 | 0ba2d39d977de28640e1799582f9f0e0ab3dde22fdecf20b0298e71307b20e9d |
| `docs/MEASUREMENTS.md` | **仅**闸门数那一行：`98` → `104`，as-of → 实测时刻 `2026-12-09T15:37:13+08:00`（表头与其它列未动） | 6a5a43b1d99935d4ed9564c7d544919e6d79ae898b20347d8da914f9c157b706 |
| `out/_probe/integration/*` | 本报告 + 量具脚本 + 原始读数（`timing.json`、`_run-gates-full.log`、`_adv.log` 等） | — |

`docs/MEASUREMENTS.md` 那一行是**越出本片原写域**的改动，已由 Lead 在对话中显式授权（裁决 A：
仅第 23 行那条冻结行）。理由：`numbers-consistency` 从 `scripts/run-gates.mjs` 的 `GATES` **现算**
闸门条数，并要求该冻结行逐字等于它；注册 6 道（98→104）后不改这行，该闸门必然红。
改完由闸门自己判：`NUMBERS-CONSISTENCY=PASS`。

### 需要 Lead 处置的未决项（都不在本片写域）

1. **`docs/FAILURES.md` 的 `scripts/fabcheck.js:415` 锚点**（红项 C）：两处，现在指向空行。
   建议改为 `:729`（「检查主体」段头）或 `:731`（`function check`）。
2. **`test/numbers-consistency-adversarial.mjs` 的 L2 锚点**（红项 D）：建议改成现算
   `scripts/fabcheck.js` 的 sha，而不是从普查快照派生。
3. **`docs/releases/evidence/v1.4.0/manifest.json` 的 `sha256["test-report.md"]`**：改 A1 之前记的是
   `e9c0be27…`；现算 = `2b1180896524eb81d9a5e7d45a08885a54a69ae4b4b5b90c7b890de706d5a9a7`。
   `tools/release-check.mjs` **不在**全量闸门清单里，`manifest.json` 也不在本片写域 ⇒ 本片没动。
   若发布侧还要 `release-check`，需重签 manifest 或说明证据包已重签。不影响本片验收命令。
4. **B2 的重建**：`node scripts\build-board.mjs designs\esp32-usbc-esd.json`（需 EDA）。
5. **`python3` 别名不可用**（红项 G 的 ENV）：备环境侧修 PATH。

---

## 5. 这不证明什么

- **本轮所有闸门都是离线的。** 没有一次真实 EDA 构建，没有一次 `run-all.ps1` 全链路，
  没有一次安装孔真的被注入到产物里（`esp32-usbc-esd` 的那次重建没做）。
- **`fabcheck` 对装饰板退 0，证明的是「判据认了这份声明」，不是「这块板能造」。**
  `board-class-gate` 的 83 条断言证明的是「抑制必须被事实核对、拿掉声明阻断必须回来」；
  它不证明装饰板的 Gerber 几何正确、不证明可制造性、不证明装配。
- **`fabcheck-matrix` 的 14/15 证明的是「最新产物与当前规划器一致」**，不是「板能制造」；
  它的 `fabcheck` 列调的是离线 fabcheck，不是 EDA DRC。
- **`determinism-probe` 的 78.22%** 是**历史语料**的读数（受控配对只占 2.38%），
  不证明当前代码的确定性，也不证明未来构建的确定性。
- **`judgment-recall`** 回放用的是历史产物 + 今天的 fabcheck，不是重跑构建；
  它的「假阴性」= 判定层当时扔掉、今天 fabcheck 认了 —— 不等于那些板电路正确。
- **`cost-tier`** 是量具：它把「哪一档靠什么机制够不到」变成读数，**永不用 1 表示「太贵」**。
- **`--selftest` 只证明判据代码不是恒真/恒假**，不证明探针在别的语料上仍然适用。
- **`numbers-consistency` 绿** 证明的是「16 个入口的数字 / 占比 / as-of / sha 与同一份快照同源」，
  不证明快照本身是当前语料的最新测量（快照是 2026-12-07 那一版）。
- **`run-gates` 的 98/104** 不证明「这 98 道都没问题」；只证明「在这棵树上、这些输入下，
  它们判的是 0」。其中 5 红 + 1 ENV 的归因见 §3，**没有一条是用「改判据」换来的绿**。

---

## 6. 复算清单

```
cd D:\dsh\ws\pcb-auto
node scripts\run-gates.mjs --list                    # 共 104 条（新条目 35/42/43/102/103/104）
node test\numbers-consistency.mjs                     # exit 0，16 个入口 PASS，闸门条数 104
node test\fabcheck-matrix.mjs                         # exit 1，唯一红：esp32-usbc-esd NPTH=0/3
node test\doc-refs.mjs                                # exit 1，唯一红：FAILURES.md → fabcheck.js:415 空行
node test\numbers-consistency-adversarial.mjs         # exit 1，L2 ANCHOR-MISS（洞=1 / 90 case）
node test\blocked-artifact-staleness.mjs              # exit 1，② 最新阻断晚于最新可下单
node test\gates-degrade-safely.mjs                    # exit 1，对照判据因 fabcheck-matrix 红而红
node scripts\run-gates.mjs                            # exit 1，98/104 通过，5 FAIL + 1 ENV，721.0 s
```

原始日志：`out/_probe/integration/_run-gates-full.log`（全量）、`_adv.log`（对抗套件）、
`timing.json`（6 条新测试的单条读数）。
