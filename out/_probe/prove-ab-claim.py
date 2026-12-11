"""反向证明 --ab-claim + --check-claim 的板框保护。

七个注入：
① --ab-claim 两组不重叠（造数据）→ exit 0
② --ab-claim 两组重叠 → exit 1
③ --ab-claim 样本不足（<2）→ exit 2
④ --ab-claim 多板框未指定 → exit 2
⑤ --check-claim 多板框未指定 → exit 2（这是修掉的那个静默失真）
⑥ --check-claim 单板框、新值在范围内 → exit 1
⑦ --check-claim 单板框、新值突破 → exit 0

只碰临时副本（PCB_AUTO_VAR_ROOT）。
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/drc-leaf-variance.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')


def run(root, extra):
    env = dict(os.environ)
    env['PCB_AUTO_VAR_ROOT'] = root
    r = subprocess.run(['node', os.path.abspath(GATE)] + extra,
                       capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp():
    tmp = tempfile.mkdtemp(prefix='abclaim-')
    os.makedirs(os.path.join(tmp, 'out'))
    os.makedirs(os.path.join(tmp, 'docs'))
    # 基线给个空壳（本组注入都走 --ab-claim / --check-claim，不需要真基线项）
    io.open(os.path.join(tmp, 'docs/LEAF-VARIANCE.json'), 'w', encoding='utf-8').write(
        json.dumps({'_comment': ['test'], 'known': {}}, ensure_ascii=False))
    return tmp


def add_build(tmp, name, size, nvoids, leaves, seq):
    """造一个最小产物目录：_design.snapshot.json + _run.json + _log.json"""
    d = f'{name}-20260101-{seq:06d}'
    full = os.path.join(tmp, 'out', d)
    os.makedirs(full)
    io.open(os.path.join(full, '_design.snapshot.json'), 'w', encoding='utf-8').write(
        json.dumps({'name': name}, ensure_ascii=False))
    W, H = (int(x) for x in size.split('x'))
    io.open(os.path.join(full, '_run.json'), 'w', encoding='utf-8').write(
        json.dumps({'boardWidthMil': W, 'boardHeightMil': H,
                    'generatedAt': '2026-01-01T00:00:00Z',
                    'gates': {'drcLeafCount': leaves}}, ensure_ascii=False))
    entries = []
    if nvoids > 0:
        entries.append({'s': 'copperVoids',
                        'v': {'declared': nvoids, 'built': nvoids, 'skipped': 0, 'list': []}})
    io.open(os.path.join(full, '_log.json'), 'w', encoding='utf-8').write(
        json.dumps({'entries': entries}, ensure_ascii=False))
    return d


results = []

# ① 不重叠 → exit 0
tmp = make_tmp()
pk = 'TestSep'
for i, lv in enumerate([7, 7]):      # 处理组
    add_build(tmp, pk, '1000x1000', 2, lv, i + 1)
for i, lv in enumerate([20, 25]):    # 对照组
    add_build(tmp, pk, '1000x1000', 0, lv, i + 10)
c, o = run(tmp, ['--ab-claim', pk, '1000x1000'])
results.append(('① 两组不重叠 → exit 0', c, 0, '分离成立' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ② 重叠 → exit 1
tmp = make_tmp()
pk = 'TestOverlap'
for i, lv in enumerate([7, 20]):
    add_build(tmp, pk, '1000x1000', 2, lv, i + 1)
for i, lv in enumerate([10, 25]):
    add_build(tmp, pk, '1000x1000', 0, lv, i + 10)
c, o = run(tmp, ['--ab-claim', pk, '1000x1000'])
results.append(('② 两组重叠 → exit 1', c, 1, '重叠' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ③ 样本不足 → exit 2
tmp = make_tmp()
pk = 'TestFew'
add_build(tmp, pk, '1000x1000', 2, 7, 1)
add_build(tmp, pk, '1000x1000', 0, 20, 10)
c, o = run(tmp, ['--ab-claim', pk, '1000x1000'])
results.append(('③ 样本不足 → exit 2', c, 2, '样本不足' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ④ --ab-claim 多板框未指定 → exit 2
tmp = make_tmp()
pk = 'TestMulti'
for i, (sz, lv) in enumerate([('1000x1000', 7), ('1000x1000', 7),
                              ('2000x1000', 7), ('2000x1000', 7)]):
    add_build(tmp, pk, sz, 2, lv, i + 1)
for i, (sz, lv) in enumerate([('1000x1000', 30), ('1000x1000', 30),
                              ('2000x1000', 30), ('2000x1000', 30)]):
    add_build(tmp, pk, sz, 0, lv, i + 10)
c, o = run(tmp, ['--ab-claim', pk])
results.append(('④ --ab-claim 多板框未指定 → exit 2', c, 2, '请指定' in o or '板框' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑤ --check-claim 多板框未指定 → exit 2（修掉的静默失真）
tmp = make_tmp()
pk = 'TestMulti2'
for i, (sz, lv) in enumerate([('1000x1000', 7), ('1000x1000', 7),
                              ('2000x1000', 60), ('2000x1000', 60)]):
    add_build(tmp, pk, sz, i % 2, lv, i + 1)
c, o = run(tmp, ['--check-claim', pk, '60', '7'])
results.append(('⑤ --check-claim 多板框未指定 → exit 2', c, 2, '板框' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑥ --check-claim 单板框、新值在范围内 → exit 1
tmp = make_tmp()
pk = 'TestSingle'
for i, lv in enumerate([10, 15, 20]):
    add_build(tmp, pk, '1000x1000', 0, lv, i + 1)
c, o = run(tmp, ['--check-claim', pk, '20', '15'])
results.append(('⑥ --check-claim 新值在范围内 → exit 1', c, 1, '不成立' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑦ --check-claim 单板框、新值突破 → exit 0
tmp = make_tmp()
pk = 'TestSingle2'
for i, lv in enumerate([10, 15, 20]):
    add_build(tmp, pk, '1000x1000', 0, lv, i + 1)
c, o = run(tmp, ['--check-claim', pk, '20', '2'])
results.append(('⑦ --check-claim 新值突破范围 → exit 0', c, 0, '突破' in o))
shutil.rmtree(tmp, ignore_errors=True)

print('')
print('反向证明：drc-leaf-variance 的 A/B 与板框保护')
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
