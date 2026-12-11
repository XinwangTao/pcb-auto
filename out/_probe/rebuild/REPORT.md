# 真实 EDA 重建：esp32-usbc-esd 安装孔缺口

> 一句话：**不是判据错，是产物生成路径不一致**。用 `build-board` 那条链重建一次后，
> 钻孔文件里的 Ø3.2 孔从 0 变成 3（= 规划值），3 条存量红闸门全部转绿。
> 本轮没有改任何 `scripts/`、`test/`、`docs/` 判据。

## 0. 分母 / 窗口 / 复跑命令

| 项 | 值 |
|---|---|
| 分母（重建） | **1 个设计** —— `designs/esp32-usbc-esd.json`（snapshot name `AI_ESP32_C3_最小系统_15pl29e`） |
| 分母（闸门） | **3 条** —— `test/fabcheck-matrix.mjs`、`test/gates-degrade-safely.mjs`、`test/blocked-artifact-staleness.mjs` |
| as-of | 2026-12-09T16:29:48+08:00 |
| 构建耗时 | **379.8 s**（流水线 378.7 s + 安装孔/外壳 ~1 s），单次、串行 |
| 锁 | `.pipeline.lock` 由 `run-all.ps1` 自己抢（pid=28568，label=`run-all`，心跳 2026-12-09T16:22:12，16:27:30 已释放）；构建后 `eda-lock status` = `state: none` |
| EDA 客户端 | EasyEDA Pro **v4.1.126**（旧产物是 v4.1.111） |

**实际执行的构建命令**（唯一一次，串行）：

```powershell
cd D:\dsh\ws\pcb-auto
node scripts/build-board.mjs --design designs/esp32-usbc-esd.json
# → BUILD-BOARD=PASS / BUILD_EXIT=0 / 379.8s
# 日志: out\_probe\rebuild\build-1.log
# 机读: <新产物>\build-report.json（worst=0，readings: before=0, after-holes=0）
```

**复跑验证命令**：

```powershell
cd D:\dsh\ws\pcb-auto
node test/fabcheck-matrix.mjs              # 期望 exit 0，末行 FABCHECK-MATRIX=PASS
node test/gates-degrade-safely.mjs         # 期望 exit 0，末行 GATES-DEGRADE-SAFELY=PASS
node test/blocked-artifact-staleness.mjs   # 期望 exit 0，末行 BLOCKED-STALENESS=PASS
node scripts/fabcheck.js "out\AI_ESP32_C3_最小系统_15pl29e-20261209-162111" --json   # 期望 exit 0
```

### ⚠ 一处与派单不同的做法（必须记录）

派单建议写成 `node cli/pcb.mjs eda-lock run --label pcb-rebuild-1 -- node scripts/build-board.mjs ...`。
**这个写法会 1 秒内 exit 2**，不是并发问题，是已知的「自己等自己」误用 ——
`scripts/build-board.mjs` 第 65–86 行专门有守卫：父进程持锁 + 子进程看到 `PCB_AUTO_EDA_LOCK_TOKEN`
就立刻报「用法错误」并退出。脚本的官方用法是**自己不要包锁**（它靠阶段 1 的 `run-all.ps1` 抢锁，
`run-all.ps1:391 Acquire-Lock` / `:571 $locked = Acquire-Lock`）。

所以本轮执行的是 `node scripts/build-board.mjs --design ...`，**并且**在构建期间实测确认锁真的被持有：

```
.pipeline.lock → pid=28568  label=run-all  heartbeat=2026-12-09T16:22:12   （构建中）
```

即：EDA 单客户端纪律**没有被破坏**，只是锁的持有者是 `run-all` 而不是外层 `eda-lock run`。

## 1. 重建前后对照

| 观测项 | 重建前 | 重建后 |
|---|---|---|
| 产物目录 | `out\AI_ESP32_C3_最小系统_15pl29e-20261208-030155` | `out\AI_ESP32_C3_最小系统_15pl29e-20261209-162111` |
| 生成路径 | `run-all.ps1` 直出（无安装孔/外壳阶段） | `scripts/build-board.mjs` 三段链 |
| `_mounting-holes.json` | **无** | **有**（3 条 Ø3.2：`(40.95,-3.5)`、`(3.5,-31.425)`、`(40.95,-31.425)`；updatedAt 2026-12-09T08:27:29Z） |
| `enclosure/` | **无** | **有**（`enclosure.3mf/.forma/.png/.step` + `proof.json`，`ENCLOSURE-VERIFY=PASS`） |
| 规划 Ø3.2 孔数 | 3 | 3 |
| 钻孔文件实际 Ø3.2 孔数 | **0** | **3** |
| `Drill_NPTH_Through.DRL` 内容 | 只有 `T01C0.6`（2 孔） | `T01C0.6`（2 孔）+ `T02C3.2`（3 孔），共 5 孔；zip 重名成员 = 0 |
| `fabcheck --json` | exit **0** / `PASS` / blockers 0 / warnings **2** | exit **0** / `PASS` / blockers 0 / warnings **1** |
| `_run.json.ok` | true | true |
| gates（drcLeafCount / route / exports / addExports / artifacts） | 0 / completed / 6-6 / 2-2 / 8 | 0 / completed / 6-6 / 2-2 / 8 |
| `test/fabcheck-matrix.mjs` | **exit 1**（15 块里 `esp32-usbc-esd` NPTH=✗(0/3)，14/15 可下单） | **exit 0**（15/15 可下单，共 31 个 Ø3.2 孔） |
| `test/gates-degrade-safely.mjs` | **exit 1**（对照项「fabcheck-matrix 正常态 exit 0」不过） | **exit 0** |
| `test/blocked-artifact-staleness.mjs` | **exit 1**（最新阻断 2026-12-08T03:09:27Z **晚于** 最新可下单 2026-12-08T01:22:59Z） | **exit 0**（最新阻断 2026-12-08T03:09:27Z **早于** 最新可下单 2026-12-09T08:26:28Z） |

## 2. 真实构建带来了什么新信息

这是本轮第一次真跑 EDA。四条是**跑之前拿不到**的：

1. **「规划 3 / 文件 0」确实是路径问题，不是规划器问题 —— 已端到端闭合。**
   同一份设计 JSON、同一个规划器，换到 `build-board` 那链上跑，drill 里就真的出现
   `T02C3.20000` 刀下的 3 个坐标，且与 `_mounting-holes.json` 的三条记录逐点一致。
   此前矩阵只证明「不一致」，现在证明「按正确路径跑就一致」，且注入器与规划器共享同一规划函数。

2. **合并注入没有破坏 EDA 既有孔，也没有写出重名 zip 成员。**
   旧产物的 NPTH 里本来就有 2 个 Ø0.6（TYPE-C 定位脚）。新文件 = 既有 2 个 Ø0.6 **保留** + 3 个 Ø3.2 追加，
   刀号 T01/T02 并存，`duplicate_members = 0`。`docs/MOUNTING-HOLES.md` §3 那两个坑（覆盖既有孔、重名条目）在真产物上未复现。

3. **新产物比旧产物"更干净"，但归因是混杂的 —— 不许记成我的功劳。**
   旧产物 `drill.duplicate` 警告：「同一孔位被登记了 41 次（声明 98 孔 / 唯一 57 孔）」，
   PTH 55 孔 + VIA 41 孔。新产物 PTH **14** 孔 + VIA 41 孔，该警告消失。
   但本次重建**同时跨过了两个变更**：
   - EDA 版本 `v4.1.111 → v4.1.126`
   - `scripts/pipeline3.js` sha `065ac792394c → 484db80212db`（体积 566154 → 574534 B）

   两个变量一起动，**无法分离**「41 个重复孔消失」是客户端导出行为变了还是流水线变了。
   我没有单独做 A/B，所以这条只能记为「观测到」，不能记为「修复了」。

4. **产物不是跨版本确定性的。** 同一设计、同一份设计 JSON，两次构建的字节数差得很明显：
   `Board.pdf` 547701 → 269765 B、`Board.step` 22323858 → 20677437 B、`Gerber.zip` 72344 → 69259 B。
   同名同设计 ≠ 同产物。任何"拿旧产物的字节数当基线"的做法都会误报。

**附带读数（关于第 3 条闸门）**：`blocked-artifact-staleness` 的分母是 `out/` 里**最新 40 个目录（按目录 mtime）**。
新增一个产物会把最老的一个挤出窗口，所以阻断产物计数 18 → 17。
判据 ② 的转绿**不是**挤窗口效应：新产物确实是**最新可下单**（`generatedAt 2026-12-09T08:26:28Z`），
晚于最新阻断（`2026-12-08T03:09:27Z`）。但分母确实动了，读数变化要一起看。

## 3. 这不证明什么

- **不证明安装孔规划器正确**。只证明「这块板规划 3 = 文件 3」。孔位是否避开螺丝头/机械干涉、
  禁布圆是否真的接上了元件数据，本轮没有独立复核（那由 `test/mounting-holes.test.mjs` 覆盖）。
- **不证明这块板电气正确**。`fabcheck` 的 PASS 明确**不查**电气间距/短路/网表连通
  （见其 `scope.electrical` note）；本次 `drcLeafCount=0` 也只是 EDA 自报读数。
- **不证明 41 个重复孔消失是修复**（见 §2.3 的混杂归因）。也可能只是 fabcheck 不再报警。
- **不证明矩阵长期是绿的**。`/out/*` 在 `.gitignore` 里，全新 clone 没有产物 → 矩阵退 2（"没量成"），
  不是 PASS。这道绿依赖本机 `out/` 里存在这些产物。
- **不证明其他 14 块板的产物是新鲜的**。它们没被重建，只是"现存最新的那份恰好对得上自己的规划"。
  如果哪天某块板的规划变了而产物没重跑，同一条 NPTH 交叉核对会再红 —— 那正是它存在的理由。
- **没有改动任何判据**：`docs/FABCHECK-MATRIX-BASELINE.json` 未被我修改（工作区里它的 `M` 状态在本轮开始前就已存在）。

## 4. 写域自证

本轮只写了两处：

- `out\AI_ESP32_C3_最小系统_15pl29e-20261209-162111\**`（流水线自己写的产物）
- `out\_probe\rebuild\**`（本报告、`build-1.log`、`fabcheck-after.json`）

`git status --porcelain` 里的 tracked 改动（`docs/*`、`run-all.ps1`、`scripts/fabcheck.js`、`scripts/run-gates.mjs`、
`test/numbers-consistency-adversarial.mjs`）在本轮开始前的快照里就已存在，与本次重建无关；本 worker 未写入。
