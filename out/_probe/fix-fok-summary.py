r"""把三层口径放进摘要行，并给判据⑥ 加反向证明。

## 为什么摘要行要改

摘要行是读的人唯一会看的那行。现在写的是：

```
FAB-OK-RATE=PASS  195/276 = 70.7% 可下单（settle 180s，…）；危险方向分歧 0
```

单看会被读成「现在 70.7% 的设计不能做」，而真相是：
- 按产物 70.7%
- **按设计取最新 83.1%**
- 12 个阻断设计里 **11 个是旧代码未重跑**，只 1 个是当前代码真阻断

摘要行必须带出这一层，否则「只报对自己有利的口径」的批评会反过来成立
—— 现在变成了「只报**看起来差**的那个口径」，同样是误导。
"""
import hashlib
import io

P = 'test/fab-ok-rate.mjs'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

OLD = """console.log(`FAB-OK-RATE=PASS  ${ok}/${n} = ${rate.toFixed(1)}% 可下单`
  + `（settle ${settle}s，${measuredAt}）；危险方向分歧 0`);"""

NEW = """// ★ 摘要行必须同时给三层口径。只给「按产物」会被读成
//   「现在 70.7% 的设计不能做」—— 那是把历史失败快照当现状。
//   只给「按设计」又会掩盖 out/ 里确实躺着 81 个不能下单的产物。
//   两个都要给，并标明各回答什么问题。
const summaryDesign = dJudged > 0
  ? `；按设计取最新 ${dOk}/${dJudged} = ${((100 * dOk) / dJudged).toFixed(1)}%`
    + `（阻断 ${dBlocked} 个设计：${blockedOld} 个是用旧代码构建的未重跑，`
    + `${blockedNew} 个是当前代码下的真阻断）`
  : '；按设计的口径缺失';
console.log(`FAB-OK-RATE=PASS  按产物 ${ok}/${n} = ${rate.toFixed(1)}% 可下单`
  + summaryDesign
  + `（settle ${settle}s，${measuredAt}）；危险方向分歧 0`);"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ 摘要行带出三层口径')
