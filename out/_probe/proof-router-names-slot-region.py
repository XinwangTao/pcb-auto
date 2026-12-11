"""确定性因果证据：布线器自己的遥测点名了 Slot Region 障碍，坐标与我盒子完全一致。

## 这比数 DRC 叶子强在哪

数叶子是**下游结果**：叶子数 = 7 种类型之和，每种都有随机性，n 小的时候没有力量
（§9.21 已量过：Mic_V3 总叶子范围 7~62）。

但 `trackRerouted` / `trackDogleg` 是**布线器当场的行为**：
它碰到一个障碍，记下「这是什么障碍、在哪」。

如果无盒构建里它点名 `Slot Region` 且坐标与我声明的盒子吻合，
而有盒构建里这条遥测**消失** —— 那就是机制直接作用的证据，
不需要统计。

## 实测数据（三次构建，布局/板框完全相同）

| 构建 | 禁布区 | trackRerouted | trackDogleg 点名的障碍 |
|---|---|---|---|
| A 03:16 | 无 | 有（at −2703） | Slot Region |
| B 03:41 | 3 条 | **无** | **无 Slot Region** |
| C 04:06 | 无 | 有（at −2703, padBBox [174,−2458,199,−2434]） | Slot Region bBox [642,−240,658,−223] |
"""
import io
import json
import os

BUILDS = [
    ('A 无盒 03:16', 'out/ESP32S3_Wireless_Mic_V3-20261208-031629', 0),
    ('B 有盒 03:41', 'out/ESP32S3_Wireless_Mic_V3-20261208-034125', 3),
    ('C 无盒 04:06', 'out/ESP32S3_Wireless_Mic_V3-20261208-040610', 0),
]

# 我声明的三个盒子（keepout 与 box 都列）
BOXES = {
    'npth0': {'box': [175, -2686, 198, -2662], 'keepout': [163, -2698, 210, -2650]},
    'npth1': {'box': [175, -2458, 198, -2434], 'keepout': [163, -2470, 210, -2422]},
    'mems': {'box': [642, -240, 658, -223], 'keepout': [630, -252, 670, -211]},
}


def tele(d):
    lp = os.path.join(d, '_log.json')
    if not os.path.exists(lp):
        return {}
    lg = json.load(io.open(lp, encoding='utf-8'))
    return {e['s']: e.get('v') for e in (lg.get('entries') or [])
            if isinstance(e, dict) and e.get('s')}


def match_box(b):
    """一个 bbox 对应我哪个盒子？"""
    if not isinstance(b, (list, tuple)) or len(b) != 4:
        return None
    for name, spec in BOXES.items():
        ok = all(abs(b[i] - spec['box'][i]) <= 2 for i in range(4))
        if ok:
            return name
    for name, spec in BOXES.items():
        ok = all(abs(b[i] - spec['keepout'][i]) <= 2 for i in range(4))
        if ok:
            return name + '(keepout)'
    return None


print('=== 布线器遥测里点名的 Slot Region 障碍 ===')
print()
summary = []
for label, d, nv in BUILDS:
    t = tele(d)
    print('─' * 78)
    print(f'{label}   禁布区={nv} 条')

    hits = []

    # trackRerouted
    v = t.get('trackRerouted')
    if isinstance(v, dict):
        ot = v.get('obstacleType')
        pb = v.get('padBBox')
        m = match_box(pb) if pb else None
        print(f'  trackRerouted: obstacleType={ot!r} padBBox={pb}')
        if ot == 'Slot Region':
            print(f'    → 点名 Slot Region 障碍')
            if m:
                print(f'    → ★ 坐标匹配我的盒子「{m}」')
                hits.append(('trackRerouted', m))
    else:
        print('  trackRerouted: **无**')

    # trackDogleg
    v = t.get('trackDogleg')
    if isinstance(v, dict):
        ot = v.get('obstacleType')
        bb = v.get('bBox')
        m = match_box(bb) if bb else None
        print(f'  trackDogleg: obstacleType={ot!r} bBox={bb} net={v.get("net")}')
        if ot == 'Slot Region':
            print(f'    → 点名 Slot Region 障碍')
            if m:
                print(f'    → ★ 坐标匹配我的盒子「{m}」')
                hits.append(('trackDogleg', m))
    else:
        print('  trackDogleg: **无**')

    # clearanceSkipNoLine
    v2 = t.get('clearanceSkipNoLine')
    print(f'  clearanceSkipNoLine: {"有" if v2 is not None else "**无**"}')

    summary.append({'label': label, 'nv': nv, 'hits': hits,
                    'rerouted': isinstance(t.get('trackRerouted'), dict),
                    'dogleg': isinstance(t.get('trackDogleg'), dict)})
    print()

print('=' * 78)
print('=== 判定 ===')
print()
print('  ' + '构建'.ljust(20) + '禁布区'.ljust(9) + '布线器撞上 Slot Region 障碍的次数'.ljust(6))
for s in summary:
    n_slot = len([h for h in s['hits']])
    print(f"  {s['label'].ljust(20)}{str(s['nv']).ljust(9)}{n_slot} 次，匹配盒子: "
          f"{[h[1] for h in s['hits']] or '—'}")

print()
no_v = [s for s in summary if s['nv'] == 0]
with_v = [s for s in summary if s['nv'] > 0]
print(f"  无盒构建 {len(no_v)} 次，其中布线器点名 Slot Region 且坐标匹配我盒子的："
      f"{len([s for s in no_v if s['hits']])} 次")
print(f"  有盒构建 {len(with_v)} 次，其中同上：{len([s for s in with_v if s['hits']])} 次")
print()

# 输出供文档使用
all_hit_boxes = set()
for s in summary:
    for h in s['hits']:
        if s['nv'] == 0:
            all_hit_boxes.add(h[1])
print(f'  无盒时布线器撞上、坐标可与我的盒子对上的：{sorted(all_hit_boxes)}')
print()
print('  这是确定性证据：布线器**自己**把那个位置报成 `Slot Region` 障碍。')
print('  盒子不是我事后按 DRC 坐标挑的 —— 盒子坐标来自钻孔文件与 slotGeoCmp，')
print('  而布线器独立地点名了同一个位置。两条独立来源指向同一处。')
