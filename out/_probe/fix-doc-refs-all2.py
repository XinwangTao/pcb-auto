"""修 doc-refs 剩余 pipeline3 漂移：正则没匹配到 ENCLOSURE.md。

## 上一版为什么报「无漂移」而实际还剩 2 条

我的正则要求 `→ (docs/\\S+\\.md) → scripts/pipeline3.js:...` —— 两个 `→`。
实际输出是单箭头：

    ✗ docs/ENCLOSURE.md → scripts/pipeline3.js:8218  锚点还在，行号漂了：…

**我写了「无漂移」而其实有 2 条 —— 又一个静默的空结果。**
正确做法：拿不到条目时就退回全文扫描，而不是报「无」。

## 这一版

直接**扫描所有 docs/*.md** 里的 `pipeline3.js:<行号>` 引用，
逐条核对「该行号处的代码是否还含锚点文字」，不一致就按锚点重新定位。
不依赖 doc-refs 的报错格式。
"""
import io
import os
import re
import subprocess
import sys

PIPE = 'scripts/pipeline3.js'
pipe = io.open(PIPE, encoding='utf-8').read().split('\n')
print(f'  pipeline3.js {len(pipe)} 行')

# 引用的两种形态：
#   `scripts/pipeline3.js:8218 "anchor text"`
#   `pipeline3.js:8157,8255 "anchor text"`
# ★ 正则转义：`[^"\n]` 在 Python 里是「排除引号、反斜杠、字母 n」，
#   不是「排除引号、换行」—— 于是它可以跨行匹配，把两个引号之间隔了几百行
#   的内容整段吞掉，替换后文件被毁。
#   正确写法：`[^"\n]` 里的 \n 必须是**换行转义**，即源码里写 `\n`（单个反斜杠）。
REF = re.compile(r'pipeline3\.js:(\d+)(?:,(\d+))?\s+"([^"\n]+)"')

docs = [os.path.join('docs', f) for f in os.listdir('docs') if f.endswith('.md')]
docs += ['docs/ENCLOSURE.md'] if 'docs/ENCLOSURE.md' not in docs else []
docs = sorted(set(docs))

total_refs = 0
fixed = 0
problems = []

for d in docs:
    if not os.path.exists(d):
        continue
    text = io.open(d, encoding='utf-8').read()
    orig = text

    # 从后往前替换，避免偏移
    for m in reversed(list(REF.finditer(text))):
        total_refs += 1
        l1 = int(m.group(1))
        l2 = m.group(2)
        anchor = m.group(3)

        # 该行号处现在还含锚点吗？
        ok1 = l1 - 1 < len(pipe) and anchor in pipe[l1 - 1]
        if ok1:
            continue

        # 锚点在全文哪些行
        cands = [i + 1 for i, ln in enumerate(pipe) if anchor in ln]
        if not cands:
            problems.append((d, l1, anchor, '锚点在 pipeline3.js 里不存在（可能被删了）'))
            continue
        new1 = cands[0]

        repl = f'pipeline3.js:{new1}'
        if l2:
            # 第二个行号也按同一锚点重新定位（通常取第二处出现）
            if len(cands) > 1:
                repl += f',{cands[1]}'
            else:
                repl += f',{new1}'
        # ★ 不用「处理后字符串的长度」来定位保留部分。
        #   旧代码 `m.group(0)[len(m.group(0).split('"')[0]):]` 的起点比原文短 1
        #   （split 去掉了引号），于是每次替换丢 1 个字符 —— 15 次之后
        #   docs/FAILURES.md 从 1309 行被截成 30 行。
        #   正确做法：按**原始匹配文本里的绝对偏移**切。
        q = m.group(0).index('"')          # 第一个引号在原文里的位置
        # ★★★ 三段：匹配之前 / 改写后的匹配内部 / **匹配之后**
        #
        # 旧公式漏了最后一段 `text[m.end():]`：
        #   text = text[:m.start()] + repl + m.group(0)[q:]
        # 而 `m.group(0)[q:]` 只到匹配结束为止。因为循环是 reversed()，
        # 第一次处理的就是最右侧的匹配 —— 于是它之后的整个文档尾巴被砍掉。
        # 实测：替换 #1 就把 78204 字符砍到 30253（丢 47951），最终 1800 行 → 35 行。
        text = (text[:m.start()] + repl + m.group(0)[q:] + text[m.end():])
        fixed += 1

    if text != orig:
        # ★ 写回前必须断言：行数不许大幅缩水。
        #   文档是本仓库最不该被静默损坏的东西；一个改行号的脚本
        #   把 1309 行砍成 30 行，却没有一句报错。
        n_before = orig.count('\n')
        n_after = text.count('\n')
        if n_after < n_before * 0.9:
            raise AssertionError(
                f'{d} 行数会从 {n_before} 掉到 {n_after} —— 拒绝写回（这是截断，不是修改）')
        io.open(d, 'w', encoding='utf-8').write(text)

print(f'  扫到 {total_refs} 条 pipeline3 引用，修正 {fixed} 条')
if problems:
    print(f'  真正的问题 {len(problems)} 条：')
    for p in problems[:10]:
        print(f'    {p[0]}:{p[1]} 「{p[2][:44]}」 — {p[3]}')

# 复跑
r = subprocess.run(['node', 'test/doc-refs.mjs'], capture_output=True, text=True, encoding='utf-8')
o = r.stdout + r.stderr
left = [ln.strip() for ln in o.splitlines() if '→' in ln and '✗' in ln]
pipe_left = [x for x in left if 'pipeline3.js' in x]
print(f'  复跑：pipeline3 剩 {len(pipe_left)} 条；其它 {len(left) - len(pipe_left)} 条；exit={r.returncode}')
for x in pipe_left[:5]:
    print(f'    {x[:150]}')
