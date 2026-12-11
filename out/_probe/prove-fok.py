r"""反向证明 fab-ok-rate：六处注入。

① 真报告 → PASS
② fab_ok + blocked + error != n → ② 红
③ blocked_but_self_ok 非空 → ③ 红（危险方向）
④ 缺 out/fab-census.last.json → exit 2
⑤ 报告 JSON 损坏 → exit 2
⑥ all.n = 0 → exit 2（无样本不是 100%）
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = os.path.abspath('test/fab-ok-rate.mjs')
ANSI = re.compile(r'\x1b\[[0-9;]*m')
assert 'PCB_AUTO_FOK_ROOT' in io.open(GATE, encoding='utf-8').read()
REPORT = 'out/fab-census.last.json'


def run(root):
    env = dict(os.environ)
    if root:
        env['PCB_AUTO_FOK_ROOT'] = root
    r = subprocess.run(['node', GATE], capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp(report_obj=None, raw=None):
    tmp = tempfile.mkdtemp(prefix='fok-')
    os.makedirs(os.path.join(tmp, 'out'))
    p = os.path.join(tmp, REPORT)
    if raw is not None:
        io.open(p, 'w', encoding='utf-8').write(raw)
    elif report_obj is not None:
        io.open(p, 'w', encoding='utf-8').write(json.dumps(report_obj, ensure_ascii=False))
    return tmp, p


def base_report(**over):
    r = {
        'measured_at': '2026-12-08T08:02:18+08:00',
        'settle_s': 180,
        'fabcheck_sha256_12': 'deadbeef1234',
        'all': {'n': 100, 'fab_ok': 70, 'fab_blocked': 30, 'fab_error': 0},
        'self_ok_true': {'n': 60, 'fab_ok': 60, 'fab_blocked': 0, 'fab_error': 0},
        'self_ok_false': {'n': 40, 'fab_ok': 10, 'fab_blocked': 30, 'fab_error': 0},
        'blocked_but_self_ok': [],
        'blocker_ids': {'drc.leaves.open': 25, 'gerber.coord.outside': 8},
    }
    r.update(over)
    return r


results = []

# ① 真报告
c, o = run(None)
results.append(('① 真报告 → exit 0', c, 0, 'FAB-OK-RATE=PASS' in o))

# ② 三类不穷尽
tmp, _ = make_tmp(base_report(all={'n': 100, 'fab_ok': 70, 'fab_blocked': 20, 'fab_error': 0}))
c, o = run(tmp)
results.append(('② 三类之和 != n → ② 红', c, 1, 'FAIL' in o and '三类穷尽' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ③ 危险方向分歧
tmp, _ = make_tmp(base_report(blocked_but_self_ok=['BAD-20260101-000001']))
c, o = run(tmp)
# 锚实际输出：「— 1 例：BAD-...」
results.append(('③ 危险方向分歧非空 → ③ 红', c, 1,
                'FAIL' in o and '1 例' in o and 'BAD-20260101-000001' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ④ 缺报告
tmp = tempfile.mkdtemp(prefix='fok4-')
os.makedirs(os.path.join(tmp, 'out'))
c, o = run(tmp)
results.append(('④ 缺报告 → exit 2', c, 2, '环境问题' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑤ 报告损坏
tmp, _ = make_tmp(raw='{not valid json')
c, o = run(tmp)
results.append(('⑤ 报告 JSON 损坏 → exit 2', c, 2, '解析失败' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑥ n = 0
tmp, _ = make_tmp(base_report(all={'n': 0, 'fab_ok': 0, 'fab_blocked': 0, 'fab_error': 0}))
c, o = run(tmp)
results.append(('⑥ n=0 → exit 2（无样本不是 100%）', c, 2, '没测成' in o))
shutil.rmtree(tmp, ignore_errors=True)

print('')
print('反向证明：fab-ok-rate')
print('=' * 92)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and extra
    if not ok:
        allok = False
    print('  %s  %-42s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('六处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
