## 9.7 · 一次错误归因的完整复盘：我把路由超时当成了「禁区有害」

这一节记录一个**我自己犯的、方向完全错误、但数字确凿的结论**，以及它怎么被发现。
它的价值高于被它推翻的那个「改进」。

### 事情经过

第 5 版我给 `esp32-usbc` / `esp32-usbc-esd` 补了 `_antennaKeepout`（高 224 mil）。
依据是「`y1 = cy ∓ back` 在 8 个手工配置上 8/8 复现」。首次构建后拿到：

| 产物 | 禁区 | DRC 叶子 | 净空带内铜 |
|---|---|---|---|
| 211552 | 无 | 4 | — |
| 231232 | 有 | **125** | 152 |

于是断定「224 mil 带子让 DRC 叶子涨 31 倍」，写进注释、写进闸门阈值
（「高度 > 64 mil 需 A/B 证据」），**并据此回退了那两个设计**。

### 推翻它的证据

第二次构建（**同样的禁区、同样的盒子坐标**）：

| 产物 | 禁区 | `routeState` | DRC 叶子 | 净空带内铜 |
|---|---|---|---|---|
| 231232 | 有 | **TIMEOUT** | 125 | 152 |
| 233329 | 有 | completed | **4** | **0** |

同一个配置，一次 125 叶子、一次 4 叶子。**混淆变量就明写在
`_run.json.gates.routeState` 里：231232 的路由超时了**（535s vs 253s）。

全库统计坐实了这一点（分母 = `out/` 里带 `routeState` 的 **246** 个产物，
2026-12-07 扫描）：

| `routeState` | 份数 |
|---|---|
| completed | 214 / 246（87.0 %） |
| TIMEOUT | 22 / 246（8.9 %） |
| null | 4 / 246 |
| failed | 3 / 246 |
| budget / budgetNeverRan | 3 / 246 |

| 读数 | 值 |
|---|---|
| completed 的 DRC 叶子中位数 | **0**（n=213） |
| 非 completed 的叶子中位数 | **105**（n=29） |

**非 completed 样本的叶子数是 completed 的百倍量级。**

所以：
- 「禁区有害」是**错误归因**。233329 里禁区工作得**完美**（带内 0 铜、叶子 4）
- 我的回退也是错的，**已还原**
- 基于该错误前提写的「高度 > 64 mil 需 A/B 证据」判据**已删除**

而讽刺的是：我第 5 版在 `why` 字段里自己写过
「首次构建后应核对 `intruders` / `padsInBox` / `overhangMil` 三项全 0」——
实测那三项**确实全 0**（`intruders=[]`、`padsInBox=0`、`overhangMil=19`），
板子却「看起来更差」。**「三项全 0」不足以证明禁区无害**，
因为它只查「有没有器件/焊盘落在带内」，不查「带内有没有走线/铺铜」。
后者是 `fabcheck` 的 `antenna.keepout.copper` 在查。

### 落地的新判据：`test/ab-comparability.mjs`

判的不是禁区，而是**做 A/B 的前提条件**：

1. 报出 `routeState` 分布与「completed vs 非 completed 的叶子中位数」
2. 危险情形（**精确条件**）：`routeState != completed` **且** `drcLeafCount === null`
   （DRC 从未测量）**且** `fabcheck` 判可下单

实测命中 **2 个已声明样本**（`AIGLASS_HeadEnd_PWR_V0-20261129-184026`、
`ESP32S3_Wireless_Mic-20261126-134738`）：路由失败、恢复失败、DRC 从未测量，
而 `fabcheck` 说可下单。这违反契约第 3 条（读不到输入必须 exit 2 或报红）。

### 两条值得一提的方法教训

**一、`!r.recovered` 是死代码，已删。** 我最初以为必须排除
`routeRecovered=true` 的样本（它们超时后恢复了，可下单是合法的）。但实测
（分母 246）：`recovered=true` 的 7 个样本 `leaves` **全是 0**，没有一个是 `null`，
所以 `leaves === null` 已经把牠们排除了。那条条件在任何输入下都不改变结果。
反向证明的注入也因此抓不到它 —— **一个无法失败的条件不是防线，是错觉**。

**二、`git checkout` 回退前必须确认归因。** 我基于 n=1 的对比就回退了两份设计文件，
如果没跑第二次构建，这个错误会永久留在仓库里，而且带着「实测证据」的外观。

### 复算

```powershell
node test/ab-comparability.mjs                  # routeState 分布 + A/B 可比性
python out/_probe/prove-ab.py                   # 2 处注入都会被 V 抓到
node out/_probe/compare-run-keepout.mjs         # 三个产物的对照
node out/_probe/check-recovered-redundancy.mjs  # 证明 !r.recovered 是死代码
```
