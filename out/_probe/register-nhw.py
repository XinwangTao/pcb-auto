import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/short-circuit-severity.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/short-circuit-severity.mjs'],
  // 净距规划的线宽：走廊/dogleg 的 NEED 必须用**实际线宽**的半宽。
  // 旧代码写死 HALF=3.25（=6.5mil/2），但 thinHopeless 分支跳过了缩窄，
  // 走线仍是 10/12mil ⇒ NEED 少算 1.75~2.75 mil ⇒ 走廊「通过检查」但实际仍违规（假安全）。
  // 实测语料 410/411 = 99.8% 的配对都按旧值算过。
  ['test/need-halfwidth.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
