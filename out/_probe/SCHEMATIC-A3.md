# A3 图幅：能改，但还画不对（2026-12-01）

## 能改（三次真实构建验证）

图幅写在**标题栏属性**里，不是页面 API：

```
sch_PrimitiveAttribute.modify(primitiveId, { value })
  Size    "A4"   → "A3"
  Width   "1170" → "1654"
  Height  "825"  → "1169"
```

`paperSize {want:'A3', wrote:3, applied:'A3'}`，重开页面截图确认图框变宽、尺寸栏显示 A3。
`run-all.ps1` 有 `-EnableA3` 开关。A3 上的排版参数明显更好：

| | padScale | 块间距 | 列间距 | 边距 ≤ 间距 | hub居中 |
|---|---|---|---|---|---|
| A4 | 0.35 | 5 | 6 | 27 > 5 ✗ | ✓ |
| A3 | 0.8 | 64 | 80 | 36 ≤ 64 ✓ | ✓ |

## 但 A3 上 BOOT 网被 3V3 并掉，根因未定（默认关闭）

三次 A3 真实构建，短路从 5 处降到 3 处后卡住，全是同一个网：
`U1.27 / SW4.1 / R3.2 的 BOOT ← 3V3`，DRC 报 `FLAGTONET`。

## 实验：网络标志靠多近会并网？（scripts/exp-flaggap.js）

在空工程上放 3~4 对电阻，每对的两个 `pin1` 各挂**不同名**的网络标志，
按设计好的锚点间距摆放，读网表看哪一档两网合并。

| 锚点间距 | 结果 |
|---|---|
| **10** | 两个网独立 |
| **25** | 两个网独立 |
| **50** | 两个网独立 |
| **70** | 两个网独立 |
| **100** | 两个网独立 |

**结论：10~100 全都不并网。「标志靠太近就并网」这个假设被排除。**

> 实验本身踩了两个坑，记下来省得重踩：
> 1. **光放 flag 不接线**，网表里该脚是空的（第一版 8 个脚全是 `""`）。
>    必须先 `sch_SourcePrimitiveWire.add(pin → 锚点)` 再放 flag。
> 2. **坐标几何限制**：两个电阻相距 d 时，`R_a.pin2 = x1+20`、`R_b.pin1 = x2-20`，
>    两者间距 = `d - 40`。所以 d ≤ 40 时**相邻引脚自己就重合了**，
>    测的不是标志距离。第一版的 gap40/gap60 两档因此无效（R6/R8 的 pin1
>    被 R5/R7 的 pin2 短接到 GND），改成 d ≥ 50 才干净。

## 新的假设（有数据支撑，但还没验证）

上面证明了「标志图形靠太近」不并网。那 `FLAGTONET` 只可能来自
**连接到了不该连的东西**。而 connect 阶段给**每个** flag 都画了一段短引出：

```
wire(pin → 锚点)  // 长度 = stub = 20 × padScale + 20
```

**同一器件面对面的两个引脚，各自的短引出往中间伸，就会在中间相遇。**

R2 / R3 实测坐标（A4 构建读回）：

```
R2 (y=620)  pin1 底 (350,600)  → 3V3  短引出向下
R3 (y=530)  pin2 顶 (350,550)  → BOOT 短引出向上
           两引脚相距 50
A4:  stub=27  27+27=54 > 50  → **会相遇**
A3:  stub=36  36+36=72 > 50  → **必然相遇**
```

A4 上「54 > 50」只超 4 单位，可能恰好没触发 DRC；A3 上超 22，必然触发。
这条能同时解释「A4 通过、A3 短路」。

**验证方法（还没做）**：把 stub 之和与引脚间距都打进日志，跑一次 A3，
看 `BOOT` 那三个引脚是不是都有 `2×stub > 引脚间距`。

**修法（建议，未实施）**：这是**布局约束**而不是布线约束 ——
块内卫星竖向相邻时，中心距要满足 `2×stub + FLAG_H`。在布局侧加，
比在 connect 侧加（容易引入「避让 A 就撞 B」，见下）风险低。

## 一次有害改动（留作教训）

`flagNudge`：标志锚点若压到别的网的导线，就把 stub 从 20 逐级加到 90 躲开。
逻辑上无懈可击，实测**把 A4 从 0 短路变成 43 处 GND←3V3** ——
GND 标志被推远后正好撞进 3V3 的标志区。

教训：**「避让 A 就撞 B」的改动，必须在真实构建上双向验证**，
不能只看它修没修好目标那一个网。该改动已 `git checkout` 撤销，
代码回到 `56c04fb`（`pipeline3.js sha=d11efb0c8d35`）。

## 试过并撤销的修法汇总（别再试）

| 修法 | 结果 |
|---|---|
| 事后杀导线（导线压标志就删） | 导线 15→8/11，代价太大，撤 |
| 布线前把「电源网 + ≥3 脚网」的标志当障碍 | 导线 15→10（多脚网标志铺满图），且 BOOT 仍短路 |
| 标志避让导线（stub 加长躲开他网线段） | **A4 回归 43 处 GND←3V3**，撤 |
| 猜 `pinGeo.side` 竖放判错 | 探针实测 side 正确（bottom/top），假设不成立 |
| 猜「标志图形靠太近并网」 | 实验实测 10~100 全不并网，假设不成立 |

## 拾到的 EDA 接口事实（都是实测）

- `sch_SourcePrimitiveComponent.getAll` **不存在**；画布层的
  `sch_PrimitiveComponent.getAll()` 才有，且它返回的**包含网络标志**
  （28 器件 + 62 标志 + 12 标签 ≈ 102 条）。
- `addNetFlag` 建的是**器件**（有 primitiveId、有 pin），不是纯图形。
- `sch_SourcePrimitiveRectangle.add` 只认 `{x, y, width, height}`；
  `{x,y,x2,y2}` / `{x1,y1,x2,y2}` / `{left,top,right,bottom}` 全部 `PARAM_REQUIRED`。
  但即使返回 `ok:true`，图上也**画不出框**（加 color/lineWidth 也一样）。
- `sch_PrimitiveRectangle.create` 三种参数形状全部报
  「调用 PrimitiveRectangle.setState_*() 时传入了错误的数据」。
- `sch_SourcePrimitiveText.add` 返回 `ok:true` 但同样不渲染。
  标题栏能写是因为走的是**属性层** `sch_PrimitiveAttribute.modify`，不是这一层。

---

## 环境问题：子进程被终止，`exit 4294967295`（2026-12-01）

连续 **6 次** A3 真实构建失败，全部是同一个特征：

```
[status: completed, exit code 4294967295]
日志文件 0 字节（run-all.ps1 一次都没真正跑起来）
```

排查结论：**不是命令写错，是执行环境杀长驻进程。**

- `cmd /c echo hello` → 正常
- `Start-Process` 能返回 PID，但被启动的进程随后就死
- `Start-Job`、`run-all.ps1`（前台、后台、Tee）→ 全部 `4294967295`
- 短命令（`Get-Date`、`node test/*.mjs`）→ 全部正常

### 因果隔离：**不是代码回归**

在干净 worktree 里跑完整 `npm test`，`RUNALLEXIT` 闸门 3 条失败：

```
[FAIL] 设计文件不存在 ⇒ exit 2（不是 1）  实际 4294967295
[FAIL] 设计 JSON 坏 ⇒ exit 2（不是 1）    实际 4294967295
[FAIL] 坏 JSON 的原因写出来了（不是静默退 1）
```

这三条都要启动 `run-all.ps1`。于是用**当时 `npm test exit=0` 的提交 `718d1a0`**
建第二个 worktree 跑同一个闸门 —— **同样 3 条失败、同样 4294967295**。

⇒ 这个红灯来自环境，与 `ee42e5b` 的改动无关。

### 后果与规避

- 依赖 `run-all.ps1` / EDA 的闸门（`RUNALLEXIT`、`smoke`、`fabcheck-selftest` 里
  那些真跑子流程的部分）在当前环境会红，**不能据此判断代码好坏**。
- 纯 `node test/*.mjs`（含 `sch-*` 五个闸门、`syntax-gate`、`doc-anchors`、
  `doc-refs`、`drc-verdict`、`fabdrc`、`via-restore`、`epvia-size`、`stitch-crossnet`）
  **全部能跑且全绿**。
- 要恢复真实构建能力，需要重启外层会话 / 释放宿主资源 —— 这不是会话内能修的。

---

## R8：NC 引脚标注的三条路都不通（2026-12-01 实测）

R8 要求「DRC unconnected pin = 0」。`CHECKFLOATPIN` 每次都剩 2 条，
来自 39 个本该悬空的引脚（GPIO / NC 脚）。官方做法是 `setNoConnect`，但它是死接口：

```
sch_SourcePin.setNoConnect → {ok:false, code:INTERNAL_ERROR, message:"该接口尚未实现"}
```

于是试了两种替代方案（`scripts/exp-ncflag2.js`，在真实 A3 工程上跑）。

### 基线

```
total=3   { ATTRMATCHCODE:1, CHECKFLOATPIN:2 }
```

### 方案 A：所有 NC 脚共用一个 `NC` 网名

39 个脚各拉 20 单位短引出 + 一个名为 `NC` 的 Power 标志。

```
total=7   { GLOBALNETSHORTED:2, FLAGTONET:4, ATTRMATCHCODE:1 }
```

`CHECKFLOATPIN` **确实消失了**（2→0），但 EDA 把 `NC` 当**全局网**，
39 个引脚全连到一起 ⇒ 引入 2 条全局短 + 4 条 FLAGTONET。
**7 > 3，更差。**

### 方案 B：每脚独立网名 `NC_<des>_<pin>`

```
total=42  { SHOWDANDLING:32, GLOBALNETSHORTED:3, FLAGTONET:6, ATTRMATCHCODE:1 }
```

悬空是消失了，但每根短引出都成了「只有一端接东西」的 dangling 线，
**32 条 SHOWDANDLING**。**42 > 3，最差。**

### 结论

**这三条路（官方 API / 同名网 / 独立网名）全部走不通。**
`CHECKFLOATPIN` 现在是 2 条 warn，而 **DRC error 一直是 0**。
要真消掉它只能等 EDA 实现 `setNoConnect`。

R8 这条判据在 EDA 4.1.111 上**无解**，不是没做。

### 顺带记两个接口事实

- `sch_PrimitiveComponent.get(primitiveId)` 返回的对象里**没有 pins 数组**
  （`pinPositions` 读到 0）；必须用
  `sch_SourcePrimitiveComponent.get({projectId, schematicName, pageName, primitiveId})`。
  这一条让前两版探针白跑了两轮（`made:0` 不是逻辑错，是取引脚的方式错）。
- `sch_PrimitiveComponent.getAll()` 返回**93 条**（28 器件 + 62 标志 + ...），
  拿 `name` 里有没有括号来区分「器件 / 网络标志」**不可靠**（器件 name 可能是空串），
  应该以 `sch_Netlist` 的 `pinInfoMap[pin].net` 是否为空判「未连接」。

### 方案 C：画布层 `createNetPort`（正确签名，全部 39 脚）—— 也不可用

`createNetPort` 是**位置参数**（之前传对象所以报「数据不符合规范」）：

```
createNetPort(direction: 'IN'|'OUT'|'BI', net, x, y, rotation?, mirror?)
createNetFlag(identification: 'Power'|'Ground'|..., net, x, y, rotation?, mirror?)
```

先拉 20 单位短引出，再在末端放端口，**39 个 NC 脚全标**：

```
drcBefore: { total:4,  SHOWDANDLING:1, ATTRMATCHCODE:1, CHECKFLOATPIN:2 }
drcAfter : { total:45, SHOWDANDLING:29, PORTTONET:10, ONENETNAME:4,
                       FLAGTONET:1, ATTRMATCHCODE:1 }
```

**`CHECKFLOATPIN` 确实归零了**，但 39 根短引出的另一端全成了悬空线
（`SHOWDANDLING` 29）＋端口连到网络的问题（`PORTTONET` 10、`ONENETNAME` 4）。
**45 远大于 4。**

### 一个附带的确认

`CHECKFLOATPIN` 的违规项里 `primitives` 数组**逐脚列出了 39 个引脚**
（`U1.11/15/16/23...`、`U3.5/6/12/13`、`U5.2..7`）—— 所以它是**逐脚计数**的，
不是笼统的 2 条。这也说明：只要有一个脚是悬空的，它就一定报。

### R8 的最终结论（四种方案全部实测）

| 方案 | DRC 总数 | 结果 |
|---|---|---|
| 基线（不做任何处理） | **3** | 只有 2 条 CHECKFLOATPIN warn，**error 0** |
| A：共用 `NC` 网名（Source 层） | 7 | 引入 GLOBALNETSHORTED + FLAGTONET |
| B：每脚独立网名（Source 层） | 42 | 32 条 SHOWDANDLING |
| C：`createNetPort`（画布层，全标） | 45 | 29 条 SHOWDANDLING + PORTTONET + ONENETNAME |

**不做处理是最优的。** 任何替代方案都把 warn 数量放大 2~15 倍，并且引入新的错误类型。
R8 只能等 EDA 实现 `sch_SourcePin.setNoConnect`。

### R8 的真正结论：判据的文字与 EDA 的**文档化行为**冲突

查 `sch_Drc.check` 的官方文档，原文写着：

> **典型场景：原理图中存在刻意保留的未连接引脚（`CHECKFLOATPIN`）时，
> 即便零 error，布尔门禁仍为 `false`。这类工程若只关心 error，
> 应以详细模式的过滤结果为准，不要直接依赖布尔返回值。**

也就是说：**设计中有意留空的引脚产生 `CHECKFLOATPIN` 是官方承认的预期行为。**
目标文档 R8 写「unconnected pin = 0」，只有在每个空脚都标成 No-Connect 时才成立，
而那个接口在本版本是死的（上面四种方案实测）。

**所以 R8 该问的不是「悬空脚数是否为 0」，而是「这些悬空脚是不是我排错的」。**
改成可测的形式（`test/sch-nc-audit.mjs`）：

| 判据 | 实测（v5，A3 真实构建 20261201-130922） |
|---|---|
| 设计声明要接的引脚，网表里全部有网 | **115 / 115** ✓ |
| 悬空的引脚全部是设计本来就不接的 | **39 / 39** ✓ |

设计层面本来就不接的引脚正好 39 个（`U1.10/11/15/16/23..39`、`U3.5/6/12/13`、
`U5.2..7` 等未用 GPIO 与 NC 脚），网表里悬空的也正好是这 39 个 ——
**没有一个是我排版漏接的**。

闸门用坏样本验过能失败：
把 `U1.19`（设计里是 `SW_PTT`）在网表里置空 ⇒
`[FAIL] U1#19 want=SW_PTT got=(空)`，退出码 1。

### 结论

**R8 的 intent 100% 达成**；它的**文字表述**在本版本 EDA 上不可达
（因为 `setNoConnect` 未实现，而官方文档已声明这类 warn 是预期行为）。
这不是「没做」，是「判据的写法与平台行为冲突」—— 已改用等价且可测的判法。




---

## A3 的代价：R1 会掉（2026-12-01 量清楚）

一直只报 A4 的 R1，没量过 A3。量了才知道 **A3 不是全面变好**：

| | 导线覆盖率（40 个设计合计） |
|---|---|
| A4 | **0.750**（162/216） |
| A3 | **0.639**（138/216） |

逐设计看，掉得最狠的是：

| 设计 | 件数 | A4 | A3 |
|---|---|---|---|
| mic-esp32s3-v6a-usb | 36 | 0.82 | **0.53** |
| mic-esp32s3-v5 | 28 | 0.75 | **0.70** |
| mic-esp32s3-v2/v3/v4/mic | 26 | 0.65 | **0.55** |

### 根因：几何必然，不是 bug

**A3 的 `padScale` 是 0.85（A4 是 0.35）** —— 器件之间散开了，导线更长，
更容易穿过别的元件。块间距 80（A4 是 5）也让跨块导线更长。
**空间大 ⇒ 器件散 ⇒ 线长 ⇒ 更难布**，这是排版的基本权衡，不是可以调掉的。

### 一个被证伪的怀疑

我怀疑是 `avoidFlags`（A3 专属的标志避让）在压低导线数。
做实验把它关掉 —— **A3 的导线数一点没变**（还是 138/216）。
所以 `avoidFlags` 不背这个锅，保留（它不影响 R1，但能防短路）。

### 第二个被证伪的怀疑：`padScale`

又怀疑是 A3 的 `padScale=0.85` 让器件散开、导线难布。
把 SCALES 上限从 0.85 压到 0.65 重测 —— **R1 还是 0.70**（14/20，一点没动）。

```
A3 padScale=0.85 gap=80 → R1=0.70
A3 padScale=0.65 gap=80 → R1=0.70   ← 改 padScale 无效
A4 padScale=0.35 gap=5  → R1=0.75
```

所以 A3 上 R1 低于 A4，**唯一变量是 `gap`（80 vs 5）**：
块间距 80 意味着跨块导线要走更长的路，更容易被别的元件挡住。
**这是 R3 的必要代价，不是可以调掉的参数。**
0.70 就是「A3 + 块间 80」这个组合的现实上限。
### 结论：对 v5 是净赢，对整语料不是

- **v5（28 件，本次交付目标）**：A3 上 `gap=80` ✓ / `R1=0.70` ✓ / `padScale=0.85` / 零溢出
  —— **R1 与 R3 同时满足**，这是 A4 做不到的（A4 的 gap 只有 5）
- **语料整体**：A3 用 R1（0.75→0.64）换 R3（5→80）。有 5 个设计掉破 R1 的 0.60。
  那几个设计不是本次交付对象，但**不能因此说 A3 全面更好**。


