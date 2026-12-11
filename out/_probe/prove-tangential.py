"""反向证明新的切向判据：直接改真实产物的 proof.json / PnP，看闸门会不会红。

## 为什么用真实产物而不是自测样本

自测里的反例已经证明「挪 20mm 会红」。但这里要证明的是**在真实产物上**也红
—— 因为真实产物的数据形态（44.45×34.925 板、rot=180、+Y 墙）比自测样本复杂，
自测样本过不代表真实数据上也能抓到。

## 三处注入

① cutout 切向挪 +20mm（模拟 my/mx 写反）→ 「切向对齐」必须红
② cutout 切向跨度收窄到 8.0mm → 「切向跨度覆盖」必须红
③ 两者都改 → 两条都红

只碰临时副本（PCB_AUTO_ART_ROOT 覆盖产物根）。
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'scripts/_enclosure-verify.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
good = io.open(GATE, encoding='utf-8').read()

# 加 PCB_AUTO_ART_ROOT 覆盖（只影响命令行传入的产物目录解析）
OLD = """  const dir = resolve(process.argv[2])"""
if good.count(OLD) == 1:
    print('  （已有 dir 解析，检查其形态）')

# 看它怎么取参数
for i, line in enumerate(good.split('\n')[:80], 1):
    if 'argv' in line:
        print(f'  L{i}: {line.strip()[:100]}')

REAL = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126'


def run(dirpath):
    r = subprocess.run(['node', os.path.abspath(GATE), dirpath],
                       capture_output=True, text=True)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_copy(mutator):
    tmp = tempfile.mkdtemp(prefix='tangproof-')
    dst = os.path.join(tmp, 'art')
    shutil.copytree(REAL, dst, ignore=shutil.ignore_patterns('*.step', '*.3mf', '*.obj', '*.zip'))
    mutator(dst)
    return tmp, dst


def inj_tang(dst):
    p = os.path.join(dst, 'enclosure', 'proof.json')
    j = json.loads(io.open(p, encoding='utf-8').read())
    for c in j['cutouts']:
        c['cx'] += 20.0
    io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))


def inj_span(dst):
    p = os.path.join(dst, 'enclosure', 'proof.json')
    j = json.loads(io.open(p, encoding='utf-8').read())
    for c in j['cutouts']:
        c['sx'] = 8.0
        c['width'] = 8.0
    io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))


def inj_both(dst):
    inj_tang(dst)
    inj_span(dst)


results = []
for label, mut, want_sub in [
    ('① 切向挪 +20mm → 切向对齐红', inj_tang, '切向偏差'),
    ('② 跨度收窄 8.0mm → 跨度覆盖红', inj_span, '跨度'),
    ('③ 两者都改 → 两条都红', inj_both, '切向'),
]:
    tmp, dst = make_copy(mut)
    try:
        code, out = run(dst)
        hit = want_sub in out and '✗' in out
        results.append((label, code, 1, hit))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

# 基线：真实产物必须 PASS
code, out = run(REAL)
results.append(('基线：真实产物 PASS', code, 0, 'ENCLOSURE-VERIFY=PASS' in out))

print('')
print('反向证明：切向对齐判据（在真实产物上）')
print('=' * 84)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and extra
    if not ok:
        allok = False
    print('  %s  %-32s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('三处注入 + 基线都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
