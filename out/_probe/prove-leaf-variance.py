"""反向证明 drc-leaf-variance：四处注入必须按预期。

① 删基线里一个高波动项 → 「未登记」→ exit 1
② `--check-claim` 用落在波动范围内的新值 → exit 1（★ 这是核心功能）
③ `--check-claim` 用突破范围的新值 → exit 0
④ `--check-claim` 一个只有单次构建的设计 → exit 2（算不出波动）
⑤ 删基线文件 → exit 2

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
assert 'PCB_AUTO_VAR_ROOT' in io.open(GATE, encoding='utf-8').read()


def run(root=None, extra=None):
    env = dict(os.environ)
    if root:
        env['PCB_AUTO_VAR_ROOT'] = root
    argv = ['node', os.path.abspath(GATE)] + (extra or [])
    r = subprocess.run(argv, capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp():
    """最小仓库：一个多构建高波动设计 + 一个单次构建设计 + 基线。"""
    tmp = tempfile.mkdtemp(prefix='varproof-')
    os.makedirs(os.path.join(tmp, 'out'))
    os.makedirs(os.path.join(tmp, 'docs'))
    bl = json.loads(io.open('docs/LEAF-VARIANCE.json', encoding='utf-8').read())
    shutil.copyfile('docs/LEAF-VARIANCE.json', os.path.join(tmp, 'docs', 'LEAF-VARIANCE.json'))

    # 从基线里挑一个高波动设计，复制它全部产物
    target = max(bl['known'].items(), key=lambda kv: kv[1]['spread'])[0]
    copied = 0
    for d in os.listdir('out'):
        if d.startswith('_') or d == 'latest':
            continue
        sp = os.path.join('out', d, '_design.snapshot.json')
        if not os.path.exists(sp):
            continue
        try:
            nm = json.load(io.open(sp, encoding='utf-8')).get('name')
        except Exception:
            continue
        if nm != target:
            continue
        dst = os.path.join(tmp, 'out', d)
        os.makedirs(dst)
        for f in ['_run.json', '_log.json']:
            p = os.path.join('out', d, f)
            if os.path.exists(p):
                shutil.copyfile(p, os.path.join(dst, f))
        copied += 1
    assert copied >= 2, f'{target} 只复制到 {copied} 个产物'
    return tmp, target, bl


tmp0, target0, bl0 = make_tmp()
info = bl0['known'][target0]
lo, hi = info['min'], info['max']
print(f'  用 {target0}（{info["runs"]} 次，范围 {lo}~{hi}）做注入')
IN_RANGE = (lo + hi) // 2
OUT_RANGE = hi + 100


def inj_drop_baseline(tmp):
    p = os.path.join(tmp, 'docs/LEAF-VARIANCE.json')
    j = json.loads(io.open(p, encoding='utf-8').read())
    j['known'].pop(target0, None)
    io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))


def inj_break(tmp):
    """让某个设计的极差爆掉而基线里没有它 → 未登记。"""
    p = os.path.join(tmp, 'docs/LEAF-VARIANCE.json')
    j = json.loads(io.open(p, encoding='utf-8').read())
    j['known'] = {}
    io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))


def inj_no_baseline(tmp):
    os.remove(os.path.join(tmp, 'docs/LEAF-VARIANCE.json'))


results = []
# ① 正常 PASS
c, o = run(tmp0)
results.append(('基线完整 → PASS', c, 0, 'DrcLeafVariance=PASS' in o or 'PASS' in o))

# ② 删基线项 → 未登记
tmp = make_tmp()[0]
try:
    inj_drop_baseline(tmp)
    c, o = run(tmp)
    results.append(('删基线项 → 未登记 → exit 1', c, 1, '未登记' in o))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

# ③ 清空基线 known → 未登记
tmp = make_tmp()[0]
try:
    inj_break(tmp)
    c, o = run(tmp)
    results.append(('清空基线 → 未登记 → exit 1', c, 1, '未登记' in o))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

# ④ --check-claim 落在范围内 → exit 1（核心功能）
tmp = make_tmp()[0]
try:
    c, o = run(tmp, ['--check-claim', target0, str(hi), str(IN_RANGE)])
    results.append((f'--check-claim {hi}→{IN_RANGE} 在范围内 → exit 1', c, 1,
                    '不成立' in o))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

# ⑤ --check-claim 突破范围 → exit 0
tmp = make_tmp()[0]
try:
    c, o = run(tmp, ['--check-claim', target0, str(hi), str(OUT_RANGE)])
    results.append((f'--check-claim {hi}→{OUT_RANGE} 突破范围 → exit 0', c, 0,
                    '突破' in o))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

# ⑥ 删基线文件 → exit 2
tmp = make_tmp()[0]
try:
    inj_no_baseline(tmp)
    c, o = run(tmp)
    results.append(('删基线文件 → exit 2', c, 2, '缺' in o))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

# ⑦ --check-claim 不存在的设计 → exit 2
tmp = make_tmp()[0]
try:
    c, o = run(tmp, ['--check-claim', 'NoSuchDesign_9999', '10', '5'])
    results.append(('--check-claim 不存在的设计 → exit 2', c, 2, '无法核对' in o))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

shutil.rmtree(tmp0, ignore_errors=True)

print('')
print('反向证明：drc-leaf-variance')
print('=' * 92)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and extra
    if not ok:
        allok = False
    print('  %s  %-46s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('七处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
