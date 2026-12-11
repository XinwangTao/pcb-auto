"""反向证明 obstacle-geometry-honesty：五处注入。

① 把 pipeline3.js 里某处 `|| 'unlabeled'` 改回 `|| 'contour'` → 判据①红 → exit 1
② 删掉某个几何返回点的 `src:` → 判据②红 → exit 1
③ 造一条改动后的产物带 contour → 判据③b红 → exit 1
④ 造一条改动后产物用未登记标签 → 判据③红 → exit 1
⑤ 真语料 → PASS exit 0

只碰临时副本（PCB_AUTO_OGH_ROOT）。
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/obstacle-geometry-honesty.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
assert 'PCB_AUTO_OGH_ROOT' in io.open(GATE, encoding='utf-8').read()


def run(root):
    env = dict(os.environ)
    if root:
        env['PCB_AUTO_OGH_ROOT'] = root
    r = subprocess.run(['node', os.path.abspath(GATE)],
                       capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp():
    """最小仓库：scripts/pipeline3.js（真文件）+ out/ 只有我们造的一个产物。"""
    tmp = tempfile.mkdtemp(prefix='ogh-')
    os.makedirs(os.path.join(tmp, 'scripts'))
    os.makedirs(os.path.join(tmp, 'out'))
    shutil.copyfile('scripts/pipeline3.js', os.path.join(tmp, 'scripts', 'pipeline3.js'))
    return tmp


def add_run(tmp, name, obs_src, gen_at):
    d = os.path.join(tmp, 'out', f'{name}-20260101-000001')
    os.makedirs(d)
    io.open(os.path.join(d, '_design.snapshot.json'), 'w', encoding='utf-8').write(
        json.dumps({'name': name}, ensure_ascii=False))
    io.open(os.path.join(d, '_run.json'), 'w', encoding='utf-8').write(
        json.dumps({'boardWidthMil': 1000, 'boardHeightMil': 1000,
                    'generatedAt': gen_at,
                    'gates': {'drcLeafCount': 5}}, ensure_ascii=False))
    entries = [{'s': 'clearanceSkipNoPush',
                'v': {'obstacleType': 'SMD Pad', 'obsSrc': obs_src,
                      'obsBox': [-1, -1, 10, 10], 'obsWH': [11, 11],
                      'padKind': 'POLYGON'}}]
    io.open(os.path.join(d, '_log.json'), 'w', encoding='utf-8').write(
        json.dumps({'entries': entries}, ensure_ascii=False))


results = []

# ① 有样本、无违规 → PASS
tmp = make_tmp()
add_run(tmp, 'A', 'pad-bbox', '2026-12-08T00:00:00Z')
c, o = run(tmp)
results.append(('① 有改后样本且用现役标签 → exit 0', c, 0, 'PASS' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ② 把 `|| 'unlabeled'` 改回 `|| 'contour'` → 判据①红
tmp = make_tmp()
p = os.path.join(tmp, 'scripts/pipeline3.js')
t = io.open(p, encoding='utf-8').read()
assert t.count("|| 'unlabeled'") >= 1
t = t.replace("|| 'unlabeled'", "|| 'contour'", 1)
io.open(p, 'w', encoding='utf-8').write(t)
add_run(tmp, 'A', 'pad-bbox', '2026-12-08T00:00:00Z')
c, o = run(tmp)
results.append(('② 代码里恢复 contour 默认值 → exit 1', c, 1, 'contour' in o and 'FAIL' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ③ 删掉某个返回点的 src → 判据②红
tmp = make_tmp()
p = os.path.join(tmp, 'scripts/pipeline3.js')
t = io.open(p, encoding='utf-8').read()
t = t.replace(", src: 'line'", "", 1)
io.open(p, 'w', encoding='utf-8').write(t)
add_run(tmp, 'A', 'pad-bbox', '2026-12-08T00:00:00Z')
c, o = run(tmp)
results.append(('③ 删掉一个几何返回点的 src → exit 1', c, 1, 'FAIL' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ④ 改动后的产物带 contour → 判据③b红
tmp = make_tmp()
add_run(tmp, 'A', 'contour', '2026-12-08T00:00:00Z')
c, o = run(tmp)
results.append(('④ 改后产物带废弃标签 contour → exit 1', c, 1,
                'FAIL' in o or '3b' in o or '③b' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑤ 改动后产物用未登记标签 → 判据③红
tmp = make_tmp()
add_run(tmp, 'A', 'made-up-label', '2026-12-08T00:00:00Z')
c, o = run(tmp)
results.append(('⑤ 改后产物用未登记标签 → exit 1', c, 1, '未登记' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑥ 历史产物带 contour（早于修复点）→ 允许，且报「无样本」
tmp = make_tmp()
add_run(tmp, 'A', 'contour', '2026-11-01T00:00:00Z')
c, o = run(tmp)
results.append(('⑥ 历史产物带 contour（改动前）→ exit 0 且报无样本', c, 0, '无样本' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑦ 真语料 → PASS
c, o = run(None)
results.append(('⑦ 真语料 → exit 0', c, 0, 'OBSTACLE-GEOMETRY-HONESTY=PASS' in o))

print('')
print('反向证明：obstacle-geometry-honesty')
print('=' * 92)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and extra
    if not ok:
        allok = False
    print('  %s  %-44s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('七处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
