import io
p = 'out/_probe/prove-slot-orientation.py'
s = io.open(p, encoding='utf-8').read()

# ② 的锚点含大量反斜杠，改为不含反斜杠的稳定子串：
#    把 `if (!g) continue;` 改成 `if (true) continue;`（等价于永不产出槽）
i = s.index("    ('② G85 正则改成永不匹配（模拟无槽）',")
j = s.index("    ('③ 遥测事件名改成不存在',")
NEW = """    ('② 槽解析永不产出（模拟无槽）',
     [("    if (!g) continue;", "    if (true) continue; /* TB */")], 2),
"""
s = s[:i] + NEW + s[j:]
io.open(p, 'w', encoding='utf-8').write(s)
print('ok')
