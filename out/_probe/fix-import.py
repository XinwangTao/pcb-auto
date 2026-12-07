"""把 antenna-placement.mjs 的 import 路径与用法说明改到 scripts/ 口径。"""
import io

p = 'scripts/antenna-placement.mjs'
s = io.open(p, encoding='utf-8').read()
before = s
s = s.replace("'../../scripts/enclosure.mjs'", "'./enclosure.mjs'")
s = s.replace('node out/_probe/make-antenna-placement.mjs', 'node scripts/antenna-placement.mjs')
assert s != before, '没有发生替换 —— 锚点不对，别继续'
io.open(p, 'w', encoding='utf-8').write(s)
print('  已改 import 路径与用法说明')
print('  含 ./enclosure.mjs :', "'./enclosure.mjs'" in s)
print('  含 scripts/antenna-placement.mjs :', 'node scripts/antenna-placement.mjs' in s)
