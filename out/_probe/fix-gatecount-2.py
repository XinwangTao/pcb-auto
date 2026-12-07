"""修「闸门条数」这一处的两件事，处置不同。

① docs/MEASUREMENTS.md 的**冻结行**（数字权威页）
   这一页的职责就是记数字，且闸门要求它逐字等于实测值。所以这里**必须**写 48。
   去掉数字会让权威页失去作用。它自带分母（run-gates GATES 清单）、时刻与口径，
   符合 AGENTS.md「数字必须带分母 + 窗口 + 时刻」。

② README.md / README.en.md 里硬编码的「N 道闸门 / N gates」
   中文侧已改成不含计数的说法；英文侧必须同样处理，否则两个语言版本
   说的不是同一件事。数字会漂（这一天从 47 变 48），README 是给人读的介绍，
   读者要的是「有整套闸门」，不是某个会过期的计数 —— 这正是
   AGENTS.md「文件数别记：它会变」那条禁令。
"""
import io
import re

GATES = 48  # 与 `node scripts/run-gates.mjs --list` 的「共 N 条」一致

# ── ① MEASUREMENTS.md 冻结行 ──────────────────────────────────────────
p1 = 'docs/MEASUREMENTS.md'
s1 = io.open(p1, encoding='utf-8').read()
old1 = '| `npm test` 串起来的闸门数 | 47 |'
new1 = '| `npm test` 串起来的闸门数 | %d |' % GATES
assert s1.count(old1) == 1, '冻结行锚点不唯一：%d' % s1.count(old1)
s1 = s1.replace(old1, new1)
io.open(p1, 'w', encoding='utf-8').write(s1)
print('  ① MEASUREMENTS.md 冻结行 47 -> %d' % GATES)

# ── ② 英文 README 三处 ────────────────────────────────────────────────
p2 = 'README.en.md'
s2 = io.open(p2, encoding='utf-8').read()
pairs2 = [
    ('`npm test` (47 gates)',
     '`npm test` (the whole gate suite; count via `node scripts/run-gates.mjs --list`)'),
    ('# 47 gates',
     '# whole gate suite (count changes; query with --list)'),
    ('- **47 gates** run and aggregate',
     '- **The whole gate suite** runs and aggregates'),
]
for a, b in pairs2:
    n = s2.count(a)
    assert n == 1, '英文 README 锚点不唯一：%r count=%d' % (a, n)
    s2 = s2.replace(a, b)
    print('  ② README.en.md  已改: %s' % a[:52])
io.open(p2, 'w', encoding='utf-8').write(s2)

# ── 复核 ──────────────────────────────────────────────────────────────
for p, pat in [('README.md', r'\d+\s*(?:道|项|个)\s*闸门'),
               ('README.en.md', r'\d+\s*gates'),
               ('docs/MEASUREMENTS.md', r'串起来的闸门数 \| \d+')]:
    t = io.open(p, encoding='utf-8').read()
    left = re.findall(pat, t)
    print('  %-22s 残留: %s' % (p, left if left else '无'))
