"""对照实验通报：三个变量混在一起，必须逐个排除。

## 目前的三组数据（都是 USBC_Power_ESD，2026-12-08）

| 组 | noConnect | 禁布盒 | 板尺寸 | 叶子 | fabcheck | 耗时 |
|---|---|---|---|---|---|---|
| 旧 090912（11-26） | **无** | 无 | 1875×1500 | 4 | exit 1 | - |
| A 020725 | 有 | **2 条（错位）** | 1500×1200 | **0** | exit 0 | 267s |
| B 021522 | 有 | **无** | 1875×1500 | **0** | exit 0 | 179s |

## 由此可得

**禁布盒不是叶子归零的原因** —— B 组没有盒子，叶子照样是 0。
所以上一轮我打算写的「NPTH 禁布区机制可推广到 USBC_Power_ESD」是**错的**，
必须改写。这正是第 13 轮「正确修复 + 错误归因」的第二次复发。

## 但还不能得出「noConnect 是原因」

因为 A 组和 B 组**板尺寸不同**（1500×1200 vs 1875×1500）。
板尺寸不同 ⇒ 布线完全不同的结果，叶子数本来就可能不同。

三个候选原因：
  C1. 修了 noConnect（静态审计通过后，流水线第一次能跑完）
  C2. 板尺寸/布线路径的偶然性（一次跑通，没走 expand 阶梯）
  C3. 时间因素（11-26 → 12-08 之间别的修复）

## 决定性实验

跑第三次：**有 noConnect、无禁布盒**，并强制不让它走 expand 阶梯
（或至少观察它落在哪个尺寸）。如果仍是 0 叶子，则 C1 或 C2 成立；
再把 noConnect 去掉跑一次，才能分离 C1。

更干净的做法：**去掉 noConnect，只保留原始设计，看是否能复现 4 叶子**。
如果不能复现，说明 C2/C3（与 noConnect 无关）。
"""
import io

print(__doc__)

# 记录三组数据到 json，供文档引用
import json
rows = [
    {'group': 'old-090912', 'date': '2026-11-26', 'noConnect': False, 'voids': 0,
     'board': [1875, 1500], 'leaves': 4, 'fabcheck': 1, 'note': '修复前的基线'},
    {'group': 'A-020725', 'date': '2026-12-08T02:07:25+08:00', 'noConnect': True, 'voids': 2,
     'board': [1500, 1200], 'leaves': 0, 'fabcheck': 0, 'note': '禁布盒坐标错位（差 -97,+300）'},
    {'group': 'B-021522', 'date': '2026-12-08T02:15:22+08:00', 'noConnect': True, 'voids': 0,
     'board': [1875, 1500], 'leaves': 0, 'fabcheck': 0, 'note': '无禁布盒，叶子仍为 0'},
]
io.open('out/_probe/r19-controls.json', 'w', encoding='utf-8').write(
    json.dumps(rows, ensure_ascii=False, indent=2) + '\n')
print('  三组数据已记录 → out/_probe/r19-controls.json')
