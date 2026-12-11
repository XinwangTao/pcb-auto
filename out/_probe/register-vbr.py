import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/drc-leaf-variance.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/drc-leaf-variance.mjs'],
  // 禁布区「布线器承认」：叶子数是噪声大的下游结果（Mic_V5 处理/对照叶子分布重叠），
  // 但「布线器把某处报成 Slot Region 障碍」是当场行为，有坐标可核对。
  // 实测 Mic_V5 @1300x3700：有盒 0/52 次撞上、无盒 6/6 次撞上（坐标匹配声明盒子）。
  ['test/void-blocked-router.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
