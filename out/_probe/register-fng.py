import io

G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
a = "  ['test/leaf-type-regression.mjs'],\n];"
assert s.count(a) == 1, 'anchor %d' % s.count(a)

NEW = """  ['test/leaf-type-regression.mjs'],
  // 成功分支的闸门读数不许为 null（「产物格式」假阴性）。
  // 实测：Crystal_RTC_Clock 重跑产物完美（ok=true/leaf=0/fabcheck exit=0/14 Gerber 8 层齐），
  // 但 run-all 报 exit 2「没能测量（这些闸门没有读数：产物格式）」——
  // $script:LastFmtBad 的唯一初始化点在**失败分支**，成功分支读到 $null。
  // 这是「读不到输入却报通过」的镜像：读得到输入却报没读到。
  ['test/fmt-null-gate.mjs'],
];"""

s = s.replace(a, NEW)
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')
