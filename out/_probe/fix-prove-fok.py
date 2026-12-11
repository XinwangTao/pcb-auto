r"""修 prove-fok 的注入③ 期望字符串。

## 实际问题

注入③ **已经让闸门正确变红**（exit=1），失败的是我的期望判据：
我写 `'误判成可下单' in o`，而闸门实际输出是：

```
FAIL ③ 「自述通过但实际阻断」必须为 0（危险方向）  — 1 例：BAD-20260101-000001
```

文案里没有「误判成可下单」。

## 教训

期望要锚在**闸门真的会打印的稳定子串**上（`1 例` + 那个 id），
而不是我自己想象的措辞。
这与仓库里「闸门只锚在稳定子串上，不要锚整句散文」是同一条。
"""
import io

P = 'out/_probe/prove-fok.py'
s = io.open(P, encoding='utf-8').read()

OLD = """results.append(('③ 危险方向分歧非空 → ③ 红', c, 1,
                'FAIL' in o and '误判成可下单' in o))"""

NEW = """# 锚实际输出：「— 1 例：BAD-...」
results.append(('③ 危险方向分歧非空 → ③ 红', c, 1,
                'FAIL' in o and '1 例' in o and 'BAD-20260101-000001' in o))"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  ✓ 期望改为锚「1 例」+ 那个 id')
