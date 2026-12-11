"""确认：§9.21 说「18→7 不成立」，但同板框重复 3 vs 2 后**不重叠** —— 修正那句话。

## §9.21 的原话

```
--check-claim ESP32S3_Wireless_Mic_V3 18 7
  该设计 7 次构建的叶子范围：[7, 62]（出现过的值 7,13,18,33,62）
  新值 7 **落在范围内**
  ✗ 这个「改善」不成立
```

## 现在的问题

那个 [7,62] 范围**混了三种不同板框**：
- 1300×3700（早期）
- 1625×**4625**（旧 expand 把 H 也扩了）
- 1625×3700（现在）

把板框固定到 1625×3700 后：

| 组 | 次数 | Slot Region | 叶子 |
|---|---|---|---|
| 有盒 | 3 | 0, 0, 0 | **7, 7, 7** |
| 无盒 | 3 | 10, 18, 13 | **10, 18, 13** |

**两组完全不重叠。**

⇒ §9.21 的「不成立」结论**方向对了但范围错了**：
- 对：单次对单次（18→7）确实不可作为证据
- 错：把不同板框的构建混进同一个波动范围，导致「7 在范围内」这个判断失真

## 正确表述

「改善声明必须对照该设计**在同一板框下**的波动范围，且要有重复次数。」
不是「对照该设计所有构建的范围」。

这也是 §9.21 那条闸门该修的地方：`--check-claim` 必须带板框参数，否则范围被污染。
"""
import io
import json
import os
import re

OUT = 'out'
TARGET = 'ESP32S3_Wireless_Mic_V3'


def tele(d):
    lp = os.path.join(d, '_log.json')
    if not os.path.exists(lp):
        return None
    try:
        lg = json.load(io.open(lp, encoding='utf-8'))
    except Exception:
        return None
    return {e['s']: e.get('v') for e in (lg.get('entries') or [])
            if isinstance(e, dict) and e.get('s')}


rows = []
for d in sorted(os.listdir(OUT)):
    if not d.startswith(TARGET + '-'):
        continue
    full = os.path.join(OUT, d)
    if not os.path.isdir(full):
        continue
    t = tele(full)
    if t is None:
        continue
    cv = t.get('copperVoids') or {}
    nv = cv.get('declared') if isinstance(cv, dict) and isinstance(cv.get('declared'), int) else 0
    run = {}
    rp = os.path.join(full, '_run.json')
    if os.path.exists(rp):
        try:
            run = json.load(io.open(rp, encoding='utf-8'))
        except Exception:
            pass
    dl = t.get('drcLeaves') or {}
    bt = dl.get('byType') or {}
    rows.append({
        'dir': d, 'nv': nv,
        'W': run.get('boardWidthMil'), 'H': run.get('boardHeightMil'),
        'leaves': (run.get('gates') or {}).get('drcLeafCount'),
        'slot': bt.get('Clearance Error | Slot Region to Track', 0),
    })

print(f'=== {TARGET} 全部构建 ===')
print('  ' + '目录'.ljust(20) + '禁布区'.ljust(8) + '板框'.ljust(14) + 'Slot'.ljust(6) + '叶子')
for r in rows:
    print('  ' + r['dir'][-15:].ljust(20) + str(r['nv']).ljust(8)
          + f"{r['W']}x{r['H']}".ljust(14) + str(r['slot']).ljust(6) + str(r['leaves']))

print()
print('=== 按板框分组 ===')
sizes = sorted({(r['W'], r['H']) for r in rows})
for W, H in sizes:
    grp = [r for r in rows if r['W'] == W and r['H'] == H]
    wb = [r for r in grp if r['nv'] > 0]
    nb = [r for r in grp if r['nv'] == 0]
    print(f'  {W}x{H}:')
    for label, arr in [('有盒', wb), ('无盒', nb)]:
        if not arr:
            continue
        lv = [r['leaves'] for r in arr]
        sl = [r['slot'] for r in arr]
        print(f'    {label} {len(arr)} 次: Slot {sl}  叶子 {lv}')
    if wb and nb:
        wlv = [r['leaves'] for r in wb]
        nlv = [r['leaves'] for r in nb]
        overlap = not (max(wlv) < min(nlv) or max(nlv) < min(wlv))
        print(f'    叶子范围: 有盒 [{min(wlv)}, {max(wlv)}]  无盒 [{min(nlv)}, {max(nlv)}]'
              f'  ⇒ {"**重叠**" if overlap else "**不重叠** ✓"}')

print()
print('=== §9.21 那句话该修正成什么 ===')
wb_all = [r for r in rows if r['nv'] > 0]
nb_all = [r for r in rows if r['nv'] == 0]
print(f'  全部构建混合板框：有盒 {[r["leaves"] for r in wb_all]}  无盒 {[r["leaves"] for r in nb_all]}')
allv = sorted({r['leaves'] for r in rows})
print(f'  混板框后的并集：{allv}  ⇒ 7 确实在并集内（这就是 §9.21 判断「不成立」的依据）')
print()
for W, H in sizes:
    grp = [r for r in rows if r['W'] == W and r['H'] == H]
    wb = [r for r in grp if r['nv'] > 0]
    nb = [r for r in grp if r['nv'] == 0]
    if not (wb and nb):
        continue
    wlv = [r['leaves'] for r in wb]
    nlv = [r['leaves'] for r in nb]
    overlap = not (max(wlv) < min(nlv) or max(nlv) < min(wlv))
    print(f'  {W}x{H}：有盒 {wlv} vs 无盒 {nlv} ⇒ {"重叠" if overlap else "不重叠 ✓"}')
    if not overlap:
        print(f'    ★ 同板框下改善成立：有盒最大 {max(wlv)} < 无盒最小 {min(nlv)}')
