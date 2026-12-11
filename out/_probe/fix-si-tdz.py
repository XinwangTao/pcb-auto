r"""修 TDZ 错误：④ 的检查引用了 `structural` / `lengthOnly`，但它们声明在后面。

## 错在哪

我把 ④ 块插在了「分类」循环之前（因为它原本在那附近），
但新版 ④ 里加了 `badLeg.length === rows.length - structural - lengthOnly`，
而 `structural` 用 `let` 声明在下面 ⇒ TDZ ReferenceError。

## 修法

把 ④ 整块**移到分类之后**（③ 判据之前），并保持 `badLeg` 的声明在前面。
顺序变成：
  收集 → ① 有样本 → 分类（structural/lengthOnly）→ ④ 字段完整性 → ②③ 报数 → ⑤ 明细
"""
import io

P = 'test/structural-infeasibility.mjs'
s = io.open(P, encoding='utf-8').read()

# 定位 ④ 块（从 "// 缺 legA/legB 的记录分两种可能" 到 check('④ ... 那一行的闭合 );
start_marker = "// 缺 legA/legB 的记录分两种可能，必须分开："
i0 = s.find(start_marker)
assert i0 >= 0, '找不到 ④ 块起点'

end_marker = "    : '有记录被错误地算进了某一类');"
i1 = s.find(end_marker, i0)
assert i1 > i0, '找不到 ④ 块终点'
i1 += len(end_marker)

block = s[i0:i1]
assert 'badLeg' in block and 'legacyBranch' in block

# 从原位置移除
s2 = s[:i0] + s[i1:]

# 找到分类循环之后的位置（"const nNoLeg = " 之前）插入
anchor = "const nNoLeg = rows.filter"
j = s2.find(anchor)
assert j >= 0, '找不到插入点'

# 需要在分类循环完成之后。找 "let lengthOnly = 0;" 之后的循环结束位置
loop_end = s2.find('}\n\n// ── ④', j) if '}\n\n// ── ④' in s2[j:] else None
# 简单做法：插在 nNoLeg 之前
s3 = s2[:j] + block + '\n\n' + s2[j:]

io.open(P, 'w', encoding='utf-8').write(s3)

# 校验：structural 的声明必须在 block 之前
lines = s3.split('\n')
def line_of(pat):
    for i, ln in enumerate(lines):
        if pat in ln:
            return i + 1
    return None

l_struct = line_of('let structural = 0;')
l_block = line_of('// 缺 legA/legB 的记录分两种可能')
print(f'  let structural: L{l_struct}')
print(f'  ④ 块:          L{l_block}')
assert l_block > l_struct, f'④ 块仍在前: {l_block} vs {l_struct}'
print('  ✓ ④ 块已在分类之后')
