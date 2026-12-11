"""反向证明 test/antenna-placement-veto.test.mjs 会红。

四处注入，改的是**被判脚本** scripts/antenna-placement.mjs：
  ① 去掉否决（永远放行）→ 「② 超阈值时拦下」必须红
  ② 把命中判断改成永远不触发（把 > 改成 >（不可能））→ 同上必须红
  ③ 恢复「替代建议不过滤 hits」的老 bug → 「③ 不比当前挪更多器件」必须红
  ④ 恢复「替代建议不比 pct 小」的老 bug → 「③ 确实更省布」必须红

③④ 是重点：这两处正是我写代码时连错两次的地方，退出码都是 1，
只判退出码抓不到 —— 所以测试必须判输出里的**方向**。
"""
import io
import subprocess
import sys

TARGET = 'scripts/antenna-placement.mjs'
GATE = 'test/antenna-placement-veto.test.mjs'

good = io.open(TARGET, encoding='utf-8').read()

INJECTIONS = [
    (
        '① 去掉否决（tooMuch 永远 false）',
        'const tooMuch = pct !== null && Number.isFinite(maxPct) && pct > maxPct;',
        'const tooMuch = false; /* TEMP-BROKEN */',
    ),
    (
        '② 阈值比较反向（pct < maxPct 才拦）',
        'const tooMuch = pct !== null && Number.isFinite(maxPct) && pct > maxPct;',
        'const tooMuch = pct !== null && Number.isFinite(maxPct) && pct < maxPct; /* TEMP-BROKEN */',
    ),
    (
        '③ 恢复老 bug：替代建议不过滤 hits',
        '&& c.hits.length <= base.hits.length\n        && c.cost.deltaPct < pct)',
        '&& c.cost.deltaPct < pct) /* TEMP-BROKEN */',
    ),
    (
        '④ 恢复老 bug：替代建议不比 pct 小',
        '&& c.hits.length <= base.hits.length\n        && c.cost.deltaPct < pct)',
        '&& c.hits.length <= base.hits.length) /* TEMP-BROKEN */',
    ),
]

results = []
for label, old, new in INJECTIONS:
    n = good.count(old)
    if n != 1:
        results.append((label, None, '锚点出现 %d 次，未能注入' % n))
        continue
    io.open(TARGET, 'w', encoding='utf-8').write(good.replace(old, new))
    r = subprocess.run(['node', GATE], capture_output=True, text=True)
    import re
    out = re.sub(r'\x1b\[[0-9;]*m', '', (r.stdout or '') + (r.stderr or ''))
    fails = [l.strip() for l in out.split('\n') if l.strip().startswith('FAIL')]
    results.append((label, r.returncode,
                    'exit=%s，FAIL=%d；例：%s' % (r.returncode, len(fails),
                                                  fails[0][:66] if fails else '-')))
    io.open(TARGET, 'w', encoding='utf-8').write(good)

io.open(TARGET, 'w', encoding='utf-8').write(good)

# 恢复后必须 PASS
r = subprocess.run(['node', GATE], capture_output=True, text=True)
results.append(('恢复后 → PASS', r.returncode, 'exit=%s' % r.returncode))

print('反向证明：否决线的测试能不能抓到错')
print('=' * 72)
allok = True
for label, code, detail in results:
    want_red = not label.startswith('恢复后')
    ok = (code == 1) if want_red else (code == 0)
    if not ok:
        allok = False
    print('  %s  %-40s %s' % ('✓' if ok else '✗', label, detail))
print('')
print('四处注入全部被抓到' if allok else '有注入没被抓到 —— 那些断言是假的')
sys.exit(0 if allok else 1)
