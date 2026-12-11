import io
P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

OLD1 = "  check('★ 螺柱与孔错位 1mm → exit 1', r1.code === 1, `exit=${r1.code}`);"
NEW1 = "  check('★ 螺柱与 PCB 安装孔同轴：错位 1mm → exit 1', r1.code === 1, `exit=${r1.code}`);"
assert s.count(OLD1) == 1, 'a1=%d' % s.count(OLD1)
s = s.replace(OLD1, NEW1)

OLD2 = "  check('★ 错位 → 指出对不上的坐标', /对不上|同轴/.test(r1.out));"
NEW2 = "  check('★ 螺柱与 PCB 安装孔同轴：错位 → 指出对不上的坐标', /对不上|同轴/.test(r1.out));"
assert s.count(OLD2) == 1, 'a2=%d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已改 2 处同轴反例标签')
