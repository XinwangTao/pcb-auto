import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/zero-sample-behaviour.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/zero-sample-behaviour.mjs'],
  // NPTH 定位柱禁布区的「推广性」：那条修复不能只在一个设计上成立。
  // 判据④ 特别重要 —— 产物板尺寸必须等于设计声明板尺寸，否则从该产物读出的
  // PCB 坐标不可直接搬（实测：旧产物走了 expand-1.25x，1875×1500 vs 声明 1500×1200，
  // 盒错位 238 mil）。这把「同名设计 ≠ 同块板」固化成断言。
  ['test/npth-void-generalization.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
