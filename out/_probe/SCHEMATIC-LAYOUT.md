# 原理图排版：把「猜」换成「量」

> 实测 2026-11-29。分母：`designs/*.json` 共 **39 个真实设计**，配
> `test/fixtures/symbol-geometry.json` 里从 EDA 实量的 **31 种符号几何**。
> 每个数字都能用 `node test/sch-corpus-gate.mjs` 复算。

## 这一轮做的事：先量，再改

上一轮我按「猜的尺寸」调排版。这一轮先把真值量出来（`sch_Primitive.getPrimitivesBBox()`）：

| 量什么 | 实测值 |
|---|---|
| A4 图框 | `0..1170 × 0..825` 单位（1 单位 = 0.01 in） |
| netflag 图元 | **10 × 21** 单位，相对锚点向外 ~20，**且不随任何缩放变** |
| 0603 元件体 | 21 × 17 单位 |

## 三个改动

### 1. 边距公式错了（这条影响最大）

原来写 `(STUB_BASE + FLAG_LEN) * s` —— 把**标志**也乘了缩放。但标志是固定尺寸图形：

| padScale | 旧公式 | 正确公式 | 后果 |
|---|---|---|---|
| 1.0 | 54 | **40** | 旧公式白占 35% 面积 |
| 0.3 | 16 | **26** | 旧公式标志必然压到邻格 ⇒ 密集板看起来乱 |

正确形式：`STUB_BASE * s + FLAG_EXT`（只缩放「引脚到标志之间那段短引出」）。

### 2. 装填改成 FFD（First-Fit Decreasing）

行高必须在**创建时**定死 —— 已按高度降序，第一个放进去的就是该行最高的。
上一版放置后再 `row.h = max(...)`，把后面所有行的 yTop 算错，行与行重叠。
FFD 让「小件去填前面的缝隙」：v6a 的 padScale 从 0.26 提到 **0.5**。

### 3. 删掉「自动换图幅」的死代码

两条路都验证过是死路，代码不该假装能改纸张：

- `modifySchematicPageTitleBlock` —— 返回 `true`，但**连 `Company` 文本都没变**
  （用 `PROBE_<时间戳>` 验过），是彻底的空操作；
- `createSchematicPage` —— **四种参数形状全部返回 `undefined` 且页数不变**。

所以 A3 与多页都做不了，排版必须在 A4 内解决。

## 第四个改动：栅格对齐（警告 132 → 2）

跑 `sch_Drc.check()` 拿到 132 条警告，其中 **130 条是 `NETOBJECTONGRID`**。
查 DRC 条目的 `primitives` 字段 —— **报的是元件**（U1@536, R1@92, U2@385…），
而引脚坐标（476/724/714/704）都是 10 的倍数：

> **符号在栅格上，我排的元件位置不在。**

原理图必须栅格对齐：既看着乱，也让「对齐」这件事只能靠手拖。

修法：`GRID = 10` + `snap()`。两个坑：

1. **吸附后要夹回边界**：`Math.round` 向上取整，贴边的单元会被推出图框
   （实测吸附后 U1/U2/USB1/H1 跑出界）。宁可少吸一格。
2. **引出长度也要取整**：`padScale=0.45` 时 stub=9，标志锚点就落在栅格外。

真跑验证（同一设计、同一轮）：

```
改前  schDrc: {errors: 0, warns: 132, rules: [NETOBJECTONGRID, ATTRMATCHCODE, CHECKFLOATPIN]}
改后  schDrc: {errors: 0, warns: 2,   rules: [ATTRMATCHCODE, CHECKFLOATPIN]}
```

`NETOBJECTONGRID` 130 条全消失。同轮 `outside: []` · `connect 55 条 wireFail 0` · `netMismatches: []`。

闸门新增一条**离线可查**的断言：所有排出来的元件坐标必须是 GRID 的倍数 ——
不用等跑完一轮 EDA 才知道有没有离栅。

## 结果

| | |
|---|---|
| A4 物理可行的设计 | **32 / 39**，全部**零溢出零压缩** |
| 单个符号超过 A4 可用高度 60% | 7 个（RP2040 系 75%）——图纸物理约束 |
| A4 超容量（已登记） | **1 个**（v6a 36 件） |

**v6a 为什么排不下**（可复算）：最高的两个符号 356 + 210 单位，加上行距已超过
A4 可用高 716 的可用部分；且右下标题栏禁区（`x>661` 处地板抬到 `y=210`）使第二行
右侧不可用。**面积利用率 66.3% 仍排不下 ⇒ 缺的是图纸尺寸，不是装填效率。**

## 闸门

| 闸门 | 断言 | 钉住什么 |
|---|---|---|
| `test/sch-layout-gate.mjs`（第 25 关） | 26 条 | 24 件零溢出 · 36 件如实报溢出（不静默丢件） · 分组 · 退化输入 |
| `test/sch-corpus-gate.mjs`（第 26 关） | 16 条 | **39 个真实设计** · 物理可行性分类 · 超容量登记表 · 名单不许腐烂 |

「超容量登记表」不是白名单豁免：它要求**溢出项条数 == 语料中存在的登记项条数**，
且登记项一旦不再溢出就报「名单腐烂」。每条都带可复算的原因。

## 第五个改动：两点网络画真实导线（覆盖率 18%，价值有限）

原来一张 20 件的板子有 **55 个网络标志**铺满全图 —— 那是网表视图，不是原理图。

导线最危险的失败方式是**压到别的网络的引脚 ⇒ 短路**，而这种错在真机上只表现为
「网表对不上」。所以 `routeWires()` 抽成**纯函数**：先算 L/Z 型路径，
逐段检查「不穿任何元件本体」「不与别网线段相交」，全通过才画。
新闸门 `test/sch-wire-route-gate.mjs`（12 条）离线钉住：不穿元件 · 不交别网 ·
栅格对齐 · **走不通回落、不丢引脚**。

真实构建：

```
schWiring     {"nets": 11, "wires": 2, "flags": 51, "pts": 3}
netMismatches []                     ← 没有短路
schDrc        {"errors": 0, "warns": 2}
退出码 0
```

**诚实结论：11 条网络只有 2 条走通（55 → 51 个标志），覆盖率 18%。**
原因是严格避障 —— L 型路径只要穿过任何元件本体就放弃，
而元件排成一行时，非相邻元件的 L 路径必然横穿中间那些元件。

要提高覆盖率需要**通道布线**（走行/列之间的空隙），是另一个量级的工程。
这一版的价值是「建立了安全的路由基础设施 + 离线可验的碰撞判据」，
**不是**「原理图现在有导线了」。

## 第六个改动：元件值真正显示出来了（20/20）

**缺陷**：原理图只有位号（J1/U1/C1），**没有值**（10uF/1k）。
没有值的原理图**不能用来装配** —— 这比「有没有导线」更要紧。

**根因是两件事叠在一起**：

1. `Value` 属性图元的 `valueVisible` 是 `null`；
2. **查询时机不对** —— 在 `log('placed')` 之后查，此时 `waitForPersistReady`
   还没跑完，`sch_PrimitiveAttribute.getAll()` 返回 **0 条**。

**修法**：把「显示元件值」挪到 `waitForPersistReady` + `sleep(1200)` **之后**，
再 `openDocument` + `waitForDocumentReady` + `sleep(1500)` + 重试。

签名只有一种形状有效（文档没写，试出来的）：

```
modify({ primitiveId, valueVisible: true })      → undefined，不生效
modify({ ...整个属性对象, valueVisible: true })   → undefined，不生效
modify(primitiveId, { valueVisible: true })      → 返回对象，生效 ✅
```

**实测（真实构建）**：

```
attrProbe    {"attempt": 1, "total": 893,  "valueAttrs": 20}
valueVisible {"total": 20, "shown": 20, "already": 0, "failed": []}
netMismatches []
schDrc       {"errors": 0, "warns": 2}
```

20/20 全部显示，0 失败；第二次尝试 `already: 20`（幂等）。

### 这一轮的三个自伤（都记下来）

1. **回退时删多了** —— 把 `const routed` / `pinGeo` / `findPinCtx` / `STUB_BASE` /
   `allPins` / `allBoxes` 的声明一起删了，连续三次构建报 `xxx is not defined`。
   教训：用「起止锚点切片」删代码时，**必须先打印切片内容确认边界**。
2. **把「已建好工程上的探针」当成验证** —— 假验证，那时属性早已落盘。
3. **EDA 环境在十几轮构建后退化**（`no parts placed`），
   需要杀进程 + 清 `.pipeline.lock` 才能恢复。

## 三个确认不可用的 EDA 接口（别再试了）

这一轮把「看起来能用」的接口逐个试到底，三个都是**声明存在、实际未实现**：

| 接口 | 返回值 | 影响 |
|---|---|---|
| `dmt_Schematic.modifySchematicPageTitleBlock` | `true`，但**连 `Company` 文本都没变**（用 `PROBE_<时间戳>` 验过） | 改不了图幅 ⇒ 只能用 A4 |
| `dmt_Schematic.createSchematicPage` | 四种参数形状全部 `undefined`，页数不变 | 做不了多页 |
| `sch_SourcePin.setNoConnect` | `{ok:false, code:INTERNAL_ERROR, message:"该接口尚未实现"}` | 标不了 No-Connect |

第三条的后果：NC 引脚无法标记，`sch_Drc` 会一直报 `CHECKFLOATPIN`。
当前 DRC 是 **0 error / 2 warn**，两条 warn 都是这类：

- `CHECKFLOATPIN` —— U1（SHT30）的 1/4/6/7 脚**确实没有连接**，本该打 × 标记；
- `ATTRMATCHCODE` —— C1/C5 的属性与库不一致（不影响连通性）。

**这不是「没做」，是「做不了」。** 记在这里，省得下一个人再试一遍。

## 仍然没做的

- **真实连线**：每个引脚靠网络标志连通，不是画导线到对端。需要布线 + 避让。
- **多页 / 大图幅**：EDA 未暴露纸张尺寸 API，`createSchematicPage` 也未通电。
  这是**芯片级**的限制，不是本仓库能绕过的。
- **A4 容量**：36 件以上 + 大符号的设计在 A4 上必然紧。要真正解决只能等 EDA 开放纸张 API。
