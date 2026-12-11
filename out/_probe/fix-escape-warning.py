"""修 fix-pvp-regex.py 里的无效转义（SyntaxWarning 被语法闸门当错误）。

## 问题

文档字符串里写了正则 `/sha\\s*=\\s*(...)/`，在普通（非 raw）Python 字符串里
`\\s` 是**无效转义序列** —— Python 3.12+ 会发 SyntaxWarning，
而 `syntax-gate` 把它当「真错」算。

## 修法

把那段文档字符串改成 raw 字符串（`r\"\"\"...\"\"\"`），或用双反斜杠。

**顺带记住**：我在 `.py` 脚本的注释/文档串里写正则时，`\\s` `\\d` `\\w`
都会触发这个警告。写正则示例一律用 raw 字符串。
"""
import io
import re

P = 'out/_probe/fix-pvp-regex.py'
s = io.open(P, encoding='utf-8').read()

# 找出所有无效转义并修（把 docstring 改成 raw）
# 最简做法：整个文件里出现 \s \d \w 且不在 raw 字符串中的，替换为 \\\\s 等。
# 但更稳妥：只修最外层文档字符串的起始引号
lines = s.split('\n')
out = []
in_doc = False
fixed = 0
for i, ln in enumerate(lines):
    stripped = ln.strip()
    if i < 3 and stripped.startswith('"""') and not in_doc:
        out.append(ln.replace('"""', 'r"""', 1))
        in_doc = True
        fixed += 1
        continue
    out.append(ln)
    if in_doc and '"""' in ln:
        in_doc = False

s2 = '\n'.join(out)
io.open(P, 'w', encoding='utf-8').write(s2)
print(f'  已把文档字符串改成 raw 字符串（{fixed} 处）')

# 用 compile 验证无 SyntaxWarning
import warnings
with warnings.catch_warnings(record=True) as w:
    warnings.simplefilter('always')
    try:
        compile(s2, P, 'exec')
    except SyntaxError as e:
        print(f'  ✗ 仍有语法错误: {e}')
    syn = [x for x in w if issubclass(x.category, SyntaxWarning)]
    if syn:
        print(f'  仍有 {len(syn)} 个 SyntaxWarning:')
        for x in syn[:3]:
            print(f'    {x.message}')
    else:
        print('  ✓ 无 SyntaxWarning')
