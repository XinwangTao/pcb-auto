# 布板质量的代理量具 · Note 74 的 11 条原则怎么落地

> **边界声明（先读这一段）**
> 本页对应的原文是 Near Field Notes · Note 74「How an AI agent places a board」，
> 原文自己写着 **「Nothing on this page was measured on a bench」**。
> 本仓库的读数同样**只是文件层面的代理指标**：从 `PnP.csv` 的器件中心、`Gerber.zip` 的板框、
> 网表的连接三元组和 `SIZES` 表算出来的几何量。
> 它**不构成电气 / 热 / EMC 结论**，**不构成「可以下单」**，也不等价于「布线能布通」。
> 可下单的唯一权威是 `fabcheck` 的退出码（见 [AGENTS.md](../AGENTS.md) 三条不许）。

实现：[core/place-audit.mjs](../core/place-audit.mjs)。验证：[test/place-audit-gate.mjs](../test/place-audit-gate.mjs)。
量具本身不做「通过 / 不通过」判定（只输出读数）；它**从不产生 exit 1**：
量到了 → exit 0，缺输入 / 缺依赖 → exit 2 + 稳定 `error.code`。

## 怎么跑

```bash
# 闸门（含手算真值、独立 Prim 复算、暴力求交、闸门能红的证明）
node test/place-audit-gate.mjs

# 量一个目录（<DIR> 替换成 out/<name>-<date>-<time> 或 examples/d1）
node --input-type=module -e "const m=await import('./core/place-audit.mjs');const r=await m.placeAudit({dir:'<DIR>'});console.log(JSON.stringify(r.metrics.crossings), JSON.stringify(r.metrics.shuffledBaseline))"
```

下面是表中「命令 A」的完整写法（把 `<DIR>` 换成目录）：

```bash
node --input-type=module -e "const m=await import('./core/place-audit.mjs');const r=await m.placeAudit({dir:'<DIR>',includeEdges:true});console.log(r.metrics.mstLengthMm.total, r.metrics.crossings.count, r.metrics.shuffledBaseline.crossingsMedian, r.metrics.decoupling.median, r.metrics.fill.courtyardSumMm2, r.inputs.boardOutline.areaMm2)"
```

`includeEdges:true` 会把每网 MST 的每条边两端坐标带进输出（闸门复核用；默认关闭，信封更小）。

## 11 条原则：落地方式与未测部分

| 原则（Note 74） | 本仓库怎么落 | 可复跑的命令 | 数据来源 | 没测的部分（为什么） |
|---|---|---|---|---|
| 1 · Blocks first：布板前先有粗块划分 | `not-checked`。产物目录里没有「块计划」这一层，量具不发明一个 | — | — | 没有块划分文件就没有判据；检查它需要一个「区域预算」输入，而本仓库目前不产出这个输入 |
| 2 · Does it fit：courtyard 面积 ÷ 板面积 | `metrics.fill`：`courtyardSumMm2 / boardAreaMm2`，并按命中/未命中给分母 | 命令 A | `PnP.csv` 中心 + `SIZES` 碰撞盒（mil→mm）+ `GKO` 板框 | 分子只含命中 `SIZES` 的器件（`courtyardRatioComplete=false` 时是**下界**）；板框面积是**外接矩形**（`areaKind:bbox`），异形板会偏大；「按原理图页分组给预算」没做（产物里没有页分组） |
| 3 · 三分法：大件手摆 / pattern / grid placer | `not-checked` | — | — | 这是布局**策略**；产物看不出器件当初由谁摆的，没有 placer 日志就没有判据 |
| 4 · Pull-in pass：小件挪到使该网 MST 最短的空位 | `not-checked`（只测量，不改坐标） | 命令 A 读当前摆法的 `metrics.mstLengthMm` | `PnP.csv` 中心 | pull-in 是**会写盘的重布局步骤**；只读量具不执行写操作。「省 ≥3mm 才挪」的阈值也没有在产物里留下记录 |
| 5 · 去耦电容必须最靠引脚 | `metrics.decoupling`：同网（不含地网）的 电容↔IC 中心距，给 `median`/`worst`/`denominator` | 命令 A | `PnP.csv` 中心 + 网表连接 | 是 **center→center**，不是 pad→pin（本输入没有逐引脚坐标），所以**不能**与原文的 6.8mm→1.8mm 直接比较 |
| 6 · 布局前读数据手册 layout 章节 | `not-checked` | — | — | 本机没有 datasheet→布局注记的对齐器；注记是散文，无法与坐标机械对上 |
| 7 · 两个代理指标：短 + 不交叉（随机打乱器件当基线） | `metrics.mstLengthMm` + `metrics.crossings` + `metrics.shuffledBaseline`（自带 mulberry32，固定 seed `[1,2,3]`） | 命令 A | `PnP.csv` 中心 + 网表；基线=同一批中心的随机重排 | 交叉只数**不同网 MST 线段内部真穿越**；不分层、不计线宽 / 禁布区 / 过孔。基线是「打乱中心点」，因为本输入只有中心点 |
| 8 · 短与不交叉不总同向，两个都要报 | 两项**分开输出**，不做加权合并 | 命令 A | 同上 | 没有合成单一分数（有意为之：合并就会掩盖「让通道」这类取舍） |
| 9 · 布局前先要这些量具 | 这就是本量具本身：MST / 交叉 / 去耦 / 填充 / 密度 | 命令 A | 上述全部 | 量具能给出的只有这几项；「每个都是短脚本」的覆盖面取决于输入里有坐标的那部分 |
| 10 · 布线前人看布局 | `not-checked` | — | — | 「人看」不可自动化；本页只提供让注意力有落点的读数，不替代眼睛 |
| 11 · 板子变了就重新想周边 | `not-checked` | 旁证：`inputs.boardOutline.mismatchMm`（声明尺寸 − Gerber 板框） | `_design.snapshot.json` 的 `boardWidthMil/HeightMil` + `GKO` | 量具只报「声明与成品不一致」这个边界量，**不判定**「有没有重想周边」；后者是流程纪律 |

## 口径（每一个数都要能回答「分子 / 分母是什么」）

| 量 | 分子 | 分母 | 备注 |
|---|---|---|---|
| `nets.total / signal / analyzed` | 网数 / 信号网数 / 实际分析的信号网数 | — | 电源/地按**判据**排除：网名正则 **或** 连接点数 ≥ `max(8, ceil(0.3 × 器件数))`；被排除的名字全部列在 `excludedPlanes` |
| `mstLengthMm.total` | 各信号网 MST 直线长度之和（center→center） | `byNet` 与 `netNodes` 的器件数 | 不是走线长度 |
| `crossings.count` | 不同网 MST 线段内部真穿越的对数 | `denominators.segments` / `denominators.netsAnalyzed` | 端点相接、共线重合都**不计入**；共线另记 `collinearOverlaps` |
| `shuffledBaseline.ratio` | 实际 `crossings.count` | 基线交叉数中位数（3 个 seed） | 中位数为 0 时为 `null`（不是 0，也不是无穷） |
| `decoupling.median` | 同网（不含地网）电容↔IC 中心距的中位数 | `denominator` = 配对数 | 分母 0 时中位距不存在 |
| `fill.courtyardRatio` | 命中 `SIZES` 的器件碰撞盒面积和（双面合并） | 板框外接矩形面积 | `courtyardRatioComplete` 说明是否全覆盖；`missingSizes` 列出未命中器件 |
| `fill.maxCellFill / cellsOver80pct` | 每格被 courtyard 覆盖的面积比 | 格面积（目标 5mm/格，nx/ny 夹到 4..16） | 大于一格的器件会把该格填到 1.0，那是「被这件完全盖住」，不是板子塞满 |

**中心口径的已知失真**：多引脚连接器 / 多脚 IC 的所有网都被压到同一个中心点。
同一对中心承载多条网时，这些线段完全重合（记为 `collinearOverlaps`，不计 `crossings`），
所以交叉数会**低估**这类结构；MST 总长会把同一对中心按每网各算一次。
这是「没有引脚坐标」的直接后果，写在这里而不是藏起来。

## 本次实测读数（单一样本，不是语料统计）

测于 **2026-12-07T08:58:05Z（= 2026-12-07T16:58+08:00）**，样本是这一份产物目录：
`out/AI_闭环步进驱动板_58pha76-20261207-162230`（`_run.json.ok=true`，58 个器件 / 210 个连接）。
分母为什么可变：`out/` 会被 `cleanup.ps1` 清理，且这份数字只代表**这一块板**，不代表任何通过率。

| 读数 | 值 | 分母 |
|---|---|---|
| 板框（GKO 外接矩形） | 126.365 × 71.12 mm = 8987.079 mm² | 1 个板框 |
| 声明 vs 成品板框差 | 宽 +25.273 mm、高 0 mm | 1 次比对（成品被撑大，声明没跟上 —— 这正是原则 11 的旁证） |
| 网 | 56 个；信号 53；实际分析 53 | 56 个网（排除 `3V3`/`GND`/`VM`） |
| MST 总长（center→center） | 1985.949 mm | 53 个信号网 / 76 条 MST 边 |
| 交叉数 | 45 | 76 条 MST 边两两比；共线重合另记 56 |
| 打乱基线交叉数 | 282 / 444 / 370（seed 1/2/3），中位 370 | 3 个 seed，58 个中心重排 |
| 实际/基线 比 | 0.122 | 45 ÷ 370（基线中位） |
| 去耦中位距 | 28.033 mm（最差 71.755 mm，C1→U2 的 `VM`） | 51 对 电容×IC（center→center） |
| courtyard 占比 | 631.752 / 8987.079 mm² = 0.0703 | 命中 `SIZES` 的 32 / 58 个器件 —— **是下界** |

`examples/d1` 是**退化样本**：只有 1 个器件、2 个网（`GND`/`VDD`），按电源规则全被排除，
所以它的 MST / 交叉是 **0/0（无可分析信号网）**，不是「0 交叉的完美布局」。
闸门对 `d1` 只验信封完整性；数值真值验在闸门内自建的合成夹具（坐标手算）上。

## 闸门怎么证明自己不是恒真

`node test/place-audit-gate.mjs` 用**另一条实现路径**核对：独立 Prim（O(n²)，与模块的 Kruskal 不同）、
暴力两两线段求交、以及自建合成夹具（板 25.4×15.24mm、8 器件、手算 MST 51.3083mm / 交叉 4）。
并故意篡改中间量（MST 总长 ×2、交叉数 +1、单网 MST ×2、少一个 seed、少一条 notChecked、
少列一个被排除网），断言判据分别变红。
退出码：0 通过 / 1 发现失败 / 2 环境问题（`out/` 里没有可用的已完成目录等）——
**2 不是通过**，它表示这次没能测。
