"""补颜色常量 C（脚本里没有，我引用错了）。"""
import io

P = 'scripts/_enclosure-verify.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = "const quiet = argv.includes('--quiet');"
NEW = """const quiet = argv.includes('--quiet');
// 颜色：与 test/ 下其它闸门同一套。用于「未核对」这类展示行（不是断言）。
const C = {
  reset: '\\x1b[0m', dim: '\\x1b[90m',
  green: '\\x1b[32m', red: '\\x1b[31m', yellow: '\\x1b[33m',
};"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已补颜色常量 C')
