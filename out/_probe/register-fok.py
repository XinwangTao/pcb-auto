import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/structural-infeasibility.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/structural-infeasibility.mjs'],
  // 可打样率：目标标准 #2 的全库可判定版本。此前没有任何闸门把
  // 「fabcheck exit 0 的比例」钉在全库上 —— 单板构建只知道一块板行不行，
  // §9.x 各闸门各盯一个缺陷，没人回答「现在全库是多少」。
  // 基线（2026-12-08T08:02:18+08:00，settle 180s，分母 276）：195 = 70.7% 可下单，
  // 危险方向分歧（自述通过但实际阻断）0 例。
  ['test/fab-ok-rate.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
