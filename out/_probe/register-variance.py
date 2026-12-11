import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/coppervoids-built.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/coppervoids-built.mjs'],
  // DRC 叶子不稳定性：叶子数是随机变量，不是设计的属性。
  // 实测同一设计两次构建，「SMD Pad to Track」都是 7 条但**位置集合完全不相交**；
  // 极差中位 4、最大 351（58pha76 的 62 次构建落在 0~351）。
  // ⇒ 任何「叶子从 N 降到 M」的改善声明，若 M 落在该设计的波动范围内，就不能归因。
  // 可执行的检查：node test/drc-leaf-variance.mjs --check-claim <设计> <旧> <新>
  ['test/drc-leaf-variance.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
