"""反向证明 orphan-artifacts：三处注入必须按预期。

① 删基线里的一整项 → 那个孤儿变「未登记」→ exit 1
② 把一个真实设计名改成孤儿（改设计名）→ 新孤儿未登记 → exit 1
③ 基线里留一个已不是孤儿的项 → 提示「请缩小基线」
④ 删掉基线文件 → exit 2（读不到基线 ≠ 通过）

只碰临时副本（PCB_AUTO_ORPHAN_ROOT）。
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/orphan-artifacts.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
assert 'PCB_AUTO_ORPHAN_ROOT' in io.open(GATE, encoding='utf-8').read()


def run(root=None):
    env = dict(os.environ)
    if root:
        env['PCB_AUTO_ORPHAN_ROOT'] = root
    r = subprocess.run(['node', os.path.abspath(GATE)], capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp():
    """造小仓库：真实设计 2 个 + 它们的产物 + 1 个孤儿产物 + 基线。"""
    tmp = tempfile.mkdtemp(prefix='orphanproof-')
    for d in ['designs', 'docs', 'out']:
        os.makedirs(os.path.join(tmp, d))

    # 两个有设计文件的设计
    for f in ['esp32-usbc.json', 'esp32-usbc-esd.json']:
        shutil.copyfile(os.path.join('designs', f), os.path.join(tmp, 'designs', f))

    # 它们的产物 + 一个孤儿产物
    bl = json.loads(io.open('docs/ORPHAN-ARTIFACTS.json', encoding='utf-8').read())
    orphan_name = next(iter(bl['orphans']))

    # 两段独立逻辑，不要在一个条件里混两个意图。
    #
    # 上一版写的是：
    #   if name == orphan_name and not any(x == orphan_name for x in [name]):
    # `[name]` 只有一个元素 ⇒ name == orphan_name 时后半段恒为 False
    # ⇒ 孤儿产物永远不被复制 ⇒ 注入①② 造不出「未登记孤儿」。
    # **一个恒假的条件，和一个恒真的条件一样，都是幻觉。**
    def snap_names():
        for d in sorted(os.listdir('out'), reverse=True):
            if d.startswith('_') or d == 'latest':
                continue
            sp = os.path.join('out', d, '_design.snapshot.json')
            if not os.path.exists(sp):
                continue
            try:
                nm = json.loads(io.open(sp, encoding='utf-8').read()).get('name')
            except Exception:
                continue
            yield d, nm

    picked = []
    # 第一段：2 个有设计文件的产物（作对照）
    for d, nm in snap_names():
        if nm in ('AI_ESP32_C3_最小系统_13pc12u', 'AI_ESP32_C3_最小系统_15pl29e'):
            picked.append(d)
            if len(picked) >= 2:
                break
    # 第二段：1 个孤儿的产物
    for d, nm in snap_names():
        if nm == orphan_name:
            picked.append(d)
            break

    assert len(picked) >= 3, f'只挑到 {len(picked)} 个产物，需要至少 3 个（2 对照 + 1 孤儿）'

    for d in picked:
        dst = os.path.join(tmp, 'out', d)
        os.makedirs(dst)
        for f in ['_run.json', '_design.snapshot.json']:
            p = os.path.join('out', d, f)
            if os.path.exists(p):
                shutil.copyfile(p, os.path.join(dst, f))

    # 基线只留那个孤儿（其余删掉，避免「未登记」噪音）
    keep = {orphan_name: bl['orphans'][orphan_name]}
    io.open(os.path.join(tmp, 'docs/ORPHAN-ARTIFACTS.json'), 'w', encoding='utf-8').write(
        json.dumps({'_comment': bl['_comment'], 'orphans': keep}, ensure_ascii=False, indent=2))
    return tmp, orphan_name


def inj_drop_one(tmp, orphan_name):
    p = os.path.join(tmp, 'docs/ORPHAN-ARTIFACTS.json')
    j = json.loads(io.open(p, encoding='utf-8').read())
    j['orphans'].pop(orphan_name, None)
    io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))


def inj_new_orphan(tmp, orphan_name):
    """把**有产物的那个设计**改名 → 它的产物变成未登记孤儿。

    上一版改的是 esp32-usbc.json，但临时仓库里没有 esp32-usbc 的产物
    （产物按设计名 13pc12u 存的），所以改名字根本不产生孤儿。
    改成从「临时仓库里实际存在的产物名」反查 designs/，再改那个。
    """
    # 收集临时仓库里产物的设计名
    art_names = set()
    for d in os.listdir(os.path.join(tmp, 'out')):
        sp = os.path.join(tmp, 'out', d, '_design.snapshot.json')
        if not os.path.exists(sp):
            continue
        try:
            nm = json.loads(io.open(sp, encoding='utf-8').read()).get('name')
        except Exception:
            continue
        if nm:
            art_names.add(nm)

    # 找一个 designs/*.json，其 name 在这批产物名里（且不是那个孤儿）
    for f in os.listdir(os.path.join(tmp, 'designs')):
        if not f.endswith('.json'):
            continue
        p = os.path.join(tmp, 'designs', f)
        j = json.loads(io.open(p, encoding='utf-8').read())
        if j.get('name') in art_names and j.get('name') != orphan_name:
            j['name'] = 'Renamed_Design_That_No_Artifact_Uses_9999'
            io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))
            return
    raise AssertionError('找不到「有产物的设计」可改名 —— 注入②无从做起')


def inj_stale(tmp, orphan_name):
    """往基线里加一个不是孤儿的项 → 应提示缩小。"""
    p = os.path.join(tmp, 'docs/ORPHAN-ARTIFACTS.json')
    j = json.loads(io.open(p, encoding='utf-8').read())
    j['orphans']['Ghost_Not_Orphan_1234'] = {
        'kind': 'product', 'artifactCount': 99, 'buried': 0,
        'why': '注入用的假项', 'trackedIn': 'test',
    }
    io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))


def inj_no_baseline(tmp, orphan_name):
    os.remove(os.path.join(tmp, 'docs/ORPHAN-ARTIFACTS.json'))


results = []
for label, mut, want, needle in [
    ('① 删基线项 → 未登记孤儿 → exit 1', inj_drop_one, 1, '未登记'),
    ('② 设计改名造新孤儿 → exit 1', inj_new_orphan, 1, '未登记'),
    ('③ 基线含非孤儿 → 提示缩小', inj_stale, 0, '缩小'),
    ('④ 删基线文件 → exit 2', inj_no_baseline, 2, '缺'),
]:
    tmp, orphan_name = make_tmp()
    try:
        mut(tmp, orphan_name)
        code, out = run(tmp)
        results.append((label, code, want, needle in out))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

code, out = run()
results.append(('恢复后 → PASS', code, 0, 'ORPHAN=PASS' in out))

print('')
print('反向证明：orphan-artifacts')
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
