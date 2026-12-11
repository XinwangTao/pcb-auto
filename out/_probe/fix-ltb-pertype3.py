r"""修 fix-ltb-pertype2：文件是 CRLF，`startswith('});')` 匹配失败。

## 错在哪

```python
for i in range(end, min(end + 8, len(lines))):
    if lines[i].strip().startswith('});'):
```

`split('\n')` 之后每行尾部留着 `\r`，但 `.strip()` 应该去掉它……
而实际失败的原因是**那一行是 `    tv, cv, tvPct, cvPct, better, enough });`** ——
以 `tv,` 开头，不是 `});`。

所以我的「找 push 结尾」假设错了：`withAB.push({` 的**同一行内没有闭合**，
下一行才是 `    tv, cv, ... enough });`。

正确做法：从 `withAB.push({` 开始，找**以 .strip() 结尾为 `});`** 的行
（用 endswith 而不是 startswith）。

## 顺带处理 CRLF

所有比较前先 `rstrip('\r')`，否则 CJK 行的包含判断也会因尾部 \r 出问题。
"""
import io

P = 'out/_probe/fix-ltb-pertype2.py'
s = io.open(P, encoding='utf-8').read()

OLD = """# 定位：从「判据是『归零率』」注释开始，到 `withAB.push({ k, tVol, ...` 结束
start = None
end = None
for i, ln in enumerate(lines):
    if start is None and '判据是「归零率」' in ln:
        start = i
    if start is not None and ln.strip().startswith('withAB.push({ k, tVol'):
        end = i
        break
assert start is not None, '找不到起点'
assert end is not None, '找不到终点'

# 找到 withAB.push 的结尾（下一个以 '});' 开头的行）
push_end = None
for i in range(end, min(end + 8, len(lines))):
    if lines[i].strip().startswith('});'):
        push_end = i
        break
assert push_end is not None, '找不到 withAB.push 结尾'"""

NEW = """# 文件是 CRLF —— 所有比较前先 rstrip('\\r')
lines = [ln.rstrip('\\r') for ln in lines]

# 定位：从「判据是『归零率』」注释开始，到 withAB.push 语句**结束**（含）
start = None
end = None
for i, ln in enumerate(lines):
    if start is None and '判据是「归零率」' in ln:
        start = i
    if start is not None and 'withAB.push({ k, tVol' in ln:
        end = i
        break
assert start is not None, '找不到起点'
assert end is not None, '找不到终点'

# ★ 用 endswith('});') 而不是 startswith ——
#   `withAB.push({` 那一行不闭合，下一行才是 `    tv, cv, ... enough });`。
#   我上一版用 startswith 所以永远找不到。
push_end = None
for i in range(end, min(end + 10, len(lines))):
    if lines[i].strip().endswith('});'):
        push_end = i
        break
assert push_end is not None, '找不到 withAB.push 结尾'"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)

# 写回时用 \n（保持文件一致）
io.open(P, 'w', encoding='utf-8').write(s)
print('  已修：endswith 判闭合 + CRLF 归一')
