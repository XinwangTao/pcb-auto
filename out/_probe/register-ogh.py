import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/leaf-type-breakdown.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/leaf-type-breakdown.mjs'],
  // 障碍物几何来源的诚实标签：外接盒冒充轮廓不许再叫 `contour`。
  // 实测历史 210 条 obsSrc 里 147 条（70%）是 contour —— 那个不劳而获的默认值；
  // 另 60 条（28.6%）明标 bbox。改后六个几何路径各有诚实标签，contour 进已废弃集合。
  ['test/obstacle-geometry-honesty.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
