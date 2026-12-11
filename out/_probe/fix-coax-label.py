"""把同轴那条反例的 label 改成断言名，让覆盖率闸门能对上。

## 为什么改标签而不是改闸门的匹配

覆盖率闸门的判据是「反例声称覆盖哪条断言」。声称的方式应当**可读且确定**：
标签里带上被覆盖的断言名，人和机器都能看懂。

现在的写法：
    check('★ 螺柱与孔错位 1mm → exit 1', ...)
    check('★ 错位 → 指出对不上的坐标', /对不上|同轴/.test(r1.out))

断言名是 `螺柱与 PCB 安装孔同轴`，但标签里只有「螺柱与孔错位」——
意思对，字面不对。放宽匹配（比如「只要含『同轴』就算」）会让这条闸门
变成模糊匹配，以后改名也能蒙过去。

正确做法：标签直接写断言名，后面跟描述。这样：
  · 人读起来更清楚（知道在测哪条判据）
  · 闸门能精确对上，不需要模糊规则
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = """    check('★ 螺柱与孔错位 1mm → exit 1', r1.code === 1, `exit=${r1.code}`);
    check('★ 错位 → 指出对不上的坐标', /对不上|同轴/.test(r1.out));"""
NEW = """    check('★ 螺柱与 PCB 安装孔同轴：孔错位 1mm → exit 1', r1.code === 1, `exit=${r1.code}`);
    check('★ 螺柱与 PCB 安装孔同轴：错位 → 指出对不上的坐标', /对不上|同轴/.test(r1.out));"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
io.open(P, 'w', encoding='utf-8').write(s.replace(OLD, NEW))
print('  已改同轴反例的标签')
