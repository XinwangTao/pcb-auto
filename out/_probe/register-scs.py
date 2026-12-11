import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/drill-semantics.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/drill-semantics.mjs'],
  // 短路严重度：cur=0 是铜层重叠（通电即死），0<cur<need 只是间距余量。
  // fabcheck 把两者都归成同一条阻断 drc.leaves.open。
  // 实测（分母 372 条去重违规点 / 61 个产物）：短路 186 = 50.0%，
  // 含至少一条短路的产物 48/61 = 78.7%。
  ['test/short-circuit-severity.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
