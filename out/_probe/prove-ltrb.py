r"""反向证明 leaf-type-regression 的声明式基线：六处注入。

① 真基线 → PASS，且报出 4 个已知未修
② mustBeZero 为空数组 → ⑤a 红（空集 + 通过 = 判据失效）
③ knownOpen 某项缺 why → ⑤b 红（不许当万能挡箭牌）
④ mustBeZero 里的类型在新语料出现 → ⑤c 红（真回归）
⑤ 新语料出现未分类类型 → ⑤d 红（不许「没列进去就当没看见」）
⑥ 缺基线文件 → exit 2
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


def run(root):
    env = dict(os.environ)
    env['PCB_AUTO_LTR_ROOT'] = root
    r = subprocess.run(['node', GATE], capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_root(baseline):
    tmp = tempfile.mkdtemp(prefix='ltrb-')
    os.makedirs(os.path.join(tmp, 'scripts'))
    os.makedirs(os.path.join(tmp, 'out'))
    os.makedirs(os.path.join(tmp, 'docs'))
    p = os.path.join(tmp, 'scripts', 'pipeline3.js')
    io.open(p, 'w', encoding='utf-8').write('// stub\n')
    old = time.time() - 86400 * 30
    os.utime(p, (old, old))
    if baseline is not None:
        io.open(os.path.join(tmp, 'docs', 'LEAF-TYPES-BASELINE.json'), 'w', encoding='utf-8').write(
            json.dumps(baseline, ensure_ascii=False))
    return tmp


def add_leaf(root, name, by_type):
    d = os.path.join(root, 'out', f'{name}-20260101-000001')
    os.makedirs(d)
    io.open(os.path.join(d, '_log.json'), 'w', encoding='utf-8').write(
        json.dumps({'entries': [{'s': 'drcLeaves', 'v': {'byType': by_type}}]}, ensure_ascii=False))
    t = time.time() + 60
    os.utime(d, (t, t))


def bl(must, known):
    return {'_asOf': '2026-12-08T10:00+08:00', 'mustBeZero': must, 'knownOpen': known}


results = []

# ① 真基线
c, o = run(os.path.abspath('.'))
results.append(('① 真基线 → PASS 且报 4 个已知未修', c, 0,
                'PASS' in o and '已知未修 4 个' in o and 'Slot Region' in o))

# ② mustBeZero 为空
tmp = make_root(bl([], []))
add_leaf(tmp, 'A', {'X | Y': 1})
c, o = run(tmp)
results.append(('② mustBeZero 为空 → ⑤a 红', c, 1,
                'FAIL' in o and 'mustBeZero 不许为空' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ③ knownOpen 缺 why
tmp = make_root(bl([{'type': 'A | B', 'why': 'w', 'trackedIn': 't'}],
                   [{'type': 'X | Y'}]))
add_leaf(tmp, 'A', {'X | Y': 1})
c, o = run(tmp)
results.append(('③ knownOpen 缺 why → ⑤b 红', c, 1,
                'FAIL' in o and 'why' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ④ mustBeZero 类型在新语料出现 → ⑤c 红
tmp = make_root(bl([{'type': 'X | Y', 'why': 'w', 'trackedIn': 't'}], []))
add_leaf(tmp, 'A', {'X | Y': 3})
c, o = run(tmp)
results.append(('④ mustBeZero 类型出现 → ⑤c 红', c, 1,
                'FAIL' in o and '仍有叶子' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑤ 未分类类型 → ⑤d 红
tmp = make_root(bl([{'type': 'A | B', 'why': 'w', 'trackedIn': 't'}], []))
add_leaf(tmp, 'A', {'NEW | UNCATEGORIZED': 2})
c, o = run(tmp)
results.append(('⑤ 未分类类型 → ⑤d 红', c, 1,
                'FAIL' in o and '未分类' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑥ 缺基线 → exit 2
tmp = make_root(None)
add_leaf(tmp, 'A', {'X | Y': 1})
c, o = run(tmp)
results.append(('⑥ 缺基线 → exit 2', c, 2,
                '环境问题' in o and '没有基线' in o))
shutil.rmtree(tmp, ignore_errors=True)

print('')
print('反向证明：leaf-type-regression 声明式基线')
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
