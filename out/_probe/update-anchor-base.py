"""更新 docs/FAILURES.md 的 ANCHOR-BASE，并追加本次重锚记录。

为什么单独写成文件：中文锚点经 pwsh here-string 传递时会被吞/改形，
上一次操作因此断言失败（插入点"不唯一"），文件未被改动 —— 断言救了一次。
"""
import io
import sys

cur_sha = sys.argv[1]
cur_lines = sys.argv[2]

p = 'docs/FAILURES.md'
s = io.open(p, encoding='utf-8').read()

# ① 只改第一行的 ANCHOR-BASE（L7 是历史记录，必须保留）
old_base = '<!-- ANCHOR-BASE: scripts/pipeline3.js sha256_12=7081766F3335'
new_base = '<!-- ANCHOR-BASE: scripts/pipeline3.js sha256_12=' + cur_sha
assert s.count(old_base) == 1, 'ANCHOR-BASE 首行锚点不是唯一：%d' % s.count(old_base)
s = s.replace(old_base, new_base)

# ② 在「复核示例」前追加一条历史记录（不覆盖既有历史）
anchor = '复核示例（行号指向的行仍应含锚点原文）：'
assert s.count(anchor) == 1, '插入点不是唯一：%d' % s.count(anchor)

# 找到该行行首，插在它前面
idx = s.index(anchor)
line_start = s.rfind('\n', 0, idx) + 1
indent = s[line_start:idx]

record = (
    indent + '2026-12-07T20:40 再次按内容重锚至 sha256_12=' + cur_sha + '（' + cur_lines + ' 行）：\n'
    + indent + '原因是对 core/ops.mjs 新增 build-board 之后，本文件 27 处内容锚点的行号全部漂移；\n'
    + indent + '已按锚点原文逐个重新定位（不是加偏移）。同时给 ARCHITECTURE.md 的操作表补上内容锚点，\n'
    + indent + '那张表此前 12 处引用全部无锚点且全部失效（census 指 470 真实 927、verify 614/1122、\n'
    + indent + 'doctor 888/1183），而闸门一直绿 —— 正是本节自己记的那条教训。\n'
)
s = s[:line_start] + record + s[line_start:]

io.open(p, 'w', encoding='utf-8').write(s)
print('  ANCHOR-BASE 已更新为 ' + cur_sha + '（' + cur_lines + ' 行）')
print('  已追加重锚记录')
