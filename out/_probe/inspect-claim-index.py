import io
import json
import os
import re

s = io.open('test/numbers-consistency.mjs', encoding='utf-8').read()
m = re.search(r"EVIDENCE_REPORT_REL\s*=\s*\n?\s*[^`'\"]*[`'\"]([^`'\"]+)", s)
print('EVIDENCE_REPORT_REL 正则命中:', m.group(1) if m else '(未命中)')

# 直接找 EVIDENCE_VERSION 与模板
for mm in re.finditer(r'EVIDENCE_(?:REPORT_REL|VERSION)\s*=\s*(.+)', s):
    print('  ', mm.group(1)[:160])

# 定位实际文件
cand = []
for root, dirs, files in os.walk('docs/releases'):
    for f in files:
        if 'test-report' in f:
            cand.append(os.path.join(root, f))
print('候选证据文件:', cand)

if cand:
    p = cand[-1]
    t = io.open(p, encoding='utf-8').read()
    i = t.find('## 读数索引')
    fence = '`' * 3
    open_i = t.find(fence + 'json', i)
    close_i = t.find(fence, open_i + len(fence) + 4)
    j = json.loads(t[open_i + len(fence) + 4:close_i])
    print('文件:', p)
    print('claims:', len(j.get('claims') or []))
    for c in (j.get('claims') or []):
        print('  ', c.get('case'), 'asOf=', c.get('asOf'),
              'commit=', c.get('commit'), 'commitTime=', c.get('commitTime'))
