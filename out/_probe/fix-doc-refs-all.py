"""修 docs/ENCLOSURE.md 里 2 条 pipeline3 行号漂移。

上一版只改了 FAILURES.md（那是 doc-refs 第一条报出的文件），
但同样的漂移在 ENCLOSURE.md 里也有 2 条 —— 我改 pipeline3.js 加 33 行，
**所有**引用它的文档都会漂，不止一份。

同一类问题要扫全部文档，不能只修报错列表里的第一条。
"""
import io
import re
import subprocess
import sys

PIPE = 'scripts/pipeline3.js'

r = subprocess.run(['node', 'test/doc-refs.mjs'], capture_output=True, text=True, encoding='utf-8')
out = r.stdout + r.stderr

PAT = re.compile(
    r'→ (docs/\S+\.md) → scripts/pipeline3\.js:(\d+)\s+锚点还在，行号漂了：'
    r'.*?锚点「(.+?)」实际在第 ([\d/]+) 行')

items = []
for line in out.splitlines():
    m = PAT.search(line)
    if m:
        items.append({'file': m.group(1), 'oldLine': int(m.group(2)),
                      'anchor': m.group(3), 'newLine': int(m.group(4).split('/')[0])})

if not items:
    print('  无 pipeline3 漂移')
    sys.exit(0)
print(f'  抓到 {len(items)} 条（分布: ' + ', '.join(sorted({i['file'] for i in items})) + '）')

pipe = io.open(PIPE, encoding='utf-8').read().split('\n')

by_file = {}
for it in items:
    by_file.setdefault(it['file'], []).append(it)

fixed_ok, missing = 0, []
for f, its in by_file.items():
    doc = io.open(f, encoding='utf-8').read()
    for it in its:
        old, anchor = it['oldLine'], it['anchor']
        new = it['newLine']
        # 确认锚点在 new 行
        if not (new - 1 < len(pipe) and anchor in pipe[new - 1]):
            cands = [i + 1 for i, ln in enumerate(pipe) if anchor in ln]
            if not cands:
                missing.append((f, old, anchor, '锚点不存在'))
                continue
            new = cands[0]
        pat = re.compile(r'(pipeline3\.js:)' + str(old) + r'(?=[\s,"`\']|$)')
        hits = list(pat.finditer(doc))
        if not hits:
            missing.append((f, old, anchor, '文档里找不到该行号'))
            continue
        for h in reversed(hits):
            doc = doc[:h.end(1)] + str(new) + doc[h.end(1) + len(str(old)):]
        fixed_ok += 1
    io.open(f, 'w', encoding='utf-8').write(doc)

print(f'  已修 {fixed_ok} 条；跳过 {len(missing)} 条')
for m in missing:
    print(f'    {m[0]} L{m[1]} 「{m[2][:40]}」: {m[3]}')

r2 = subprocess.run(['node', 'test/doc-refs.mjs'], capture_output=True, text=True, encoding='utf-8')
o2 = r2.stdout + r2.stderr
left = [ln.strip() for ln in o2.splitlines() if '→' in ln]
pipe_left = [x for x in left if 'pipeline3.js' in x]
print(f'  复跑：pipeline3 漂移剩 {len(pipe_left)} 条；其它 {len(left) - len(pipe_left)} 条；exit={r2.returncode}')
