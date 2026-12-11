import io
p = 'out/_probe/discriminate-slot-axis.mjs'
s = io.open(p, encoding='utf-8').read()
i = s.index("console.log('  代码注释 L4691-4692")
j = s.index(');', i) + 2
new = ("console.log('  代码注释 L4691-4692 记载 DIP GND HOLE_SIZE 31.496 HOLE_LEN 59.055 '\n"
       "  + '(0.8 x 1.5 mm) —— 与遥测一致，两个来源互证');")
s = s[:i] + new + s[j:]
io.open(p, 'w', encoding='utf-8').write(s)
print('fixed')
