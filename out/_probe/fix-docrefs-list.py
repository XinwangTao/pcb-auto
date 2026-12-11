"""最后一条 doc-refs：引用是**行号列表**，不是单个行号。

## 情况

```
| 29 | … | `scripts/pipeline3.js:7107 "log('clearanceReverted', rb)"`
        （三处诊断落点是 `scripts/pipeline3.js:7051,7025,7036 "log('viaRestoreDiag'"`）
```

第二条引用是 `7051,7025,7036` —— **三个行号**，而锚点 `log('viaRestoreDiag'`
在 `pipeline3.js` 里正好有 **3 处**（L7069 / L7076 / L7087）。

我的正则只支持 `(\\d+)(?:,(\\d+))?`（最多两个），所以
`7051,7025,7036 "…"` 完全没被匹配到 —— 这就是「修正 15 条 / 共 29 条」里
缺的那几条之一。

## 正确处理：列表 ↔ 列表，按出现顺序映射

文档作者写三个行号，就是要指那三处。所以：
`7051,7025,7036` → `7069,7076,7087`

数量对得上才改；对不上就报错不猜（锚点数 != 文档列举数 ⇒ 这条引用已经
不是原来的意思了，需要人看）。
"""
import io
import re

DOC = 'docs/FAILURES.md'
PIPE = 'scripts/pipeline3.js'

pipe = io.open(PIPE, encoding='utf-8').read().split('\n')
doc = io.open(DOC, encoding='utf-8').read()
n_before = len(doc.splitlines())

# 支持 1..N 个行号
REF = re.compile(r'pipeline3\.js:(\d+(?:,\d+)*)(\s+)"([^"\n]+)"')

fixed = 0
problems = []
for m in reversed(list(REF.finditer(doc))):
    nums = [int(x) for x in m.group(1).split(',')]
    anchor = m.group(3)
    # 已经是正确位置就不动
    if all(n - 1 < len(pipe) and anchor in pipe[n - 1] for n in nums):
        continue
    cands = [i + 1 for i, ln in enumerate(pipe) if anchor in ln]
    if not cands:
        problems.append((nums, anchor, '锚点不存在'))
        continue
    if len(cands) != len(nums):
        problems.append((nums, anchor,
                         f'锚点 {len(cands)} 处 vs 文档列 {len(nums)} 个 —— 数量不符，不猜'))
        continue
    doc = doc[:m.start(1)] + ','.join(str(c) for c in cands) + doc[m.end(1):]
    fixed += 1
    print(f'  {m.group(1)} → {",".join(str(c) for c in cands)}  （锚点 {anchor[:24]!r}）')

io.open(DOC, 'w', encoding='utf-8').write(doc)
n_after = len(doc.splitlines())
print(f'  修正 {fixed} 条；行数 {n_before} → {n_after}')
assert n_after == n_before, f'行数变了！{n_before} → {n_after}'
if problems:
    print('  未处理的：')
    for p in problems:
        print(f'    {p[0]}  {p[1][:30]!r}  — {p[2]}')
