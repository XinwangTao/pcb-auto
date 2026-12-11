"""删掉 antenna-coverage.mjs 里我留下的一行死代码。"""
import io

p = 'test/antenna-coverage.mjs'
s = io.open(p, encoding='utf-8').read()
dead = "\nif (!process.env.PCB_AUTO_GATE_ROOT && false) console.error('');"
n = s.count(dead)
print('  死代码出现 %d 次' % n)
assert n == 1, '不唯一，停下'
io.open(p, 'w', encoding='utf-8').write(s.replace(dead, ''))
print('  已删')
