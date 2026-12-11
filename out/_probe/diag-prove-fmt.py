r"""诊断 prove-fmt-null 的 analyze() 为什么给出 False。

## 疑点

真实代码里：
```
L1367  Log ("[$($plan.tag)] 流水线自述通过，开始独立校验") 'Green'
...
L1384  $script:LastFmtBad = $false
L1387  $fxRawOk = (& $nodeVerify (... 'scripts\fix-artifacts.js') $OutDir ...)
L1398  $fmtBad = $script:LastFmtBad
```

但 analyze() 报 init=False call=False。

可能原因：
  a) 字符串「流水线自述通过，开始独立校验」匹配不到（编码/全角问题）
  b) `\$fmtBad\s*=\s*\$script:LastFmtBad` 正则匹配到的位置在 okBranch 之前
  c) run-all.ps1 是 CRLF，split('\n') 后每行末尾带 \r，正则里的 `$` 匹配不到

(c) 最可能：仓库规矩里明确写过「CRLF 文件比较前先 rstrip('\r')」。
"""
import io
import re

txt = io.open('run-all.ps1', encoding='utf-8').read()
print(f'  文件长度 {len(txt)} 字符')
print(f'  含 CRLF: {chr(13) + chr(10) in txt}')
print(f'  CR 个数: {txt.count(chr(13))}')
print(f'  LF 个数: {txt.count(chr(10))}')

lines = txt.split('\n')
print(f'  split("\\n") 后行数: {len(lines)}')
print(f'  第 1367 行 repr: {lines[1366][:60]!r}')
print(f'  第 1384 行 repr: {lines[1383][:60]!r}')
print(f'  第 1398 行 repr: {lines[1397][:60]!r}')

print('')
print('  查找「流水线自述通过」:')
for i, l in enumerate(lines):
    if '流水线自述通过' in l:
        print(f'    L{i + 1}: {l.strip()[:70]!r}')

print('')
print('  用原正则匹配 $fmtBad = $script:LastFmtBad:')
pat = re.compile(r'\$fmtBad\s*=\s*\$script:LastFmtBad')
for i, l in enumerate(lines):
    if pat.search(l):
        print(f'    L{i + 1}: {l.strip()[:70]!r}')

print('')
print('  用 rstrip 之后的行重试:')
for i, l in enumerate(lines):
    if pat.search(l.rstrip('\r')):
        print(f'    L{i + 1}: OK')
