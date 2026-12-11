"""接进闸门清单并同步权威页。"""
import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
anchor = "  ['test/drc-zero-zero.mjs'],\n];"
assert s.count(anchor) == 1, '锚点不唯一: %d' % s.count(anchor)
s = s.replace(anchor, """  ['test/drc-zero-zero.mjs'],
  // 槽孔禁布区「结构性失效」：pipeline3.js 7.4 用 pcb_PrimitiveFill(12) 找槽，
  // 而槽是**焊盘孔**（代码自己 L4684 记着）。实测 248 份产物里 found 恒 0、
  // created 恒 0，而 103 份板上确实有槽 —— 这不是「这次没找到」，是**永远找不到**。
  // 这个 0 看上去像「板上没槽」，于是机制失效会被读成「无需处理」。
  // 代码在 L4693 有意停在「只普查、不建禁布区」，理由是罩偏会堵死 GND 通道 ——
  // 本闸门要求这个「已量清、待决定」的状态可见且带数据，不许退化成一行 found: 0。
  ['test/slot-keepout-structural.mjs'],
];""")
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
