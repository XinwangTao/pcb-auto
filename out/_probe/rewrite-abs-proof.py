"""重写 prove-abs-coord：之前的补丁把 make_tmp 弄坏了。

## 问题

我上一版把 make_tmp 改成「只复制基线里登记的设计」，但同时又保留了旧的
固定复制（esp32-usbc / esp32-usbc-esd）+ 注入③ 还要「删掉所有绝对坐标机制」。
三个逻辑互相冲突，导致 ①③④ 全部失效。

**打补丁打到第三次就说明该重写了。** 这次从零写一个自洽的版本：
make_tmp 总是复制一份**完整的**小仓库快照（designs + out 里所有相关产物），
每个注入只做一件局部改动。
"""
import io

P = 'out/_probe/prove-abs-coord.py'
NEW = '''"""反向证明 absolute-coord-board-size：四处注入必须按预期。

设计原则（重写原因见下）：
  · make_tmp 复制**完整**的小仓库快照，注入只做局部改动 —— 不做「按条件筛子集」
  · 基线里登记了哪个设计，就把它连产物带设计文件一起带上
  · 量具不写死设计名：名字会随问题修好而变（基线会缩小）

重写原因：上一版在 make_tmp 里加了「只复制基线里登记的设计」，
又与旧的固定复制、注入③（删所有绝对坐标）互相冲突，导致 3/4 注入失效。
打补丁打到第三次就该重写。
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/absolute-coord-board-size.mjs'
ANSI = re.compile(r'\\x1b\\[[0-9;]*m')
assert 'PCB_AUTO_ABS_ROOT' in io.open(GATE, encoding='utf-8').read()


def run(root=None):
    env = dict(os.environ)
    if root:
        env['PCB_AUTO_ABS_ROOT'] = root
    r = subprocess.run(['node', os.path.abspath(GATE)], capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def baseline_names():
    bl = json.loads(io.open('docs/ABS-COORD-BASELINE.json', encoding='utf-8').read())
    return set((bl.get('known') or {}).keys())


def make_tmp():
    """造完整小仓库快照：所有声明绝对坐标的设计 + 它们的产物 + 基线。"""
    tmp = tempfile.mkdtemp(prefix='absproof-')
    for d in ['designs', 'docs', 'out']:
        os.makedirs(os.path.join(tmp, d))

    # 所有声明了绝对坐标机制的设计，全部带上
    abs_names = set()
    for f in os.listdir('designs'):
        if not f.endswith('.json') or f.startswith('_'):
            continue
        try:
            j = json.loads(io.open(os.path.join('designs', f), encoding='utf-8').read())
        except Exception:
            continue
        if (j.get('_placement') or j.get('_antennaKeepout') or (j.get('_copperVoids') or [])):
            shutil.copyfile(os.path.join('designs', f), os.path.join(tmp, 'designs', f))
            if j.get('name'):
                abs_names.add(j['name'])

    shutil.copyfile('docs/ABS-COORD-BASELINE.json',
                    os.path.join(tmp, 'docs/ABS-COORD-BASELINE.json'))

    # 这些设计的产物（每个设计只取最新一份有 _run.json 的）
    latest = {}
    for d in os.listdir('out'):
        if d.startswith('_') or d == 'latest':
            continue
        src = os.path.join('out', d)
        sp = os.path.join(src, '_design.snapshot.json')
        rp = os.path.join(src, '_run.json')
        if not (os.path.exists(sp) and os.path.exists(rp)):
            continue
        try:
            name = json.loads(io.open(sp, encoding='utf-8').read()).get('name')
        except Exception:
            continue
        if name not in abs_names:
            continue
        if name not in latest or d > latest[name]:
            latest[name] = d
    for name, d in latest.items():
        dst = os.path.join(tmp, 'out', d)
        os.makedirs(dst)
        for f in ['_run.json', '_design.snapshot.json']:
            p = os.path.join('out', d, f)
            if os.path.exists(p):
                shutil.copyfile(p, os.path.join(dst, f))
    return tmp, abs_names


def each_design_file(tmp):
    for f in os.listdir(os.path.join(tmp, 'designs')):
        if f.endswith('.json'):
            yield os.path.join(tmp, 'designs', f)


def each_run_json(tmp):
    for d in os.listdir(os.path.join(tmp, 'out')):
        p = os.path.join(tmp, 'out', d, '_run.json')
        if os.path.exists(p):
            yield p


def inj_drop_baseline(tmp):
    p = os.path.join(tmp, 'docs/ABS-COORD-BASELINE.json')
    j = json.loads(io.open(p, encoding='utf-8').read())
    assert j['known'], '基线里一条登记都没有 —— 这条注入无从做起'
    j['known'].pop(next(iter(j['known'])))
    io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))


def inj_shrink_board(tmp):
    """把某个板尺寸一致的设计改成不一致。"""
    for p in each_design_file(tmp):
        j = json.loads(io.open(p, encoding='utf-8').read())
        if not (j.get('_placement') or j.get('_antennaKeepout') or (j.get('_copperVoids') or [])):
            continue
        j['boardWidthMil'] = 9999
        io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))
        return
    raise AssertionError('没有可改的设计')


def inj_no_abs(tmp):
    for p in each_design_file(tmp):
        j = json.loads(io.open(p, encoding='utf-8').read())
        j.pop('_placement', None)
        j.pop('_antennaKeepout', None)
        j.pop('_copperVoids', None)
        io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))


def inj_fix_baseline(tmp):
    """把基线里现有某个登记项的产物板尺寸改成与声明一致 → 应提示缩小基线。"""
    names = baseline_names()
    assert names, '基线空，注入④无从做起'
    for p in each_run_json(tmp):
        d = os.path.dirname(p)
        sp = os.path.join(d, '_design.snapshot.json')
        if not os.path.exists(sp):
            continue
        name = json.loads(io.open(sp, encoding='utf-8').read()).get('name')
        if name not in names:
            continue
        # 找该设计的声明板尺寸
        for dp in each_design_file(tmp):
            dj = json.loads(io.open(dp, encoding='utf-8').read())
            if dj.get('name') != name:
                continue
            rj = json.loads(io.open(p, encoding='utf-8').read())
            rj['boardWidthMil'] = dj['boardWidthMil']
            rj['boardHeightMil'] = dj['boardHeightMil']
            io.open(p, 'w', encoding='utf-8').write(json.dumps(rj, ensure_ascii=False, indent=2))
            return
    raise AssertionError('找不到基线登记项的产物')


results = []
for label, mut, want, needle in [
    ('① 删基线项 → 未登记不一致 → exit 1', inj_drop_baseline, 1, '未登记'),
    ('② 设计板尺寸改 9999 → exit 1', inj_shrink_board, 1, '未登记'),
    ('③ 无绝对坐标设计 → 分母 0 → exit 2', inj_no_abs, 2, '0 个设计'),
    ('④ 已登记项修好 → 提示缩小基线', inj_fix_baseline, 0, '缩小'),
]:
    tmp, _ = make_tmp()
    try:
        mut(tmp)
        code, out = run(tmp)
        results.append((label, code, want, needle in out))
    except AssertionError as e:
        results.append((label, 'ERR', want, False))
        print(f'  （注入失败: {e}）')
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

code, out = run()
results.append(('恢复后 → PASS', code, 0, 'ABS-COORD=PASS' in out))

print('')
print('反向证明：absolute-coord-board-size')
print('=' * 88)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and extra
    if not ok:
        allok = False
    print('  %s  %-38s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('四处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
'''
io.open(P, 'w', encoding='utf-8').write(NEW)
print('  已重写 prove-abs-coord.py')
