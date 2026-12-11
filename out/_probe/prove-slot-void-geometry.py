"""反向证明 slot-void-geometry：三处注入必须让闸门变红。

① 把某条盒子的 x0 挪 10 mil（超出 2.5 mil 容差）→ ① 与 ② 都必须红
② 把某条盒子整体删掉 → ② 必须红（有槽没被覆盖）
③ 把盒子放大到罩住焊盘 → ③ 必须红

全部只改设计文件的**临时副本**（PCB_AUTO_DESIGN_ROOT），不碰真实 designs/。
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/slot-void-geometry.mjs'
DESIGNS = 'designs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')

gate_good = io.open(GATE, encoding='utf-8').read()

# 先给闸门加 PCB_AUTO_DESIGN_ROOT 覆盖（只改机制，不改断言）
old_root = "const DESIGNS = join(ROOT, 'designs');"
new_root = ("// PCB_AUTO_DESIGN_ROOT 只给反向证明用：指向 designs/ 的临时副本，\n"
            "// 于是注入不必去碰真实的设计文件。\n"
            "const DESIGNS = process.env.PCB_AUTO_DESIGN_ROOT\n"
            "  ? resolve(process.env.PCB_AUTO_DESIGN_ROOT)\n"
            "  : join(ROOT, 'designs');")
if gate_good.count(old_root) == 1:
    gate_good2 = gate_good.replace(old_root, new_root)
    io.open(GATE, 'w', encoding='utf-8').write(gate_good2)
    gate_good = gate_good2
    print('  已给闸门加 PCB_AUTO_DESIGN_ROOT 覆盖')
else:
    print('  （闸门已有覆盖或锚点不匹配，继续）')


def run(env_extra=None):
    env = dict(os.environ)
    if env_extra:
        env.update(env_extra)
    r = subprocess.run(['node', GATE], capture_output=True, text=True, env=env)
    out = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
    return r.returncode, out


def make_tmp_designs(mutate):
    """把 designs/ 复制到临时目录，对 esp32-usbc.json 施加 mutate。"""
    tmp = tempfile.mkdtemp(prefix='void-proof-')
    for f in os.listdir(DESIGNS):
        if f.endswith('.json'):
            shutil.copyfile(os.path.join(DESIGNS, f), os.path.join(tmp, f))
    p = os.path.join(tmp, 'esp32-usbc.json')
    d = json.loads(io.open(p, encoding='utf-8').read())
    mutate(d)
    io.open(p, 'w', encoding='utf-8').write(json.dumps(d, ensure_ascii=False, indent=2))
    return tmp


CASES = [
    ('① x0 挪 10 mil（超容差）', lambda d: d['_copperVoids'][0].__setitem__(
        'x0', d['_copperVoids'][0]['x0'] - 10), 1),
    ('② 盒子挪到无钻孔特征处', lambda d: [
        v.update({'x0': v['x0'] + 200, 'x1': v['x1'] + 200}) for v in d['_copperVoids']], 1),
    ('③ 盒子放大到罩住焊盘', lambda d: [v.update({
        'x0': v['x0'] - 200, 'x1': v['x1'] + 200,
        'y0': v['y0'] - 200, 'y1': v['y1'] + 200}) for v in d['_copperVoids']], 1),
]

results = []
for label, mut, want in CASES:
    tmp = make_tmp_designs(mut)
    try:
        code, out = run({'PCB_AUTO_DESIGN_ROOT': tmp})
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    fails = [l.strip() for l in out.split('\n') if l.strip().startswith('FAIL')]
    results.append((label, code, want, len(fails),
                    fails[0][:60] if fails else '-'))

code, out = run()
results.append(('恢复后 → PASS', code, 0, 0, ''))

print('反向证明：slot-void-geometry（只碰设计临时副本）')
print('=' * 82)
allok = True
for label, code, want, nf, sample in results:
    ok = (code == want)
    if not ok:
        allok = False
    print('  %s  %-30s exit=%s 期望=%s FAIL=%d %s'
          % ('✓' if ok else '✗', label, code, want, nf, sample))
print('')
print('三处注入都按预期' if allok else '有注入未按预期')
sys.exit(0 if allok else 1)
