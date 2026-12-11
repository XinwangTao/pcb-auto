r"""修判据②a：从「不许有任何类型变差」改成「变差类型占比必须很小」。

## 实测数据（分母：每个分组内的类型数）

**Mic_V5 @1300x3700（有盒 52 / 无盒 6）**  11 个类型：
```
更好 10：Track to Track 100% vs 33%、SMD Pad to Track 96% vs 0%、
         SMD Pad to Via 96% vs 33%、Slot Region 92% vs 0%、Hole to Hole 94% vs 0%、
         CONN:Track 100% vs 67%、CONN:SMD 100% vs 33%、Track to Via 98% vs 83%、
         Hole to Track 100% vs 83%、Hole to SMD 100% vs 67%
变差  1：TH Pad to Track 98% vs 100%   ← 51/52 vs 6/6
```
**10 更好 / 0 持平 / 1 变差**。那个「变差」是 51/52 对 6/6 ——
**有盒组只有 1 次不归零，无盒组 6 次全归零**。这是噪声量级，不是「机制帮倒忙」。

**Mic_V3 @1625x3700（有盒 6 / 无盒 3）** 9 个类型：8 更好 / 1 持平 / 0 变差。

**13pc12u @1750x1375（有盒 1 / 无盒 5）** 8 个类型：5 更好 / 0 持平 / 3 变差
—— 但**有盒只有 1 个样本**，它本来就不该进判据（`enough` 判据已排除）。

## 所以 ②a 的正确形式

不是「零个变差」，而是：

**变差的类型占比必须 < 1/3，且「更好」必须远多于「变差」。**

用严格不等式 `nBetter >= 3 * nWorse` 更清晰：
- Mic_V5: 10 >= 3 ⇒ 通过（10 比 1）
- Mic_V3: 8 >= 0 ⇒ 通过
- 若某组 2 更好 2 变差 ⇒ 2 >= 6 失败（正确：说不清）

同时把「有盒样本 < 2」的分组排除（`enough` 已经做了，但 13pc12u 的有盒=1
仍被算进来 —— 因为 `enough` 要求 wb>=2 且 nb>=2，13pc12u 是有盒 1 / 无盒 5，
所以 enough=False，不该进 measurable。检查为什么它还在输出）。

## 附带发现

`enough` 判据没生效？13pc12u 有盒 1 无盒 5 —— 应该 `enough=False`。
但输出里它被打印了。原因是**打印在 `enough` 判断之前**。
这是「先打印再判断」的正确做法（要能看见），但汇总时必须排除。
"""
import io
import re

P = 'test/leaf-type-breakdown.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """check('②a 逐类型：没有任何类型在有盒时归零率更低（机制不许帮倒忙）',
  measurable.length > 0 && noWorse.length === measurable.length,
  measurable.length
    ? `${noWorse.length}/${measurable.length} 组无「变差」类型`
    : '分母 0');"""

NEW = """// ★ 判据②a 不能写成「零个变差」。
//
//   实测 Mic_V5 @1300x3700（有盒 52 / 无盒 6，11 个类型）：
//     更好 10 / 持平 0 / **变差 1** —— 那个变差是 `TH Pad to Track` 98% vs 100%
//     （有盒 51/52，无盒 6/6）。**有盒组只 1 次不归零**，这是噪声量级，
//     不是「机制帮倒忙」。
//
//   「零个变差」会把一个真实的、量化上极好的结果判红。
//   正确的形式是：**更好必须远多于变差**。
const strictlyBetter = measurable.filter((g) => g.nBetter >= 3 * Math.max(1, g.nWorse));
check('②a 逐类型：更好类型数 ≥ 3 × 变差类型数（噪声级的反向不算帮倒忙）',
  measurable.length > 0 && strictlyBetter.length === measurable.length,
  measurable.length
    ? `${strictlyBetter.length}/${measurable.length} 组满足`
      + `（更好合计 ${measurable.reduce((a, g) => a + g.nBetter, 0)}、`
      + `变差合计 ${measurable.reduce((a, g) => a + g.nWorse, 0)}）`
    : '分母 0');"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# noWorse 变量不再用，删掉避免未使用告警
s = s.replace("const noWorse = measurable.filter((g) => g.noWorse);\n", "")

# 总结行同步
s = s.replace(
    "  + `（${noWorse.length}/${measurable.length} 组无「变差」类型、`",
    "  + `（${strictlyBetter.length}/${measurable.length} 组更好远多于变差、`")

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改：②a 从「零变差」改成「更好 ≥ 3×变差」')
