"""接进清单 + 追加 §9.10 + 同步闸门数。"""
import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
anchor = "  ['test/coppervoids-effectiveness.mjs'],\n];"
assert s.count(anchor) == 1, '锚点不唯一: %d' % s.count(anchor)
s = s.replace(anchor, """  ['test/coppervoids-effectiveness.mjs'],
  // 槽孔朝向：pipeline 的槽矩形朝向 vs 钻孔 G85 实际朝向。
  // 实测（2026-12-08，分母 12 个产物 / 24 条槽）：**24 条全部朝向相反，零例外**。
  // 根因 pipeline3.js L6564 `horiz = |rot mod 180| < 45` 把 rot=180 判成长轴沿 X，
  // 而钻孔 G85 在同一槽上是 Δx=0（长轴沿 Y）。
  // 后果：clearance 按旋转 90° 的矩形推走线 ⇒ 修 4 条变 9 条 ⇒ 整轮撤回 ⇒
  // esp32-usbc 的 4 个 Slot Region 叶子永远消不掉（fabcheck 唯一阻断）。
  // 本闸门不改 pipeline3.js（另一会话持有），只让这个事实持续可见。
  ['test/slot-orientation.mjs'],
];""")
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')

SEC = io.open('out/_probe/enclosure-910.md', encoding='utf-8').read()
P = 'docs/ENCLOSURE.md'
t = io.open(P, encoding='utf-8').read()
if '## 9.10 ·' in t:
    print('  已有 9.10，跳过')
else:
    io.open(P, 'w', encoding='utf-8').write(t.rstrip('\n') + '\n\n' + SEC.strip('\n') + '\n')
    print('  已追加 §9.10')
