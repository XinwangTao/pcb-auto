"""把数字权威页的闸门数同步到实测值（新增两道闸门之后）。

MEASUREMENTS.md 是**数字权威页**：它的冻结行由 numbers-consistency 逐字核对实测值。
README 里不写这个数（AGENTS.md「文件数别记：它会变」），但权威页必须写 ——
它的职责就是记数字，且带分母（run-gates 的 GATES 清单）、时刻与口径。
"""
import io
import re
import sys

want = sys.argv[1] if len(sys.argv) > 1 else '51'
p = 'docs/MEASUREMENTS.md'
s = io.open(p, encoding='utf-8').read()

# 用正则定位，避免手写反引号（PowerShell 会把反引号当转义符吃掉）
pat = re.compile(r'(\| `npm test` 串起来的闸门数 \| )(\d+)( \|)')
m = pat.search(s)
assert m, '没找到冻结行'
print('  当前值: ' + m.group(2) + ' → ' + want)
io.open(p, 'w', encoding='utf-8').write(
    pat.sub(lambda mm: mm.group(1) + want + mm.group(3), s, count=1))

for line in io.open(p, encoding='utf-8'):
    if '串起来的闸门数' in line:
        print('  落地: ' + line.strip()[:150])
