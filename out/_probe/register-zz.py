"""接进闸门清单并同步权威页。"""
import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
anchor = "  ['test/ab-comparability.mjs'],\n];"
assert s.count(anchor) == 1, '锚点不唯一: %d' % s.count(anchor)
s = s.replace(anchor, """  ['test/ab-comparability.mjs'],
  // DRC「0/0」闸门：区分「真的没有违规」与「DRC 一条都没检查」。
  // 实测（2026-12-07，分母 247 份产物）：leaves=0 且 total>0（真的干净）= **0 份**；
  // leaves=0 且 total=0（0/0）= 176 份（71.3%），这些 fabcheck 全判「可下单」。
  // 因果证据：8 个设计上同一块板一次 0/0+可下单、另一次测出 2/4/10/19/188 个叶子
  // —— 板子没变，是 DRC 有没有跑的问题。
  // 与 `dirs: 0` 读成 100% 是同一种错（AGENTS.md「已知的坑」）。
  ['test/drc-zero-zero.mjs'],
];""")
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
