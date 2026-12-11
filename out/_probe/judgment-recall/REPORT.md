# 判定层召回 · 回放报告（离线）

> **一句话**：`out/_probe/fab-census.json`（as-of `2026-12-07T18:50:05+08:00`，settle 180 s）里
> 自评 `ok=false` 的 **87** 个目录，今天逐条重跑 `scripts/fabcheck.js` 得到
> **真阴性 62 / 假阴性 24 / 读不出 1**。假阴性率 **27.9 %**（24 ÷ 86），超过本回放器写死的 25 % 阈值 ⇒ 退出码 **1**。
>
> 但「24 个可下单的板被丢掉 = 纯浪费」这个读法**被证据否掉了一半**，见 §3：
> 24 个假阴性里 **21 个**独立校验器（`scripts/verify-artifacts.js`）今天也判它错
> （`ENC_A` 只连到 MCU 一个点、`R3.2` 悬空……）；**18 个**后面还有同设计的成功构建。
> 把两个维度交叉后，**真正「既能造、又是对的、且是该设计最后一次成功产物」的只有 3 个（3.4 %）**。
> 判定层这一轮**没有把 24 块好板扔掉**，它把 3 块好板扔掉了，另外 21 次是
> `fabcheck` 与判定层在回答两个不同的问题（能不能造 ≠ 电路对不对）。

本报告只为一件东西服务：让「判定层召回」变成一个**带分母、带窗口、一条命令能复算**的读数。

---

## 0. 复跑（三件套）

### 分母

| 口径 | 值 | 说明 |
|---|---|---|
| `docs/MEASUREMENTS.md` 总表里的 `selfOkFalse` | **87** | **不是输出字段**，是推导值 `dirs − selfOkTrue` = 237 − 150。`cli/pcb.mjs:175` 只打印 `selfOkTrue` / `selfOkTrueOk`，从不打印 false 侧 |
| 快照 JSON 的真名字段 | `self_ok_false.n = 87`、`.fab_ok = 24`、`.fab_blocked = 63`、`.fab_error = 0` | 逐行口径：`rows[].self_ok === false` 的目录数（本回放器以逐行为准，并核对了它与 `self_ok_false.n` 一致） |
| 快照全库分母 | `all.n = 237` | `out/` 下带 `_run.json` 且沉淀 ≥ 180 s 的产物目录 |
| **本回放的分母** | **87** | 取自 `out/_probe/fab-census.json` 的 `rows[]`，与上表一致 |

`self_ok` 的取用口径是 **`_run.json.ok`**（`out/_probe/fab-census.py:215`：`"self_ok": run.get("ok")`）——
即**流水线自己的 12 项合取结论**（`scripts/pipeline3.js:9245` 的 `computeOK()`），
不是 `_gates.independent.json` 的 `finalOk`。这一点很关键，见 §3.1 与 §4 建议 2。

### 窗口

| 窗口 | 值 | 含义 |
|---|---|---|
| **回放时刻（asOf）** | **`2026-12-09T15:31:45+08:00`** | 本报告引用的那次运行**开始回放**的时刻。这是「今天」，不是快照的时间 |
| 快照 `measured_at` | `2026-12-07T18:50:05+08:00` | 历史读数（扫描开始时刻），只用来**取分母**，不参与判定 |
| 快照 settle | 180 s | 与 `docs/MEASUREMENTS.md` 总表同口径 |
| 判据版本（快照） | `fabcheck` sha256_12 = `FA5D001397BD` | 产出那 24 个读数的尺子 |
| 判据版本（本次回放） | `fabcheck` sha256_12 = `D872461238A4` | **与快照不是同一版**：`scripts/fabcheck.js` 期间被改过（另有 worker 在改）。两版在这 87 个目录上的**退出码逐个相同**（24 个的 `fab_exit` 当时也是 0），只有 3 个目录少了一条 `netlist.parse` 阻断（§1 括号） |
| 第二判据版本 | `scripts/verify-artifacts.js` sha256_12 见 `replay.json` 的 `secondOpinion.sha256_12` | 只用于归因 |

### 复跑命令

```powershell
cd D:\dsh\ws\pcb-auto

# 1) 自证：3 个合成假目录，证明三类归类 + 阈值两个方向都对（不需要 out/ 有任何产物）
node test/judgment-recall.mjs --selftest        # 期望退出 0，输出 "selftest": "PASS"

# 2) 真相：对 87 个「自评失败」目录逐个跑 scripts/fabcheck.js（只读）
node test/judgment-recall.mjs                   # 本次退出 1（结论为否），耗时约 45 s
node test/judgment-recall.mjs --json            # 同一份读数，机读
node test/judgment-recall.mjs --out out/_probe/judgment-recall/replay.json   # 落盘供复核

# 3) 只回放前 N 个（调试；输出会显式标注「受 --limit 截断」）
node test/judgment-recall.mjs --limit 5 --no-second-opinion
```

本报告引用的那次运行把机读结果与完整控制台输出留在了同目录：
`out/_probe/judgment-recall/replay.json`、`out/_probe/judgment-recall/run.log`。

> 复跑会得到**新的 `asOf`** 与可能变化的耗时，但**计数在语料不变时是确定的**：
> 87 个目录 × 1 次 fabcheck（+ 24 次 verify-artifacts）都是只读，没有随机性。
> 本次验收又跑了一遍不带 `--out` 的命令（asOf `2026-12-09T15:43:01+08:00`），三组计数与上面**逐项相同**（62 / 24 / 1）。
> 分母会随 `out/` 变（`cleanup.ps1` 删目录、新构建加目录），所以任何引用都必须连 as-of 一起引 ——
> 与 `docs/MEASUREMENTS.md` 的「一个数字要成立必须同时给三样」同一条规则。

---

## 1. 主表：三组计数（互斥，读不出不进前两组）

| 桶 | 计数 | 占自评失败分母 87 | 判据（今天） |
|---|---|---|---|
| **真阴性** `trueNegative` | **62** | 71.3 % | `fabcheck` 退出 **1**（仍不可下单）→ 判定层的「否」是对的 |
| **假阴性** `falseNegative` | **24** | 27.6 % | `fabcheck` 退出 **0**（今天可下单）→ 自评失败但产物能造 |
| **读不出** `unreadable` | **1** | 1.1 % | 目录不存在 / `fabcheck` 退出 2 / 输出不可解析 / 退出码与 verdict 自相矛盾 |
| 合计 | 87 | 100 % | |

**率与闸门**

| 口径 | 算式 | 值 |
|---|---|---|
| **假阴性率（闸门用）** | 24 ÷ (62 + 24) | **27.9 %** |
| 阈值（写死在 `test/judgment-recall.mjs` 的 `THRESHOLD_RATE`，注释里给了理由） | — | 25.0 % |
| 超过阈值 | 27.9 % > 25.0 % | **是 ⇒ 退出码 1**（结论为否，不是错误） |
| 假阴性 ÷ 自评失败目录 | 24 ÷ 87 | 27.6 %（与 `docs/MEASUREMENTS.md` 的 24/87 对齐） |
| 假阴性 ÷ 快照全库目录 | 24 ÷ 237 | **10.1 %** |

**与历史读数对比**：快照当时是 `self_ok_false.fab_ok = 24`，今天实测 **24**，而且是**同一批 24 个目录**
（回放里 `censusFabExit ≠ fabExit` 的条目为 0 条）。含义：**这一轮既没有回归，也没有修复**。
能下单却被判失败的那 24 份产物，两个月后仍然被同样的方式判失败。

**读不出的那 1 个**（不许并进任何一组）：

| 目录 | 原因 |
|---|---|
| `AI_闭环步进驱动板_58pha76-20261206-112953` | 目录已不存在（被 `cleanup.ps1` 删掉）。快照当时 `fab_exit = 1`（属于历史 `fab_blocked` 侧），所以它**不是**被判定层丢掉的合格产物，只是今天无法回放 |

**真阴性侧（62 个）的阻断类型分布**（实例数，一个目录可多条；回放今日实测）：

| 阻断 id | 实例 |
|---|---|
| `drc.leaves.open` | 61 |
| `gerber.coord.outside` | 38 |
| `file.missing` | 18 |
| `pnp.outside` | 8 |
| `drill.outside` | 6 |
| `gerber.copper.thin` | 2 |
| `antenna.keepout.copper` | 2 |

（这条分布是**今天**的实测。快照 `blocker_ids` 记的是 63 个有阻断目录、146 条实例；今天 62 个目录、135 条实例。
11 条的差可逐条对账：**8 条**属于被删掉的 `…-112953`（它的快照行 `n_blockers=8`）；
**3 条**是 `netlist.parse` —— 今天的 `fabcheck`（`D872461238A4`）对
`…-002819` / `…-104340` / `…-154422` 三个目录**不再报**这条阻断（快照那一版会报）。
即：62 个真阴性目录里 59 个的阻断集合与快照逐条相同，3 个不同，且不同之处都是 `netlist.parse` 消失。
这不是「变好了」，是**判据版本变了**的证据之一，见 §5 第 2 条。）

---

## 2. 假阴性逐条（24 个：自评失败，但今天 `fabcheck` 退出 0）

「当时自评失败的显式原因」是回放器按 `scripts/pipeline3.js:9245` 的 12 项合取**从 `_run.json.gates` 重新算出来的**，
不是抄结论；取不到就写 `未知`（本次没有出现 `未知`）。
「第二判据」= 独立校验器 `scripts/verify-artifacts.js` 对 `<dir>` 与 `<dir>/_design.snapshot.json` 的结论（只用于归因）。
「被更晚成功构建取代」= 同一 `designName` 下存在 `generatedAt` 更晚且 `_run.json.ok === true` 的构建。

| # | 目录 | 当时自评失败的显式原因（取自 `_run.json.gates`） | 今日 fabcheck | 归因类 | 第二判据 | 被更晚成功构建取代 |
|---|---|---|---|---|---|---|
| 1 | `AIGLASS_HeadEnd_PWR_V0-20261129-184026` | errors=3, routeState=failed, drcPassed=null, exportsOk=0/6, artifacts=0 | PASS（0 阻断 / 4 警告） | `evidence-misaligned` | PASS | **否**（其后 0 个构建，0 个自评 ok=true） |
| 2 | `AI_传感器___充电___显示_20pvd4t-20261129-213650` | errors=2, drcPassed=null, exportsOk=0/6, artifacts=0 | PASS（0 阻断 / 3 警告） | `evidence-misaligned` | PASS | **否**（其后 0 个构建，0 个自评 ok=true） |
| 3 | `AI_闭环步进驱动板_55p9fk4-20261205-164642` | netlist.mismatches=2 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | **否**（其后 5 个构建，0 个自评 ok=true） |
| 4 | `AI_闭环步进驱动板_55p9fk4-20261205-173014` | netlist.mismatches=2 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | **否**（其后 3 个构建，0 个自评 ok=true） |
| 5 | `AI_闭环步进驱动板_55p9fk4-20261205-175831` | netlist.mismatches=5 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | **否**（其后 2 个构建，0 个自评 ok=true） |
| 6 | `AI_闭环步进驱动板_58pha76-20261206-104853` | netlist.mismatches=1 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 52 个构建，其中 36 个自评 ok=true） |
| 7 | `AI_闭环步进驱动板_58pha76-20261206-142036` | netlist.mismatches=3 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 45 个构建，其中 30 个自评 ok=true） |
| 8 | `AI_闭环步进驱动板_58pha76-20261206-180531` | errors=1, netlist.mismatches=22, placementOk=false | PASS（0 阻断 / 4 警告） | `netlist-mismatch/missing-component` | FAIL | 是（其后 41 个构建，其中 27 个自评 ok=true） |
| 9 | `AI_闭环步进驱动板_58pha76-20261206-230710` | netlist.mismatches=2 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 36 个构建，其中 23 个自评 ok=true） |
| 10 | `AI_闭环步进驱动板_58pha76-20261206-232212` | netlist.mismatches=4 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 35 个构建，其中 23 个自评 ok=true） |
| 11 | `AI_闭环步进驱动板_58pha76-20261207-000136` | netlist.mismatches=4 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 33 个构建，其中 22 个自评 ok=true） |
| 12 | `AI_闭环步进驱动板_58pha76-20261207-063333` | netlist.mismatches=5 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 30 个构建，其中 21 个自评 ok=true） |
| 13 | `AI_闭环步进驱动板_58pha76-20261207-065148` | netlist.mismatches=1 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 28 个构建，其中 20 个自评 ok=true） |
| 14 | `AI_闭环步进驱动板_58pha76-20261207-071247` | netlist.mismatches=1 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 26 个构建，其中 19 个自评 ok=true） |
| 15 | `AI_闭环步进驱动板_58pha76-20261207-074648` | netlist.mismatches=3 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 24 个构建，其中 18 个自评 ok=true） |
| 16 | `AI_闭环步进驱动板_58pha76-20261207-095046` | netlist.mismatches=2 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 22 个构建，其中 17 个自评 ok=true） |
| 17 | `AI_闭环步进驱动板_58pha76-20261207-121309` | netlist.mismatches=2 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/net-name-drift` | FAIL | 是（其后 20 个构建，其中 17 个自评 ok=true） |
| 18 | `AI_闭环步进驱动板_58pha76-20261207-182723` | netlist.mismatches=2 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/pin-unconnected` | FAIL | 是（其后 15 个构建，其中 15 个自评 ok=true） |
| 19 | `ESP32S3_Wireless_Mic-20261126-134738` | errors=2, routeState=TIMEOUT, drcPassed=false, exportsOk=0/6, artifacts=0 | PASS（0 阻断 / 5 警告） | `evidence-misaligned` | PASS | **否**（其后 2 个构建，0 个自评 ok=true） |
| 20 | `ESP32S3_Wireless_Mic_V5-20261130-190119` | netlist.mismatches=1 | PASS（0 阻断 / 2 警告） | `netlist-mismatch/unattributed` | FAIL | 是（其后 40 个构建，其中 31 个自评 ok=true） |
| 21 | `ESP32S3_Wireless_Mic_V5-20261201-000921` | netlist.mismatches=3 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | 是（其后 26 个构建，其中 21 个自评 ok=true） |
| 22 | `ESP32S3_Wireless_Mic_V5-20261201-083533` | netlist.mismatches=3 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | 是（其后 25 个构建，其中 21 个自评 ok=true） |
| 23 | `ESP32S3_Wireless_Mic_V5-20261201-085220` | netlist.mismatches=3 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | 是（其后 24 个构建，其中 21 个自评 ok=true） |
| 24 | `ESP32S3_Wireless_Mic_V5-20261201-101418` | netlist.mismatches=3 | PASS（0 阻断 / 4 警告） | `netlist-mismatch/unattributed` | FAIL | 是（其后 21 个构建，其中 19 个自评 ok=true） |

4 个目录没有 `_gates.independent.json`（#5 `55p9fk4-175831`、#19 `Mic-134738`、#21 `Mic_V5-000921`、#23 `Mic_V5-085220`），
所以表里不给「独立闸门 exitWhy」；其余 20 个都有，值见 §3.5。

---

## 3. 这 24 个为什么会错

分类**不是先想好再往里塞**：回放器按下面这个**优先级顺序**逐条从 `_run.json.gates` / `_gates.independent.json`
/ 同目录的兄弟 `_run-N-*.json` 读出来归类（`test/judgment-recall.mjs` 的 `classifyFalseNegative()`），
归不进任何一类的写 `unknown`。本次 `unknown = 0`。

| 归因类 | 计数 | 占 24 | 判定条件（只用可读字段） |
|---|---|---|---|
| `netlist-mismatch/pin-unconnected` | **11** | 45.8 % | `gates.mismatches > 0`，且 `netlistFinal.listSample` 里存在 `got === ""`（引脚在 PCB 网表里没有网） |
| `netlist-mismatch/unattributed` | **8** | 33.3 % | `gates.mismatches > 0`，但该轮**没写** `netlistFinal` 明细（旧版流水线），只能记「不一致 N 处」 |
| `evidence-misaligned` | **3** | 12.5 % | 最后一轮 `exportsOk=0 且 artifacts=0`（导出前中止），而同目录存在 `exportsOk>0` 的 `_run-N-*.json` |
| `netlist-mismatch/missing-component` | **1** | 4.2 % | `mismatches` 明细里出现 `got === "NO_COMP"`（器件根本不在板上） |
| `netlist-mismatch/net-name-drift` | **1** | 4.2 % | `mismatches` 明细里 `got` 非空且 ≠ `want`（接上了，但网名不符） |

### 3.1 类 A：`evidence-misaligned` —— 3 个，**这才是真浪费**

这 3 个目录的自评失败**不是因为产物不行，而是因为 `_run.json` 描述的不是落盘的那一轮**：

| 目录 | 最后一轮 `_run.json` | 落盘产物 mtime | 与之匹配的尝试留档 | `_run.json` mtime |
|---|---|---|---|---|
| `AIGLASS_HeadEnd_PWR_V0-20261129-184026` | `errors=3, routeState=failed, exportsOk=0/6, artifacts=0` | `Gerber.zip` 等 `2026-11-29T10:47:18Z` | `_run-1-smart-fit.json`（`exportsOk=6/6`，`10:47:35Z`） | `2026-11-29T10:56:45Z` |
| `AI_传感器___充电___显示_20pvd4t-20261129-213650` | `errors=2, exportsOk=0/6, artifacts=0` | `2026-11-29T13:48:55Z` | `_run-3-expand-1.25x-retry.json`（`6/6`，`13:48:56Z`） | `2026-11-29T13:57:20Z` |
| `ESP32S3_Wireless_Mic-20261126-134738` | `errors=2, routeState=TIMEOUT, exportsOk=0/6, artifacts=0` | `2026-11-26T05:55:46Z` | `_run-1-smart-fit.json`（`6/6`，`05:55:48Z`） | `2026-11-26T06:08:15Z` |

机制：同一次 `run-all` 的自愈阶梯（`smart-fit → expand-1.25x → -retry → -retry2`）**共用同一个产物目录**。
先跑的那一轮导出全部成功、写出了完整产物；后跑的一轮在导出前撞上 EDA RPC 故障
（`Error: 指定的主题消息在对应的画布内没有相关订阅` / `stitchGaps: Cannot read properties of null`），
**没有覆盖产物，却覆盖了 `_run.json`**（`scripts/pipeline3.js:9254-9257` 每轮结束都往同一个 `_run.json` 写 `ok: computeOK()`）。
于是磁盘上「产物是第 1 轮的、结论是第 3 轮的」。

为什么这 3 个是**真的可回收**：

- `fabcheck` 今天退出 0（能造）；
- `verify-artifacts` 今天**19 项全过 / 0 失败**（电路也对：器件、网络集合、BOM、PnP、Gerber 层、板框、无重叠、铜、GND、电源域全过）；
- 该设计**后面没有更晚的成功构建**（AIGLASS 只有 1 个构建；Mic 的另 2 个构建都 `ok=false`；传感器 9 个构建里这份就是最后一次）。

⇒ 这 3 份产物是「唯一/最后一份既能造又正确的产物」，被判定层扔了。**3 ÷ 87 = 3.4 %。**

**必须记的一条边界**：写 `_run-N-<策略>.json` 的代码在当前工作树里**搜不到**
（`git log -S` 也没有命中；只有 `core/monotonic-ladder.mjs:6` 与 `scripts/.patchwork/run-all.patched.ps1:293`
提到这套阶梯标签）。所以这批目录的「第几轮」是上一个世代留下的证据，**现在没人再写它** ——
这直接影响 §4 建议 1 的落点。

### 3.2 类 B：`netlist-mismatch` —— 21 个，**不是冤枉，是两把尺子在量两件事**

`fabcheck` 的判据边界写在 `docs/FEATURES.md:68`：「`fabcheck` 不查电气间距 / 短路 / **连通性**；
那三件归 EDA DRC 与 `scripts/verify-drc.js`；『能不能下单』是两者的合取」。
所以「网表不一致」它**结构上看不见**，必然判 PASS。判定层看见了，判失败 —— **判定层是对的**。

第二判据给了逐条实例（`scripts/verify-artifacts.js` 今天对这 21 个全部退出 1）：

| 实例（原文照抄 `[FAIL]` 行） | 出现在 |
|---|---|
| `R3.2 期望网络 ENC_A，实际未连接` + `U4.12 期望网络 ENC_A，实际未连接` + `电气：1 个信号网络只连了 1 个点（半截网络）: ENC_A(U3.6)` | #18 `…-182723`，以及 #10 #11 #12 #15 的同类 |
| `器件缺失: R19(C25804) 不在 Netlist 里`（另有 R20 / R21 / R25） | #8 `…-180531`（共 17 项失败） |
| `U4.7 期望 TMC_TX，实际 TMCUART` / `R24.1 期望 TMC_TX，实际 TMCUART` | #17 `…-121309`（唯一一类「有网但网名不符」，不是断路） |
| `U1.27 期望 BOOT，实际 3V3` / `SW4.1 期望 BOOT，实际 3V3` / `R3.2 期望 BOOT，实际 3V3` | #21–#24 四个 Mic_V5 |
| `J3.1 期望 EXT_STEP，实际 STEP` / `R18.1 期望 EXT_STEP，实际 STEP` | #3 #5 的 `55p9fk4` |

`ENC_A` 那一条最值得看：设计（`_design.snapshot.json`）声明 `U3.6 / R3.2 / U4.12` 都在 `ENC_A` 上，
而 PCB 网表里只有 `U3.6` 有网 —— 编码器信号只接到 MCU 一个脚，电阻和 U4 那两端是悬空的。
**板子造得出来，装上去不工作。** 丢掉它是对的。

所以这 21 个的正确定性是：**`fabcheck` 可下单口径下的假阴性 = 判定层与 `fabcheck` 的口径差（24.1 %）**，
不是召回损失。把它当成「浪费」会导向一个错误修法（放松判定），而那会把坏板放出去。

### 3.3 交叉表：两个归因维度不许互相替代

| 归因类 | n | 第二判据 PASS | 第二判据 FAIL | 被更晚成功构建取代 | 未被取代 |
|---|---|---|---|---|---|
| `evidence-misaligned` | 3 | **3** | 0 | 0 | **3** |
| `netlist-mismatch/pin-unconnected` | 11 | 0 | 11 | 11 | 0 |
| `netlist-mismatch/unattributed` | 8 | 0 | 8 | 5 | 3 |
| `netlist-mismatch/missing-component` | 1 | 0 | 1 | 1 | 0 |
| `netlist-mismatch/net-name-drift` | 1 | 0 | 1 | 1 | 0 |
| **合计** | **24** | **3** | **21** | **18** | **6** |

### 3.4 把 24 拆开

```
24 个假阴性
├─ 21 个：独立校验也判它错（能造，但电路确实不对）        → 丢掉正确，不是浪费
│   └─ 其中 18 个还有更晚的成功构建                       → 连「账面浪费」都不算
└─  3 个：独立校验 19/19 全过（既能造又是对的）
    └─ 3 个都没有更晚的成功构建                           → **真实损失 = 3 个目录 / 3 个设计**
```

**一句话**：这场普查真正丢掉的不是 24 份合格产物，而是 **3 份**；
另外 21 份是「能造但不工作」的板，判定层挡住它们是正确的 ——
那 27.6 %（24 ÷ 87；闸门口径 27.9 % = 24 ÷ 86）读的是**尺子口径差**，不是浪费率。

### 3.5 附带发现：`verifyArtifacts` 这个「独立」字段在这些目录上不含独立信息

24 个假阴性里 20 个有 `_gates.independent.json`，其 `gates` 取值分布是：

| 字段 | 取值分布（20 份） |
|---|---|
| `pipelineSelfOk` | `false` × 19，`null` × 1 |
| `verifyArtifacts` | `false` × 19，`null` × 1 |
| `drcIndependent` | **`null` × 20** |
| `fabcheck` | **`null` × 20** |
| `artifactsFormat` | **`null` × 20** |
| `deliverableDocs` | **`null` × 20** |

这不是巧合，`run-all.ps1` 里有一条**短路**：

```
1832:  if ($null -eq $vOkBool) { $verifyOk = $null } else { $verifyOk = ($vOkBool -and $verifyFails.Count -eq 0) }
1833:  if ($vOkBool) {
1835:    $vfOut = (& $nodeVerify (Join-Path $Root 'scripts\verify-artifacts.js') $OutDir $verifyDesignPath 2>&1 | Out-String)
1837:    $verifyOk = ($LASTEXITCODE -eq 0)
```

`$vOkBool`（生产者自评）为 false 时：`$verifyOk` 先被乘成 false，`if ($vOkBool)` 又让那次真正独立的
`verify-artifacts` **根本没跑**。于是「独立闸门」在生产者说「否」的时候**永远说不出「是」** ——
它可以降级，但**永远不会纠正一个假阴性**。第 1934 行的 `$finalOk = ($vOkBool -and ...)` 再把这个 false 传下去。

**边界**：我手里没有 2026-12-05～07 那几天的 `run-all.ps1` 副本，所以只能说
「今天代码里存在这条路径，且 20 份落盘证据的形态（`verifyArtifacts` 19 份 false + 1 份 null、另四个字段 20 份全 null）
与它完全一致」，**不能**证明当时就是这一行造成的。

---

## 4. 修法建议

四条，按「改完能不能被一条命令量出来」排序。**全部与 `docs/BOARD-VERDICT.md` 的四条不变式兼容**：
`fabcheck` 仍是「能不能下单」的唯一权威；不引入任何**升级**结论的路径。

### 建议 1（产物层 + 流程层）：让「结论」与「落盘产物」绑定到同一轮

- **改哪一层**：产物层（每轮一个子目录或带 attempt 戳的文件集合）+ 流程层（`_run.json` 的写入者 / census 的读取者）。
  最小改动：`_run.json` 里增加 `artifactSet`（产物文件名 + 各自 mtime 或 sha12），并在 census / 回放器读 `self_ok` 前
  先判「这个结论是不是描述这堆产物的」。
- **可测判据**：把 §3.1 的判定条件写成闸门 —— 对 `out/` 下每个目录：
  `_run.json.gates.exportsOk === 0 && artifacts === 0` 但目录里有 6/6 导出的兄弟尝试、且产物 mtime < `_run.json` mtime
  ⇒ 记 `evidence-misaligned`，**必须为 0**。本回放器今天直接给出这个数（`classifyFalseNegative()` 的 `evidence-misaligned` 分支）：
  今天 = **3**，改完应 = 0。回归夹具：造一个「第一轮导出成功、第二轮导出前失败」的两轮目录，断言 census 取到的是**第一轮**的结论。
- **风险**：
  - `_run-N-*.json` 的写入方在当前工作树里已经不存在（§3.1 末），所以这条会**先撞上「谁负责留这份证据」**；
    不解决所有权就直接改 census，等于让读者依赖一份没人再生产的文件。
  - 若实现成「从多个尝试里挑最宽松的那个当结论」，就是把「择一轮」变成「挑一个能过的」= **升级结论**，违反不变式 1。
    只能实现成「挑**与产物同轮**的那一个」，且它照旧要过 `fabcheck`。
- **不变式兼容**：只改「取哪一轮的结论」，不改「结论怎么算」；`fabcheck` 仍可把它判成 `BLOCKED`。

### 建议 2（判定层）：census 的 `self_ok` 从二值改三态，把「没能测量」移出「自评失败」

- **改哪一层**：判定层（`out/_probe/fab-census.py:215` 的取用口径 + 未来 `cli/pcb.mjs census` 的字段）。
  `_run.json.ok` 是二值；`_gates.independent.json` 已经是三态（`finalOk` / `exitWhy` / `gates.*` 的 `null`）。
  census 现在只读前者，于是「测过且不通过」与「根本没跑成」被并成同一个 `self_ok=false`。
- **可测判据**：`_gates.independent.json.exitWhy` 以「未能跑完（崩溃）」或「没能测量」开头 ⇒ 记 `self_ok="unmeasured"`
  并**不进** 87 这个分母。今天恰好命中 1 个：`ESP32S3_Wireless_Mic_V5-20261130-190119`
  （它的 `exitWhy` 原文就是「未能跑完（崩溃），不是「板子不行」」，六个闸门全 `null`）。改完分母 87 → 86。
  闸门：`censuses` 输出里 `selfOkUnmeasured` 与 `selfOkFalse` 各自独立且相加 = `dirs − selfOkTrue`。
- **风险**：分母会变，历史读数不可比（必须带 as-of，与 `docs/MEASUREMENTS.md` 同一规则）；
  更大的风险是有人把 `unmeasured` 读成「通过」—— 必须保持失败闭合（`null` 不满足 `-eq $true`，见不变式 2）。
- **不变式兼容**：只是把「没测」与「测了不过」分开，两者都**不**产生任何放行。

### 建议 3（判定层 / 报告层）：把「能不能下单」与「对不对」分成两列印，别再让一个数冒充另一个

- **改哪一层**：报告层（`cli/pcb.mjs census` 的输出 + 本回放器的 `--json`）。census 现在只印
  `自述 ok=true: 150/150` 与「危险方向分歧 0」，**从不用同一句话印出悲观方向的构成**。
  `docs/MEASUREMENTS.md` 总表里那行「悲观方向分歧 24」只给了数，没给构成。
- **可测判据**：`node test/judgment-recall.mjs --json` 必须满足
  `secondOpinion.pass + secondOpinion.fail + secondOpinion.unreadable === totals.falseNegative`
  且 `designHistory.superseded + designHistory.notSuperseded === totals.falseNegative`。
  今天：3 + 21 + 0 = 24 ✓；18 + 6 = 24 ✓。这两个恒等式就是「报告不许只印一个数」的机器判据。
- **风险**：每次回放多跑 24 次 `verify-artifacts.js`（实测：不带第二判据 12.5 s，带 44.8 s，即约 32 s 花在它上面）；
  更要紧的是**误用** —— 若有人拿 `secondOpinion.pass` 当放行依据，就是把「产物正确」升级成「可以下单」。
  所以它在机读输出里被显式标注 `note: '只用于归因，不参与三组计数与退出码'`，且回放器有断言钉住这一点
  （`--selftest` 里 `secondOpinion.criterion === null` 那一条）。
- **不变式兼容**：只增加信息，不改变任何结论；`fabcheck` 仍是可下单的唯一权威（第 4 条不变式：四通道不合并）。

### 建议 4（判定层）：`verifyArtifacts` 在生产者说「否」时也要真的跑一次

- **改哪一层**：判定层（`run-all.ps1:1832-1841` 的短路）。目标不是让它更宽松，而是让
  「独立校验」这个名字**名副其实**：生产者说「否」时，独立层也要留下一次自己的读数。
- **可测判据**：构造一个 `_run.json.ok=false` 但产物合格的目录，跑一轮，断言
  `_gates.independent.json.gates.verifyArtifacts` **非 null**（现在是必然 `false`，因为它是
  `$vOkBool -and ...` 的乘积）。今天可用的近似判据：上表 20 份证据里 `verifyArtifacts` 与 `pipelineSelfOk`
  **逐份相同**（19 个 false + 1 个 null），即它零信息量 —— 改完这条相关性必须被打破。
- **风险**：多一次独立校验（秒级）；且它会**推翻生产者的「否」**，所以只能用于
  「记录分歧 / 触发重判 / 供事后归因」，**不得**自动把 `finalOk` 变真 —— 否则就是升级结论（不变式 1）。
  另一条现实风险：这是 `run-all.ps1` 的改动，而本 worker 的写域不含它（另一条线在改 `fabcheck.js`），
  所以这条只能作为建议移交，本文不落地。
- **不变式兼容**：只加一个读数通道；`finalOk` 的合取式不变，`fabcheck` 权威不变。

### 不建议做的事（都已被证据否掉）

- **不要靠「放松 `computeOK`」来降低 27.9 %**：21/24 的 `mismatches` 是真实的断路/错网（§3.2），
  放松它就是在放行不工作的板。
- **不要把 `fabcheck` 的 PASS 当成 `ok=true`**：那会把「能造」升级成「设计正确」，
  直接违反 `docs/BOARD-VERDICT.md` 开篇那句「两者不是同一个问题」。

---

## 5. 这不证明什么

1. **不证明这 24 块板能用。** 恰恰相反：其中 21 个今天被 `verify-artifacts` 判错（`ENC_A` 半截网络、器件缺失、
   网名不符、`BOOT` 接到 `3V3`）。它只证明「造得出来」。
2. **不证明判定层现在仍然这样。** 产物样本是 `2026-11-26` – `2026-12-07`；`fabcheck` 的判据版本已经变了
   （快照 `FA5D001397BD` → 本次回放 `D872461238A4`，期间另一个 worker 正在改它），`run-all.ps1` 也改过很多轮。
   两版判据的差异在这一批上**已经可观测**：`netlist.parse` 在 3 个目录上不再被报出（§1 的括号）。
   所以本报告只描述「这 87 个目录 + 这一次回放用的那版判据」下的读数，不是一条时间序列。
3. **不证明「修了 §4 就能把 27.9 % 降到 0」。** 分母会随语料变；而且 21 个是口径差，不是缺陷 ——
   它们**永远**会出现在 `fabcheck` 口径的假阴性里，除非有人去改 `fabcheck` 的职责边界（不建议）。
   真正能降到 0 的是 `evidence-misaligned`（3 个）。
4. **不证明电气正确性。** 本回放没跑 EDA、没做仿真 / 降额 / 安规 / EMC（`docs/BOARD-VERDICT.md`
   的 L2–L6 仍未实现）。`verify-artifacts` 只比「产物与设计快照一致」，不证明电路按设计工作。
5. **不证明可下单 = 可量产。** `fabcheck` 是离线 DFM 闸门（层齐全、超框、PnP/BOM 互等、空层……），
   不是工厂的工艺评审。
6. **不证明历史 24 = 全部损失。** 只回放了快照里 `self_ok=false` 的 87 个目录；`self_ok=true` 的 150 个没回放
   （`docs/MEASUREMENTS.md` 记 150/150 可下单、危险方向 0）。快照之外的目录、以及未来新建的目录都不在分母里。
7. **第二判据的口径限定**：设计意图用的是 `<dir>/_design.snapshot.json`（该轮实际使用的设计），
   **不是** `designs/*.json`。自愈会改板框 / 布局，两者可能不同；换用 `designs/*.json` 会得到另一组读数。
   另外 `verify-artifacts.js` 自己也不是「电路正确」的权威，它查的是「产物与设计声明是否一致」。
8. **「被更晚成功构建取代」的判据是间接的**：用「同 `designName` + `generatedAt` 更晚 + `_run.json.ok === true`」，
   并依赖「自评 ok=true ⇒ 可下单」这个在这批语料上成立的等价（快照 `self_ok_true` 150/150）。
   若哪天出现「自评 ok=true 但不可下单」，18 这个数会失效。
9. **一个目录的读数缺失**：`…-112953` 已被删除，无法回放。它的历史 `fab_exit=1`，所以不影响假阴性分子；
   但它在 87 里占一格，今天只能记「读不出」—— 也就是说「真阴性 62」里**不含**它，它不是一个被今天验过的「否」。

---

## 附录 A：本次回放的关键常量

| 项 | 值 |
|---|---|
| 回放器 | `test/judgment-recall.mjs` |
| 退出码 | **1**（假阴性率 27.9 % > 阈值 25.0 %；结论为否，不是错误） |
| 语料 | `out/_probe/fab-census.json`（237 行，`measured_at = 2026-12-07T18:50:05+08:00`，`settle_s = 180`） |
| 回放耗时 | 约 **45 s**（87 次 `fabcheck` + 24 次 `verify-artifacts`） |
| 阈值 | `THRESHOLD_RATE = 0.25`，理由写在 `test/judgment-recall.mjs` 的 `THRESHOLD_RATE` 注释与 `THRESHOLD_WHY` 常量里：锚点是快照的 24/87 = 27.6 %，棘轮要求 ≥10 % 相对改善；0 是唯一干净值 |
| 自证 | `--selftest`：3 个合成假目录（真阴性 / 假阴性 / 读不出各 1）+ 1 个假 fabcheck，断言 25 条，全部通过 |
| 写域 | 本 worker 只写了 `test/judgment-recall.mjs` 与 `out/_probe/judgment-recall/`；**未改** `scripts/fabcheck.js`、`scripts/run-gates.mjs`、`run-all.ps1`、`core/*.mjs`、`docs/*` |

## 附录 B：本目录文件

| 文件 | 作用 |
|---|---|
| `REPORT.md` | 本报告 |
| `replay.json` | 本报告引用的那次回放的机读结果（含 24 条假阴性的全部证据字段） |
| `run.log` | 同一那次回放的完整控制台输出（人读版） |
| `_acceptance.log` | 验收用的那次**不带 `--out`** 的运行（asOf `2026-12-09T15:43:01+08:00`，退出码 1，计数与 `replay.json` 逐项相同） |
| `_verify-report-numbers.mjs` | 把本报告里 45 个关键数字逐条对回 `replay.json` 的核对脚本（今天 45/45 通过） |
| `_evidence-dump.mjs`、`_second-opinion.mjs`、`_mk-fn-table.mjs`、`_second-opinion.json`、`_fn-table.md` | 侦察期间的一次性探针与它的输出。**不是交付物**，保留只为让分类口径可核对；删掉不影响 §0 的三条命令 |

