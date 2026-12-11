"""核对 FAILURES.md 相对 HEAD 到底改了哪几处，并验证没改坏。

对比 HEAD 版本与当前版本，逐行找出差异。不用 PowerShell 管道（会丢行）。
"""
import io
import subprocess

DOC = 'docs/FAILURES.md'

head = subprocess.run(['git', 'show', f'HEAD:{DOC}'], capture_output=True, timeout=120)
head_text = head.stdout.decode('utf-8', 'replace')
cur_text = io.open(DOC, encoding='utf-8').read()

h_lines = head_text.split('\n')
c_lines = cur_text.split('\n')
print(f'  HEAD: {len(h_lines)} 行     当前: {len(c_lines)} 行')

# 逐行 diff（两边行数应相同 —— 只改行号，不增删行）
if len(h_lines) != len(c_lines):
    print(f'  ★ 行数不同！差 {len(c_lines) - len(h_lines)} 行')
    import difflib
    sm = difflib.SequenceMatcher(None, h_lines, c_lines)
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag != 'equal':
            print(f'    {tag}: HEAD[{i1}:{i2}] → 当前[{j1}:{j2}]')
            for x in h_lines[i1:i2][:3]:
                print(f'      - {x[:120]}')
            for x in c_lines[j1:j2][:3]:
                print(f'      + {x[:120]}')
else:
    print('  行数相同，逐行比对差异：')
    n = 0
    for i, (a, b) in enumerate(zip(h_lines, c_lines)):
        if a != b:
            n += 1
            print(f'    L{i + 1}:')
            print(f'      - {a[:150]}')
            print(f'      + {b[:150]}')
    print(f'  共 {n} 行有差异')

# 关键：统计口径那一行还在吗；32 条计数还在吗
for probe in ['统计口径', '32 条', '26 真']:
    print(f'  {probe!r}: HEAD {head_text.count(probe)} 次 / 当前 {cur_text.count(probe)} 次')
