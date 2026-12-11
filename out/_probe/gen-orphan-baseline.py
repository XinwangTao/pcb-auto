"""生成 docs/ORPHAN-ARTIFACTS.json —— 孤儿产物的声明式基线。

## 基线内容怎么来的

先让闸门退 1（报未登记），把「未登记」清单作为基线内容 ——
**基线是从测量结果生成的，不是我拍的。**

## 每条记什么

- `artifactCount`: 该设计名下有几个孤儿产物
- `buried`: 其中天线被判埋入的个数（这些是「永远修不好的已知缺陷」）
- `why`: 为什么它是孤儿（设计文件改名 / 删除 / 还是本来就只存在于产物里）
- `trackedIn`: 记账在哪

## 重要：这些不是「待修项」

孤儿产物的失败**不可修** —— 设计文件没了，无法重建、无法改坐标。
登记它们的目的不是「以后修」，而是：
1. 让通过率的分母可以被扣掉
2. 如果哪天某个设计名重新出现（或又被删），闸门能发现
"""
import io
import json
import os
import subprocess
import sys

# 跑一次闸门拿「未登记」清单（它会退 1）
r = subprocess.run(['node', 'test/orphan-artifacts.mjs'],
                   capture_output=True, text=True, encoding='utf-8')
out = r.stdout + r.stderr

# 解析表格行：「  设计名   产物数  埋入  ✗ 未登记」
rows = []
for line in out.splitlines():
    line = line.strip()
    if '✗ 未登记' not in line:
        continue
    # 用正则抓 名字 / 数字 / 数字
    import re
    m = re.match(r'^(\S.*?)\s{2,}(\d+)\s+(\d+)\s+✗', line)
    if m:
        rows.append({'name': m.group(1).strip(),
                     'artifactCount': int(m.group(2)),
                     'buried': int(m.group(3))})

if not rows:
    print('  闸门没有报未登记（可能已全部登记）')
    print(out[-800:])
    sys.exit(0)

print(f'  解析到 {len(rows)} 个未登记的孤儿设计名')

WHY_DEFAULT = (
    'designs/ 里已没有同名设计文件（设计被改名或删除），'
    '该产物无法重建、无法改坐标 ⇒ 它的失败**不可修**。'
    '登记目的不是「以后修」，而是让通过率的分母能扣掉它，'
    '并在设计名重新出现/又被删时让闸门发现。'
)

data = {
    '_comment': [
        '孤儿产物基线：这些产物的设计文件在 designs/ 里已不存在，因此永远无法重建或修复。',
        '为什么要登记：任何「N 个产物里 M 个通过」的读数，如果分母含孤儿，',
        '  那个百分比就永远有一个够不到的天花板 —— 而读的人不知道。',
        '判据：未登记的孤儿 → exit 1（说明设计文件被误删/改名）；',
        '      登记了但已不是孤儿 → 提示缩小基线。',
        f'测量：{__import__("datetime").datetime.now().astimezone().isoformat(timespec="seconds")}，'
        '扫描 out/ 全部产物目录（无 settle 窗口 —— 本闸门只做名称对账，不判在飞）。',
    ],
    'orphans': {},
}

for row in sorted(rows, key=lambda x: -x['artifactCount']):
    data['orphans'][row['name']] = {
        'artifactCount': row['artifactCount'],
        'buried': row['buried'],
        'why': WHY_DEFAULT,
        'trackedIn': 'docs/ENCLOSURE.md §9.19',
    }

io.open('docs/ORPHAN-ARTIFACTS.json', 'w', encoding='utf-8').write(
    json.dumps(data, ensure_ascii=False, indent=2) + '\n')

total = sum(v['artifactCount'] for v in data['orphans'].values())
buried = sum(v['buried'] for v in data['orphans'].values())
print(f'  已写 docs/ORPHAN-ARTIFACTS.json：{len(data["orphans"])} 个设计名 / {total} 个产物 / {buried} 个埋入')
