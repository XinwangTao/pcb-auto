"""写 docs/LEAF-VARIANCE.json：DRC 叶子波动的声明式基线。

## 为什么必须记这个

实测（本轮）同一个设计、同一段代码、同一板框，连构建两次：

| 构建 | 叶子 | `SMD Pad to Track` 位置 |
|---|---|---|
| 03:16 | 18 | (675,−207) (678,−209) (682,−210) (146,−2449)×2 (138,−2698) (162,−2700) |
| 03:41 | **7** | (617,−231) (126,−2449)×2 (111,−2440)×2 (111,−2441) (110,−2446) |

**两次都是 7 条，但位置集合完全不相交（相同位置 0 个）。**

⇒ 叶子数是**随机变量**。任何「我把叶子从 N 降到 M」的声明，
如果 N 和 M 来自不同单次构建，**可能只是骰子不同**。

这条基线登记「每个设计的波动范围」，让每个改善声明都能被复核。

## 基线从测量结果生成
"""
import io
import json
import os
import re
import subprocess

# 先让闸门跑一遍拿表（它会因缺基线退 2，但表格已打印）
r = subprocess.run(['node', 'test/drc-leaf-variance.mjs'],
                   capture_output=True, text=True, encoding='utf-8')
out = r.stdout + r.stderr

# 解析「波动最大的 12 个设计」表： 名称  次数  范围  极差  出现过的值 [★]
rows = []
for line in out.splitlines():
    m = re.match(r'^\s{2}(\S.*?)\s{2,}(\d+)\s{2,}(\d+)~(\d+)\s{2,}(\d+)\s{2,}([\d,]+)\s*(★?)\s*$', line)
    if m:
        rows.append({
            'name': m.group(1).strip(),
            'runs': int(m.group(2)),
            'min': int(m.group(3)),
            'max': int(m.group(4)),
            'spread': int(m.group(5)),
            'values': [int(x) for x in m.group(6).split(',') if x],
        })

if not rows:
    print('  没解析到高波动条目 —— 可能极差都 < 10')
    print(out[-1500:])
    raise SystemExit(0)

print(f'  解析到 {len(rows)} 条（表格最多显示 12 条）')

data = {
    '_comment': [
        'DRC 叶子波动的声明式基线。',
        '',
        '为什么必须记：实测同一设计、同一段代码、同一板框连构建两次，',
        '  「SMD Pad to Track」都是 7 条，但位置集合**完全不相交**（相同位置 0 个）。',
        '  ⇒ 叶子数是随机变量。任何「我把叶子从 N 降到 M」的声明，',
        '    如果 N 和 M 来自不同单次构建，**可能只是骰子不同**，不是真的修好了什么。',
        '',
        '判据：极差 ≥ 10 的设计必须在此登记（未登记 → exit 1）；',
        '      登记了但极差已缩小的 → 提示缩小基线。',
        '      只对「多次构建」的设计算得出来；单次构建的设计算不出波动，',
        '      闸门会如实报「不可复核」而不是当它稳定。',
        '',
        '用法：引用任何「叶子从 N 降到 M」之前，先查这里该设计的波动范围。',
        '      若 M 落在 [min, max] 内，那个「改善」不成立。',
        '',
        f'测量：{__import__("datetime").datetime.now().astimezone().isoformat(timespec="seconds")}，',
        '扫描 out/ 全部产物目录（无 settle 窗口 —— 本闸门只做统计，不判在飞）。',
    ],
    'known': {},
}

for row in rows:
    if row['spread'] < 10:
        continue
    data['known'][row['name']] = {
        'runs': row['runs'],
        'min': row['min'],
        'max': row['max'],
        'spread': row['spread'],
        'observedValues': row['values'],
        'why': (
            f'同一设计 {row["runs"]} 次构建的叶子数在 {row["min"]}~{row["max"]} 之间波动'
            f'（极差 {row["spread"]}）。'
            '布线是非确定性的（AGENTS.md 已记），但此前没有量具量化过它。'
            '**任何在本设计上的「叶子从 N 降到 M」声明，必须先对照这个范围**：'
            f'若 M ∈ [{row["min"]}, {row["max"]}]，则不能归因为改动，只是骰子。'
        ),
        'trackedIn': 'docs/ENCLOSURE.md §9.21',
    }

io.open('docs/LEAF-VARIANCE.json', 'w', encoding='utf-8').write(
    json.dumps(data, ensure_ascii=False, indent=2) + '\n')

print(f'  已写 docs/LEAF-VARIANCE.json：{len(data["known"])} 个高波动设计')
for k, v in data['known'].items():
    print(f'    {k}: {v["runs"]} 次 {v["min"]}~{v["max"]} 极差 {v["spread"]}')
