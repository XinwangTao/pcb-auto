r"""反向证明 need-halfwidth：六处注入。

① 真语料 → PASS（判据③b 因无修复后样本而不构成证据，但① ② 绿）
② 把 HALF 改回字面量 3.25 → ① 红
③ 删掉 clearanceHalfUnknown → ② 红
④ 造「修复后」产物且按旧 HALF 算 → ③b 红
⑤ 造「修复后」产物且按新 HALF 算 → ③b 绿
⑥ 缺 pipeline3.js → exit 2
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

GATE = os.path.abspath('test/need-halfwidth.mjs')
ANSI = re.compile(r'\x1b\[[0-9;]*m')
assert 'PCB_AUTO_NHW_ROOT' in io.open(GATE, encoding='utf-8').read()
PIPE = 'scripts/pipeline3.js'


def run(root):
    env = dict(os.environ)
    if root:
        env['PCB_AUTO_NHW_ROOT'] = root
    r = subprocess.run(['node', GATE], capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp(pipe_src=None):
    tmp = tempfile.mkdtemp(prefix='nhw-')
    os.makedirs(os.path.join(tmp, 'scripts'))
    os.makedirs(os.path.join(tmp, 'out'))
    if pipe_src is None:
        shutil.copyfile(PIPE, os.path.join(tmp, PIPE))
    else:
        io.open(os.path.join(tmp, PIPE), 'w', encoding='utf-8').write(pipe_src)
    return tmp


def add_run(root, name, curW, needDist, usedHalf, mtime_offset=60):
    """造一个产物目录：有 thinHopeless + corridorNone，NEED 由 usedHalf 决定。"""
    d = os.path.join(root, 'out', f'{name}-20260101-000001')
    os.makedirs(d)
    NEED = needDist + usedHalf + 1.0
    entries = [
        {'s': 'clearanceThinHopeless',
         'v': {'line': 'aaaa1111', 'net': '5V', 'curW': curW, 'minW': 6.5,
               'cur': 0, 'need': needDist,
               'gain': (curW - 6.5) / 2,
               'why': 'test'}},
        {'s': 'clearanceCorridorNone',
         'v': {'line': 'aaaa1111', 'net': '5V', 'need': NEED,
               'segLen': 50, 'box': [0, 0, 100, 100], 'reject': ['x:mid']}},
    ]
    io.open(os.path.join(d, '_log.json'), 'w', encoding='utf-8').write(
        json.dumps({'entries': entries}, ensure_ascii=False))
    # mtime 必须晚于 pipeline3.js 才算「修复后」
    t = time.time() + mtime_offset
    os.utime(d, (t, t))
    return d


results = []

# ① 真语料
c, o = run(None)
results.append(('① 真语料 → exit 0', c, 0, 'NEED-HALFWIDTH=PASS' in o))

# ② HALF 改回字面量
src = io.open(PIPE, encoding='utf-8').read()
bad = src.replace('const HALF = halfKnowable ? curW / 2 : 3.25;', 'const HALF = 3.25;')
assert bad != src, '替换未生effective'
tmp = make_tmp(bad)
c, o = run(tmp)
results.append(('② HALF 改回字面量 → ① 红', c, 1,
                'FAIL' in o and '字面量 3.25' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ③ 删掉 clearanceHalfUnknown
src2 = src.replace("log('clearanceHalfUnknown', {", "void ({")
tmp = make_tmp(src2)
c, o = run(tmp)
results.append(('③ 删掉 clearanceHalfUnknown → ② 红', c, 1,
                'FAIL' in o and '缺少 clearanceHalfUnknown' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ④ 修复后产物按旧 HALF 算 → ③b 红
tmp = make_tmp()
# pipeline3.js 的 mtime 设为很早，产物设成现在 ⇒ 判为「修复后」
old_t = time.time() - 86400
os.utime(os.path.join(tmp, PIPE), (old_t, old_t))
add_run(tmp, 'POST', curW=10, needDist=5.98, usedHalf=3.25)
c, o = run(tmp)
results.append(('④ 修复后产物按旧 HALF → ③b 红', c, 1,
                'FAIL' in o and '仍按旧值' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑤ 修复后产物按新 HALF 算 → 绿
tmp = make_tmp()
os.utime(os.path.join(tmp, PIPE), (old_t, old_t))
add_run(tmp, 'POST', curW=10, needDist=5.98, usedHalf=5.0)
c, o = run(tmp)
results.append(('⑤ 修复后产物按新 HALF → 绿', c, 0,
                '0 条按旧值' in o and 'PASS' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑥ 缺 pipeline3.js → exit 2
tmp = make_tmp()
os.remove(os.path.join(tmp, PIPE))
c, o = run(tmp)
results.append(('⑥ 缺 pipeline3.js → exit 2', c, 2, '没测成' in o))
shutil.rmtree(tmp, ignore_errors=True)

print('')
print('反向证明：need-halfwidth')
print('=' * 92)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and extra
    if not ok:
        allok = False
    print('  %s  %-40s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('六处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
