"""修正三处仍带着已被推翻结论的地方。

被推翻的断言：
  「同一块板，一次 0/0、一次 351 叶子。**板子没变**，变的是 DRC 有没有跑。」

推翻它的证据：
  · 55p9fk4 两份 Gerber 大小 99799 vs 175664（差 43.2%）
  · 13pc12u 两份 PnP 2412 vs 6006 字节（差 2.5 倍）
  · 没有一份 0/0 带 drcFalseNegative 事件，且 drcLeafCount 事件是
    {passed:true, leaves:0, total:0, usable:true} —— passed 本来就 true，
    verbose 树是空数组 []
  · pipeline3.js L8595 明确写「空数组 = API 明确回答 0 条违规，这是真证据」

要改的三处：
  ① scripts/run-gates.mjs 里 DRC-ZERO-ZERO 的注册注释
  ② docs/ENCLOSURE.md §9.8 整节
  ③ out/_probe/prove-zz.py 的注入②（引用了已删除的 smoking 段）
"""
import io

# ── ① run-gates.mjs 注册注释 ────────────────────────────────────────
G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
OLD = """  // DRC「0/0」闸门：区分「真的没有违规」与「DRC 一条都没检查」。
  // 实测（2026-12-07，分母 247 份产物）：leaves=0 且 total>0（真的干净）= **0 份**；
  // leaves=0 且 total=0（0/0）= 176 份（71.3%），这些 fabcheck 全判「可下单」。
  // 因果证据：8 个设计上同一块板一次 0/0+可下单、另一次测出 2/4/10/19/188 个叶子
  // —— 板子没变，是 DRC 有没有跑的问题。
  // 与 `dirs: 0` 读成 100% 是同一种错（AGENTS.md「已知的坑」）。
  ['test/drc-zero-zero.mjs'],"""
NEW = """  // DRC「0/0」闸门：把「零违规」与「零测量」两种可能摊开，并标注未验证的设计假设。
  // 事实（2026-12-07，分母 247 份产物）：leaves=0 且 total>0 = **0 份**；
  // leaves=0 且 total=0（空树）= 176 份（71.3%），这些 fabcheck 全判「可下单」。
  // 流水线（pipeline3.js L8595）把空数组解释为「API 明确回答 0 条违规」——
  // **这是设计假设，尚未验证**。若空数组也可能来自「检查没跑」，这 176 份都要重看。
  // 验证方法：在已知有违规的板上做 verbose check，看它会不会给 []（需 EDA）。
  //
  // ⚠ 本闸门第一版曾断言「0/0 = 没测量」，用「同设计两种读数」当因果证据。
  //   该推断已被推翻：同名设计在不同日期的 Gerber/PnP 差异巨大（55p9fk4 Gerber
  //   差 43.2%、13pc12u PnP 差 2.5 倍），跨 run 比的是不同的板。
  ['test/drc-zero-zero.mjs'],"""
assert s.count(OLD) == 1, 'run-gates 锚点不唯一'
io.open(G, 'w', encoding='utf-8').write(s.replace(OLD, NEW))
print('  ① run-gates.mjs 注册注释已改')

# ── ② ENCLOSURE §9.8 整节替换 ───────────────────────────────────────
SEC = io.open('out/_probe/enclosure-98-fixed.md', encoding='utf-8').read()
P = 'docs/ENCLOSURE.md'
t = io.open(P, encoding='utf-8').read()
i = t.index('## 9.8 ·')
t = t[:i] + SEC.strip('\n') + '\n'
io.open(P, 'w', encoding='utf-8').write(t)
print('  ② §9.8 已整节替换')

# ── ③ prove-zz.py 注入② 改成对划分不变量的注入 ──────────────────────
PP = 'out/_probe/prove-zz.py'
p = io.open(PP, encoding='utf-8').read()
i2 = p.index("    ('\u2461")
j2 = p.index("    ('\u2462")
NEW_INJ = """    ('\u2461 \u56db\u6001\u5212\u5206\u584c\u9677\uff08\u628a zz \u4e5f\u7b97\u8fdb clean\uff09',
     "const zz = rows.filter((r) => r.leaves === 0 && r.total === 0);",
     "const zz = rows.filter((r) => r.leaves === 0); /* TEMP-BROKEN */"),
"""
p = p[:i2] + NEW_INJ + p[j2:]
io.open(PP, 'w', encoding='utf-8').write(p)
print('  ③ prove-zz.py 注入②已改')
