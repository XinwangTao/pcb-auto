"""接进清单 + 追加 §9.11 + 同步闸门数与 MEASUREMENTS。"""
import io
import json
import re

# ── ① 清单 ─────────────────────────────────────────────────────────
G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
anchor = "  ['test/slot-orientation.mjs'],\n];"
assert s.count(anchor) == 1, '锚点不唯一: %d' % s.count(anchor)
s = s.replace(anchor, """  ['test/slot-orientation.mjs'],
  // DRC「Slot Region」同一性：那个障碍物是槽，还是不镀铜的定位柱？
  // 实测（2026-12-08，分母 45 个产物 / 105 条 slotGeoCmp 障碍物）：
  // **44 条（41.9%）实为 NPTH 定位柱**（0.6mm 圆孔），中心距 0.17–0.20 mil。
  // 这解开了 esp32-usbc 十四轮的 fabcheck 阻断：DRC 报的「Slot Region」不是槽。
  // 而 pipeline3.js 的 NPTH 普查只遍历焊盘（定位柱不是焊盘）⇒ npthCount 恒 0，
  // 这个 0 被读成「板上没有 NPTH」，把答案藏了 13 轮。
  ['test/drc-slot-is-npth.mjs'],
];""")
io.open(G, 'w', encoding='utf-8').write(s)
print('  ① 已接进清单')

# ── ② 文档 ─────────────────────────────────────────────────────────
SEC = io.open('out/_probe/enclosure-911.md', encoding='utf-8').read()
P = 'docs/ENCLOSURE.md'
t = io.open(P, encoding='utf-8').read()
if '## 9.11 ·' in t:
    print('  ② 已有 9.11，跳过')
else:
    io.open(P, 'w', encoding='utf-8').write(t.rstrip('\n') + '\n\n' + SEC.strip('\n') + '\n')
    print('  ② 已追加 §9.11')

# ── ③ MEASUREMENTS：记录首个可下单产物 ────────────────────────────
M = 'docs/MEASUREMENTS.md'
m = io.open(M, encoding='utf-8').read()
NEEDLE = '| `npm test` 串起来的闸门数 |'
i = m.index(NEEDLE)
# 在该行所在表格块的末尾插入新行
j = m.index('\n\n', i) if '\n\n' in m[i:] else len(m)
row = ('| 首个 fabcheck 退出码 0 的产物 | **1 个** '
       '（`out/AI_ESP32_C3_最小系统_13pc12u-20261208-005227`） '
       '| `scripts/fabcheck.js <dir>` 退出码；分母 = 全部产物目录 | '
       '新构建会改变 —— 这是**某一次构建的读数**，不是通过率 | '
       '2026-12-08T00:56+08:00（构建 235.9 s） | '
       '三处复核一致：fabcheck exit 0、`cli/pcb.mjs fabcheck` orderable:true、'
       '`verify` PASS 21/21 |\n')
if '首个 fabcheck 退出码 0' in m:
    print('  ③ MEASUREMENTS 已有该行，跳过')
else:
    m = m[:j] + '\n' + row + m[j:]
    io.open(M, 'w', encoding='utf-8').write(m)
    print('  ③ MEASUREMENTS 已记录首个可下单产物')
