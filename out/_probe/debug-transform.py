"""逐步调试 fix-doc-refs-all2 的变换：每替换一次就打印文本长度与行数。

不写回任何文件，只观察。
"""
import io
import re

PIPE = 'scripts/pipeline3.js'
DOC = 'docs/FAILURES.md'

pipe = io.open(PIPE, encoding='utf-8').read().split('\n')
text = io.open(DOC, encoding='utf-8').read()

print(f'  原始: {len(text)} 字符, {text.count(chr(10))} 换行')

REF = re.compile(r'pipeline3\.js:(\d+)(?:,(\d+))?\s+"([^"\n]+)"')
matches = list(REF.finditer(text))
print(f'  匹配到 {len(matches)} 条引用')

# 打印前 3 条匹配的 span 与文本片段长度
for m in matches[:3]:
    print(f'    span=({m.start()},{m.end()}) len={m.end() - m.start()}'
          f'  文本={m.group(0)[:70]!r}')

# 检查匹配是否跨行
spanning = [m for m in matches if '\n' in m.group(0)]
print(f'  跨行匹配: {len(spanning)} 条')
for m in spanning[:2]:
    print(f'    跨行样本 len={m.end() - m.start()} 前80字符={m.group(0)[:80]!r}')

# 模拟替换（逆序）
fixed = 0
for m in reversed(matches):
    l1 = int(m.group(1))
    anchor = m.group(3)
    cands = [i + 1 for i, ln in enumerate(pipe) if anchor in ln]
    if not cands:
        continue
    new1 = cands[0]
    q = m.group(0).index('"')
    repl = f'pipeline3.js:{new1}'
    if m.group(2):
        repl += f',{cands[1]}' if len(cands) > 1 else f',{new1}'
    before = len(text)
    text = text[:m.start()] + repl + m.group(0)[q:]
    after = len(text)
    if abs(after - before) > 20:
        print(f'  ★ 异常：替换 L{l1} 后长度 {before} → {after}'
              f'（差 {after - before}），anchor={anchor[:30]!r}')
    fixed += 1
    if fixed <= 3:
        print(f'    替换 #{fixed}: len {before}→{after}')

print(f'  替换 {fixed} 次后: {len(text)} 字符, {text.count(chr(10))} 换行')
