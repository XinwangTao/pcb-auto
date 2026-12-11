import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/fab-ok-rate.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/fab-ok-rate.mjs'],
  // 叶子类型回归：目标点名的「头号阻断 Slot Region to Track」有没有被修掉，
  // 此前没有闸门能回答 —— 单次构建只知「这块板还有几条叶子」，
  // 不知「这个类型在当前代码下还产生吗」。
  // 按产物 mtime 分新旧；新语料 < 3 个产物时明确标「证据弱」。
  // 实测（分母 79 个产物 / 3753 条叶子）：Slot Region 总 159 条、新 0 条，
  // 但新语料只有 1 个产物 ⇒ 证据弱，不等于已修复。
  ['test/leaf-type-regression.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
