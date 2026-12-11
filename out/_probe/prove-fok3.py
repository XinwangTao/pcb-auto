r"""反向证明 fab-ok-rate 的三层口径（判据⑥）：四处注入。

① 真语料 → PASS，三层都在
② 造一个「设计最新产物阻断」的语料 → ② 层报出阻断，⑥ 仍绿（因为它只是报告）
③ 造 0 个设计（有产物但无 _run.json）→ ⑥ 红（按设计口径缺失）
④ 旧代码 vs 新代码分层：造一个早于 pipeline3.js 的阻断产物 → 归「旧代码·未测」
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

GATE = os.path.abspath('test/fab-ok-rate.mjs')
ANSI = re.compile(r'\x1b\[[0-9;]*m')
assert 'PCB_AUTO_FOK_ROOT' in io.open(GATE, encoding='utf-8').read()


def run(root):
    env = dict(os.environ)
    env['PCB_AUTO_FOK_ROOT'] = root
    r = subprocess.run(['node', GATE], capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def base_report(dirs, ok_n, blocked_n):
    rows = []
    for i, d in enumerate(dirs):
        rows.append({
            'dir': d, 'batch': '20260101', 'self_ok': i < ok_n,
            'fab_exit': 0 if i < ok_n else 1,
            'blockers': [] if i < ok_n else [{'id': 'drc.leaves.open', 'msg': 'test'}],
            'n_blockers': 0 if i < ok_n else 1,
            'n_warnings': 0, 'elapsed_s': 0.1, 'timed_out': False,
            'error_reason': None, 'newest_mtime': '2026-01-01T00:00:00', 'age_s': 0,
        })
    return {
        'measured_at': '2026-12-08T08:02:18+08:00',
        'settle_s': 180,
        'fabcheck_sha256_12': 'deadbeef1234',
        'all': {'n': len(dirs), 'fab_ok': ok_n, 'fab_blocked': blocked_n, 'fab_error': 0},
        'self_ok_true': {'n': ok_n, 'fab_ok': ok_n, 'fab_blocked': 0, 'fab_error': 0},
        'self_ok_false': {'n': blocked_n, 'fab_ok': 0, 'fab_blocked': blocked_n, 'fab_error': 0},
        'blocked_but_self_ok': [],
        'blocker_ids': {'drc.leaves.open': blocked_n},
        'rows': rows,
    }


def make_root(pipe_early=True):
    tmp = tempfile.mkdtemp(prefix='fok3-')
    os.makedirs(os.path.join(tmp, 'out'))
    os.makedirs(os.path.join(tmp, 'scripts'))
    p = os.path.join(tmp, 'scripts', 'pipeline3.js')
    io.open(p, 'w', encoding='utf-8').write('// stub\n')
    t = time.time() - (86400 * 30 if pipe_early else 0)
    os.utime(p, (t, t))
    return tmp


def add_artifact(root, name, design, ok, gen_offset_h=0):
    d = os.path.join(root, 'out', f'{name}-20260101-000001')
    os.makedirs(d)
    gen = time.strftime('%Y-%m-%dT%H:%M:%S.000Z',
                        time.gmtime(time.time() + gen_offset_h * 3600))
    io.open(os.path.join(d, '_run.json'), 'w', encoding='utf-8').write(
        json.dumps({'ok': ok, 'designName': design, 'generatedAt': gen,
                    'gates': {'drcLeafCount': 0 if ok else 5}}, ensure_ascii=False))
    return d, f'{name}-20260101-000001'


results = []

# ① 真语料
c, o = run(os.path.abspath('.'))
results.append(('① 真语料 → PASS 且三层都在', c, 0,
                'PASS' in o and '按设计取最新' in o and '旧代码' in o))

# ② 设计最新阻断 → 层②报出，⑥ 仍绿（只是报告）
tmp = make_root()
names = []
for i in range(3):
    _, nm = add_artifact(tmp, f'A{i}', f'design-{i}', ok=(i == 0))
    names.append(nm)
rp = os.path.join(tmp, 'out', 'fab-census.last.json')
io.open(rp, 'w', encoding='utf-8').write(
    json.dumps(base_report(names, 1, 2), ensure_ascii=False))
c, o = run(tmp)
ok2 = ('PASS' in o and '按设计取最新 1/3' in o and '阻断设计 2 个' in o)
results.append(('② 设计最新阻断 → 层②报出阻断 2 个', c, 0, ok2))
shutil.rmtree(tmp, ignore_errors=True)

# ③ 有产物但无 _run.json → 按设计口径缺失 → ⑥ 红
tmp = make_root()
d = os.path.join(tmp, 'out', 'X-20260101-000001')
os.makedirs(d)
io.open(os.path.join(d, '_log.json'), 'w', encoding='utf-8').write('{"entries":[]}')
rp = os.path.join(tmp, 'out', 'fab-census.last.json')
io.open(rp, 'w', encoding='utf-8').write(
    json.dumps(base_report(['X-20260101-000001'], 1, 0), ensure_ascii=False))
c, o = run(tmp)
ok3 = ('FAIL' in o and '按设计的口径缺失' in o)
results.append(('③ 无 _run.json → ⑥ 红（按设计口径缺失）', c, 1, ok3))
shutil.rmtree(tmp, ignore_errors=True)

# ④ 旧代码 vs 新代码：pipeline3.js 设晚，产物设早 ⇒ 归「旧代码·未测」
tmp = make_root(pipe_early=False)   # pipeline3.js mtime = 现在
_, nm = add_artifact(tmp, 'OLD', 'old-design', ok=False, gen_offset_h=-48)
rp = os.path.join(tmp, 'out', 'fab-census.last.json')
io.open(rp, 'w', encoding='utf-8').write(
    json.dumps(base_report([nm], 0, 1), ensure_ascii=False))
c, o = run(tmp)
ok4 = ('旧代码' in o and '1' in o and '用**当前代码**构建且仍阻断' in o)
# 该产物早于 pipeline3.js ⇒ blockedOld=1, blockedNew=0
ok4 = ok4 and '旧代码·未测' in o
results.append(('④ 早于 pipeline3.js 的阻断 → 归「旧代码·未测」', c, 0, ok4))
shutil.rmtree(tmp, ignore_errors=True)

print('')
print('反向证明：fab-ok-rate 三层口径')
print('=' * 92)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and bool(extra)
    if not ok:
        allok = False
    print('  %s  %-46s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('四处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
