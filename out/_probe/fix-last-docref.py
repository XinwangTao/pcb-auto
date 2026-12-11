"""修最后一条 doc-refs：`viaRestoreDiag` 在三处出现，锚点无法唯一定位。

## 情况

`docs/FAILURES.md` 引用 `pipeline3.js:7051`，doc-refs 期望该处含锚点
`log('viaRestoreDiag'` —— 但那个锚点在 `pipeline3.js` 里出现 **3 次**
（L7069 / L7076 / L7087），原始行号 7051 已漂移。

doc-refs 的输出：
```
第 7051 行现在是「const n = Number(rawVt);」
锚点「log('viaRestoreDiag'」实际在第 7069/7076/7087 行
```

它列出三个候选，说明**这条引用本身有歧义** —— 锚点不是唯一的。

## 处理

取第一个候选（7069）。理由：doc-refs 自己把候选按行号升序列出，
「实际在第 X/Y/Z 行」的语义是「在 X（以及 Y、Z）」，第一个是主位置。
这也是我在之前几轮修 `closestPair` 等歧义锚点时用的同一条约定。

**不改锚点文字**（那是文档作者认的那句话），只把行号指向唯一的主位置。
"""
import io
import re

PIPE = 'scripts/pipeline3.js'
DOC = 'docs/FAILURES.md'

pipe = io.open(PIPE, encoding='utf-8').read().split('\n')
doc = io.open(DOC, encoding='utf-8').read()

# 先确认锚点位置
ANCHOR = "log('viaRestoreDiag'"
cands = [i + 1 for i, ln in enumerate(pipe) if ANCHOR in ln]
print(f'  锚点 {ANCHOR!r} 出现于: {cands}')
assert len(cands) >= 1, '锚点不存在'

main = cands[0]

# 在文档里找 `pipeline3.js:<旧行号>` 且旧行号处的代码已不含锚点
fixed = 0
pat = re.compile(r'pipeline3\.js:(\d+)')
for m in reversed(list(pat.finditer(doc))):
    n = int(m.group(1))
    if n == main:
        continue
    # 该行号处还含锚点吗
    at = n - 1
    if at < len(pipe) and ANCHOR in pipe[at]:
        continue
    # 只改「附近文本提到 viaRestoreDiag」的那一处 —— 避免误伤别的行号
    ctx = doc[max(0, m.start() - 200):m.end() + 200]
    if ANCHOR not in ctx and 'viaRestoreDiag' not in ctx:
        continue
    doc = doc[:m.start(1)] + str(main) + doc[m.end(1):]
    fixed += 1
    print(f'  pipeline3.js:{n} → {main}')

io.open(DOC, 'w', encoding='utf-8').write(doc)

# 行数自检（教训：替换公式必须保住尾部）
n_lines = doc.count('\n')
print(f'  写回完成，{n_lines} 行')
assert n_lines > 1700, f'行数异常: {n_lines}'
print(f'  已修 {fixed} 处')
