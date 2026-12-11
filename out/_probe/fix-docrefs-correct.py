"""从 HEAD 重置 FAILURES.md，用正确公式重做行号修复。

## 上一版两个 bug（都已实测确认）

1. **漏掉匹配之后的文本**：`text[:m.start()] + repl + m.group(0)[q:]`
   缺 `text[m.end():]` ⇒ 每次替换砍掉尾部。因为循环是 reversed，第一次
   就处理最右侧匹配，于是 1800 行 → 35 行。

2. **吃掉行号与引号之间的空格**：`m.group(0)[q:]` 从引号开始，
   而原文是 `pipeline3.js:8348 "..."`（数字后有空格），
   替换后变成 `pipeline3.js:8366"..."`。**语义没变但破坏了原有格式**
   —— 一份文档被「修」成排版错乱，同样算损坏。

## 正确公式：显式保留三段 + 分隔符

```python
q = m.group(0).index('"')
head = m.group(0)[:q]              # 'pipeline3.js:8348 '
numpart = head.rstrip()            # 'pipeline3.js:8348'
sep = head[len(numpart):]          # ' '
text = text[:m.start()] + repl + sep + m.group(0)[q:] + text[m.end():]
```

两个教训都写进注释：
- 正则替换必须**显式保留匹配前后两段**
- 替换必须**保住原有的空白/分隔符**，否则「修复」本身成了损坏
"""
import io
import re
import subprocess

DOC = 'docs/FAILURES.md'
PIPE = 'scripts/pipeline3.js'

# ① 从 HEAD 重置 —— 我的两次写坏都在工作区，HEAD 是干净的
r = subprocess.run(['git', 'checkout', 'HEAD', '--', DOC], capture_output=True)
print(f'  重置 {DOC}: exit={r.returncode}')
head_text = io.open(DOC, encoding='utf-8').read()
n0 = len(head_text.splitlines())
print(f'  重置后 {n0} 行')

pipe = io.open(PIPE, encoding='utf-8').read().split('\n')

REF = re.compile(r'pipeline3\.js:(\d+)(?:,(\d+))?\s+"([^"\n]+)"')
matches = list(REF.finditer(head_text))
print(f'  匹配 {len(matches)} 条 pipeline3 引用')

text = head_text
fixed = 0
skipped = 0
for m in reversed(matches):
    l1 = int(m.group(1))
    anchor = m.group(3)
    # 该行号处现在还含锚点吗？
    if l1 - 1 < len(pipe) and anchor in pipe[l1 - 1]:
        continue
    cands = [i + 1 for i, ln in enumerate(pipe) if anchor in ln]
    if not cands:
        skipped += 1
        continue
    new1 = cands[0]

    q = m.group(0).index('"')
    head = m.group(0)[:q]
    numpart = head.rstrip()
    sep = head[len(numpart):]        # 保住「数字与引号之间的空白」

    repl = f'pipeline3.js:{new1}'
    if m.group(2):
        repl += f',{cands[1]}' if len(cands) > 1 else f',{new1}'

    text = text[:m.start()] + repl + sep + m.group(0)[q:] + text[m.end():]
    fixed += 1

io.open(DOC, 'w', encoding='utf-8').write(text)
n1 = len(text.splitlines())
print(f'  修正 {fixed} 条，跳过 {skipped} 条；行数 {n0} → {n1}')
assert n1 == n0, f'行数变了！{n0} → {n1}'
print('  ✓ 行数不变')
