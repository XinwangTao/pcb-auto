import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/polygon-vertex-parse.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/polygon-vertex-parse.mjs'],
  // 产物规范化顺序：fix-artifacts 原来在「自述通过」之后，而失败分支在此之前
  // continue —— 于是 ok=false 轮次的 PnP 全是 EDA 原版（UTF-16LE+TAB+"21.935mm"），
  // 贴片机读不了。实测 ok=false 97/99=98.0% 原始格式 vs ok=true 13/170=7.6%。
  ['test/artifact-normalize-order.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
