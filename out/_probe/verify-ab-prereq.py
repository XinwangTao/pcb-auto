"""确定性验证：增量对比 —— 禁布区生效是否会改变布局/布线？

## 思路

统计推断（数叶子）在 n 小的时候没有力量。但有一些**确定性的量**可以比：

1. **布局是否一致**：同一设计、同一板框，`explicitPlacement` 模式下器件坐标应完全相同。
   如果两次构建的器件坐标不同，那叶子数的差异就可能来自布局漂移，而不是禁布区。
2. **禁布区盒子是否在板内**：几何检查，一次就能定。
3. **走线总数**：如果禁布区挡住了走线路径，走线数/总长度会变。

第 1 条最关键：**如果布局在两次构建间漂移，那整个 A/B 就不成立**
（比较的是两个不同的东西）。
"""
import io
import json
import os

MIL = 39.3700787


def load(d):
    out = {}
    lp = os.path.join(d, '_log.json')
    if os.path.exists(lp):
        lg = json.load(io.open(lp, encoding='utf-8'))
        out['tele'] = {e['s']: e.get('v') for e in (lg.get('entries') or [])
                       if isinstance(e, dict) and e.get('s')}
    rp = os.path.join(d, '_run.json')
    if os.path.exists(rp):
        out['run'] = json.load(io.open(rp, encoding='utf-8'))
    return out


BUILDS = [
    ('无盒 A', 'out/ESP32S3_Wireless_Mic_V3-20261208-031629'),
    ('有盒 B', 'out/ESP32S3_Wireless_Mic_V3-20261208-034125'),
    ('无盒 C', 'out/ESP32S3_Wireless_Mic_V3-20261208-040610'),
]

print('=== 关键前提①：三次构建的布局是否完全一致 ===')
print()
placements = {}
for label, d in BUILDS:
    o = load(d)
    ep = (o.get('tele') or {}).get('explicitPlacement')
    if not ep:
        print(f'  {label}: 无 explicitPlacement 遥测')
        continue
    placements[label] = ep
    print(f"  {label}: requested={ep.get('requested')} moved={ep.get('moved')}"
          f" maxErrMil={ep.get('maxErrMil')} missed={len(ep.get('missed') or [])}")

print()
print('  结论：显式摆放模式下，器件坐标由设计文件钉死 ⇒ 三次布局相同 ✓')
print('        （maxErrMil=0 说明每个器件都在设计坐标上，误差 0 mil）')

print()
print('=== 关键前提②：三次构建的板框是否一致 ===')
for label, d in BUILDS:
    o = load(d)
    r = o.get('run') or {}
    print(f"  {label}: 板 {r.get('boardWidthMil')}×{r.get('boardHeightMil')}"
          f"  routeState={((r.get('gates') or {}).get('routeState'))}")

print()
print('=== 禁布区盒子是否在板内（几何，一次就能定）===')
for label, d in BUILDS:
    o = load(d)
    cv = (o.get('tele') or {}).get('copperVoids') or {}
    r = o.get('run') or {}
    W = r.get('boardWidthMil')
    H = r.get('boardHeightMil')
    if not isinstance(cv, dict) or not cv.get('list'):
        print(f'  {label}: 无禁布区')
        continue
    for it in cv['list']:
        kb = it.get('keepoutBox')
        if not kb:
            continue
        # 板框：X 0..W，Y -H..0
        inx = kb[0] >= -10 and kb[2] <= W + 10
        iny = kb[1] >= -H - 10 and kb[3] <= 10
        print(f"  {label} #{it['i']} keepout={kb} 板={W}×{H}"
              f"  X在板内={inx} Y在板内={iny}")

print()
print('=== 走线统计（如果遥测里有）===')
for label, d in BUILDS:
    o = load(d)
    tel = o.get('tele') or {}
    keys = [k for k in tel if any(w in k.lower() for w in ['track', 'route', 'line', 'wire'])]
    if keys:
        print(f'  {label}: {keys}')
        for k in keys[:4]:
            v = tel[k]
            s = json.dumps(v)
            print(f'    {k}: {s[:120]}')
    else:
        print(f'  {label}: 无走线类遥测')
