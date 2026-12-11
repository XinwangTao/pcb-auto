"""修 fix-obstacle-src-label 的断言：我的计数把同一处数了两次。

`s.count("obs.src || 'contour'")` 会**同时**匹配到
`obs ? (obs.src || 'contour') : null` 里的那一段，
于是 2 + 3 = 5。实际只有 3 处 `obsSrc:` 行。

正确做法：按 `obsSrc` 出现次数校验，不看子串。
"""
import io

P = 'out/_probe/fix-obstacle-src-label.py'
s = io.open(P, encoding='utf-8').read()

OLD = """n = s.count("obs.src || 'contour'") + s.count("obs ? (obs.src || 'contour') : null")
assert n == 3, '预期 3 处 obsSrc 默认值，实际 %d' % n"""
NEW = """# 按 obsSrc 行数校验 —— 不要用子串计数：
# `s.count("obs.src || 'contour'")` 会把 `obs ? (obs.src || 'contour') : null` 里
# 那一段**也**数上，于是 3 处被数成 5 处。
n = len([ln for ln in s.split('\\n') if "obsSrc:" in ln and "'contour'" in ln])
assert n == 3, '预期 3 处 obsSrc 默认值，实际 %d' % n"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已修断言：按 obsSrc 行数统计')
