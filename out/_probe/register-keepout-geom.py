"""把 antenna-keepout-geometry 接进闸门清单并同步权威页。"""
import io

GATE = 'scripts/run-gates.mjs'
s = io.open(GATE, encoding='utf-8').read()
anchor = "  ['test/antenna-placement-veto.test.mjs'],\n];"
assert s.count(anchor) == 1, '锚点不唯一: %d' % s.count(anchor)
new = """  ['test/antenna-placement-veto.test.mjs'],
  // 天线禁区几何一致性：_placement 与 _antennaKeepout 是各存一份的配置，
  // 改了一个忘了改另一个，禁区就会飘到错位置 —— 而**不会报错**（照样 built:true）。
  // 判据全部由 _placement + 模组几何推出（无需产物）：y1=cy∓back、y0=板边、
  // x 中心对齐、allowDesignators 含模组。公式在 8 个手工配置上 8/8 复现。
  ['test/antenna-keepout-geometry.mjs'],
];"""
s = s.replace(anchor, new)
io.open(GATE, 'w', encoding='utf-8').write(s)
print('  已接进闸门清单')
