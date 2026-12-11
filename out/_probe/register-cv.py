import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/orphan-artifacts.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/orphan-artifacts.mjs'],
  // 禁布区「声明 → 建成」一致性：声明了 3 条、遥测说 built 3 还不够 ——
  // 盒子可能建在错位置、可能压住焊盘封死出线、可能罩的是一块空气。
  // 实测收益（Mic_V3 第 24 轮）：Slot Region to Track 10 → 3 → 0，DRC 叶子 33 → 18 → 7。
  ['test/coppervoids-built.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
