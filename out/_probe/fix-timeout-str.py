import io
p = 'test/slot-orientation.mjs'
s = io.open(p, encoding='utf-8').read()
old = "{ encoding: 'utf8', timeout: '120000' }"
new = "{ encoding: 'utf8', timeout: 120000 }"
assert s.count(old) == 1, 'count=%d' % s.count(old)
io.open(p, 'w', encoding='utf-8').write(s.replace(old, new))
print('ok')
