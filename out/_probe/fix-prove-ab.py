"""修 prove-ab.py 的注入③锚点（原锚点还带着已删除的 !r.recovered）。"""
import io

p = 'out/_probe/prove-ab.py'
s = io.open(p, encoding='utf-8').read()

i = s.index("    ('\u2462")
j = s.index("]\n\nresults = []")

NEW = """    ('\u2462 \u53ef\u7591\u6761\u4ef6\u653e\u5bbd\u5230\u6240\u6709\u975e completed',
     "const suspect = rows.filter((r) => r.routeState !== 'completed'\\n  && r.leaves === null);",
     "const suspect = rows.filter((r) => r.routeState !== 'completed'); /* TEMP-BROKEN */"),
"""

s = s[:i] + NEW + s[j:]
io.open(p, 'w', encoding='utf-8').write(s)
print('ok')
