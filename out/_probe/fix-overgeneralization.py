"""修 coppervoids-effectiveness 的过度概括 —— 我差点第三次犯同一个错。

## 实测数据（分母 249 份产物）

| 读数 | 份数 |
|---|---|
| 有禁布区（built>0） | 74 |
| 其中 0 叶子 且 0 被穿 | **58（78.4%）** |
| 禁区被穿过 | **1（1.4%）** |

所以：**`_copperVoids` 在多数情况下是有效的**（58/74 完全干净）。

我第一版在文件头写的是「布线器不尊重 `_copperVoids`」—— 那是把 n=1 的结论
（esp32-usbc 的 4 条窄槽禁区）推广成机制级判断。这正是本轮 §9.7 / §9.8 两次
栽过的同一个坑：**拿到一个反例就宣布整条机制失效**。

正确表述：「在这 4 条窄槽禁区这个几何上，布线器没有绕开它们」，
而不是「布线器不尊重这个机制」。
"""
import io

P = 'test/coppervoids-effectiveness.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 文件头结论改成精确表述
OLD = """ * 结论：`_copperVoids` 对「让布线器绕开」这个目的**无效**。
 * 我据此回退了设计（见 commit）。"""
NEW = """ * 结论（**限本几何**）：这 4 条窄槽禁区被走线穿过了，所以「用 _copperVoids 消掉
 * Slot Region to Track」这条路在**这个几何上**无效。我据此回退了设计。
 *
 * ⚠ 不要说成「布线器不尊重 _copperVoids」—— 那是把 n=1 推广成机制级判断。
 * 实测（分母 249 份产物 / 74 份有禁区）：**58 份（78.4%）是 0 叶子且 0 被穿**，
 * 也就是这条机制**多数情况下是有效的**。被穿过的只有 1 份（1.4%），就是我这次。
 * 所以准确的说法是「在这个几何上没绕开」，不是「这条机制不管用」。
 * 这正是 §9.7 / §9.8 两次栽过的同一个坑：拿一个反例宣布整条机制失效。"""
assert s.count(OLD) == 1, '头部锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# ② 输出末尾的结论也改
OLD2 = """console.log('  本闸门的结论：`built > 0` 只证明**对象被创建**，不证明**行为发生**。');
console.log('  实测反例：declared=4 built=4 却报 Prohibited Region to Track ×2 ——');
console.log('  布线器没有绕开我建的禁区，且挤压出 2 条新的 SMD Pad to Track。');
console.log('  所以「给槽建禁布区以消掉 Slot Region to Track」这条路**实测无效**，');
console.log('  esp32-usbc 的 `_copperVoids` 已据此回退（详见 docs/ENCLOSURE.md §9.9）。');"""
NEW2 = """console.log('  本闸门要盯的：`built > 0` 只证明**对象被创建**，不证明**行为发生**。');
console.log(`  实测：${withVoids.length} 份有禁区，其中 ${piercedRows.length} 份被穿过`
  + `（${withVoids.length ? (piercedRows.length * 100 / withVoids.length).toFixed(1) : 'n/a'}%）。`);
console.log('  所以这条机制**多数情况下有效**，但不是保证 —— 必须逐例看有没有被穿。');
console.log('  esp32-usbc 那 4 条窄槽禁区属于被穿的那一侧（叶子 4→7、多出 2 条 SMD Pad to Track），');
console.log('  `_copperVoids` 已据此回退（详见 docs/ENCLOSURE.md §9.9）。');
console.log('  精确表述是「在这个几何上没绕开」，**不是**「布线器不尊重 _copperVoids」。');"""
assert s.count(OLD2) == 1, '尾部锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

# ③ 基线文案也精确化
OLD3 = """    + 'SMD Pad to Track ×2（基线无禁区时 4 叶子、无这两类）⇒ 布线器不尊重 _copperVoids。'
    + '设计已回退，产物的存在展示了「built>0 ≠ 生效」。',"""
NEW3 = """    + 'SMD Pad to Track ×2（基线无禁区时 4 叶子、无这两类）'
    + '⇒ 这 4 条窄槽禁区没有被绕开（不是「机制无效」：74 份有禁区的产物里 58 份 0 叶子 0 被穿）。'
    + '设计已回退，产物在此保存为「built>0 ≠ 生效」的实例。',"""
assert s.count(OLD3) == 1, '基线锚点不唯一: %d' % s.count(OLD3)
s = s.replace(OLD3, NEW3)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改成精确表述（限定几何，不推广到机制）')
