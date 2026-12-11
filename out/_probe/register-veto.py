"""把 test/antenna-placement-veto.test.mjs 接进 scripts/run-gates.mjs，并同步权威页。"""
import io
import re

GATE = 'scripts/run-gates.mjs'
s = io.open(GATE, encoding='utf-8').read()

anchor = "  ['test/gates-degrade-safely.mjs'],\n];"
assert s.count(anchor) == 1, '锚点不唯一: %d' % s.count(anchor)
new = """  ['test/gates-degrade-safely.mjs'],
  // 布线代价否决线：antenna-placement 选朝向时，若 MST 涨幅超阈值（默认 25%）
  // 默认**不写盘**并要求人确认。此前那个数字只是打印，不参与任何判断 ——
  // 于是「天线修好了」成立，代价没人管。
  // 该测试判的不只是退出码，还判替代建议的**方向**（更省布 / 不多挪器件），
  // 因为写这段时连错两次：退出码都是 1，但建议是反的。
  ['test/antenna-placement-veto.test.mjs'],
];"""
s = s.replace(anchor, new)
io.open(GATE, 'w', encoding='utf-8').write(s)
print('  已接进闸门清单')
