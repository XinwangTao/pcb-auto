r"""反向证明 leaf-type-regression：六处注入。

① 真语料 → PASS，且报出「证据弱」（新语料只有 1 个产物）
② 造 4 个新语料产物（>= MIN_NEW_DIRS），含 Slot Region → ④ 红
③ 造 4 个新语料产物，不含 Slot Region → ④ 绿 + 证据够强
④ 造 2 个新语料产物（< MIN_NEW_DIRS）→ 报「证据弱」但 ④ 绿（分母小不是失败）
⑤ 空 out/ → exit 2
⑥ 有产物但无 drcLeaves → exit 2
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

GATE = os.path.abspath('test/leaf-type-regression.mjs')
ANSI = re.compile(r'\x1b\[[0-9;]*m')
assert 'PCB_AUTO_LTR_ROOT' in io.open(GATE, encoding='utf-8').read()


def run(root, extra=None):
    env = dict(os.environ)
    env['PCB_AUTO_LTR_ROOT'] = root
    r = subprocess.run(['node', GATE] + (extra or []), capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_root():
    tmp = tempfile.mkdtemp(prefix='ltr-')
    os.makedirs(os.path.join(tmp, 'scripts'))
    os.makedirs(os.path.join(tmp, 'out'))
    p = os.path.join(tmp, 'scripts', 'pipeline3.js')
    io.open(p, 'w', encoding='utf-8').write('// stub\n')
    # pipeline3.js 设为很早，产物设晚 ⇒ 全部算「新语料」
    old = time.time() - 86400 * 30
    os.utime(p, (old, old))
    return tmp


def add_leaf(root, name, by_type, is_new=True):
    d = os.path.join(root, 'out', f'{name}-20260101-000001')
    os.makedirs(d)
    io.open(os.path.join(d, '_log.json'), 'w', encoding='utf-8').write(
        json.dumps({'entries': [{'s': 'drcLeaves', 'v': {'byType': by_type}}]}, ensure_ascii=False))
    t = time.time() + (60 if is_new else -60 * 60 * 24)
    os.utime(d, (t, t))
    return d


results = []

# ① 真语料
c, o = run(os.path.abspath('.'), ['--type', 'Slot Region'])
results.append(('① 真语料 → exit 0 且报「证据弱」', c, 0,
                'LEAF-TYPE-REGRESSION=PASS' in o and '证据弱' in o))

# ② 4 个新语料，含 Slot Region → ④ 红
tmp = make_root()
for i in range(4):
    add_leaf(tmp, f'N{i}', {'Clearance Error | Slot Region to Track': 2})
c, o = run(tmp, ['--type', 'Slot Region'])
results.append(('② 4 新语料含 Slot Region → ④ 红', c, 1,
                'FAIL' in o and '未修' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ③ 4 个新语料，不含 Slot Region → 绿 + 证据够强
tmp = make_root()
for i in range(4):
    add_leaf(tmp, f'N{i}', {'Clearance Error | SMD Pad to Track': 3})
c, o = run(tmp, ['--type', 'Slot Region'])
results.append(('③ 4 新语料无 Slot Region → 绿 + 证据够强', c, 0,
                'PASS' in o and '新语料分母 4 >= 3' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ④ 2 个新语料（< MIN_NEW_DIRS）→ 报证据弱，但 exit 0
tmp = make_root()
for i in range(2):
    add_leaf(tmp, f'N{i}', {'Clearance Error | SMD Pad to Track': 1})
c, o = run(tmp, ['--type', 'Slot Region'])
results.append(('④ 2 新语料 → 报证据弱但 exit 0', c, 0,
                'PASS' in o and '证据弱' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑤ 空 out/
tmp = tempfile.mkdtemp(prefix='ltr5-')
os.makedirs(os.path.join(tmp, 'scripts'))
os.makedirs(os.path.join(tmp, 'out'))
c, o = run(tmp)
results.append(('⑤ 空 out/ → exit 2', c, 2, '没测成' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑥ 有产物但无 drcLeaves → exit 2
tmp = make_root()
d = os.path.join(tmp, 'out', 'X-20260101-000001')
os.makedirs(d)
io.open(os.path.join(d, '_log.json'), 'w', encoding='utf-8').write(
    json.dumps({'entries': [{'s': 'otherThing', 'v': {}}]}, ensure_ascii=False))
t = time.time() + 60
os.utime(d, (t, t))
c, o = run(tmp)
results.append(('⑥ 无 drcLeaves → exit 2', c, 2, '没测成' in o))
shutil.rmtree(tmp, ignore_errors=True)

print('')
print('反向证明：leaf-type-regression')
print('=' * 92)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and bool(extra)
    if not ok:
        allok = False
    print('  %s  %-44s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('六处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
