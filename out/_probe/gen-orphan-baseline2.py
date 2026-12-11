"""重新生成 ORPHAN-ARTIFACTS.json：解析「待校验」行，并区分产品 / 测试。

## 两类孤儿要分开记

| 类 | 例子 | 含义 |
|---|---|---|
| `product` | `AI_闭环步进驱动板_55p9fk4` | 曾经的真产品设计，文件已不存在 |
| `test` | `NegTest_TinyBoard` / `TriState_BadDesign_Test` / `SHT30_PinHeader` | 测试/演示用设计 |

对「分母扣减」两者一样要扣；分开记是为了读数时能说清
「27 个孤儿里有 3 个是测试产物，不是丢了产品设计」。
"""
import io
import json
import re
import subprocess
from datetime import datetime

r = subprocess.run(['node', 'test/orphan-artifacts.mjs'],
                   capture_output=True, text=True, encoding='utf-8')
out = r.stdout + r.stderr

rows = []
for line in out.splitlines():
    if '待校验' not in line:
        continue
    m = re.match(r'^\s*(\S.*?)\s{2,}(\d+)\s+(\d+)\s+待校验\s*$', line)
    if m:
        rows.append({'name': m.group(1).strip(),
                     'artifactCount': int(m.group(2)),
                     'buried': int(m.group(3))})

assert rows, '没解析到孤儿行 —— 输出格式变了？\n' + out[-1200:]
print(f'  解析到 {len(rows)} 个孤儿设计名')

# 测试/演示用设计的判据：名字里带这些前缀
TEST_PATTERNS = [
    r'^NegTest',
    r'^TriState_',
    r'^SHT30_',
    r'Test$',
    r'_Test$',
]


def is_test(name):
    return any(re.search(p, name) for p in TEST_PATTERNS)


WHY_PRODUCT = (
    'designs/ 里已没有同名设计文件（设计被改名或删除），'
    '该产物无法重建、无法改坐标 ⇒ 它的失败**不可修**。'
    '登记目的不是「以后修」，而是让通过率的分母能扣掉它，'
    '并在设计名重新出现/又被删时让闸门发现。'
)
WHY_TEST = (
    '测试/演示用设计（名字匹配 NegTest / TriState_ / SHT30_ / *_Test），'
    'designs/ 里没有对应文件。'
    '这类产物本来就不是产品交付物，不该出现在任何产品通过率的分母里。'
)

data = {
    '_comment': [
        '孤儿产物基线：这些产物的设计文件在 designs/ 里已不存在，因此永远无法重建或修复。',
        '',
        '为什么要登记：任何「N 个产物里 M 个通过」的读数，如果分母含孤儿，',
        '  那个百分比就永远有一个够不到的天花板 —— 而读的人不知道。',
        '  这与本仓库反复记的错误同源：dirs: 0 不是「全部通过」、旧账不是现值。',
        '',
        '两类（kind 字段）：',
        '  product —— 曾经的真产品设计，文件已不存在（18 个里有 15 个）',
        '  test    —— 测试/演示用设计（NegTest / TriState_ / SHT30_ / *_Test）',
        '  对分母扣减两者一样要扣；分开记是为了读数时能说清「丢的是产品设计还是测试件」。',
        '',
        '判据：未登记的孤儿 → exit 1（说明设计文件被误删/改名）；',
        '      登记了但已不是孤儿 → 提示缩小基线。',
        f'测量：{datetime.now().astimezone().isoformat(timespec="seconds")}，'
        '扫描 out/ 全部产物目录（无 settle 窗口 —— 本闸门只做名称对账，不判在飞）。',
    ],
    'orphans': {},
}

for row in sorted(rows, key=lambda x: (-x['artifactCount'], x['name'])):
    kind = 'test' if is_test(row['name']) else 'product'
    data['orphans'][row['name']] = {
        'kind': kind,
        'artifactCount': row['artifactCount'],
        'buried': row['buried'],
        'why': WHY_TEST if kind == 'test' else WHY_PRODUCT,
        'trackedIn': 'docs/ENCLOSURE.md §9.19',
    }

io.open('docs/ORPHAN-ARTIFACTS.json', 'w', encoding='utf-8').write(
    json.dumps(data, ensure_ascii=False, indent=2) + '\n')

total = sum(v['artifactCount'] for v in data['orphans'].values())
buried = sum(v['buried'] for v in data['orphans'].values())
ntest = sum(1 for v in data['orphans'].values() if v['kind'] == 'test')
print(f'  已写 docs/ORPHAN-ARTIFACTS.json：{len(data["orphans"])} 个设计名'
      f' / {total} 个产物 / {buried} 个埋入 / 其中 {ntest} 个是测试产物')
test_names = [k for k, v in data['orphans'].items() if v['kind'] == 'test']
print(f'  测试类: {test_names}')
