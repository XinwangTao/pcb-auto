"""把 REF 改回正确的原始字符串形式。

## 我刚犯的错

诊断脚本把**正确**的
    REF = re.compile(r'pipeline3\\.js:(\\d+)(?:,(\\d+))?\\s+"([^"\\n]+)"')
替换成了**错误**的普通字符串版：
    REF = re.compile('pipeline3\\\\.js:(\\\\d+)(?:,(\\\\d+))?\\\\s+"([^"\\\\n]+)"')
后者 `\\\\d` 在非原始串里是「字面反斜杠 + d」，正则里匹配不到数字。

## 我的诊断为什么错

我假设 `[^"\\n]` 是「排除引号反斜杠字母n」。但在**原始字符串**
`r'[^"\\n]'` 里，`\\n` 是两个字符 `\\` + `n`，而 Python 的 re 模块会把它
解释成**换行转义** —— 所以原正则本身是对的，`\\n` 确实排除换行。

**「转义层级」这次是我多疑了，不是脚本的问题。** 真正的原因还没找到，
但至少不能把对的改错。
"""
import io

P = 'out/_probe/fix-doc-refs-all2.py'
s = io.open(P, encoding='utf-8').read()

BROKEN = """REF = re.compile('pipeline3\\\\\\\\.js:(\\\\\\\\d+)(?:,(\\\\\\\\d+))?\\\\\\\\s+"([^"\\\\\\\\n]+)"')"""
GOOD = """REF = re.compile(r'pipeline3\\.js:(\\d+)(?:,(\\d+))?\\s+"([^"\\n]+)"')"""

if BROKEN in s:
    s = s.replace(BROKEN, GOOD)
    io.open(P, 'w', encoding='utf-8').write(s)
    print('  已把坏正则改回原始字符串形式')
else:
    # 兜底：按行替换
    lines = s.split('\n')
    for i, ln in enumerate(lines):
        if ln.strip().startswith('REF = re.compile'):
            lines[i] = GOOD
            print(f'  按行替换 L{i + 1}')
            break
    io.open(P, 'w', encoding='utf-8').write('\n'.join(lines))

# 校验
back = io.open(P, encoding='utf-8').read()
ln = [x for x in back.split('\n') if x.strip().startswith('REF = re.compile')][0]
print(f'  现在的 REF: {ln.strip()}')
assert ln.strip() == GOOD.strip(), '没改对'
assert "r'" in ln, '必须是原始字符串'
print('  ✓ 已恢复为原始字符串版本')
