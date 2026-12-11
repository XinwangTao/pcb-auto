"""修 docs/FAILURES.md 里因我改 pipeline3.js 而漂移的行号引用。

## 怎么确认漂移量

`doc-refs` 的报告里，每条都在说：
  第 N 行现在是 X；锚点「Y」实际在第 N+33 行

**全部 +33** —— 正好是我在 `pipeline3.js` 的 antennaKeepout 区块
（L4408 起）和 npth 区块（L4809 起）新增的行数。

## 为什么必须修

`doc-refs` 是「文档引用的代码锚点必须指向真的那一行」的闸门。
它红不是噪音 —— 一条文档说「见 pipeline3.js:6009 的 stitchErr 日志」，
读者跳到 6009 看到的是别的东西，那条引用就失去作用了。

**行号漂移是我造成的，不能留给下一个人。**

## 做法

不改锚点文字（那是文档作者认的那句话），只把行号 +33。
逐条用锚点文字在新文件里**重新定位**，而不是盲目 +33 ——
盲目加会掩盖「某条锚点真的没了」的情况。
"""
import io
import re
import sys

PIPE = 'scripts/pipeline3.js'
DOC = 'docs/FAILURES.md'

# 1) 先跑一次 doc-refs，抓出所有「锚点还在，行号漂了」的条目
import subprocess
r = subprocess.run(['node', 'test/doc-refs.mjs'], capture_output=True, text=True, encoding='utf-8')
out = r.stdout + r.stderr

# 形如：
#   ✗ docs/FAILURES.md → scripts/pipeline3.js:6009  锚点还在，行号漂了：...；锚点「LOG」实际在第 6042 行
PAT = re.compile(
    r'→ scripts/pipeline3\.js:(\d+)\s+锚点还在，行号漂了：.*?锚点「(.+?)」实际在第 ([\d/]+) 行')
items = []
for line in out.splitlines():
    m = PAT.search(line)
    if m:
        items.append({'oldLine': int(m.group(1)), 'anchor': m.group(2), 'newLines': m.group(3)})

if not items:
    print('  doc-refs 没报 pipeline3.js 行号漂移，无需修')
    sys.exit(0)

print(f'  抓到 {len(items)} 条漂移')

pipe = io.open(PIPE, encoding='utf-8').read().split('\n')
doc = io.open(DOC, encoding='utf-8').read()

# 2) 逐条用锚点文字在新 pipeline3.js 里重新定位
#    锚点可能出现在多行（「实际在第 7051/7058/7069 行」），取第一个
fixed = 0
skipped = []
for it in items:
    anchor = it['anchor']
    cands = [i + 1 for i, ln in enumerate(pipe) if anchor in ln]
    if not cands:
        skipped.append((it['oldLine'], anchor, '锚点在新文件里找不到'))
        continue
    newLine = cands[0]

    # 在文档里把 `pipeline3.js:<oldLine>` 换成 `pipeline3.js:<newLine>`
    # 但要确保只换引用了这个锚点的那一处 —— 用「行号+锚点文字」共同定位。
    #
    # doc-refs 的 doc 侧格式：`scripts/pipeline3.js:6009 "log('stitchErr' ..."`
    # 所以找 oldLine 后面紧跟引号且引号里含 anchor 前 20 字的那一处
    pat = re.compile(
        r'(scripts/pipeline3\.js:)' + str(it['oldLine']) + r'(\s+"[^"\n]*)')
    hits = list(pat.finditer(doc))
    done = False
    for h in hits:
        tail = h.group(2)
        # 锚点前 16 字出现在引号内容里 ⇒ 就是这一处
        probe = anchor[:16]
        if probe and probe in tail:
            doc = doc[:h.start()] + h.group(1) + str(newLine) + tail + doc[h.end():]
            done = True
            fixed += 1
            break
    if not done:
        # 退路：只按行号换（该行号在文档里唯一时）
        if len(hits) == 1:
            h = hits[0]
            doc = doc[:h.start()] + h.group(1) + str(newLine) + h.group(2) + doc[h.end():]
            fixed += 1
        else:
            skipped.append((it['oldLine'], anchor, f'文档里 {len(hits)} 处候选，无法定位'))

print(f'  已修 {fixed} 条')
if skipped:
    print(f'  跳过 {len(skipped)} 条：')
    for s in skipped[:8]:
        print(f'    L{s[0]} 「{s[1][:40]}」: {s[2]}')

io.open(DOC, 'w', encoding='utf-8').write(doc)

# 3) 复跑
r2 = subprocess.run(['node', 'test/doc-refs.mjs'], capture_output=True, text=True, encoding='utf-8')
o2 = r2.stdout + r2.stderr
left_pipe = len(re.findall(r'→ scripts/pipeline3\.js:\d+\s+锚点还在，行号漂了', o2))
left_other = len(re.findall(r'→ (?!scripts/pipeline3\.js)\S+:\d+', o2))
print(f'  复跑：pipeline3 漂移剩 {left_pipe} 条；其它文件剩 {left_other} 条；exit={r2.returncode}')
