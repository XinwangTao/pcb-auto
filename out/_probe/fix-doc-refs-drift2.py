"""修 docs/FAILURES.md 剩余 9 条行号漂移（正则没覆盖全部格式）。

## 上一版为什么只修了 14 / 23

我的文档侧正则：
```python
r'(scripts/pipeline3\\.js:)' + str(oldLine) + r'(\\s+"[^"\\n]*)'
```
要求行号后面**紧跟引号**。但 `FAILURES.md` 里实际有这些格式：

    | `pipeline3.js:8218 "log('patchNoNet'"` | ...        ← 包在反引号+表格里
    | `pipeline3.js:8157,8255 "closestPair"`、`pipeline3.js:8046` | ...  ← 逗号列表!
    `scripts/pipeline3.js:6009 "..."`                      ← 普通形态

第三种我的正则能匹配到，前两种（带反引号、逗号列表）不行。

## 这一版的做法

不用上下文启发式，改成**按 doc-refs 报出的 oldLine → newLine 精确替换**，
但用「文件内该行号出现的所有位置」逐一判断；且只替换**紧跟在
`pipeline3.js:` 后面的数字**，不碰别处。

对「逗号列表」形态（`:8157,8255`）单独处理：先确认第一个数字是 oldLine，
然后只换第一个。
"""
import io
import re
import subprocess
import sys

DOC = 'docs/FAILURES.md'
PIPE = 'scripts/pipeline3.js'

r = subprocess.run(['node', 'test/doc-refs.mjs'], capture_output=True, text=True, encoding='utf-8')
out = r.stdout + r.stderr

PAT = re.compile(
    r'→ scripts/pipeline3\.js:(\d+)\s+锚点还在，行号漂了：.*?锚点「(.+?)」实际在第 ([\d/]+) 行')
items = []
for line in out.splitlines():
    m = PAT.search(line)
    if m:
        items.append({'oldLine': int(m.group(1)), 'anchor': m.group(2),
                      'newLinesRaw': m.group(3),
                      'newLine': int(m.group(3).split('/')[0])})

if not items:
    print('  无剩余漂移')
    sys.exit(0)
print(f'  剩余 {len(items)} 条')

pipe = io.open(PIPE, encoding='utf-8').read().split('\n')
doc = io.open(DOC, encoding='utf-8').read()
orig = doc

fixed, missing = 0, []
for it in items:
    old, new, anchor = it['oldLine'], it['newLine'], it['anchor']

    # 先在 pipeline3.js 里确认锚点真的在 new 行
    at_new = new - 1 < len(pipe) and anchor in pipe[new - 1]
    if not at_new:
        # 退路：全文搜，取包含该锚点的所有行
        cands = [i + 1 for i, ln in enumerate(pipe) if anchor in ln]
        if not cands:
            missing.append((old, anchor, '锚点在 pipeline3.js 里不存在'))
            continue
        new = cands[0]

    # 文档侧：找 `pipeline3.js:<old>` 后面可以是引号、逗号、反引号、空白
    # 允许 `:6009 "..."`、`:8157,8255 "..."`、`...js:8046`（无锚点）
    pat = re.compile(r'(pipeline3\.js:)' + str(old) + r'(?=[\s,"`\']|$)')
    hits = list(pat.finditer(doc))
    if not hits:
        missing.append((old, anchor, '文档里找不到该行号引用'))
        continue
    # 从后往前替换，避免偏移
    for h in reversed(hits):
        doc = doc[:h.end(1)] + str(new) + doc[h.end(1) + len(str(old)):]
    fixed += 1

io.open(DOC, 'w', encoding='utf-8').write(doc)
print(f'  已修 {fixed} 条；跳过 {len(missing)} 条')
for m in missing[:10]:
    print(f'    L{m[0]} 「{m[1][:44]}」: {m[2]}')

# 复跑
r2 = subprocess.run(['node', 'test/doc-refs.mjs'], capture_output=True, text=True, encoding='utf-8')
o2 = r2.stdout + r2.stderr
left_pipe = len(re.findall(r'→ scripts/pipeline3\.js:\d+\s+锚点还在', o2))
left_other = [ln.strip() for ln in o2.splitlines() if '→' in ln and 'pipeline3.js' not in ln]
print(f'  复跑：pipeline3 漂移剩 {left_pipe} 条；其它文件 {len(left_other)} 条；exit={r2.returncode}')
