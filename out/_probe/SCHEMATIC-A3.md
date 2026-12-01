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

