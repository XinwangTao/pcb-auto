"""把所有 docs/*.md 的 pipeline3 行号引用一次性修好。

## 为什么又漏了

前几轮我写了三个修复脚本，每个都只处理**报错列表里第一个文件**
（先是 FAILURES.md，之后才想起 ENCLOSURE.md，这轮又只修 FAILURES.md）。

**改 pipeline3.js 会同时让所有引用它的文档漂移。** 所以修复范围必须一开始
就是「全部 docs/*.md」，而不是「报错的那一个」。

## 公式（两次踩坑后确定）

```python
q = m.group(0).index('"')
head = m.group(0)[:q]
sep = head[len(head.rstrip()):]        # 保住数字与引号之间的空白
text = text[:m.start()] + repl + sep + m.group(0)[q:] + text[m.end():]
#                            ^^^^ 匹配之后的文本必须拼回
```

- 漏 `text[m.end():]` ⇒ 每次替换砍掉尾部（1800 行 → 35 行）
- 漏 `sep` ⇒ 吃掉空格（`pipeline3.js:8366"…"`）

## 行号列表

引用可以是 `pipeline3.js:7051,7025,7036 "anchor"`（N 个行号）。
支持 1..N，按出现顺序映射到锚点的 N 处；数量不符则不猜、报出来。
"""
import io
import os
import re

PIPE = 'scripts/pipeline3.js'
pipe = io.open(PIPE, encoding='utf-8').read().split('\n')
print(f'  pipeline3.js {len(pipe)} 行')

REF = re.compile(r'pipeline3\.js:(\d+(?:,\d+)*)(\s+)"([^"\n]+)"')

docs = sorted(os.path.join('docs', f) for f in os.listdir('docs') if f.endswith('.md'))
total_fixed = 0
problems = []

for d in docs:
    if not os.path.exists(d):
        continue
    text = io.open(d, encoding='utf-8').read()
    n_before = len(text.splitlines())
    orig = text
    fixed_here = 0

    for m in reversed(list(REF.finditer(text))):
        nums = [int(x) for x in m.group(1).split(',')]
        anchor = m.group(3)
        # 已经全对就不动
        if all(n - 1 < len(pipe) and anchor in pipe[n - 1] for n in nums):
            continue
        cands = [i + 1 for i, ln in enumerate(pipe) if anchor in ln]
        if not cands:
            problems.append((d, nums, anchor, '锚点不存在'))
            continue
        if len(cands) != len(nums):
            problems.append((d, nums, anchor,
                             f'锚点 {len(cands)} 处 vs 文档列 {len(nums)} 个'))
            continue

        q = m.group(0).index('"')
        head = m.group(0)[:q]
        sep = head[len(head.rstrip()):]
        repl = 'pipeline3.js:' + ','.join(str(c) for c in cands)
        text = text[:m.start()] + repl + sep + m.group(0)[q:] + text[m.end():]
        fixed_here += 1

    if text != orig:
        n_after = len(text.splitlines())
        # 自检：这轮的血泪。替换公式错一次就能把文档砍掉 98% 的行。
        assert n_after == n_before, (
            f'{d} 行数 {n_before} → {n_after} —— 拒绝写回（这是截断，不是修改）')
        io.open(d, 'w', encoding='utf-8').write(text)
        print(f'  {d}: 修正 {fixed_here} 条（{n_before} 行不变）')
        total_fixed += fixed_here

print(f'  合计修正 {total_fixed} 条')
if problems:
    print(f'  未处理 {len(problems)} 条：')
    for p in problems[:10]:
        print(f'    {p[0]}  {p[1]}  {p[2][:28]!r}  — {p[3]}')
