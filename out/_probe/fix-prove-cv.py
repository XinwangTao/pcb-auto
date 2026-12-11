"""修 prove-coppervoids：Python 字典不能用 .s 访问。

## 我写的错

```python
if not any(e and e.s == 'copperVoids' for e in (lg.get('entries') or [])):
```

Python 里 `e.s` 是**属性访问**，而 `e` 是 dict ⇒ 抛 AttributeError。
`.mjs` 闸门里写 `e.s` 是对的（对象），但 Python 必须 `e.get('s')`。
这个错还被 `if not any(...)` 吞掉了 —— 异常让整个 any 求值失败，
于是「找不到带遥测的产物」。

## 另一个坑

即使 `s == 'copperVoids'`，还要确认 `v` 里有 `declared` 字段：
`031629` 那次构建的遥测是 `{"skipped": "设计文件没有 _copperVoids"}`
（有事件但没数字），不能当候选。
"""
import io

P = 'out/_probe/prove-coppervoids.py'
s = io.open(P, encoding='utf-8').read()

OLD = """            lg = json.loads(io.open(lp, encoding='utf-8').read())
            if not any(e and e.s == 'copperVoids' for e in (lg.get('entries') or [])):
                continue"""

NEW = """            lg = json.loads(io.open(lp, encoding='utf-8').read())
            # Python 字典必须用 .get('s')，不能用 .s（那是属性访问，会抛 AttributeError
            # 而被 any() 吞掉）。并且 v 里必须真有 declared —— 有的产物只有
            # {"skipped": "设计文件没有 _copperVoids"}，那不是候选。
            ok = any(
                isinstance(e, dict) and e.get('s') == 'copperVoids'
                and isinstance(e.get('v'), dict) and 'declared' in e['v']
                for e in (lg.get('entries') or [])
            )
            if not ok:
                continue"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修：用 e.get("s")，并要求 v 里有 declared')
