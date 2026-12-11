import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/npth-void-generalization.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/npth-void-generalization.mjs'],
  // 绝对坐标 × 板尺寸：expand-1.25x 重试阶梯会改变板尺寸，而设计里的
  // _placement / _antennaKeepout / _copperVoids 是**绝对 PCB 坐标**，不会跟着变。
  // 实测 8 个声明绝对坐标的设计里 2 个已失效（1 个报错、1 个静默通过）。
  // 最阴险的是它可能不报错：explicitPlacement 会报 moved=15 maxErrMil=0，
  // 因为它是按原坐标摆的 —— 但板变宽 438 mil，所有器件相对位置都变了。
  ['test/absolute-coord-board-size.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
