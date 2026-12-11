"""把新反例的 label 改成含完整断言名，让 negative-coverage 能对上。

断言名（含插值，会展开成 USB1）：
  `${c.des} 开口与连接器切向对齐（沿墙方向）`
  `${c.des} 开口切向跨度覆盖连接器`

所以 label 必须含「USB1 开口与连接器切向对齐（沿墙方向）」这样的完整形态。
"""
import io

P = 'test/enclosure-verify-selftest.mjs'
s = io.open(P, encoding='utf-8').read()

SUBS = [
    ("check('★ 切向对齐的好样本通过'",
     "check('★ USB1 开口与连接器切向对齐（沿墙方向）：好样本通过'"),
    ("check('★ 开口沿墙偏 20mm → exit 1'",
     "check('★ USB1 开口与连接器切向对齐（沿墙方向）：偏 20mm → exit 1'"),
    ("check('★ 切向偏了 → 指出是切向偏差'",
     "check('★ USB1 开口与连接器切向对齐（沿墙方向）：指出切向偏差'"),
    ("check('★ 开口跨度 8.0mm < 连接器 8.94mm → exit 1'",
     "check('★ USB1 开口切向跨度覆盖连接器：跨度 8.0mm < 8.94mm → exit 1'"),
    ("check('★ 跨度不够 → 指出覆盖不了连接器'",
     "check('★ USB1 开口切向跨度覆盖连接器：指出覆盖不了'"),
]

n = 0
for old, new in SUBS:
    c = s.count(old)
    if c == 1:
        s = s.replace(old, new)
        n += 1
    else:
        print(f'  ⚠ 跳过（{c} 次）: {old[:52]}')

io.open(P, 'w', encoding='utf-8').write(s)
print(f'  已改 {n} / {len(SUBS)} 处 label')
