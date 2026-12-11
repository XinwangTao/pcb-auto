"""修 prove-orphan 的 make_tmp：那个条件恒为假。

## 我写的错

```python
if name == orphan_name and not any(x == orphan_name for x in [name]):
    picked.append(d)
    break
```

`[name]` 里只有一个元素，所以 `name == orphan_name` 时
`not any(x == orphan_name for x in [name])` **恒为 False** ⇒ 孤儿产物永远不被复制
⇒ 注入①② 造不出「未登记孤儿」⇒ 闸门当然退 0。

**一个恒假的条件，和一个恒真的条件一样，都是幻觉。**
本轮第二次踩这个形状（上一次是 `chk(..., true, ...)`）。

## 修法

把「挑哪些产物」写成两段独立逻辑，不要在一个条件里混两个意图：
1. 先挑 2 个真实设计的产物作对照
2. 再单独挑 1 个孤儿的产物
"""
import io

P = 'out/_probe/prove-orphan.py'
s = io.open(P, encoding='utf-8').read()

OLD = """    picked = []
    for d in sorted(os.listdir('out'), reverse=True):
        if d.startswith('_') or d == 'latest':
            continue
        sp = os.path.join('out', d, '_design.snapshot.json')
        if not os.path.exists(sp):
            continue
        name = json.loads(io.open(sp, encoding='utf-8').read()).get('name')
        if name in ('AI_ESP32_C3_最小系统_13pc12u', 'AI_ESP32_C3_最小系统_15pl29e') and len(picked) < 2:
            picked.append(d)
        if name == orphan_name and not any(x == orphan_name for x in [name]):
            picked.append(d)
            break
    for d in picked:"""

NEW = """    # 两段独立逻辑，不要在一个条件里混两个意图。
    #
    # 上一版写的是：
    #   if name == orphan_name and not any(x == orphan_name for x in [name]):
    # `[name]` 只有一个元素 ⇒ name == orphan_name 时后半段恒为 False
    # ⇒ 孤儿产物永远不被复制 ⇒ 注入①② 造不出「未登记孤儿」。
    # **一个恒假的条件，和一个恒真的条件一样，都是幻觉。**
    def snap_names():
        for d in sorted(os.listdir('out'), reverse=True):
            if d.startswith('_') or d == 'latest':
                continue
            sp = os.path.join('out', d, '_design.snapshot.json')
            if not os.path.exists(sp):
                continue
            try:
                nm = json.loads(io.open(sp, encoding='utf-8').read()).get('name')
            except Exception:
                continue
            yield d, nm

    picked = []
    # 第一段：2 个有设计文件的产物（作对照）
    for d, nm in snap_names():
        if nm in ('AI_ESP32_C3_最小系统_13pc12u', 'AI_ESP32_C3_最小系统_15pl29e'):
            picked.append(d)
            if len(picked) >= 2:
                break
    # 第二段：1 个孤儿的产物
    for d, nm in snap_names():
        if nm == orphan_name:
            picked.append(d)
            break

    assert len(picked) >= 3, f'只挑到 {len(picked)} 个产物，需要至少 3 个（2 对照 + 1 孤儿）'

    for d in picked:"""

assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已修 make_tmp 的恒假条件')
