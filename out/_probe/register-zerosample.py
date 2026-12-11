import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/negative-coverage.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/negative-coverage.mjs'],
  // 零样本行为：闸门在「out/ 里 0 个产物目录」时必须正确表达「没测成」。
  // 真的**去跑**，不靠「源码里有没有 process.exit(2)」这种文本证据 ——
  // 本 session 反复踩到「文本存在 ≠ 行为成立」。
  // 两类判定：依赖 out/ 产物的必须退 2/1 或明说没样本；
  // 自带样本（designs/ · 构造场景 · fixtures 快照）的允许退 0，但必须点名来源。
  // AGENTS.md 记载过真实事故：没有任何产物的全新克隆里报出「56 个目录 / 53 可下单」。
  ['test/zero-sample-behaviour.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
