import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/need-halfwidth.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/need-halfwidth.mjs'],
  // 结构性无解：clearanceSkipTooShort 的「几何不允许」混着两件事 ——
  // 长度不够（能换走廊修）与**端点贴着障碍物**（dogleg 平移不改变端点 ⇒ 结构上无解）。
  // 实测（分母 215 条 / 44 个产物）：后者 167 = 77.7%，含它的产物 43/43 = 100%。
  ['test/structural-infeasibility.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
