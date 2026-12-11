"""反向证明 doc-refs 的 drift/gone 区分与 --fix：四处注入必须按预期。

① 把某条引用行号改错（锚点还在）→ 必须判 drift（exit 1）
② 把某条引用的锚点文本改成一个不存在的字符串 → 必须判 gone（exit 1）
③ --fix 修 ① 的漂移 → 修完必须自动重跑且 PASS（exit 0）
④ --fix 不应碰 gone（②）→ 修完仍 exit 1

只改临时副本（PCB_AUTO_DOCROOT 覆盖 docs/ 根）。
"""
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/doc-refs.mjs'
DOC = 'docs/FAILURES.md'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
good = io.open(GATE, encoding='utf-8').read()

# 给闸门加 PCB_AUTO_DOCROOT：把「文档根」指到临时副本
OLD_ROOT = "const ROOT = resolve(join(dirname(fileURLToPath(import.meta.url)), '..'))"
NEW_ROOT = ("const ROOT = resolve(join(dirname(fileURLToPath(import.meta.url)), '..'))\n"
            "// PCB_AUTO_DOCROOT 只给反向证明用：把「读文档」的根指到临时副本，\n"
            "// 于是注入不必去改真实的 docs/。\n"
            "const DOCROOT = process.env.PCB_AUTO_DOCROOT\n"
            "  ? resolve(process.env.PCB_AUTO_DOCROOT)\n"
            "  : ROOT")
if good.count(OLD_ROOT) == 1:
    good = good.replace(OLD_ROOT, NEW_ROOT)
    # 所有 join(ROOT, doc) / join(ROOT, <doc path>) 换成 DOCROOT
    n = good.count('join(ROOT, doc)')
    good = good.replace('join(ROOT, doc)', 'join(DOCROOT, doc)')
    io.open(GATE, 'w', encoding='utf-8').write(good)
    print('  已加 PCB_AUTO_DOCROOT 覆盖（替换 join(ROOT, doc) ×%d）' % n)
else:
    print('  （已有覆盖或锚点不匹配）')


def run(env_extra=None, args=None):
    env = dict(os.environ)
    if env_extra:
        env.update(env_extra)
    cmd = ['node', os.path.abspath(GATE)] + (args or [])
    r = subprocess.run(cmd, capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp(mutate_doc):
    tmp = tempfile.mkdtemp(prefix='docrefs-proof-')
    # 复制整个 docs/（闸门会扫多个文档）
    shutil.copytree('docs', os.path.join(tmp, 'docs'))
    p = os.path.join(tmp, 'docs', 'FAILURES.md')
    t = io.open(p, encoding='utf-8').read()
    t2 = mutate_doc(t)
    assert t2 != t, '注入没有改变文档'
    io.open(p, 'w', encoding='utf-8').write(t2)
    return tmp


# ① 行号改错（锚点仍在）→ drift
def inj_drift(t):
    # `scripts/pipeline3.js:8261 "let coverage = null;"` → 改成 8260
    return t.replace('scripts/pipeline3.js:8261 "let coverage = null;"',
                     'scripts/pipeline3.js:8260 "let coverage = null;"', 1)


# ② 锚点改成一个不存在的串 → gone
def inj_gone(t):
    return t.replace('scripts/pipeline3.js:8261 "let coverage = null;"',
                     'scripts/pipeline3.js:8261 "THIS_ANCHOR_DOES_NOT_EXIST_XYZ"', 1)


results = []

# ①
tmp = make_tmp(inj_drift)
try:
    code, out = run({'PCB_AUTO_DOCROOT': tmp})
    is_drift = '行号漂移' in out and '锚点还在' in out
    results.append(('① 行号改错 → 判 drift', code, 1, is_drift))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

# ②
tmp = make_tmp(inj_gone)
try:
    code, out = run({'PCB_AUTO_DOCROOT': tmp})
    is_gone = '锚点消失' in out and '完全找不到' in out
    results.append(('② 锚点不存在 → 判 gone', code, 1, is_gone))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

# ③ --fix 修 drift → 重跑 PASS
tmp = make_tmp(inj_drift)
try:
    code, out = run({'PCB_AUTO_DOCROOT': tmp}, ['--fix'])
    fixed_ok = '已修正 1 处行号漂移' in out and 'DOCREFS=PASS' in out
    results.append(('③ --fix 修 drift → 重跑 PASS', code, 0, fixed_ok))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

# ④ --fix 不碰 gone → 仍 exit 1
tmp = make_tmp(inj_gone)
try:
    code, out = run({'PCB_AUTO_DOCROOT': tmp}, ['--fix'])
    still_fail = 'DOCREFS=FAIL' in out or code == 1
    results.append(('④ --fix 不碰 gone → 仍失败', code, 1, still_fail))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

# 恢复后
code, out = run()
results.append(('恢复后 → PASS', code, 0, 'DOCREFS=PASS' in out))

print('反向证明：doc-refs drift/gone 区分与 --fix')
print('=' * 82)
allok = True
for label, code, want, extra_ok in results:
    ok = (code == want) and extra_ok
    if not ok:
        allok = False
    print('  %s  %-34s exit=%s 期望=%s   输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra_ok))
print('')
print('四处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
