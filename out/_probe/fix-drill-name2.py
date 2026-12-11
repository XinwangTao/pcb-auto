import io
p = 'out/_probe/read-drill-slots.mjs'
s = io.open(p, encoding='utf-8').read()
# 直接硬编码已列出的文件名，别再靠正则猜
old = """  const drillName = list.find((n) => /^Drill_PTH_Through\\\\.DRL$/i.test(n))
    || list.find((n) => /Drill.*PTH.*\\\\.DRL$/i.test(n) && !/NPTH/i.test(n));"""
new = """  const drillName = list.find((n) => n === 'Drill_PTH_Through.DRL')
    || list.find((n) => /Drill_PTH_Through\\.DRL/.test(n) && !/NPTH_Via|NPTH_Through/.test(n));"""
if s.count(old) != 1:
    # 打印实际内容帮助定位
    i = s.index('const drillName')
    print('实际行:', repr(s[i:i+200]))
else:
    io.open(p, 'w', encoding='utf-8').write(s.replace(old, new))
    print('ok')
