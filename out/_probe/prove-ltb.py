"""反向证明 leaf-type-breakdown：造数据集，验证判据会红。

用 PCB_AUTO_LTB_ROOT 指向临时目录。
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/leaf-type-breakdown.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
assert 'PCB_AUTO_LTB_ROOT' in io.open(GATE, encoding='utf-8').read()


def run(root):
    env = dict(os.environ)
    env['PCB_AUTO_LTB_ROOT'] = root
    r = subprocess.run(['node', os.path.abspath(GATE)],
                       capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp():
    tmp = tempfile.mkdtemp(prefix='ltb-')
    os.makedirs(os.path.join(tmp, 'out'))
    return tmp


def add(tmp, name, size, nvoids, by_type, seq):
    d = f'{name}-20260101-{seq:06d}'
    full = os.path.join(tmp, 'out', d)
    os.makedirs(full)
    io.open(os.path.join(full, '_design.snapshot.json'), 'w', encoding='utf-8').write(
        json.dumps({'name': name}, ensure_ascii=False))
    W, H = (int(x) for x in size.split('x'))
    total = sum(by_type.values())
    io.open(os.path.join(full, '_run.json'), 'w', encoding='utf-8').write(
        json.dumps({'boardWidthMil': W, 'boardHeightMil': H,
                    'generatedAt': '2026-01-01T00:00:00Z',
                    'gates': {'drcLeafCount': total}}, ensure_ascii=False))
    entries = [{'s': 'drcLeaves', 'v': {'total': total, 'byType': by_type, 'sample': []}}]
    if nvoids > 0:
        entries.append({'s': 'copperVoids',
                        'v': {'declared': nvoids, 'built': nvoids, 'skipped': 0, 'list': []}})
    io.open(os.path.join(full, '_log.json'), 'w', encoding='utf-8').write(
        json.dumps({'entries': entries}, ensure_ascii=False))


def build_case(kind):
    """kind: 'better' / 'equal' / 'worse' / 'novoid' / 'constant'"""
    tmp = make_tmp()
    pk = 'TestDesign'
    VAR = 'Clearance Error | Track to Track'
    CONST = 'Clearance Error | SMD Pad to Track'

    if kind == 'better':
        # 有盒波动成分恒 0；无盒波动成分 > 0
        for i in range(3):
            add(tmp, pk, '1000x1000', 2, {CONST: 7}, i + 1)
        for i in range(3):
            add(tmp, pk, '1000x1000', 0, {CONST: 7, VAR: 2}, i + 10)
    elif kind == 'equal':
        # 两组归零率都是 1/2
        add(tmp, pk, '1000x1000', 2, {CONST: 7}, 1)
        add(tmp, pk, '1000x1000', 2, {CONST: 7, VAR: 2}, 2)
        add(tmp, pk, '1000x1000', 0, {CONST: 7}, 10)
        add(tmp, pk, '1000x1000', 0, {CONST: 7, VAR: 2}, 11)
    elif kind == 'worse':
        # 有盒归零率 0/2，无盒 2/2 —— 有盒更差
        add(tmp, pk, '1000x1000', 2, {CONST: 7, VAR: 2}, 1)
        add(tmp, pk, '1000x1000', 2, {CONST: 7, VAR: 2}, 2)
        add(tmp, pk, '1000x1000', 0, {CONST: 7}, 10)
        add(tmp, pk, '1000x1000', 0, {CONST: 7}, 11)
    elif kind == 'novoid':
        # 没有任何有盒构建 → 无可测对照
        add(tmp, pk, '1000x1000', 0, {CONST: 7, VAR: 2}, 1)
        add(tmp, pk, '1000x1000', 0, {CONST: 7, VAR: 3}, 2)
    elif kind == 'constant':
        # 只有一个恒定类型，两组都 7 —— 归零率都 100% 但无波动类型
        add(tmp, pk, '1000x1000', 2, {CONST: 7}, 1)
        add(tmp, pk, '1000x1000', 2, {CONST: 7}, 2)
        add(tmp, pk, '1000x1000', 0, {CONST: 7}, 10)
        add(tmp, pk, '1000x1000', 0, {CONST: 7}, 11)
    return tmp


results = []

# ① better → exit 0 且输出含「有盒更高」
tmp = build_case('better')
c, o = run(tmp)
results.append(('① 有盒归零率 100% 无盒 0% → exit 0', c, 0, '有盒更高' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ② equal → exit 1（有盒不比无盒高）
tmp = build_case('equal')
c, o = run(tmp)
results.append(('② 两组归零率相同 → exit 1', c, 1, 'FAIL' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ③ worse → exit 1
tmp = build_case('worse')
c, o = run(tmp)
results.append(('③ 有盒比无盒差 → exit 1', c, 1, 'FAIL' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ④ novoid → exit 2（没有可测对照）
tmp = build_case('novoid')
c, o = run(tmp)
results.append(('④ 只有无盒构建 → exit 2', c, 2, '没测成' in o or '0 组' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑤ constant → 恒定类型必须被点名
tmp = build_case('constant')
c, o = run(tmp)
results.append(('⑤ 无波动类型可区分 ⇒ exit 1（我的期望值原先写错）', c, 1, '恒定为 7' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑥ 真语料 → PASS
c, o = run(None) if False else (None, None)
env = dict(os.environ)
r = subprocess.run(['node', os.path.abspath(GATE)], capture_output=True, text=True, env=env)
o6 = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
results.append(('⑥ 真语料 → exit 0', r.returncode, 0, 'LEAF-TYPE-BREAKDOWN=PASS' in o6))

print('')
print('反向证明：leaf-type-breakdown')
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
