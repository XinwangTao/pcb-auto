"""反向证明 coppervoids-built：四处注入必须按预期。

① 把某条声明盒子的 x0 改偏 → 「逐字段相符」红 → exit 1
② 把某条声明的 owner 改成板外位号 → 「owner 不在占位内」红 → exit 1
③ 把 kind=npth-post 的盒子挪到空洞处 → 「必须罩住钻孔」红 → exit 1
④ 删掉所有 _copperVoids 声明 → 分母 0 → exit 2

只碰临时副本（PCB_AUTO_CV_ROOT）。
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/coppervoids-built.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
assert 'PCB_AUTO_CV_ROOT' in io.open(GATE, encoding='utf-8').read()


def run(root=None):
    env = dict(os.environ)
    if root:
        env['PCB_AUTO_CV_ROOT'] = root
    r = subprocess.run(['node', os.path.abspath(GATE)], capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp():
    """最小仓库：一个声明了 _copperVoids（含 npth-post + owner）的设计 + 它的产物。"""
    tmp = tempfile.mkdtemp(prefix='cvproof-')
    for d in ['designs', 'docs', 'out']:
        os.makedirs(os.path.join(tmp, d))

    # 找同时含 npth-post 与 owner 的设计
    target = None
    for f in os.listdir('designs'):
        if not f.endswith('.json') or f.startswith('_'):
            continue
        try:
            j = json.loads(io.open(os.path.join('designs', f), encoding='utf-8').read())
        except Exception:
            continue
        vs = j.get('_copperVoids') or []
        kinds = {v.get('kind') for v in vs}
        if 'npth-post' in kinds and any(v.get('owner') for v in vs):
            target = (f, j.get('name'))
            break
    assert target, '找不到同时含 npth-post 与 owner 的设计'
    f, name = target
    shutil.copyfile(os.path.join('designs', f), os.path.join(tmp, 'designs', f))

    # 该设计最新的带 copperVoids 遥测的产物
    best = None
    for d in os.listdir('out'):
        if d.startswith('_') or d == 'latest':
            continue
        sp = os.path.join('out', d, '_design.snapshot.json')
        lp = os.path.join('out', d, '_log.json')
        if not (os.path.exists(sp) and os.path.exists(lp)):
            continue
        try:
            if json.loads(io.open(sp, encoding='utf-8').read()).get('name') != name:
                continue
            lg = json.loads(io.open(lp, encoding='utf-8').read())
            # Python 字典必须用 .get('s')，不能用 .s（那是属性访问，会抛 AttributeError
            # 而被 any() 吞掉）。并且 v 里必须真有 declared —— 有的产物只有
            # {"skipped": "设计文件没有 _copperVoids"}，那不是候选。
            ok = any(
                isinstance(e, dict) and e.get('s') == 'copperVoids'
                and isinstance(e.get('v'), dict) and 'declared' in e['v']
                for e in (lg.get('entries') or [])
            )
            if not ok:
                continue
        except Exception:
            continue
        if not best or d > best:
            best = d
    assert best, f'找不到 {name} 带 copperVoids 遥测的产物'

    dst = os.path.join(tmp, 'out', best)
    os.makedirs(dst)
    for fn in ['_run.json', '_log.json', '_design.snapshot.json']:
        p = os.path.join('out', best, fn)
        if os.path.exists(p):
            shutil.copyfile(p, os.path.join(dst, fn))
    gp = os.path.join('out', best, 'Gerber.zip')
    if os.path.exists(gp):
        shutil.copyfile(gp, os.path.join(dst, 'Gerber.zip'))
    return tmp, f


def load_design(tmp, f):
    p = os.path.join(tmp, 'designs', f)
    return p, json.loads(io.open(p, encoding='utf-8').read())


def save_design(p, j):
    io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))


def inj_shift_box(tmp, f):
    p, j = load_design(tmp, f)
    # 把第一条盒子的 x0/x1 各挪 +30 → built box 不再逐字段相符
    j['_copperVoids'][0]['x0'] += 30
    j['_copperVoids'][0]['x1'] += 30
    save_design(p, j)


def inj_bad_owner(tmp, f):
    p, j = load_design(tmp, f)
    for v in j['_copperVoids']:
        if v.get('owner'):
            v['owner'] = 'U99'          # 板上不存在的位号 → ownerNotFound
            break
    save_design(p, j)


def inj_post_shift(tmp, f):
    p, j = load_design(tmp, f)
    for v in j['_copperVoids']:
        if v.get('kind') == 'npth-post':
            v['x0'] += 500
            v['x1'] += 500
            break
    save_design(p, j)


def inj_no_voids(tmp, f):
    p, j = load_design(tmp, f)
    j.pop('_copperVoids', None)
    save_design(p, j)


results = []
for label, mut, want, needle in [
    ('① 声明盒子挪 +30 → 逐字段不符 → exit 1', inj_shift_box, 1, '相符'),
    ('② owner 改成 U99 → exit 1', inj_bad_owner, 1, 'owner'),
    ('③ npth-post 挪 +500 → 没罩住钻孔 → exit 1', inj_post_shift, 1, '钻孔'),
    ('④ 删所有 _copperVoids → 分母 0 → exit 2', inj_no_voids, 2, '0 个设计'),
]:
    tmp, f = make_tmp()
    try:
        mut(tmp, f)
        code, out = run(tmp)
        results.append((label, code, want, needle in out))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

code, out = run()
results.append(('恢复后 → PASS', code, 0, 'COPPERVOIDS-BUILT=PASS' in out))

print('')
print('反向证明：coppervoids-built')
print('=' * 88)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and extra
    if not ok:
        allok = False
    print('  %s  %-40s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('四处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
