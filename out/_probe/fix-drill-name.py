import io
p = 'out/_probe/read-drill-slots.mjs'
s = io.open(p, encoding='utf-8').read()
old = "const drillName = list.find((n) => /Drill.*PTH.*\\.DRL$/i.test(n) && !/NPTH/i.test(n));"
new = "const drillName = list.find((n) => /^Drill_PTH_Through\\.DRL$/i.test(n))\n    || list.find((n) => /Drill.*PTH.*\\.DRL$/i.test(n) && !/NPTH/i.test(n));"
assert s.count(old) == 1, 'anchor %d' % s.count(old)
io.open(p, 'w', encoding='utf-8').write(s.replace(old, new))
print('ok')
