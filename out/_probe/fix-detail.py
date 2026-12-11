import io
p = 'out/_probe/keepout-copper-detail.mjs'
s = io.open(p, encoding='utf-8').read()
old = "console.log('     detail:', JSON.stringify(b.detail).slice(0, 900));"
new = "console.log('     detail:', JSON.stringify(b.detail || b).slice(0, 1400));"
assert s.count(old) == 1, 'anchor %d' % s.count(old)
io.open(p, 'w', encoding='utf-8').write(s.replace(old, new))
print('ok')
