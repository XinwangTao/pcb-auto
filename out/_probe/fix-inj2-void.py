"""② 注入已失效 —— 换成真正能验「声明的盒子是否真在钻孔特征上」的注入。

## 为什么②不再有效

原来 ② = 删掉一条盒子 → 判据「每条 G85 槽都必须被覆盖」应红。
但修完语义后覆盖方向改成**如实报告（不强制）**（因为 §9.9 证明罩 GND 长槽更糟），
所以删盒子不会让任何断言失败 —— 它成了 no-op。

**一个在当前数据上不改变任何结果的注入，是测不出东西的**（本 session 第五次踩）。

## 换成

② = 把盒子挪到一个**没有钻孔特征**的位置（x0 += 200、x1 += 200）
⇒ 判据①（包住某个钻孔特征）必须红。

这正是「声明的盒子是否真在钻孔特征上」的核心断言。
"""
import io

p = 'out/_probe/prove-slot-void-geometry.py'
s = io.open(p, encoding='utf-8').read()

OLD = """    ('② 删掉一条盒子', lambda d: d['_copperVoids'].pop(), 1),"""
NEW = """    ('② 盒子挪到无钻孔特征处', lambda d: [
        v.update({'x0': v['x0'] + 200, 'x1': v['x1'] + 200}) for v in d['_copperVoids']], 1),"""
assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
io.open(p, 'w', encoding='utf-8').write(s.replace(OLD, NEW))
print('  已换掉 ② 注入')
