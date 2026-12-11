"""修最后两处残留的错误归因措辞。"""
import io

P = 'test/slot-orientation.mjs'
s = io.open(P, encoding='utf-8').read()

# ① 结论行
OLD = """console.log(`SLOT-ORIENTATION=PASS  ${comparable} 条可对照槽：`
  + `${mismatched} 条朝向相反（${nowPct.toFixed(1)}%）、${agree} 条一致；`
  + `源码谓词=${srcState}（根因在 pipeline3.js L6564）`);"""
NEW = """console.log(`SLOT-ORIENTATION=PASS  ${comparable} 条可对照槽：`
  + `${mismatched} 条朝向相反（${nowPct.toFixed(1)}%）、${agree} 条一致；`
  + `源码谓词=${srcState}（该 bug 已修，但它不是那 4 个叶子的原因）`);"""
assert s.count(OLD) == 1, '结论行锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# ② 判据② 的措辞：源码已修时，「与声明一致」不该读成「没问题」
OLD2 = """check('② 与已声明状态一致（声明时 100% 不一致）', matchesDeclared || nowPct === 0,
  `现状 ${nowPct.toFixed(1)}% vs 声明 ${declPct.toFixed(1)}%`);"""
NEW2 = """// 声明的是「修复前产物的状态」。源码已修时，历史产物仍 100% 不一致是**预期**，
// 因为 out/ 里那些产物产生于修复之前。这条判据只查「读数有没有偏离声明」，
// **不**查「代码对不对」（那是判据③的事）。
check('② 历史产物读数与声明一致（声明的是修复前的快照）', matchesDeclared || nowPct === 0,
  `现状 ${nowPct.toFixed(1)}% vs 声明 ${declPct.toFixed(1)}%`
  + (srcState === 'fixed' ? '；源码已修，需新构建才能看到变化' : ''));"""
assert s.count(OLD2) == 1, '判据②锚点不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修两处措辞')
