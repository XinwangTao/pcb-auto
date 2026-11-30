# 原理图自动布局：SOTA 是怎么做的（2026-11-30 调研）

> 为什么要写这份：本仓库的原理图排版被用户连续判定「还是太差」。
> 之前每一轮都在**自己发明**布局算法（行式装箱 → 功能块 → 信号流分层），
> 每次都只是逼近，因为没去看别人已经把这件事做到了什么程度。
> 这份文档记录**已发表/已开源的最好实现**，以及本仓库与它们的**具体差距**。

## 一、找到的四个实现（按相关度排序）

| 项目 | 形态 | 关键贡献 |
|---|---|---|
| **diagen** · [github](https://github.com/Chaoos-404/diagen) | 开源 Python（GPL-3.0-or-later），stdlib-only | 唯一一个把**完整七步流水线**写清楚的实现，且每个规则都解释了「为什么这样画」 |
| **Weave** · [arXiv:2607.03835](https://arxiv.org/abs/2607.03835) | 单文件无依赖转换器 | Sugiyama 分层 + **往返连通性证书**：把生成的图重新解析回网表逐网比对，只有两个划分完全相同才判「正确」（不是相似度） |
| **AMSchem** · [arXiv:2611.12333](https://arxiv.org/abs/2611.12333) | 无训练的 verifier 引导 agent | 把「视觉计划」（DrawingIntent）和「可执行几何」（SchematicIR）**分开**，配确定性校验器（器件保全 / 引脚-网一致 / 几何正确） |
| **SINA** · [arXiv:2607.01609](https://arxiv.org/abs/2607.01609) | 图像→网表 | 96.67% 准确率；专门处理「交叉线 vs 连接点」的区分 |

补充：**CircuitLM**（[arXiv:2601.04505](https://arxiv.org/abs/2601.04505)）用 `CircuitJSON` +
确定性 ERC 引擎；**OmniSch**（[arXiv:2604.00270](https://arxiv.org/abs/2604.00270)）是
1854 张真实原理图的基准（说明「原理图可读性」已经是可测量的研究课题）。

## 二、diagen 的七步流水线（这份文档的主体）

> 原文：`diagen/layout.py` 的模块 docstring + `README.md` 的 How it works。
> **算法思想可以学，代码不能抄**（GPL-3.0-or-later 有传染性）。

### 1. 两端件定向 —— 本仓库完全没做的一条

> A part between a signal net and a rail **hangs vertically** (a "shunt");
> a part between two signal nets **lies horizontally in the signal path**
> (a "series" part).

也就是：
- **一端接电源/地、一端接信号 ⇒ 竖放**（旁路电容、上拉/下拉电阻、负载电阻）
- **两端都是信号 ⇒ 横放**，且**落在信号路径上**（串联电阻、耦合电容、限流电阻）

这条规则是「像不像教科书原理图」的分水岭。本仓库现在把**所有**无源件
一律竖排在 hub 右侧 —— 串联电阻和旁路电容长得一模一样，读不出信号怎么走。

### 2. 分组（node = 锚件 + 卫星）

> Parts that belong together become one layout node: parts in parallel with
> it, feedback parts across an amplifier or gate (plus the shunt hanging from
> the feedback junction in a non-inverting amplifier), and shunts stacked on
> a transistor's collector/emitter/drain/source.

本仓库的「hub + 卫星」是这条的**简化版**，但漏了「并联」和「反馈」两种绑定。

### 3. 分层（Sugiyama）

> a Sugiyama-style layered layout. Edges come from **driver pins**
> (gate/op-amp outputs, input ports), or for passive nets from **BFS distance
> from the sources**. Cycles are broken by DFS, and the ranks are assigned by
> longest path.

关键：**层号来自图的驱动关系，不是网络名**。
本仓库现在按「网络名语义」定列（`MIC_` → 麦克风列），这在
**有明确信号链**的板子上还行，但一旦网络名不规范就直接退化。

### 4. 层内排序 + y 坐标 —— 本仓库最缺的一块

> Order nodes inside each column (**barycentre sweeps**, optionally Sugiyama
> crossing reduction with **virtual points for long wires**) and pick y
> positions that **straighten wires** (weighted median targets, resolved with
> **isotonic regression** so nodes never overlap).

两个具体算法：

- **交叉最小化**：barycentre 扫描 + **转置**（相邻交换，只要交叉变少就保留）；
  跨列的长线在中间列插**虚拟点**参与排序，然后**只有当交叉数真的变少才采纳**。
- **y 坐标**：每个节点取「相连引脚 y 的加权中位数」作目标，
  然后用**保序回归（pool-adjacent-violators，PAV）**求最近的一组
  满足「不重叠 + 最小间距」的 y —— 这是**精确解**，不是贪心。

> 原实现还有一条很聪明的话：`_wmedian` 在**完全平手**时取离当前值最近的那个，
> 而不是取平均 —— 平均会和两边都对齐不上，留下两个折角。

本仓库现在是「块竖着摞、列内居中」，所以导线必然大量拐弯。

### 5. 布线：栅格 A*（带朝向）

> grid A* over **(point, heading)** with bend and crossing costs; the
> heuristic counts the bends a route cannot avoid, which keeps the search
> narrow. Nets are routed as **trees with T-junction dots**.
> Hard rules: never through a body or label, **never along another net**,
> **cross only at right angles**, **never turn or join on another net's wire**.

「永远不要与另一条网平行/共线」和「只能直角交叉」正好对应
本仓库从官方 API 文档推出来的那两条（交叉不连通、共线会并网）。

### 6. 局部搜索

> neighbouring parts in each column are **swapped one pair at a time** and the
> circuit is **re-routed**; a swap is kept whenever the routed drawing scores
> better (**wire length, bends, crossings, area**). The search runs from
> **several starting layouts** ... The search budget is a number of **trials,
> not seconds**, so a netlist gives the same drawing on every machine.

确定性预算 = 同一份网表永远画出同一张图。本仓库现在没有搜索。

### 7. 渲染

> one primitive list, two back ends, so the SVG and the TikZ always match.

## 三、Weave 的「往返证书」—— 本仓库应该照抄的验收方式

> the generated schematic is **re-parsed into a netlist and compared, net for
> net, against the input**. A result is reported as correct only when the two
> partitions are **identical**, giving a **binary correctness certificate**
> rather than a similarity score.

本仓库的 `netMismatches` 已经是同一个东西（逐脚比对 `want` / `got`），
这一条**已经做对了** —— 2026-11-30 就是靠它抓到 U1.19 短接到 SW_BTN3。
区别只是：Weave 把它当成**唯一**的通过判据，而不是附加检查。

## 四、本仓库的具体差距（按「值不值得做」排序）

| # | 差距 | 现状 | 影响 | 工作量 |
|---|---|---|---|---|
| 1 | **两端件定向**（shunt 竖放 / series 横放） | 全部竖排在 hub 右侧 | 读不出信号走向 —— **这是「看起来不像专业图」的第一大来源** | 中 |
| 2 | **y 坐标优化**（加权中位数 + 保序回归） | 列内垂直居中 | 导线大量拐弯 | 中 |
| 3 | **交叉最小化**（barycentre + 转置） | 无 | 交叉多 | 中 |
| 4 | **分层改用驱动关系** | 按网络名语义 | 网络名不规范就退化 | 小 |
| 5 | **栅格 A\* 布线** | 参数化 L/Z + 通道 | 覆盖率 15/20 | 大 |
| 6 | **局部搜索**（交换 + 重布 + 打分） | 无 | 差最后 20% | 大 |
| 7 | 往返证书 | 已有 `netMismatches` | —— | 已完成 |

## 五、结论

本仓库之前每一轮的失败模式是**同一个**：在「摆方块」这一层做优化
（装箱 → 分组 → 分列），而 SOTA 的观感来自**另外三件本仓库没做的事**：

1. **器件朝向承载语义**（串联/并联一眼可辨）
2. **导线优先直**（y 坐标是解出来的，不是居中出来的）
3. **交叉数是被最小化的目标**，不是副产品

这三件都不需要换 EDA、不需要新 API，只改 `planSchematicLayout` 的纯函数部分。

## 参考

- diagen（算法描述最完整，GPL-3.0-or-later，**只学思想不抄代码**）：
  https://github.com/Chaoos-404/diagen
- Weave（Sugiyama 分层 + 往返证书）：https://arxiv.org/abs/2607.03835
- AMSchem（DrawingIntent / SchematicIR 分离 + 确定性校验器）：https://arxiv.org/abs/2611.12333
- SINA（交叉线 vs 连接点判定）：https://arxiv.org/abs/2607.01609
- CircuitLM（CircuitJSON + 确定性 ERC）：https://arxiv.org/abs/2601.04505
- OmniSch（原理图理解基准，1854 张）：https://arxiv.org/abs/2604.00270
- 本仓库已有的原理图量具：`test/sch-layout-gate.mjs`、`test/sch-corpus-gate.mjs`、
  `test/sch-wire-route-gate.mjs`、`test/sch-quality-gate.mjs`（R1–R12）
