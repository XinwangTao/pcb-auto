import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/blocked-artifact-staleness.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/blocked-artifact-staleness.mjs'],
  // 反例覆盖率：每个判据都必须有「会红」的反例自测（目标第 1 条的原话）。
  // 本轮补之前实测：`_enclosure-verify.mjs` 的 35 条 chk 断言里 **14 条没有反例**，
  // 包括 `base 宽/高/厚 = 规划值` 这四条**结构性尺寸**判据 ——
  // 它们失效时外壳尺寸错了、打出来装不上，而套件照样全绿。
  // 收紧匹配规则后还暴露出一个真缺口：base 的网格类 5 项（水密/非流形/边界/退化/单连通）
  // 从来没被喂过坏值（只有 lid 有），而 base 是承重件。已补。
  ['test/negative-coverage.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
