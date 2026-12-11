"""对照实验：去掉禁布盒，只留 noConnect，看叶子是否仍为 0。

## 为什么必须做

020725 的三处复核都确认 `leaves=0`、`fabcheck exit 0`。但我发现一个致命细节：

| 产物 | 板尺寸 |
|---|---|
| 旧 `090912`（4 叶子） | **1875 × 1500** |
| 新 `020725`（0 叶子） | **1500 × 1200** |

1500 × 1.25 = 1875、1200 × 1.25 = 1500 —— **旧产物走了 `expand-1.25x` 重试阶梯**，
新产物一次成功所以是真实板尺寸。

所以：
1. 我的禁布盒坐标是从**旧产物**（放大坐标系）读的，在新板上差了 (-97, +300) mil，**位置是错的**。
2. 叶子归零**可能根本不是禁布盒的功劳**，而是「板尺寸不同 ⇒ 布线结果不同」。

## 这正是第 13 轮那个错误形状

第 13 轮我「修了一个真 bug + 归错了因」，look like root cause found。
这次如果不去掉盒子做对照，我会得出「NPTH 禁布区机制可推广」——
而实际上可能只是「换了板尺寸」。

## 实验设计

A 组（现在）：有 noConnect + 2 条（错位）禁布盒 ⇒ 叶子 0
B 组（本次）：有 noConnect，**无禁布盒** ⇒ 叶子 ?

- B 组也 0 ⇒ **禁布盒无用**，我上一轮的推广结论是错的，必须改写
- B 组 > 0 ⇒ 禁布盒确实起作用（哪怕位置偏了），但位置仍需修正

## 备注

同时把盒子坐标修正版本记下来备用：
    正确盒（1500×1200 板）：[74, -953, 121, -906] 与 [302, -953, 350, -906]
"""
import io
import json

P = 'designs/d12-usbc-typec.json'
d = json.loads(io.open(P, encoding='utf-8').read())

assert '_copperVoids' in d, '预期有 _copperVoids'
before = [(v['x0'], v['y0'], v['x1'], v['y1']) for v in d['_copperVoids']]

# 备份原状（还原时用）
io.open('out/_probe/d12.with-voids.json', 'w', encoding='utf-8').write(
    json.dumps(d, ensure_ascii=False, indent=2) + '\n')

# B 组：去掉禁布盒
d.pop('_copperVoids', None)

io.open(P, 'w', encoding='utf-8').write(json.dumps(d, ensure_ascii=False, indent=2) + '\n')

back = json.loads(io.open(P, encoding='utf-8').read())
assert '_copperVoids' not in back, '删除失败'
assert back.get('noConnect') == ['J1.SBU1', 'J1.SBU2'], 'noConnect 丢了'

print(f'  B 组已就绪：去掉 {len(before)} 条禁布盒，保留 noConnect')
for b in before:
    print(f'    移除 [{b[0]}, {b[1]}, {b[2]}, {b[3]}]')
print('  已备份有盒版本 → out/_probe/d12.with-voids.json')
