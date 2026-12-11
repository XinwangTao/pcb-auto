import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/void-blocked-router.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/void-blocked-router.mjs'],
  // DRC 叶子按类型分解：总叶子里含**恒定**成分（如 SMD Pad to Track 恒为 7），
  // 它把处理组和对照组的下界都抬高，永远拉不开差距 —— 按总数判会得出「重叠」的错结论。
  // 实测（Mic_V3/Mic_V5/Mic_V6a_V4）：波动成分归零率 3/3 组有盒更高，按总数只有 1/3 组能分开。
  ['test/leaf-type-breakdown.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
