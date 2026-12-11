"""诊断：为什么找不到 Mic_V3 带 copperVoids 遥测的产物。"""
import json
import os

name = 'ESP32S3_Wireless_Mic_V3'
print(f'找 name = {name!r} 的产物')

cands = []
for d in sorted(os.listdir('out'), reverse=True):
    if d.startswith('_') or d == 'latest':
        continue
    sp = os.path.join('out', d, '_design.snapshot.json')
    lp = os.path.join('out', d, '_log.json')
    if not (os.path.exists(sp) and os.path.exists(lp)):
        continue
    try:
        nm = json.loads(open(sp, encoding='utf-8').read()).get('name')
    except Exception as e:
        print(f'  {d}: snapshot 读不动 {e}')
        continue
    if nm != name:
        continue
    lg = json.loads(open(lp, encoding='utf-8').read())
    entries = lg.get('entries') or []
    has_cv = any(e and e.get('s') == 'copperVoids' for e in entries)
    print(f'  {d}: name={nm!r}  entries={len(entries)}  有 copperVoids={has_cv}')
    if has_cv:
        e = next(e for e in entries if e.get('s') == 'copperVoids')
        print(f'      v = {json.dumps(e.get("v"))[:200]}')
        cands.append(d)

print()
print(f'候选 {len(cands)}: {cands}')
