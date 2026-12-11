"""修正口径措辞：闸门本身用 24 条（slotHoleUsed），202 条是独立探针的读数。

不改措辞会让人以为闸门的「可对照」是 202 —— 那是我另一支探针
（并入 slotGeoCmp.nearest[] 的 rot）的结果。两个分母必须分清，
否则就是「把没检的写进通过的分母」（AGENTS.md 明确禁止的形状）。
"""
import io

P = 'test/slot-orientation.mjs'
s = io.open(P, encoding='utf-8').read()

OLD = " *   | 可对照（中心距 ≤ 15 mil） | 24（仅 slotHoleUsed）→ **202**（并入 slotGeoCmp.nearest[] 的 rot） |"
NEW = " *   | 可对照（中心距 ≤ 15 mil，本闸门口径 = slotHoleUsed） | 24 |"
assert s.count(OLD) == 1, '锚点不唯一: %d' % s.count(OLD)
s = s.replace(OLD, NEW)

OLD2 = (" * 第二轮把 `slotGeoCmp.nearest[]` 里也带的 `rot` 并进来，样本从 24 涨到 **202**，\n"
        " * 结论不变且更强：")
NEW2 = (" * **另一支独立探针**（`out/_probe/verify-inversion-hypothesis.mjs`）把\n"
        " * `slotGeoCmp.nearest[]` 里也带的 `rot` 并进来，样本从 24 涨到 **202**。\n"
        " * 该探针**不是本闸门的分母**（本闸门只数 slotHoleUsed），结论不变且更强：")
assert s.count(OLD2) == 1, '锚点2不唯一: %d' % s.count(OLD2)
s = s.replace(OLD2, NEW2)

io.open(P, 'w', encoding='utf-8').write(s)
print('  已修正口径')
