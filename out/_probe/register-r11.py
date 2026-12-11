"""接进清单 + 追加 §9.9 + 同步闸门数。"""
import io

# ① 清单
G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
anchor = "  ['test/slot-keepout-structural.mjs'],\n];"
assert s.count(anchor) == 1, '锚点不唯一: %d' % s.count(anchor)
s = s.replace(anchor, """  ['test/slot-keepout-structural.mjs'],
  // 槽禁区几何：声明的 _copperVoids(kind='slot') 必须与钻孔文件的 G85 槽段逐条吻合
  // （容差 2.5 mil），且盒内 0 焊盘。几何来自 Drill_PTH_Through.DRL，不是猜的：
  // 两条交叉验证 —— 长度关系（遥测 len = G85 段长 + 直径）与坐标变换
  // （pcb_mil = drill_mm × 39.3700787，不翻转），四段全部对上。
  ['test/slot-void-geometry.mjs'],
  // `_copperVoids` 有效性：built > 0 只证明对象被创建，不证明布线器绕开了。
  // 实测（2026-12-08，分母 249 份产物）：74 份有禁区，58 份（78.4%）0 叶子 0 被穿；
  // 1 份（1.4%）禁区被走线穿过 —— esp32-usbc 的 4 条窄槽禁区，叶子 4→7、净效果更差。
  // 所以机制多数有效但不是保证；本闸门盯「建了却被穿过」这类不报错的失败。
  ['test/coppervoids-effectiveness.mjs'],
];""")
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')

# ② 文档
SEC = io.open('out/_probe/enclosure-99.md', encoding='utf-8').read()
P = 'docs/ENCLOSURE.md'
t = io.open(P, encoding='utf-8').read()
if '## 9.9 ·' in t:
    print('  已有 9.9，跳过')
else:
    io.open(P, 'w', encoding='utf-8').write(t.rstrip('\n') + '\n\n' + SEC.strip('\n') + '\n')
    print('  已追加 §9.9')
