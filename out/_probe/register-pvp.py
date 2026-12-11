import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/obstacle-geometry-honesty.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/obstacle-geometry-honesty.mjs'],
  // POLYGON 顶点解析：坐标错位会产生可识别指纹（box[0]===box[1] && box[2]===box[3]）。
  // 实测 padKind=POLYGON 54/54 命中该指纹（100%），TRACK 0/14、OBSTACLE 0/3。
  // 假的大盒子让布线器以为整片都是铜 ⇒ 放弃修复 ⇒ SMD Pad to Track 恒定 7。
  ['test/polygon-vertex-parse.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
