"""修正 Mic_V5 深挖：两个 bug。

## bug 1：盒子比对字段错

我上一版只取 `keepoutBox`（= 声明盒子 + inflate 11.811）：
    有盒 keepoutBox = (630, -272, 670, -231)
    布线器报 bBox   = (642, -260, 658, -243)
差 12 mil（正是 inflate），所以一条都没匹配上。

正确：布线器把**障碍物本身**报给它，所以要比对 `box`（声明盒子），不是 `keepoutBox`。

## bug 2：板框不同却直接比

- 无盒 6 次：**全部** 1300×3700
- 有盒 64 次：52 次 1300×3700 + 12 次 **1625**×3700

直接拿「有盒全部」比「无盒全部」，混了板框这个变量。
必须**只在 1300×3700 上比**。

## 为什么这个数据集重要

如果 6/6 无盒构建都撞上、51/64 有盒构建一次没撞上，且**限制在同板框**，
那就是 6 对 52 的对照 —— 比我自己的 2 对 1 强得多。
"""
import io
import json
import os
import re
from collections import Counter

OUT = 'out'
TARGET = 'ESP32S3_Wireless_Mic_V5'
TOL = 2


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
    if d.startswith('_') or d == 'latest':
        continue
    full = os.path.join(OUT, d)
    if not os.path.isdir(full):
        continue
    name = None
    sp = os.path.join(full, '_design.snapshot.json')
    if os.path.exists(sp):
        try:
            name = json.load(io.open(sp, encoding='utf-8')).get('name')
        except Exception:
            pass
    if not name:
        m = re.match(r'^(.+)-(\d{8})-(\d{6})$', d)
        if m:
            name = m.group(1)
    if name != TARGET:
        continue
    t = tele(full)
    if t is None:
        continue

    cv = t.get('copperVoids') or {}
    boxes = []
    if isinstance(cv, dict) and isinstance(cv.get('list'), list):
        for it in cv['list']:
            if isinstance(it, dict) and isinstance(it.get('box'), list):
                boxes.append({'i': it['i'], 'box': it['box']})

    hits = []
    for key in ['trackRerouted', 'trackDogleg']:
        v = t.get(key)
        if isinstance(v, dict) and v.get('obstacleType') == 'Slot Region':
            bb = v.get('padBBox') or v.get('bBox')
            hits.append({'key': key, 'bBox': bb, 'net': v.get('net')})

    run = {}
    rp = os.path.join(full, '_run.json')
    if os.path.exists(rp):
        try:
            run = json.load(io.open(rp, encoding='utf-8'))
        except Exception:
            pass

    rows.append({'dir': d, 'boxes': boxes, 'hits': hits,
                 'W': run.get('boardWidthMil'), 'H': run.get('boardHeightMil'),
                 'leaves': (run.get('gates') or {}).get('drcLeafCount')})

with_box = [r for r in rows if r['boxes']]
no_box = [r for r in rows if not r['boxes']]

print(f'=== {TARGET} ===')
print(f'  总构建 {len(rows)}：有盒 {len(with_box)}，无盒 {len(no_box)}')
print()

print('  前提①：板框分布')
for label, arr in [('有盒', with_box), ('无盒', no_box)]:
    c = Counter(f"{r['W']}x{r['H']}" for r in arr)
    print(f'    {label}: {dict(c)}')
print()

print('  前提②：有盒构建的声明盒子坐标')
boxc = Counter(str(tuple(b['box'])) for r in with_box for b in r['boxes'])
for k, n in boxc.most_common(4):
    print(f'    {n:>3} 次  {k}')
print()

print('  前提③：无盒构建里布线器报的 Slot Region bBox')
hitc = Counter(str(tuple(h['bBox'])) if h['bBox'] else 'None'
               for r in no_box for h in r['hits'])
for k, n in hitc.most_common(6):
    print(f'    {n:>3} 次  {k}')
print()


def hit_in_box(h, boxes):
    if not h['bBox']:
        return None
    for b in boxes:
        if all(abs(h['bBox'][i] - b['box'][i]) <= TOL for i in range(4)):
            return b
    return None


ref_boxes = with_box[0]['boxes'] if with_box else []
nb_obs = sum(1 for r in no_box if any(hit_in_box(h, ref_boxes) for h in r['hits']))
wb_hits = sum(1 for r in with_box for h in r['hits'] if hit_in_box(h, r['boxes']))

print('  === 布线器撞上（比对声明盒子，容差 2 mil）===')
print(f'    无盒：{nb_obs} / {len(no_box)}')
print(f'    有盒：{wb_hits} / {len(with_box)}')
print()

# 关键：只在 1300×3700 上比
print('  === ★ 限制在同一板框 1300×3700 上比 ===')
wb1300 = [r for r in with_box if r['W'] == 1300 and r['H'] == 3700]
nb1300 = [r for r in no_box if r['W'] == 1300 and r['H'] == 3700]
print(f'    有盒 {len(wb1300)} 次，无盒 {len(nb1300)} 次')

nb_obs1300 = sum(1 for r in nb1300 if any(hit_in_box(h, ref_boxes) for h in r['hits']))
wb_hits1300 = sum(1 for r in wb1300 for h in r['hits'] if hit_in_box(h, r['boxes']))
print(f'    无盒撞上：{nb_obs1300} / {len(nb1300)}')
print(f'    有盒撞上：{wb_hits1300} / {len(wb1300)}')
print()

print('  === 叶子数（限 1300×3700）===')
for label, arr in [('有盒', wb1300), ('无盒', nb1300)]:
    lv = [r['leaves'] for r in arr if isinstance(r['leaves'], int)]
    if lv:
        zeros = lv.count(0)
        print(f'    {label}: {len(lv)} 次，范围 [{min(lv)}, {max(lv)}]，'
              f'叶子0 {zeros}/{len(lv)} = {100.0 * zeros / len(lv):.0f}%')
print()

if len(nb1300) >= 3 and nb_obs1300 == len(nb1300) and wb_hits1300 == 0:
    print('  ★★ 强对照：同板框下无盒 100% 撞上、有盒 0% 撞上。')
elif nb_obs1300 > 0 and wb_hits1300 == 0:
    print(f'  ★ 对照成立：无盒 {nb_obs1300}/{len(nb1300)} 撞上，有盒 0/{len(wb1300)}。')
else:
    print('  对照不成立，需复查。')
