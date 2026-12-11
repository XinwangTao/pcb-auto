"""诊断注入②：owner 改成 U99 后闸门为什么还退 0。

## 猜想

闸门里：
```js
for (const it of list) {
  if (it.owner && it.ownerCheck && it.ownerCheck !== 'inside') { ownerBad++; ... }
}
```

`it.owner` 来自**遥测记录**（产物里的 copperVoids.list[i].owner），
不是来自**当前设计声明**。注入② 改的是 designs/*.json 里的 owner，
而产物遥测里仍记着 `owner: "U4"` —— 所以闸门读的是旧值，看不到注入。

**这说明闸门的 owner 判据只验证「产物自洽」，不验证「设计声明与产物一致」。**
那是一条真的缺口，但也意味着注入② 打错了地方。
"""
import json
import os

# 读产物遥测，看 owner 字段
for d in os.listdir('out'):
    lp = os.path.join('out', d, '_log.json')
    if not os.path.exists(lp):
        continue
    try:
        lg = json.load(open(lp, encoding='utf-8'))
    except Exception:
        continue
    for e in (lg.get('entries') or []):
        if isinstance(e, dict) and e.get('s') == 'copperVoids':
            v = e.get('v') or {}
            if 'declared' not in v:
                continue
            lst = v.get('list') or []
            owners = [(it.get('i'), it.get('owner'), it.get('ownerCheck')) for it in lst]
            if any(o[1] for o in owners):
                print(f'{d}  declared={v.get("declared")} built={v.get("built")}')
                for o in owners:
                    print(f'   #{o[0]} owner={o[1]} ownerCheck={o[2]}')
