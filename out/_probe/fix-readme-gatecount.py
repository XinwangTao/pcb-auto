"""把 README 里硬编码的「47 道闸门」改成不含计数的说法。

为什么不是改成 48：AGENTS.md 明令「文件数别记：它会变」。实测这一天里
闸门清单从 47 变成 48（别的会话新增一道），README 三处 47 全部失效，
而 numbers-consistency 闸门正好抓到了它（7 处与实测 48 不符）。
把 47 改成 48 只是把下一次漂移的日期推后；正确做法是**不写这个数**，
改成「用 --list 查当前值」—— 那样它永远不会腐烂。
"""
import io

p = 'README.md'
s = io.open(p, encoding='utf-8').read()

reps = [
    (
        '所以 `.tgz` 里 `npm test`（47 道闸门）、',
        '所以 `.tgz` 里 `npm test`（整套闸门，条数以 `node scripts/run-gates.mjs --list` 为准）、',
    ),
    (
        '> npm install && npm test        # 47 道闸门',
        '> npm install && npm test        # 整套闸门（条数会变，用 --list 查当前值）',
    ),
    (
        '- **47 道闸门**由 `scripts/run-gates.mjs` 全跑 + 汇总',
        '- **闸门全套**由 `scripts/run-gates.mjs` 全跑 + 汇总（条数不写进文档：它会变，用 `--list` 查）',
    ),
]

for a, b in reps:
    n = s.count(a)
    print('  x%d  %s' % (n, a[:60]))
    assert n == 1, '锚点不唯一，停下（count=%d）' % n
    s = s.replace(a, b)

io.open(p, 'w', encoding='utf-8').write(s)
print('  已改 3 处')

# 复核：不应再有任何「N 道闸门」
import re
left = re.findall(r'\d+\s*(?:道|项|个)\s*闸门', s)
print('  残留硬编码计数:', left if left else '无')
