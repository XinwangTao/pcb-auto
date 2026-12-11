"""接进清单 + 写 ENCLOSURE §9.7 + 同步闸门数。"""
import io

# ① 接进清单
G = 'scripts/run-gates.mjs'
s = io.open(G, encoding='utf-8').read()
anchor = "  ['test/lock-reentrancy.mjs'],\n];"
assert s.count(anchor) == 1, '锚点不唯一: %d' % s.count(anchor)
s = s.replace(anchor, """  ['test/lock-reentrancy.mjs'],
  // A/B 可比性：用产物做前后对比前，先排除「路由没跑完」的样本。
  // 我本轮就栽在这里 —— 把一次 routeState=TIMEOUT 的 125 叶子归因给「天线禁区」，
  // 而同一禁区配置另一次构建是 4 叶子（completed）。实测：completed 的叶子中位数 0，
  // 非 completed 是 105。拿叶子数做 A/B 前必须先过滤，否则会得出方向完全
  // 错误、却数字确凿的结论。
  ['test/ab-comparability.mjs'],
];""")
io.open(G, 'w', encoding='utf-8').write(s)
print('  已接进清单')

# ② 写 §9.7
SEC = io.open('out/_probe/enclosure-97.md', encoding='utf-8').read()
P = 'docs/ENCLOSURE.md'
t = io.open(P, encoding='utf-8').read()
if '## 9.7 ·' in t:
    print('  已有 9.7，跳过')
else:
    t = t.rstrip('\n') + '\n\n' + SEC.strip('\n') + '\n'
    io.open(P, 'w', encoding='utf-8').write(t)
    print('  已追加 9.7 节')
