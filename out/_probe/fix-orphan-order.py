"""修 orphan-artifacts：先列清单，再校验基线。

## 问题

当前实现一开头就 `loadBaseline()`，缺基线直接 exit 2，
**表格一个字都没打印**。于是「未登记清单」这个最有用的信息拿不到 ——
而生成基线正需要它。

## 修法

把基线加载挪到打印表格**之后**。缺基线时仍然退 2（读不到基线 = 没测成），
但先让人看到孤儿是谁。
"""
import io

P = 'test/orphan-artifacts.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 把 loadBaseline 的调用从开头移到表格后面
OLD1 = """const baseline = loadBaseline();
const byName = new Map();"""
NEW1 = """const byName = new Map();"""
assert s.count(OLD1) == 1, '锚点1 %d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

# ② 表格里不再依赖 baseline（先都标「待校验」），打印后再加载基线
OLD2 = """  const rec = baseline[n];
  console.log('  ' + n.slice(0, 34).padEnd(36)
    + String(arr.length).padEnd(8) + String(buried).padEnd(7)
    + (rec ? `${C.green}✓${C.reset}` : `${C.red}✗ 未登记${C.reset}`));"""
NEW2 = """  // 基线还没加载 —— 先如实标「待校验」，打印完再对账。
  // 这样缺基线时也能看到完整清单（生成基线正需要它）。
  console.log('  ' + n.slice(0, 34).padEnd(36)
    + String(arr.length).padEnd(8) + String(buried).padEnd(7) + '待校验');"""
assert s.count(OLD2) == 1, '锚点2 %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# ③ 表格后加载基线
OLD3 = """console.log('');

// ── 判据 ───────────────────────────────────────────────────────────
const undeclared = [...byName.keys()].filter((n) => !baseline[n]);"""
NEW3 = """console.log('');

// 现在才加载基线：清单已经打印出来了，缺基线也能被看到。
const baseline = loadBaseline();

// ── 判据 ───────────────────────────────────────────────────────────
const undeclared = [...byName.keys()].filter((n) => !baseline[n]);"""
assert s.count(OLD3) == 1, '锚点3 %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

# ④ 表格头把「登记」改成「基线」
OLD4 = "console.log('  ' + '设计名'.padEnd(36) + '产物数'.padEnd(8) + '埋入'.padEnd(7) + '登记');"
NEW4 = "console.log('  ' + '设计名'.padEnd(36) + '产物数'.padEnd(8) + '埋入'.padEnd(7) + '基线');"
if s.count(OLD4) == 1:
    s = s.replace(OLD4, NEW4)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改成先列清单再校验基线')
