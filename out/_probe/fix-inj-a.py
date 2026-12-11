"""修反向证明的注入 A：放宽 `clean` 而不是 `zz`。

## 为什么原来的注入 A 是 no-op

原注入把 `zz` 判据从 `leaves===0 && total===0` 放宽到 `leaves===0`。
但在这份数据上 `clean`（`leaves===0 && total>0`）**本来就是空集**（0 份），
所以放宽后 zz 仍然是 176 份，**集合内容一点没变**。
一个注入如果在当前数据上不改变任何结果，它就不可能被抓住 ——
这和 §9.7 那条「无法失败的条件不是防线」是同一类错误。

## 改成什么

把 `clean` 判据放宽到 `leaves === 0`（把空树也算进「真的干净」）。
这样 clean 从 0 份变成 176 份，与 zz 的 176 份**完全重叠**：
  · sum = 67 + 176 + 176 + 4 = 423 ≠ 247 → sum 检查抓到
  · 互斥检查：176 个目录同时属于 clean 与 zz → 抓到
这才是真正检验「划分不变量能不能抓住分类塌陷」的注入。
"""
import io

P = 'out/_probe/prove-zz.py'
s = io.open(P, encoding='utf-8').read()

OLD = """    ('A 划分塌陷（zz 放宽到 leaves===0）',
     "const zz = rows.filter((r) => r.leaves === 0 && r.total === 0);",
     "const zz = rows.filter((r) => r.leaves === 0); /* TEMP-BROKEN */",
     1),"""
NEW = """    # ⚠ 注入必须真的改变集合内容。原注入放宽 `zz` 是 no-op：
    # 这份数据里 clean（leaves===0 且 total>0）本来就是空集（0 份），
    # 所以放宽 zz 后它仍是 176 份，一个目录都没挪。一个在当前数据上
    # 不改变任何结果的注入，永远不可能被抓住 —— 与「无法失败的条件不是防线」同类。
    # 改成放宽 clean，让它与 zz 完全重叠（176 份同时属于两态）。
    ('A 划分塌陷（clean 放宽到 leaves===0，与 zz 重叠）',
     "const clean = rows.filter((r) => r.leaves === 0 && r.total > 0);",
     "const clean = rows.filter((r) => r.leaves === 0); /* TEMP-BROKEN */",
     1),"""
assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
io.open(P, 'w', encoding='utf-8').write(s.replace(OLD, NEW))
print('  已修注入 A')
