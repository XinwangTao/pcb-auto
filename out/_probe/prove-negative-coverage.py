"""反向证明 negative-coverage：三处注入必须按预期。

① 从自测里删掉一条反例（把某条 check('★ ...') 改成 check('...')）→ 该断言失去覆盖 → exit 1
② 把闸门里某个断言名改名（反例声称的文本对不上）→ exit 1
③ 自测里 ★ 数归零 → exit 2（没有样本 ≠ 通过）

只碰临时副本（PCB_AUTO_ROOT 覆盖仓库根）。
"""
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/negative-coverage.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
good = io.open(GATE, encoding='utf-8').read()

# 加 PCB_AUTO_ROOT 覆盖（指向临时仓库副本）
OLD_ROOT = "const ROOT = resolve(join(HERE, '..'));"
NEW_ROOT = ("// PCB_AUTO_ROOT 只给反向证明用：指向仓库的临时副本，\n"
            "// 否则注入会改真实的闸门/自测文件。\n"
            "const ROOT = process.env.PCB_AUTO_ROOT\n"
            "  ? resolve(process.env.PCB_AUTO_ROOT)\n"
            "  : resolve(join(HERE, '..'));")
if good.count(OLD_ROOT) == 1:
    good = good.replace(OLD_ROOT, NEW_ROOT)
    io.open(GATE, 'w', encoding='utf-8').write(good)
    print('  已加 PCB_AUTO_ROOT 覆盖')
else:
    print('  （已有覆盖）')


def run(env_extra=None):
    env = dict(os.environ)
    if env_extra:
        env.update(env_extra)
    r = subprocess.run(['node', os.path.abspath(GATE)], capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp(mutator):
    """造一个只含必要文件的临时仓库根。"""
    tmp = tempfile.mkdtemp(prefix='negcov-proof-')
    os.makedirs(os.path.join(tmp, 'scripts'), exist_ok=True)
    os.makedirs(os.path.join(tmp, 'test'), exist_ok=True)
    for src, dst in [('scripts/_enclosure-verify.mjs', 'scripts/_enclosure-verify.mjs'),
                     ('test/enclosure-verify-selftest.mjs', 'test/enclosure-verify-selftest.mjs')]:
        shutil.copyfile(src, os.path.join(tmp, dst))
    mutator(tmp)
    return tmp


def inj1(tmp):
    """把一条 ★ 反例改掉，让某断言失去覆盖。"""
    p = os.path.join(tmp, 'test/enclosure-verify-selftest.mjs')
    t = io.open(p, encoding='utf-8').read()
    # 去掉「螺柱与 PCB 安装孔同轴」这条的全部 ★ 标记
    t2 = t.replace('★ 螺柱与 PCB 安装孔同轴', '螺柱与 PCB 安装孔同轴')
    assert t2 != t
    io.open(p, 'w', encoding='utf-8').write(t2)


def inj2(tmp):
    """把闸门里一条断言改名，反例声称的名字就对不上了。"""
    p = os.path.join(tmp, 'scripts/_enclosure-verify.mjs')
    t = io.open(p, encoding='utf-8').read()
    t2 = t.replace("chk('base 底面在 z=0'", "chk('base 底面贴合原点'")
    assert t2 != t
    io.open(p, 'w', encoding='utf-8').write(t2)


def inj3(tmp):
    """把自测里所有 ★ 去掉 → 反例数 0。"""
    p = os.path.join(tmp, 'test/enclosure-verify-selftest.mjs')
    t = io.open(p, encoding='utf-8').read()
    t2 = t.replace('★', '')
    io.open(p, 'w', encoding='utf-8').write(t2)


results = []

for label, mut, want in [
    ('① 删掉一条反例的 ★ → 该断言失去覆盖', inj1, 1),
    ('② 闸门里断言改名 → 反例对不上', inj2, 1),
    ('③ 自测 ★ 归零 → exit 2（无样本）', inj3, 2),
]:
    tmp = make_tmp(mut)
    try:
        code, out = run({'PCB_AUTO_ROOT': tmp})
        results.append((label, code, want))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

code, out = run()
results.append(('恢复后 → PASS', code, 0))

print('反向证明：negative-coverage')
print('=' * 78)
allok = True
for label, code, want in results:
    ok = code == want
    if not ok:
        allok = False
    print('  %s  %-40s exit=%s 期望=%s' % ('✓' if ok else '✗', label, code, want))
print('')
print('三处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
