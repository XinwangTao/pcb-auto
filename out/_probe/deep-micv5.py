"""深挖 Mic_V5：64 次有盒 / 6 次无盒，无盒时 6/6 全部撞上 —— 这是最强样本。

## 为什么这个数据集比我自己的对照实验强

我的 A/B：无盒 2 次（A、C）、有盒 1 次（B）⇒ 2 对 1。
`Mic_V5`：无盒 6 次、有盒 64 次 ⇒ 6 对 64，至少是量级差异而不是单点。

如果 6/6 无盒构建都观察到布线器撞上「坐标匹配盒子」的 Slot Region 障碍，
而 64/64 有盒构建一次都没观察到 —— 那这不是巧合。

## 但必须查三个前提

1. 那 6 次无盒构建与 64 次有盒构建的**布局是否相同**（同一板框、同一摆放）
2. 盒子坐标在两组里是不是**同一个位置**（否则比的不是同一件事）
3. 无盒构建的 6 次撞上，是否都落在**同一个**坐标上
"""
import io
import json
import os
import re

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
            if isinstance(it, dict) and isinstance(it.get('keepoutBox'), list):
                boxes.append({'i': it['i'], 'box': it['keepoutBox']})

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

# 前提 1：板框是否相同
print('  前提①：板框分布')
from collections import Counter
for label, arr in [('有盒', with_box), ('无盒', no_box)]:
    c = Counter(f"{r['W']}x{r['H']}" for r in arr)
    print(f'    {label}: {dict(c)}')
print()

# 前提 2：盒子坐标是否同一位置
print('  前提②：有盒构建里盒子坐标的分布')
boxc = Counter()
for r in with_box:
    key = ';'.join(str(tuple(b['box'])) for b in r['boxes'])
    boxc[key] += 1
for k, n in boxc.most_common(4):
    print(f'    {n:>3} 次  {k[:110]}')
print()

# 前提 3：无盒构建的撞上坐标
print('  前提③：无盒构建的撞上坐标')
hitcoords = Counter()
for r in no_box:
    for h in r['hits']:
        hitcoords[str(tuple(h['bBox'])) if h['bBox'] else 'None'] += 1
for k, n in hitcoords.most_common(6):
    print(f'    {n:>3} 次  {k}')
print()

# 判定
def hit_in_box(h, boxes):
    if not h['bBox']:
        return None
    for b in boxes:
        if all(abs(h['bBox'][i] - b['box'][i]) <= TOL for i in range(4)):
            return b
    return None


ref_boxes = with_box[0]['boxes'] if with_box else []
nb_observed = sum(1 for r in no_box
                  if any(hit_in_box(h, ref_boxes) for h in r['hits']))
wb_hits = sum(1 for r in with_box
              for h in r['hits'] if hit_in_box(h, r['boxes']))

print('  === 判定 ===')
print(f'    无盒构建撞上（坐标匹配盒子）：{nb_observed} / {len(no_box)}')
print(f'    有盒构建撞上（坐标匹配盒子）：{wb_hits} / {len(with_box)}')
print()
if nb_observed == len(no_box) and wb_hits == 0 and len(no_box) >= 3:
    print('    ★ 完美对照：无盒 100% 撞上，有盒 0% 撞上。')
    print('      这不是「没观察到」，是「有对照组的高置信结论」。')
else:
    print('    对照不完美，需进一步查。')

# 叶子数分布（对照 §9.21）
print()
print('  === 叶子数分布（对照 §9.21 的波动结论）===')
for label, arr in [('有盒', with_box), ('无盒', no_box)]:
    lv = [r['leaves'] for r in arr if isinstance(r['leaves'], int)]
    if lv:
        zeros = lv.count(0)
        print(f'    {label}: {len(lv)} 次，范围 [{min(lv)}, {max(lv)}]，'
              f'叶子0 出现 {zeros}/{len(lv)} = {100.0 * zeros / len(lv):.0f}%')
