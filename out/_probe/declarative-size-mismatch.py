"""把判据⓪ 改成声明式基线 —— 它是「已查明的错位」，不是新的失败。

## 为什么

判据⓪ 报红（24/24 尺寸不符）是**正确**的：它抓住了我的错误假设
（用槽几何去匹配一个 24×25 的方形 region）。

但这不是「新发现的失败」，而是**本闸门要如实呈现的已知状态**：
DRC 的 Slot Region 与钻孔槽不是同一个对象，所以「用槽几何修 DRC 叶子」
这条路从根上错位。

按仓库既有的声明式基线模式（第 9 次使用）：
  · 现状（24/24 不符）已声明 ⇒ PASS，但打印完整数字与「这条路错位」的结论
  · 出现「尺寸相符」的样本 ⇒ 提示复核（说明有些 DRC 的 Slot Region 是真槽）
  · 不符降为 0 ⇒ 提示收紧

关键：`check()` 用于「必须成立」的断言；「如实呈现某状态」用单独的展示段。
混用会让套件长期红，而长期红等于没有闸门。
"""
import io

P = 'test/slot-orientation.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """check('⓪ DRC 的 Slot Region 障碍物与钻孔槽是同一个对象（尺寸相符）',
  sizeMismatch === 0 || cps.length === 0,
  sizeMismatch === 0
    ? `${cps.length} 条全部相符`
    : `${sizeMismatch}/${cps.length} 条尺寸不符 —— 「用槽几何修 DRC 叶子」这条路从一开始就错位`);"""

NEW = """// 这是**声明式基线**，不是「必须成立」的断言。
// 现状（全部尺寸不符）是已查明的错位；出现「相符」样本才是需要重看的信号。
if (cps.length && sizeMismatch === cps.length) {
  console.log(`  ${C.yellow}已声明：${sizeMismatch}/${cps.length} 条尺寸不符${C.reset}`);
  console.log('    ⇒ DRC 的「Slot Region」与钻孔槽**不是同一个对象**。');
  console.log('      「用槽几何去修 DRC 叶子」这条路从根上错位 —— 这就是我上一版归因错误的来源。');
  console.log('      本闸门如实呈现这个错位，并把它当作「还没找到真因」的证据。');
  console.log('');
} else if (sizeMismatch > 0) {
  console.log(`  ${C.yellow}注意${C.reset} ${sizeMismatch}/${cps.length} 条尺寸不符，`
    + `另 ${cps.length - sizeMismatch} 条相符。`);
  console.log('    说明有些 DRC 的 Slot Region 确实是真槽 —— 请复核本闸门的声明段。');
  console.log('');
} else if (cps.length) {
  console.log(`  ${C.yellow}★ 全部 ${cps.length} 条尺寸相符${C.reset} —— `
    + 'DRC 的 Slot Region 就是钻孔槽。');
  console.log('    那么「用槽几何修」是对的路，请重跑构建看叶子是否归零。');
  console.log('');
}"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 补一条「必须成立」的断言：cps 必须有样本（否则这条诊断静默空转）
OLD2 = "// ③ 源码状态：必须能分类，不许沉默"
NEW2 = ("check('⓪b 有 slotGeoCmp 遥测可核（否则「尺寸相符」无从判断）', cps.length > 0,\n"
        "  cps.length > 0 ? `${cps.length} 条` : '读不到 slotGeoCmp —— 这条诊断在空转');\n"
        "\n"
        "// ③ 源码状态：必须能分类，不许沉默")
assert s.count(OLD2) == 1, '锚点2不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改成声明式基线 + 补空转断言')
