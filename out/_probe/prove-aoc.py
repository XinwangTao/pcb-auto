r"""反向证明 antenna-overhang-consistency 的新判据：五处注入。

① 真语料 → PASS（覆盖率 175/176，历史旧账 1 条已报告）
② 造一个「新语料」深埋且 errorList 空 → ④ 红
③ 造一个「新语料」深埋且 errorList 有天线错误 → ④ 绿
④ 造一个「历史」深埋且 errorList 空 → ④ 绿（历史旧账不判红）+ 输出含「历史旧账」
⑤ 造入埋但 errorList 空（非深埋）→ ③ 红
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

GATE = os.path.abspath('test/antenna-overhang-consistency.mjs')
ANSI = re.compile(r'\x1b\[[0-9;]*m')
assert 'PCB_AUTO_OVH_ROOT' in io.open(GATE, encoding='utf-8').read()

TMPL_PIPE = io.open('scripts/pipeline3.js', encoding='utf-8').read()


def run(root):
    env = dict(os.environ)
    env['PCB_AUTO_OVH_ROOT'] = root
    r = subprocess.run(['node', GATE], capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_root(pipe_mtime_offset=-86400):
    """建一个最小仓库：scripts/pipeline3.js + out/。"""
    tmp = tempfile.mkdtemp(prefix='ovh-')
    os.makedirs(os.path.join(tmp, 'scripts'))
    os.makedirs(os.path.join(tmp, 'out'))
    # pipeline3.js 只要存在即可（闸门只用它的 mtime）
    p = os.path.join(tmp, 'scripts', 'pipeline3.js')
    io.open(p, 'w', encoding='utf-8').write('// stub\n')
    t = time.time() + pipe_mtime_offset
    os.utime(p, (t, t))
    return tmp


def add_artifact(root, name, overhang, error_list, has_detail, dir_mtime_offset=60):
    d = os.path.join(root, 'out', f'{name}-20260101-000001')
    os.makedirs(d)
    v = {'overhangMil': overhang}
    if has_detail:
        # 判据公式（-Y 边）：recompute = boardMinY - partMinY
        # 要得到 overhang（负=埋入），必须 partMinY = boardMinY - overhang
        #   overhang=-1000 ⇒ partMinY = -1000 + 1000 = 0（器件在板内，最低点 0 > 板边 -1000）
        #   ⇒ boardMinY - partMinY = -1000 - 0 = -1000 ✓
        v['overhangDetail'] = {
            'des': 'U1', 'antennaEdge': '-Y',
            'boardMinY': -1000, 'partMinY': -1000 - overhang,
        }
    io.open(os.path.join(d, '_log.json'), 'w', encoding='utf-8').write(
        json.dumps({'entries': [{'s': 'antennaKeepout', 'v': v}]}, ensure_ascii=False))
    io.open(os.path.join(d, '_run.json'), 'w', encoding='utf-8').write(
        json.dumps({'ok': True, 'gates': {'errorList': error_list}}, ensure_ascii=False))
    t = time.time() + dir_mtime_offset
    os.utime(d, (t, t))
    return d


DEEP = -1000      # 深埋（< -315）
SHALLOW_EMBED = -200   # 埋入但不深（-315 < x <= 0）


results = []

# ① 真语料
env = dict(os.environ)
r = subprocess.run(['node', GATE], capture_output=True, text=True, env=env)
o = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
results.append(('① 真语料 → exit 0 且覆盖率可见', r.returncode, 0,
                'ANTENNA-OVERHANG=PASS' in o and '判定 175 条' in o and '历史旧账' in o))

# ② 新语料 + 深埋 + errorList 空 → ④ 红
tmp = make_root()
add_artifact(tmp, 'NEWDEEP', DEEP, [], has_detail=True)
c, o = run(tmp)
results.append(('② 新语料深埋且未报错 → ④ 红', c, 1,
                'FAIL' in o and '新语料' in o and '深埋' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ③ 新语料 + 深埋 + errorList 有天线错误 → 绿
tmp = make_root()
add_artifact(tmp, 'NEWDEEPOK', DEEP, ['antennaKeepout: 天线未悬出板边 overhang=-1000mil'], has_detail=True)
c, o = run(tmp)
results.append(('③ 新语料深埋但已报错 → 绿', c, 0,
                'PASS' in o and '全部被报出' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ④ 历史 + 深埋 + errorList 空 → 绿（报告不判红）
tmp = make_root(pipe_mtime_offset=0)   # pipeline3.js = 现在
add_artifact(tmp, 'OLDDEEP', DEEP, [], has_detail=True, dir_mtime_offset=-86400)  # 产物更早
c, o = run(tmp)
results.append(('④ 历史深埋且未报错 → 绿 + 报出历史旧账', c, 0,
                'PASS' in o and '历史旧账' in o and '不判红' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑤ 埋入（不深）+ errorList 空 → ③ 红
tmp = make_root()
add_artifact(tmp, 'SHALLOW', SHALLOW_EMBED, [], has_detail=True)
c, o = run(tmp)
results.append(('⑤ 埋入但未报错 → ③ 红', c, 1,
                'FAIL' in o and '埋入却放行' in o))
shutil.rmtree(tmp, ignore_errors=True)

print('')
print('反向证明：antenna-overhang-consistency（本轮新增判据）')
print('=' * 92)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and bool(extra)
    if not ok:
        allok = False
    print('  %s  %-44s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('五处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
