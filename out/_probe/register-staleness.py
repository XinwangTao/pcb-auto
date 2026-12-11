import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/drc-slot-is-npth.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/drc-slot-is-npth.mjs'],
  // 阻断产物的新旧分布：不许把修复前的旧账当现值。
  // cleanup.ps1 保留「最新 40 + 每设计最新 1」，后者可能比任何修复都旧，
  // 所以「最近 40 个里有几个可下单」必然混入旧账，**不是通过率**。
  // 判据是**时间顺序单调性**（最新阻断必须早于最新可下单），不自称因果 ——
  // 一旦某次重建反而坏掉，阻断产物会变成最新的，立刻红。
  ['test/blocked-artifact-staleness.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
