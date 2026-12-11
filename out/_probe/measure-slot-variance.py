"""量「Slot Region to Track」这一个类型自己的波动 —— 总叶子数不算数，但单类型可能算。

## 为什么必须分开量

`--check-claim` 说 `18 → 7` 不成立（7 落在 [7,62] 内）。
但对照实验显示 Slot Region 是 3/2（无禁布区）vs 0（有禁布区）。

**总叶子数** 是 7 种类型之和，每种的随机性叠加 ⇒ 波动巨大（[7,62]）。
**单个类型** 可能稳定得多。所以「机制有效」应该用**该类型的叶子数**去证明，
不是用总数。
"""
import io
import json
import os
import re

OUT = 'out'
TARGET = 'Clearance Error | Slot Region to Track'

by_design = {}
for d in sorted(os.listdir(OUT)):
    if d.startswith('_') or d == 'latest':
        continue
    full = os.path.join(OUT, d)
    if not os.path.isdir(full):
        continue
    name = None
    sp = os.path.join(full, '_design.snapshot.json')
    if os.path.exists(sp):
        try:
            name = json.load(open(sp, encoding='utf-8')).get('name')
        except Exception:
            pass
    if not name:
        m = re.match(r'^(.+)-\d{8}-\d{6}$', d)
        if m:
            name = m.group(1)
    if not name:
        continue

    lp = os.path.join(full, '_log.json')
    if not os.path.exists(lp):
        continue
    try:
        lg = json.load(open(lp, encoding='utf-8'))
    except Exception:
        continue
    e = next((x for x in (lg.get('entries') or [])
              if isinstance(x, dict) and x.get('s') == 'drcLeaves'), None)
    # 没有 drcLeaves 事件 = 所有类型都为 0
    by_type = (e['v'].get('byType') or {}) if e else {}
    slot = by_type.get(TARGET, 0)

    # 是否声明了 _copperVoids（从设计快照读，这是构建时的事实）
    voids = None
    if os.path.exists(sp):
        try:
            snap = json.load(open(sp, encoding='utf-8'))
            v = snap.get('_copperVoids')
            voids = len(v) if isinstance(v, list) else 0
        except Exception:
            pass

    by_design.setdefault(name, []).append({'dir': d, 'slot': slot, 'voids': voids})

print(f'=== 目标类型：{TARGET} ===')
print()

# 1) 每个设计的 Slot Region 波动
rows = []
for name, runs in by_design.items():
    if len(runs) < 2:
        continue
    counts = sorted(r['slot'] for r in runs)
    rows.append({'name': name, 'runs': len(counts),
                 'min': counts[0], 'max': counts[-1],
                 'spread': counts[-1] - counts[0], 'values': counts})

rows.sort(key=lambda x: -x['spread'])
print('  Slot Region 波动最大的设计：')
print('  ' + '设计'.ljust(36) + '次数'.ljust(6) + '范围'.ljust(10) + '极差'.ljust(6) + '出现过的值')
for r in rows[:12]:
    nm = str(r['name'])[:34].ljust(36)
    rr = f"{r['min']}~{r['max']}".ljust(10)
    print('  ' + nm + str(r['runs']).ljust(6) + rr
          + str(r['spread']).ljust(6) + ','.join(map(str, sorted(set(r['values'])))))

# 2) 关键：按「有无 _copperVoids」分组，看 Slot Region 的分布
print()
print('  === 按「是否声明 _copperVoids」分组 ===')
with_v, without_v = [], []
for name, runs in by_design.items():
    for r in runs:
        if r['voids'] is None:
            continue
        (with_v if r['voids'] > 0 else without_v).append((name, r['dir'], r['slot'], r['voids']))

def summarize(label, arr):
    if not arr:
        print(f'  {label}: 无样本')
        return
    slots = [x[2] for x in arr]
    zeros = slots.count(0)
    print(f'  {label}: {len(arr)} 次构建')
    print(f'    Slot Region 合计 {sum(slots)}，均值 {sum(slots)/len(slots):.2f}')
    print(f'    为 0 的次数 {zeros}/{len(arr)} = {100.0*zeros/len(arr):.1f}%')
    print(f'    范围 [{min(slots)}, {max(slots)}]')

summarize('有 _copperVoids', with_v)
print()
summarize('无 _copperVoids', without_v)

# 3) 只看 Mic_V3（我的对照实验对象）
print()
print('  === Mic_V3 自己的记录 ===')
for name, runs in by_design.items():
    if name != 'ESP32S3_Wireless_Mic_V3':
        continue
    for r in sorted(runs, key=lambda x: x['dir']):
        print(f"    {r['dir'][-15:]}  Slot Region={r['slot']}  _copperVoids={r['voids']}")
