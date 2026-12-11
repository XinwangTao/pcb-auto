import io
p = 'out/_probe/read-drill-slots.mjs'
s = io.open(p, encoding='utf-8').read()
old = """  `], { encoding: 'utf8', timeout: 60000 }).trim().split('\\n');"""
new = """  `], { encoding: 'utf8', timeout: 60000 }).split(/\\r?\\n/).map((x) => x.trim()).filter(Boolean);"""
assert s.count(old) == 1, 'anchor %d' % s.count(old)
s = s.replace(old, new)
# 同时检查是否还有 trim().split 的写法
s = s.replace("}).trim().split('\\n');", "}).split(/\\r?\\n/).map((x) => x.trim()).filter(Boolean);")
io.open(p, 'w', encoding='utf-8').write(s)
print('ok')
