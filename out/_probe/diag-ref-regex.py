"""诊断：为什么 text 的行数会从 1800 变成 35？

`orig.count('\\n')` = 1800，但文件只有 1309 行 —— 说明 orig 里换行数比行数多，
即文件不是纯 CRLF 也不是纯 LF。而处理后的 text 只剩 35 个换行。

这说明**我的正则匹配把大段文本吞进去了**。查 REF 正则：

    REF = re.compile(r'pipeline3\\.js:(\\d+)(?:,(\\d+))?\\s+"([^"\\n]+)"')

`[^"\\n]+` 在 Python 正则里，`\\n` 是**字面反斜杠+n**，不是换行符！
所以 `[^"\n]` 实际是 `[^"\\n]` —— 排除的是「引号、反斜杠、小写 n」这三个字符。
于是它能跨行匹配，把 `"` 之间隔了几百行的内容全吞进去。

正确写法：`[^"\n]+`（在 Python 字符串里写 `r'[^"\\n]'` 或 `'[^"\\\\n]'`）。

这是本 session 第 N 次「正则转义层级」错误。
"""
import io
import re

P = 'out/_probe/fix-doc-refs-all2.py'
s = io.open(P, encoding='utf-8').read()

# 打印当前 REF 定义
for i, ln in enumerate(s.split('\n')):
    if 'REF' in ln and 'compile' in ln:
        print(f'  当前 REF (L{i + 1}): {ln.strip()}')

OLD = """REF = re.compile(r'pipeline3\\.js:(\\d+)(?:,(\\d+))?\\s+"([^"\\n]+)"')"""
NEW = """# ★ 正则转义：`[^"\\n]` 在 Python 里是「排除引号、反斜杠、字母 n」，
#   不是「排除引号、换行」—— 于是它可以跨行匹配，把两个引号之间隔了几百行
#   的内容整段吞掉，替换后文件被毁。
#   正确写法：`[^"\\n]` 里的 \\n 必须是**换行转义**，即源码里写 `\\n`（单个反斜杠）。
REF = re.compile('pipeline3\\\\.js:(\\\\d+)(?:,(\\\\d+))?\\\\s+"([^"\\\\n]+)"')"""

if s.count(OLD) == 1:
    s = s.replace(OLD, NEW)
    print('  已替换 REF 定义')
else:
    # 实探文件里那一行的真实字节
    line = [ln for ln in s.split('\n') if ln.strip().startswith('REF = re.compile')][0]
    print(f'  实际行 repr: {line!r}')

io.open(P, 'w', encoding='utf-8').write(s)
print('  写入完成')
