import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/antenna-overhang-consistency.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/antenna-overhang-consistency.mjs'],
  // 孤儿产物：设计文件已不存在的产物，不许算进「失败」的分母。
  // 实测 2026-12-07T19:16:39Z：out/ 有设计名的产物 288 个，其中 27 个是孤儿
  // （涉及 18 个已不存在的设计名，含 3 个测试产物）—— 它们的失败**不可修**，
  // 混进分母会让通过率永远有一个够不到的天花板，而读的人不知道。
  ['test/orphan-artifacts.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
