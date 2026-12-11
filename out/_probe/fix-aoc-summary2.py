r"""修 PASS 摘要行（跨两行，上一版锚点写错成单行）。

## 实际代码（L345-346）

```js
console.log(`ANTENNA-OVERHANG=PASS  ${withEdge.length} 个产物`
  + `（按贴边方向重算全部自洽，悬出/埋入判定与错误列表一致）`);
```

## 为什么必须改

这是**读的人唯一会看的那行**。「12 个产物」是 `withEdge.length` ——
只是能重算悬出量的那 12 条，而实际被判定的是 175 条（12 + 163）。

这正是本轮修的缺陷的**最后残留**：判据改对了，结论行的分母还在撒谎。
明细里写对、结论行不改，等于没修。

## 修法

摘要同时给：总产物数 / 判定条数 / 重算条数 / 深埋条数 / 历史旧账条数。
"""
import hashlib
import io

P = 'test/antenna-overhang-consistency.mjs'
s = io.open(P, encoding='utf-8').read()
print('  sha256_12 改前: ' + hashlib.sha256(s.encode('utf-8')).hexdigest()[:12])

OLD = """console.log(`ANTENNA-OVERHANG=PASS  ${withEdge.length} 个产物`
  + `（按贴边方向重算全部自洽，悬出/埋入判定与错误列表一致）`);"""

NEW = """// ★ 摘要行必须用**真实判定分母**，不是「能重算悬出量」的那个子集。
//   旧写法 `${withEdge.length} 个产物` 里的 12 只是 withEdge，
//   而实际判定 175 条 —— 结论行的分母撒谎，等于没修干净。
const summaryJudged = withEdge.length + withoutEdge.length;
console.log(`ANTENNA-OVERHANG=PASS  ${rows.length} 个产物 / 判定 ${summaryJudged} 条`
  + `（重算悬出量的 ${withEdge.length} 条全部自洽；深埋 ${deepTotalAll} 条`
  + (deepBadOld.length ? `，历史旧账 ${deepBadOld.length} 条已报告未判红` : '，全部被报出')
  + `）`);"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  sha256_12 改后: ' + hashlib.sha256(io.open(P, encoding='utf-8').read().encode('utf-8')).hexdigest()[:12])
print('  ✓ 摘要行改用真实分母')
