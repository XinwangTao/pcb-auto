import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/absolute-coord-board-size.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/absolute-coord-board-size.mjs'],
  // 天线悬出量自洽性：旧公式 `bMinY - bb.minY` 硬编码底边，只在净空盒贴下边时正确。
  // 贴上边的设计会被算出 -608 mil 判成「埋入」——一个假失败（实测 esp32-usbc-esd）。
  // 这条闸门不看代码，只从遥测记录的数字按贴边方向独立重算，看能不能自洽。
  ['test/antenna-overhang-consistency.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
