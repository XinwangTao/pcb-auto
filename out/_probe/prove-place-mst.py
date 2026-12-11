"""反向证明 test/place-mst.test.mjs 会红。

四处注入，每处跑一次闸门记录退出码，然后恢复：
  ① MST 少累加一条边（把 total += best[u] 改成只加一半）→ 手算对照必须红
  ② PLANE_RE 变成永不命中 → 电源网不再被排除，口径对照必须红
  ③ droppedNoPos 恒为空（静默丢坐标）→ 那条「不许静默」的断言必须红
  ④ compareMst 在基线为 0 时编造 0% → 边界断言必须红

任何一处仍绿，说明那条断言是假的。
"""
import io
import shutil
import subprocess
import sys

P = 'scripts/place-mst.mjs'
GATE = 'test/place-mst.test.mjs'
shutil.copyfile(P, 'out/_probe/place-mst.good.mjs')
good = io.open(P, encoding='utf-8').read()

INJECTIONS = [
    ('① MST 少累加一条边', 'total += best[u];', 'total += best[u] * 0.5;  /* TEMP-BROKEN */'),
    ('② PLANE_RE 永不命中', 'export const PLANE_RE =', 'export const PLANE_RE = /(?!)x/;  const _UNUSED_RE ='),
    ('③ droppedNoPos 静默为空',
     'if (missing.length) droppedNoPos.push(`${net}:${missing.join(\',\')}`);',
     '/* TEMP-BROKEN 静默丢坐标 */'),
    ('④ 基线为 0 时编造 0%',
     "verdict: a === 0 ? 'similar' : 'worse',",
     "verdict: a === 0 ? 'similar' : 'worse', deltaPct: 0,"),
]

results = []
for label, old, new in INJECTIONS:
    n = good.count(old)
    if n != 1:
        results.append((label, None, 0, ['锚点出现 %d 次，无法注入' % n]))
        continue
    io.open(P, 'w', encoding='utf-8').write(good.replace(old, new))
    r = subprocess.run(['node', GATE], capture_output=True, text=True)
    fails = [l for l in (r.stdout or '').split('\n') if 'FAIL' in l]
    results.append((label, r.returncode, len(fails), fails[:2]))
    io.open(P, 'w', encoding='utf-8').write(good)

io.open(P, 'w', encoding='utf-8').write(good)  # 最终确保恢复

print('反向证明结果：')
allred = True
for label, code, nf, fails in results:
    ok = (code == 1)
    if not ok:
        allred = False
    print('  %s  exit=%s  失败断言 %s  个  %s' % ('✓ 红' if ok else '✗ 仍绿（假守卫!）', code, nf, label))
    for f in fails:
        print('      ' + f.strip()[:120])

print('')
print('全部注入都让闸门变红' if allred else '有注入未让闸门变红 —— 那些断言是假的')
sys.exit(0 if allred else 1)
