r"""修 prove-ano 注入②：正确的注入方式是「把 continue 提到 fix 调用之前」。

## 我之前搞反了

修复后布局是：`fix-artifacts(L1349)` → `continue(L1361)` → 成功分支(L1367)。
注入② 想让「规范化在 continue 之后」，正确做法是**把 continue 行移到 fix 之前**，
而不是把 fix 移到 continue 之后（后者在我原来的搜索方向里根本找不到）。

## 期望输出

闸门判据② 会比较 `fixLine < failContinue`。
continue 提前后 fixLine > failContinue ⇒ 判据② 红，输出含「之后」与「永远到不了」。
"""
import io

P = 'out/_probe/prove-ano.py'
s = io.open(P, encoding='utf-8').read()

OLD = """# ② 规范化挪到 continue 之后 → 判据②红
src = io.open(RUNALL, encoding='utf-8').read()
# 找到 fix-artifacts 那行，把它前面的注释与调用一起移到 continue 之后
lines = src.split('\\n')
fix_idx = None
for i, ln in enumerate(lines):
    if 'fix-artifacts.js' in ln and '$OutDir' in ln and not ln.strip().startswith('#'):
        fix_idx = i
        break
assert fix_idx is not None
# 造一个假的「挪后」版本：把 continue 行插到 fix 之前
cont_idx = None
for i in range(fix_idx, max(0, fix_idx - 40), -1):
    if lines[i].strip() == 'continue':
        cont_idx = i
        break
if cont_idx is not None:
    new_lines = lines[:cont_idx] + [lines[fix_idx]] + lines[cont_idx:]
    del new_lines[fix_idx + 1]
    tmp = make_tmp('\\n'.join(new_lines))
else:
    tmp = make_tmp()
add_run(tmp, 'A', True, False, '000001')
add_run(tmp, 'B', False, True, '000002')
c, o = run(tmp)
results.append(('② 规范化挪到 continue 之后 → exit 1', c, 1,
                'FAIL' in o and ('之后' in o or '永远到不了' in o)))
shutil.rmtree(tmp, ignore_errors=True)"""

NEW = """# ② 把 continue 提到 fix 调用之前 → 规范化落到失败分支之后 → 判据②红
#
# 修复后的布局是 fix(L1349) → continue(L1361) → 成功分支(L1367)。
# 注入想让「规范化在 continue 之后」，正确做法是**把 continue 行上移到 fix 之前**。
# （我上一版想把 fix 往下移，但搜索方向写反了，找不到 continue。）
src = io.open(RUNALL, encoding='utf-8').read()
lines = src.split('\\n')
fix_idx = None
for i, ln in enumerate(lines):
    if 'fix-artifacts.js' in ln and '$OutDir' in ln and not ln.strip().startswith('#'):
        fix_idx = i
        break
assert fix_idx is not None, 'no fix line'
# continue 在 fix 之后
cont_idx = None
for i in range(fix_idx + 1, min(len(lines), fix_idx + 80)):
    if lines[i].strip() == 'continue':
        cont_idx = i
        break
assert cont_idx is not None, 'continue 不在 fix 之后'
new_lines = list(lines)
# 把 continue 行上移到 fix 之前
new_lines.insert(fix_idx, '    continue')
del new_lines[cont_idx + 1]
tmp = make_tmp('\\n'.join(new_lines))
add_run(tmp, 'A', True, False, '000001')
add_run(tmp, 'B', False, True, '000002')
c, o = run(tmp)
results.append(('② continue 提到 fix 之前 → exit 1', c, 1,
                'FAIL' in o and ('之后' in o or '永远到不了' in o)))
shutil.rmtree(tmp, ignore_errors=True)"""

assert s.count(OLD) == 1, '锚点 %d' % s.count(OLD)
s = s.replace(OLD, NEW)
io.open(P, 'w', encoding='utf-8').write(s)
print('  已修注入②：把 continue 上移到 fix 之前')
