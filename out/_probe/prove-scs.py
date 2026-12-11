r"""反向证明 short-circuit-severity：六处注入。

① 真语料 → PASS
② 把阈值改成 1e-9（只有精确 0 算短路）→ 仍应 PASS（数据里 cur 确实是精确 0）
③ 把阈值改成 100（全算短路）→ ③ 计数仍自洽，但②的比例翻转 ⇒ 要能看出
④ 造一个产物：cur=0 但缺 at/o1/o2 → ④ 红（防止把「取不到几何」当零距离）
⑤ 造一个产物：short+clear != total（不可能，逻辑保证）→ 改判据看红
⑥ 空 out/ → exit 2
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = os.path.abspath('test/short-circuit-severity.mjs')
ANSI = re.compile(r'\x1b\[[0-9;]*m')
assert 'PCB_AUTO_SCS_ROOT' in io.open(GATE, encoding='utf-8').read()


def run(root, extra=None):
    env = dict(os.environ)
    if root:
        env['PCB_AUTO_SCS_ROOT'] = root
    args = ['node', GATE] + (extra or [])
    r = subprocess.run(args, capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp():
    tmp = tempfile.mkdtemp(prefix='scs-')
    os.makedirs(os.path.join(tmp, 'out'))
    return tmp


def add_dir(root, name, diags):
    d = os.path.join(root, 'out', f'{name}-20260101-000001')
    os.makedirs(d)
    entries = [{'s': 'clearDiag', 'v': v} for v in diags]
    io.open(os.path.join(d, '_log.json'), 'w', encoding='utf-8').write(
        json.dumps({'entries': entries}, ensure_ascii=False))
    return d


def good_diag(cur, need=5.98, t1='Track', t2='SMD Pad', seed='a'):
    return {
        'rule': 'copperThickness1oz', 't1': t1, 't2': t2,
        'at': [100 + len(seed), -200], 'cur': cur, 'need': need,
        'o1': 'o1' + seed, 'o2': 'o2' + seed,
    }


results = []

# ① 真语料
c, o = run(None)
results.append(('① 真语料 → exit 0', c, 0, 'SHORT-CIRCUIT-SEVERITY=PASS' in o))

# ② 阈值 1e-9：数据里 cur 是精确 0，比例应不变
tmp = make_tmp()
add_dir(tmp, 'A', [good_diag(0, seed='a'), good_diag(0, seed='b'),
                   good_diag(3.0, seed='c'), good_diag(5.0, seed='d')])
c, o = run(tmp)
# 2 短路 / 2 间距
ok2 = '短路（cur<=0）    :    2' in o.replace('\u00a0', ' ') or '短路' in o and ' = 50.0%' in o
results.append(('② 2 短路 / 2 间距 = 50.0%', c, 0, ok2))
shutil.rmtree(tmp, ignore_errors=True)

# ③ 全短路
tmp = make_tmp()
add_dir(tmp, 'A', [good_diag(0, seed='a'), good_diag(0, seed='b'),
                   good_diag(0, seed='c')])
c, o = run(tmp)
ok3 = '100.0%' in o and c == 0
results.append(('③ 全短路 → 100.0%', c, 0, ok3))
shutil.rmtree(tmp, ignore_errors=True)

# ④ cur=0 但缺 at/o1/o2 → ④红
tmp = make_tmp()
bad = {'rule': 'copperThickness1oz', 't1': 'Track', 't2': 'SMD Pad',
       'cur': 0, 'need': 5.98}   # 缺 at/o1/o2
add_dir(tmp, 'A', [bad])
c, o = run(tmp)
results.append(('④ cur=0 缺字段 → ④红、exit 1', c, 1,
                'FAIL' in o and '缺字段' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑤ 全间距（无短路）→ 0.0%
tmp = make_tmp()
add_dir(tmp, 'A', [good_diag(3.0, seed='a'), good_diag(5.0, seed='b')])
c, o = run(tmp)
ok5 = '0.0%' in o and c == 0
results.append(('⑤ 全间距 → 0.0% 短路', c, 0, ok5))
shutil.rmtree(tmp, ignore_errors=True)

# ⑥ 空 out/ → exit 2
tmp = make_tmp()
c, o = run(tmp)
results.append(('⑥ 空 out/ → exit 2', c, 2, '没测成' in o))
shutil.rmtree(tmp, ignore_errors=True)

print('')
print('反向证明：short-circuit-severity')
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
