# DRC 断连/违规：为什么板子过不了，以及哪些原因是可修的

> 这份文档只回答一个问题：`fabcheck` 报 `drc.leaves.open` 的那些目录，**失败原因到底是什么**。
> 所有数字都带分母与测量时刻；复算命令附在每节末尾。

## 先说结论：47 个失败目录里，大部分是历史积压

按日期统计 `out/` 下同时具备 `_run.json` 的目录（`drcLeafCount === 0` 视为通过）：

| 日期 | 通过/总数 | 通过率 |
|---|---|---|
| 2026-11-25 | 7/7 | 100.0% |
| 2026-11-26 | 43/67 | 64.2% |
| 2026-11-27 | 2/5 | 40.0% |
| 2026-11-29 | 11/17 | 64.7% |
| 2026-11-30 | 20/26 | 76.9% |
| **2026-12-01** | **25/27** | **92.6%** |
| 2026-12-05 | 5/10 | 50.0% |
| 2026-12-06 | 0/1 | 0.0% |
| **合计** | **113/160** | **70.6%** |

测于 `2026-12-06T00:16`，分母 = `out/` 下有 `_run.json` 的 160 个目录（不含 `_probe`）。

**06-01 的 92.6% 是当前水平**，70.6% 是被 11 月的历史运行拖下来的。
换句话说：**拿 `out/` 的累计通过率当"现在的能力"会严重低估**，
而拿它当"要修 47 个 bug"也会严重高估工作量。

单看最常失败的设计 `ESP32S3_Wireless_Mic_V5`（失败 19 次 / 通过 51 次）更明显：

| 日期 | 通过/总数 | 通过率 |
|---|---|---|
| 2026-11-26 | 3/10 | 30.0% |
| 2026-11-27 | 1/2 | 50.0% |
| 2026-11-29 | 2/5 | 40.0% |
| 2026-11-30 | 20/26 | 76.9% |
| 2026-12-01 | 25/27 | 92.6% |

同一块板从 30% 走到 92.6% —— 期间落地的正是 `_copperVoids` 声明式禁布区一类的改动。
**这条曲线是"修复确实生效"的证据，也是"不要按累计失败数排优先级"的理由。**

复算：
```powershell
python - <<'PY'
import json,os,re,collections
byday=collections.defaultdict(lambda:[0,0])
for d in os.listdir('out'):
    p=os.path.join('out',d,'_run.json')
    if not os.path.exists(p): continue
    m=re.search(r'-(\d{4})(\d{2})(\d{2})-\d{6}$',d)
    if not m: continue
    lc=(json.load(open(p,encoding='utf-8')).get('gates') or {}).get('drcLeafCount') or 0
    k='%s-%s-%s'%m.groups(); byday[k][0]+=1; byday[k][1]+= (lc==0)
for k in sorted(byday): t,p=byday[k]; print(k,p,t,'%.1f%%'%(100*p/t))
PY
```

## 失败分两类，处置完全不同

用「覆铜前断连数」`connBeforePour` 和「最终叶子类型」`drcLeaves.byType` 分开：

### A 类：断连（`Connection Error`）—— 可修，已在修

`connBeforePour > 0` 说明**布线/缝合阶段就没连通**。典型样本
`AI_闭环步进驱动板_55p9fk4-20261205-171024`：`connBeforePour=165`，最终 165 个叶子。

而同一设计的通过运行 `...-164642`：`connBeforePour=0`。

### B 类：间距违规（`Clearance Error`）—— 大多是物理约束，不是 bug

V5 的 19 次失败里，**15 次 `connBeforePour=0`**（连接是好的），最终失败在间距：

| 违规对 | 出现次数（15 个样本） | 为什么修不掉 |
|---|---|---|
| `Hole × Hole` | 12 | 孔到孔，`need=11.811` / `cur=8.386`。都是**定位孔/槽孔**这类固定机械孔，`holePairNoVia` 实测 `near 79.64` —— 附近根本没有可调的过孔 |
| `Track × Slot Region` | 11 | MEMS 硅麦封装内部的声孔。**几何读不出来**（见下） |
| `SMD Pad × Track/Via` | 10 | 焊盘位置由器件决定，`clearanceUnclaimable` 明确说"两侧都不是 Via/Track ⇒ 缩孔环与缩窄/绕行环都不会处理它" |
| `Slot Region to Track` | 11 | 同上 |

`clearanceThinHopeless` 的实测值说明这类**不是调参能救的**：
`curW=10 / minW=6.5 / cur=1.46 / need=5.98 / gain=1.75` —— 即使把线缩到工艺下限也只能补 1.75 mil，够不到 5.98。
`clearanceCorridorNone` 同理：`reject: ["x:far1018","x:leg2_0","y:leg2_0","y:far963"]` 说明四个方向都没有可用走廊。

## MEMS 声孔：一个必须"声明"而不是"扫描"的几何

`Slot Region to Track` 里最顽固的那一个，是 MEMS 硅麦封装自带的开口：

- DRC 记为 `Slot Region to Track`，`clearDiag` 实测 `cur=0 need=11.811`（走线**压在**开口上）
- 它不是焊盘孔：全板 `holeTypes` 只有 `ROUND 8 / SLOT 4`，4 个 SLOT 都在 TYPE-C 那侧
- 它也不是 Fill：`idxSizes` 实测 `fill:0 pour:2 poured:2`
- `geoIdPrefix` 的原话：「前 16 位也不在图元索引里」

**结论：这段几何从 API 侧读不出来**，只能由设计文件声明。
落地方式是 `_copperVoids`（`pcb_PrimitiveRegion(layer=12, ruleType=[5,6,7])`），
`designs/mic-esp32s3-v5.json` 已声明 1 条，实测 `declared:1 / built:1 / ownerCheck:inside / padsIn:0`。

**这条已经解决了"走线压在开口上"，但没有解决全部间距违规** —— 残余的仍是上面表里的机械孔与焊盘约束。
不许把"声明过了"读成"这类违规已经清零"。

## 这一轮修掉的真 bug

### 1. 缝合线读不到 id 会中断整个网络，并留下不可追踪的铜

`stitchErr` 全语料 16 次，**全部是同一条消息**：
`Cannot read properties of undefined (reading 'primitiveId')`（5 个目录）。

报错里的键名是小写 `primitiveId`（不是 `getState_PrimitiveId`），说明抛出点在 EDA 自己的
`getState_PrimitiveId` 实现内部 —— 它读的内部状态是 undefined。

关键在于：**线已经画到板上了，失败的是"读它的编号"这一步**。旧代码把
`create` 和 `getState_PrimitiveId` 写在同一个 `try` 里，于是读 id 抛异常 →
进 `catch` → 紧接着 `break`，后果两层：

1. 该网络这一轮**后续断点全部放弃**
2. 这条线**没进 `stitchedIds`** ⇒ 下方「异网短路回滚」扫不到它

第 2 条更严重。本函数自己的判据写着「断路可修，短路会烧板」——
一条不可追踪的铜线留在一块要送厂的板上，正是最不该出现的。

修法：`create` 与读 id 分成两件事；读不到 id 就**把线撤掉**（先试对象自带 `delete`，
再按「同网 + 同层 + 两端点坐标」扫一层找回），记 `stitchUndoNoId`，然后 `continue`
到下一个断点。不中断循环，也不留不可追踪的铜。

### 2. 布线等待只看墙钟，不看进度

同一块板（d14，55 器件 / 204 连接）同一份引擎配置：

| 结果 | iter0 state | 耗时 | 画出走线 | 最终 |
|---|---|---|---|---|
| 通过 | `completed` | **95 s** | 1107 条 | DRC 0 |
| 失败 | `TIMEOUT` | **121.1 s** | **0** 条 | 165 个断连 |

全语料 `completed` 耗时上限 **99.1 s**（n=150），`TIMEOUT` 精确撞在 **120.3~121.0 s**
（极差 < 700 ms）⇒ 120 s 这个常数正好切在分布中间。

`getAutoJobStatus` 文档明写返回 `progress`（0-100）与 `partial`，并注明
「无需靠超时猜测状态」。**实测（EDA 4.1.111，45 s / 30 次采样）**：
返回字段只有 `['jobId','state','progress']` —— **`partial` 不存在**，
`progress` 是数字且会推进（`2 → 20`，随后在 20 上停 30 s+）。

一个反直觉但必须记的坑：**不能用"走线数增长"当进度**。
`cancelAutoJob` 是协作式取消，EDA 文档原话是「写回前被取消则已算出的几何不会落到画布」——
布线器**只在完成时把几何写回**，整个过程中走线数恒为基线。
用它判"卡住"会提前取消并把已算好的全部丢掉，**比原来更糟**。

因此落地的是：
- `progress` 写进 `route` 日志（含采样轨迹），让"被砍时跑到百分之几"成为可查事实
- 早停只在 `partial === true` 时允许；本版本拿不到 `partial` ⇒ 该分支**永不触发**，
  默认行为是**不早停**。拿不确定当证据去取消一个可能正在干活的作业是不可逆的

## 第三类：预算被排版搜索吃掉（`budgetNeverRan` / `budget`）

> **勘误（2026-12-06）**：本节初版把 264.7 s 记在 `netlistCheck` 头上，**那是错的**。
> `phase()` 记录的是**到达该阶段时的累计时间**，不是本阶段耗时。
> `netlistCheck @270.2s` 的含义是「到 netlistCheck 为止累计 270.2 s」，
> 那 264.7 s 花在它**之前**。下面是用逐条日志时间戳重新测出来的真实分布。

实测 `2026-12-06T09:35`（d14b，58 器件 / 210 连接，预算 530 s）：

| 阶段 | 累计 | 本段 |
|---|---|---|
| createBoard | 5.5 s | 5.4 s |
| placeParts | 7.7 s | 2.2 s |
| **netlistCheck** | **199.9 s** | **192.2 s** |
| pcbImport | 205.0 s | 5.2 s |
| autoLayout | 221.7 s | 16.7 s |
| autoRouting | 230.1 s | 4.9 s（**预算不足，一段没跑**） |
| export | 324.4 s | 47.7 s |

### 那 192 秒是什么：两次原理图排版暴力搜索

该段内逐条日志的时间戳（`+` 是距上一条的增量）：

```
symbolExtents   @  9.6s
schOrient       @104.0s   (+94.4s)   ← planSchematicLayout(A4)
schOrient       @200.8s   (+96.8s)   ← planSchematicLayout(A3)
paperCandidates @200.8s   (+0.0s)
```

两次调用 `planSchematicLayout`（一次 A4、一次 A3），**各约 95 s**。
`schPerf` 遥测（本轮新增）给出的剖面：

```json
{"n":58, "hubs":10, "satellites":10, "orphans":0,
 "tries":7392, "ms":50359, "perTryMs":6.813,
 "scales":14, "bgaps":12, "cgaps":11, "hasNets":true}
```

即：五层嵌套搜索 `2(center) × 2(rotate) × 12(bg) × 11(cg) × 14(scales) = 7392` 次
`attempt()`，每次 **6.8 ms**，单次调用 50 s，两次 100 s。

### 为什么这直接导致板子废掉

100 s 排版 + 47 s 导出 + 其他，把 530 s 预算压到布线时只剩 `left() < 240000`
⇒ 触发预算闸 ⇒ **7 个引擎变体一个都没启动** ⇒ 整板断连。

实测连续两次同板同一结局：
`...-010603`（`routeState=null / leaves=164`）、`...-093539`（`routeState=budget / leaves=163`）。
而同一设计在预算宽松时是 `ok=True / leaves=0`（`...-015656`）。

### 试过但没有用的方向（都实测过，别重试）

| 方向 | 实测结果 |
|---|---|
| 缓存 `cellOf`（纯函数，被重复算约 85 万次） | 41 设计闸门总耗时 9.67 s → 9.45 s，**仅 2.3%** |
| 优化 orphans 并查集（去掉内层 `new Set()` 分配） | 该板 **`orphans=0`**，这条路根本没走到 —— 对无 orphans 的板零收益 |
| 用合成 extents 离线复现 | 只要 1.5 s，而真实流水线 95 s，**百倍差异** ⇒ 离线测量会误导优化目标 |

结论：瓶颈不是 `cellOf`，也不是 orphans 聚类，而是 `attempt()` 内部**其余**部分
（组合段 / 摆位段 / 6.4b 的加权中位数 + 保序回归 PAV），平均每器件每尝试 117 µs。

### 已实施：`pinYOf` 建索引（7.0× 提速，等价性已证明）

剖面把 86% 指向 `packX` 段，真凶在其中 `pinYOf`：

```js
// 原实现：每次调用都线性扫全部连接，并逐条做 String() 转换
for (const c of (conns || [])) {
  if (String(c[0]) !== String(comps[i].des)) continue;
  if (String(c[2] == null ? '' : c[2]).trim() !== net) continue;
  const pin = (e.pins || []).find((q) => q.n === String(c[1]));
  ...
}
```

它在一个 attempt 里被调约 `2 × 卫星数 ≈ 116` 次，attempt 跑 7,392 次，每次扫 210 条连接：
**≈ 1.8 亿次迭代 + 等量 `String()` 分配**。

`pinYOf` 是 `(器件, 网络)` 的纯函数（只读 `ext / comps / conns / rotOf`），改为按当前
`ROTATE_SHUNT` 惰性预建索引（两种状态各一份），之后 O(1) 查表。

| 指标 | 原实现 | 索引后 | 倍数 |
|---|---|---|---|
| 单次 `planSchematicLayout` | 59,221 ms | **8,430 ms** | **7.0×** |
| `perTryMs` | 8.01 ms | **1.14 ms** | 7.0× |

**等价性怎么证明的（这一段比结论重要）**：
第一次验证时判据报 `d14b gap=40 → 32`，我据此认为改动破坏了排版并回滚。
复查发现 `designs/d14b-stepper-closed-loop.json` 在两次测量之间被**别的进程改过**
（未跟踪文件，10:11:07 的 mtime）—— **变的是输入，不是代码**。
换成「每次测量前后校验设计文件 sha256 不变」的判据后重测：

| 版本 | d14b gap | SCHGAP | SCHLAYOUT | SCHPAPER |
|---|---|---|---|---|
| 回滚后（基线） | 32 | 3 通过 / 1 失败 | PASS 30 | PASS 4 |
| 含索引 | 32 | 3 通过 / 1 失败 | PASS 30 | PASS 4 |

两次设计文件 hash 均为 `583E3AE1F4C3`，逐项一致 ⇒ 等价。

> **教训**：用会变的东西当判据，会得出「代码坏了」的假结论，并让人回退本来正确的改动。
> 等价性测量的第一件事不是比较输出，而是**钉住输入**。

### 效果：同一块板从「整段布线跳过」到「可打样」

`2026-12-06T10:19:20`（d14b，58 器件，含索引）：

| 指标 | 修复前（多次一致） | 修复后 |
|---|---|---|
| `drcLeafCount` | 159 / 163 / 164 / 211 | **0** |
| `routeState` | `budget` / `null` / `TIMEOUT` | **completed** |
| 实际启动的布线变体数 | 0 / 1 / 2 | **6** |
| `fabcheck` 退出码 | 1（阻断 1：`drc.leaves.open`） | **0 —— 可打样，0 阻断** |
| 总耗时 | 505–599 s | 448 s |

注意 `_run.json.ok` 仍是 `false`，但原因与布线无关：`mismatches=8`、`layoutState=null`。
**可下单性以 `fabcheck` 为准**（本仓库 AGENTS.md 第一条不许），该项已 PASS。

### 保留的遥测

`schPerf` 每次排版运行打一条：`{n, hubs, satellites, orphans, tries, ms, perTryMs,
scales, bgaps, cgaps, hasNets}`。它把「搜索规模有多大、单次多贵」变成可查事实 ——
没有它，这一轮就会继续在 `cellOf` / orphans 上做无效优化（实测各只有 2.3% / 0%）。

复算：
```powershell
python -c "import json;L=json.load(open(r'out/<run>/_log.json',encoding='utf-8'))['entries'];[print(x['s'],x.get('ms')) for x in L if x.get('s') in ('symbolExtents','schOrient','schPerf','PHASE')]"
```

## 相关文件

- 实现：`scripts/pipeline3.js`（`waitJobProgress` / `stitchGaps` 段）
- 交付物清单与 A/B 分类：[DELIVERABLES.md](DELIVERABLES.md)
- 想法是否被做到：[BRIEF-CHECK.md](BRIEF-CHECK.md)
