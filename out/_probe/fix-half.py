r"""修 HALF 硬编码：走廊/平移的净距必须按**实际线宽**算，不能用缩窄目标值。

## 缺陷（已实测确证 315/315 = 100%）

`pipeline3.js` L7659：

```js
const HALF = 3.25;              // 本走线线宽一半（上面已缩到 6.5mil）
const NEED = NEED_CLEAR + HALF + 1.0;
```

注释说「上面已缩到 6.5mil」，但看 L7543 的分支：

```js
if (curW > 6.5 && thinHopeless) {
  log('clearanceThinHopeless', {...});   // ← 只记录，**不缩窄**
} else if (curW > 6.5) {
  const mt = await eda.pcb_PrimitiveLine.modify(trackId, { lineWidth: 6.5 });
  ...
  fixed++; continue;                      // ← 缩窄成功才 continue
}
```

⇒ 走到 L7659 时有两种情况：
- (a) `curW === 6.5`（本来就细）⇒ HALF=3.25 正确
- (b) `curW === 10` 且 thinHopeless ⇒ **走线没被缩窄，仍 10 mil**，真实半宽是 5

## 算术签名

| | 公式 | 值 |
|---|---|---|
| 错误（HALF=3.25） | `5.98 + 3.25 + 1` | **10.23** |
| 正确（HALF=5） | `5.98 + 5 + 1` | **11.98** |
| 差 | `(10 - 6.5) / 2` | **1.75** |

遥测里 `clearanceCorridorNone.need` 实测分布：`10.23`（275 条）、`16.06`（108 条）、
`8.27`（91 条），三者反推的 `needDist` 分别是 5.98 / 11.81 / 4.02 —— 全是合理净距值。
**315/315 条 `curW=10` 的记录全部按 HALF=3.25 算过。**

## 后果：假安全，不是假修复

`NEED` 偏小 ⇒ `dMid >= NEED` 更容易通过 ⇒ **走廊被误判为安全**。
按 10.23 建走廊，10 mil 宽走线的边缘到障碍物只有 `10.23 - 5 = 5.23 mil`，
而要求是 5.98 ⇒ **仍违规**。

dogleg 分支同样用 `>= NEED`（L7815 中段、L7875 短腿），同一个偏差。
`base = (needDist - curDist) + 4` 也没算真实半宽。

## 修法

```js
const HALF = (Number.isFinite(curW) && curW > 0) ? curW / 2 : 3.25;
```

- `curW === 6.5` ⇒ HALF = 3.25（与旧值相同，行为不变）
- `curW === 10` ⇒ HALF = 5（修正）
- `curW` 不可读 ⇒ 退回 3.25 但**单独记账**（不让「不知道」静默按乐观值算）

记账用新事件 `clearanceHalfUnknown`，因为「按乐观值兜底」和「知道线宽是 6.5」
是两件事 —— 混在一起，离线统计就再也分不开。

## 为什么这不是「改指标」

`HALF` 是**物理量**（走线半宽）。把它写死成 3.25 就是把 10 mil 的线当成 6.5 mil
去做净距规划 —— 这不是阈值松紧问题，是**算错了**。
"""
import hashlib
import io

P = 'scripts/pipeline3.js'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

OLD = """      const HALF = 3.25;              // 本走线线宽一半（上面已缩到 6.5mil）"""

NEW = """      // ★★ HALF 必须是**实际线宽的一半**，不能写死 3.25。
      //
      //   旧代码写 `const HALF = 3.25;  // 上面已缩到 6.5mil` —— 但「缩窄」分支是：
      //     if (curW > 6.5 && thinHopeless) { log(...) }        ← 只记录，**不缩窄**
      //     else if (curW > 6.5) { modify(...6.5); fixed++; continue }  ← 成功才 continue
      //   所以走到这里时 curW 有两种情况：
      //     (a) 6.5  ⇒ HALF=3.25 正确
      //     (b) **10**（thinHopeless 跳过缩窄）⇒ 真实半宽是 5，不是 3.25
      //
      //   算术签名（needDist=5.98）：
      //     错误：NEED = 5.98 + 3.25 + 1 = 10.23   ← 遥测里 clearanceCorridorNone.need 实测值
      //     正确：NEED = 5.98 + 5    + 1 = 11.98
      //     差 (10−6.5)/2 = 1.75
      //   实测确证：315/315 条 curW=10 的 corridorNone 全部按 3.25 算过（100%）。
      //
      //   后果是**假安全**：NEED 偏小 ⇒ `dMid >= NEED` 更易通过 ⇒ 走廊被误判安全。
      //   按 10.23 建走廊，10mil 线的边缘距障碍物只有 10.23−5 = 5.23 < 5.98 ⇒ 仍违规。
      //   dogleg 分支（L7815 中段 / L7875 短腿）同样用 >= NEED，偏差相同。
      const halfKnowable = Number.isFinite(curW) && curW > 0;
      const HALF = halfKnowable ? curW / 2 : 3.25;
      if (!halfKnowable) {
        // 「按乐观值兜底」与「知道线宽是 6.5」是两件事，必须分开记账：
        // 混在一起，离线统计就再也分不出哪些走廊是在「不知道线宽」下规划的。
        log('clearanceHalfUnknown', {
          line: trackId, net: String(tl.getState_Net?.() || ''),
          curW: String(curW), halfUsed: HALF,
          why: 'curW 不可读，HALF 退回 6.5/2=3.25 —— 按最细线乐观估计，可能低估净距',
        });
      }"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

back = io.open(P, encoding='utf-8').read()
assert back.count('const HALF = 3.25;') == 0
assert back.count('const HALF = halfKnowable ? curW / 2 : 3.25;') == 1
assert back.count('clearanceHalfUnknown') == 1
print('  ✓ HALF 改为 curW/2；不可读时记账 clearanceHalfUnknown')
