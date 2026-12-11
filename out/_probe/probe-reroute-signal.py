"""深挖：trackRerouted / clearanceSkipNoLine 这两个遥测 —— 它们可能是确定性的因果证据。

## 观察

| 构建 | 禁布区 | `trackRerouted` | `clearanceSkipNoLine` |
|---|---|---|---|
| A 无盒 03:16 | 无 | **有** | **有** |
| B 有盒 03:41 | 3 条 | **无** | **无** |
| C 无盒 04:06 | 无 | **有** | 无 |

如果「走线被改道 / 因无可用走线而跳过」在有禁布区时消失，那这是**机制直接作用**，
比数 DRC 叶子强得多：叶子是下游结果，改道/跳过是布线器当场的行为。
"""
import io
import json
import os

BUILDS = [
    ('A 无盒 03:16', 'out/ESP32S3_Wireless_Mic_V3-20261208-031629', 0),
    ('B 有盒 03:41', 'out/ESP32S3_Wireless_Mic_V3-20261208-034125', 3),
    ('C 无盒 04:06', 'out/ESP32S3_Wireless_Mic_V3-20261208-040610', 0),
]

KEYS = ['trackRerouted', 'clearanceSkipNoLine', 'routeIter', 'routeEscalate',
        'routeRegressed', 'routeAttempts', 'trackThinned', 'trackDogleg',
        'clearanceRound', 'routeRulesProof']

for label, d, nv in BUILDS:
    lp = os.path.join(d, '_log.json')
    if not os.path.exists(lp):
        print(f'{label}: 无 _log.json')
        continue
    lg = json.load(io.open(lp, encoding='utf-8'))
    tele = {e['s']: e.get('v') for e in (lg.get('entries') or [])
            if isinstance(e, dict) and e.get('s')}
    print('=' * 78)
    print(f'{label}  禁布区={nv} 条')
    for k in KEYS:
        if k not in tele:
            continue
        v = tele[k]
        s = json.dumps(v, ensure_ascii=False)
        print(f'  {k}: {s[:300]}')
    print()

print('=' * 78)
print('判定：这些字段是否随禁布区存在而系统性变化？')
print()

def get(d, k):
    lp = os.path.join(d, '_log.json')
    if not os.path.exists(lp):
        return None
    lg = json.load(io.open(lp, encoding='utf-8'))
    for e in (lg.get('entries') or []):
        if isinstance(e, dict) and e.get('s') == k:
            return e.get('v')
    return None

for k in ['trackRerouted', 'clearanceSkipNoLine']:
    print(f'  {k}:')
    for label, d, nv in BUILDS:
        v = get(d, k)
        present = '有' if v is not None else '**无**'
        detail = ''
        if isinstance(v, dict):
            detail = ' ' + json.dumps({kk: vv for kk, vv in list(v.items())[:4]}, ensure_ascii=False)[:120]
        elif v is not None:
            detail = ' ' + json.dumps(v, ensure_ascii=False)[:120]
        print(f'    {label}  禁布区={nv}  {present}{detail}')
    print()
