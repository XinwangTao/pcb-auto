"""把权威页的闸门数从 48 改成 49（新增 test/build-board-args.mjs 之后）。

为什么这个数必须跟着改：docs/MEASUREMENTS.md 是**数字权威页**，
它的冻结行由 numbers-consistency 闸门逐字核对对实测值。
README 里不写这个数（「文件数别记」），但权威页必须写 —— 它的职责就是记数字，
且带分母（run-gates 的 GATES 清单）、时刻与口径。
"""
import io
import re

p = 'docs/MEASUREMENTS.md'
s = io.open(p, encoding='utf-8').read()

# 用正则定位那一行，避免手写反引号（PowerShell 会把反引号当转义符吃掉）
pat = re.compile(r'(\| `npm test` 串起来的闸门数 \| )(\d+)( \|)')
m = pat.search(s)
assert m, '没找到冻结行'
print('  当前值:', m.group(2))
s2 = pat.sub(lambda mm: mm.group(1) + '49' + mm.group(3), s, count=1)
io.open(p, 'w', encoding='utf-8').write(s2)
print('  已改为 49')

# 复核：这一行现在长什么样
for line in s2.split('\n'):
    if '串起来的闸门数' in line:
        print('  落地:', line.strip())
