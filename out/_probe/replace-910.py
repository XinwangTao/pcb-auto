"""替换 §9.10 为正确的两段式版本。"""
import io

P = 'docs/ENCLOSURE.md'
t = io.open(P, encoding='utf-8').read()
SEC = io.open('out/_probe/enclosure-910-fixed.md', encoding='utf-8').read()

i = t.index('## 9.10 ·')
head = t[:i]
# 保留 9.10 之后可能存在的其它节（当前应是最后一节）
after = t[i:]
j = after.find('\n## ', 5)
tail = after[j:] if j > 0 else ''

io.open(P, 'w', encoding='utf-8').write(head + SEC.strip('\n') + '\n' + tail)
print('  已替换 §9.10（保留后续节:', '有' if tail else '无', '）')
