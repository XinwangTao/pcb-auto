r"""修 prove-aoc 的合成数据符号。

## 错在哪

`recomputeOverhang` 对 `-Y` 边算的是：

```js
return d.boardMinY - d.partMinY;
```

我造的数据是 `boardMinY=-1000, partMinY=-1000+overhang`，于是：
- `overhang=-1000` ⇒ `partMinY=-2000` ⇒ 重算 `-1000 - (-2000) = +1000`（正数！）
- 记录值是 `-1000` ⇒ 判「不自洽」⇒ 判据② 红 ⇒ exit 1

**符号搞反了。** 要让 `overhangMil` 为负（埋入），必须 `partMinY > boardMinY`
（器件在板内，最低点比板边高），重算才是 `boardMinY - partMinY < 0`。

正确构造：`partMinY = boardMinY - overhang`（overhang 为负 ⇒ partMinY 更大 ⇒ 埋入）。

## 教训

造测试数据前先读**判据的公式**，不要凭「负值 = 埋入」的直觉配数据。
一个写错符号的夹具会让闸门看起来是坏的，而坏的是夹具。
"""
import io

P = 'out/_probe/prove-aoc.py'
s = io.open(P, encoding='utf-8').read()

OLD = """    v = {'overhangMil': overhang}
    if has_detail:
        v['overhangDetail'] = {
            'des': 'U1', 'antennaEdge': '-Y',
            'boardMinY': -1000, 'partMinY': -1000 + overhang,
        }"""

NEW = """    v = {'overhangMil': overhang}
    if has_detail:
        # 判据公式（-Y 边）：recompute = boardMinY - partMinY
        # 要得到 overhang（负=埋入），必须 partMinY = boardMinY - overhang
        #   overhang=-1000 ⇒ partMinY = -1000 + 1000 = 0（器件在板内，最低点 0 > 板边 -1000）
        #   ⇒ boardMinY - partMinY = -1000 - 0 = -1000 ✓
        v['overhangDetail'] = {
            'des': 'U1', 'antennaEdge': '-Y',
            'boardMinY': -1000, 'partMinY': -1000 - overhang,
        }"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  ✓ 修正合成数据符号：partMinY = boardMinY - overhang')
