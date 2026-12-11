import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/artifact-normalize-order.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/artifact-normalize-order.mjs'],
  // 钻孔语义：过孔盖油不开窗，插件孔必须开窗。EDA 导出把两者混在一个文件里
  // （PTH_Through 的 99 孔里有 93 个是 Via 的过孔），导致
  //   · 声明 194 孔 / 唯一 101 孔（孔数计费翻倍、不去重的厂二次钻孔）
  //   · 插件焊盘孔 99 个 vs GBS 阻焊开窗 6 个（凭空多出 93 个元件引脚）
  ['test/drill-semantics.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
