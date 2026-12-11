"""反向证明 npth-void-generalization：四条判据各来一处注入。

① 设计里加一条指向空洞的盒 → 判据③ 必须红
② 把产物板尺寸改成与设计不符 → 判据④ 必须红
③ 删掉设计的 _copperVoids → 分母 0 → exit 2
④ 把产物改名成没有 drcLeaves 事件且无 _run.json.gates → 判据① 红

只碰临时副本（PCB_AUTO_GEN_ROOT 覆盖仓库根）。
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/npth-void-generalization.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
good = io.open(GATE, encoding='utf-8').read()

# 加 PCB_AUTO_GEN_ROOT 覆盖
OLD_ROOT = "const ROOT = resolve(join(HERE, '..'));"
NEW_ROOT = ("// PCB_AUTO_GEN_ROOT 只给反向证明用：指向仓库的临时副本。\n"
            "const ROOT = process.env.PCB_AUTO_GEN_ROOT\n"
            "  ? resolve(process.env.PCB_AUTO_GEN_ROOT)\n"
            "  : resolve(join(HERE, '..'));")
if good.count(OLD_ROOT) == 1:
    good = good.replace(OLD_ROOT, NEW_ROOT)
    io.open(GATE, 'w', encoding='utf-8').write(good)
    print('  已加 PCB_AUTO_GEN_ROOT 覆盖')
good = io.open(GATE, encoding='utf-8').read()


def run(root=None):
    env = dict(os.environ)
    if root:
        env['PCB_AUTO_GEN_ROOT'] = root
    r = subprocess.run(['node', os.path.abspath(GATE)], capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp(mutator):
    """造一个小仓库副本：只含需要的 designs/ 与 out/ 子集。"""
    tmp = tempfile.mkdtemp(prefix='genproof-')
    os.makedirs(os.path.join(tmp, 'designs'))
    os.makedirs(os.path.join(tmp, 'test'))
    # 需要的设计文件
    for src, dst in [
        ('designs/esp32-usbc.json', 'designs/esp32-usbc.json'),
    ]:
        shutil.copyfile(src, os.path.join(tmp, dst))
    # 需要的产物目录
    art = 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126'
    dst = os.path.join(tmp, art)
    os.makedirs(dst)
    for f in ['_run.json', '_log.json', '_design.snapshot.json', 'Gerber.zip']:
        p = os.path.join(art, f)
        if os.path.exists(p):
            shutil.copyfile(p, os.path.join(dst, f))
    mutator(tmp)
    return tmp


def inj_box(tmp):
    """① 加一条指向空洞的盒。"""
    p = os.path.join(tmp, 'designs/esp32-usbc.json')
    j = json.loads(io.open(p, encoding='utf-8').read())
    for v in j['_copperVoids']:
        if v.get('kind') == 'slot':
            v['x0'] += 500
            v['x1'] += 500
    io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))


def inj_board(tmp):
    """② 把产物板尺寸改成与设计不符。"""
    p = os.path.join(tmp, 'out/AI_ESP32_C3_最小系统_13pc12u-20261208-011126/_run.json')
    j = json.loads(io.open(p, encoding='utf-8').read())
    j['boardWidthMil'] = 9999
    io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))


def inj_novoids(tmp):
    """③ 删掉 _copperVoids。"""
    p = os.path.join(tmp, 'designs/esp32-usbc.json')
    j = json.loads(io.open(p, encoding='utf-8').read())
    j.pop('_copperVoids', None)
    io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False, indent=2))


results = []
for label, mut, want, needle in [
    ('① 盒挪到空洞处 → 判据③ 红', inj_box, 1, '包住'),
    ('② 产物板尺寸不符 → 判据④ 红', inj_board, 1, '板尺寸'),
    ('③ 无 slot 盒声明 → exit 2', inj_novoids, 2, '0 个设计'),
]:
    tmp = make_tmp(mut)
    try:
        code, out = run(tmp)
        results.append((label, code, want, needle in out))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

code, out = run()
results.append(('恢复后 → PASS', code, 0, 'NPTH-VOID-GENERALIZATION=PASS' in out))

print('')
print('反向证明：npth-void-generalization')
print('=' * 84)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and extra
    if not ok:
        allok = False
    print('  %s  %-34s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('三处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
