"""放宽注释 claim 的抽取：`★` 前面可以有 `── 10.` 这类编号前缀。

原正则 `/\\/\\/\\s*★\\s*([^\\n]{2,80})/` 要求 ★ 紧跟 `//`，
而实际写法是 `// ── 10. ★ USB1 开口覆盖板厚：…`，于是注释类 claim 一条都没抽到。
"""
import io

P = 'test/negative-coverage.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = "  for (const m of src.matchAll(/\\/\\/\\s*★\\s*([^\\n]{2,80})/g)) claims.push(m[1]);"
NEW = "  for (const m of src.matchAll(/\\/\\/[^\\n]*?★\\s*([^\\n]{2,80})/g)) claims.push(m[1]);"

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
io.open(P, 'w', encoding='utf-8').write(s.replace(OLD, NEW))
print('  已放宽注释 claim 抽取')
