"""反向证明 blocked-artifact-staleness：三处注入必须按预期。

① 把某产物的 generatedAt 改到未来（让它成为「最新阻断」）→ 判据② 必须红
② 删掉某产物的 generatedAt → 判据①③ 必须红（判不了先后）
③ FIXES 里的 commit 改成不存在的 sha → 取不到时间 → exit 2

只碰临时副本（PCB_AUTO_OUT_ROOT / PCB_AUTO_ROOT 覆盖）。
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/blocked-artifact-staleness.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
good = io.open(GATE, encoding='utf-8').read()

# 先给闸门加 PCB_AUTO_OUT_ROOT 覆盖（指到临时 out/ 副本），避免动真实产物
OLD_ROOT = """const OUT = join(ROOT, 'out');"""
NEW_ROOT = """// PCB_AUTO_OUT_ROOT 只给反向证明用：指向 out/ 的临时副本。
// 否则注入要改真实产物的 _run.json，那会污染测量对象本身。
const OUT = process.env.PCB_AUTO_OUT_ROOT
  ? resolve(process.env.PCB_AUTO_OUT_ROOT)
  : join(ROOT, 'out');"""
if good.count(OLD_ROOT) == 1:
    good = good.replace(OLD_ROOT, NEW_ROOT)
    io.open(GATE, 'w', encoding='utf-8').write(good)
    print('  已加 PCB_AUTO_OUT_ROOT 覆盖')
else:
    print('  （已有覆盖或锚点不匹配）')


def run(env_extra=None):
    env = dict(os.environ)
    if env_extra:
        env.update(env_extra)
    r = subprocess.run(['node', os.path.abspath(GATE)], capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


# 造一个临时 out/：只放少量产物（复制 _run.json 与 _log.json）
def make_tmp(fn):
    src = 'out'
    tmp = tempfile.mkdtemp(prefix='staleness-proof-')
    names = [d for d in os.listdir(src)
             if not d.startswith('_') and d != 'latest' and os.path.isdir(os.path.join(src, d))]
    # 只取最近 6 个（足够覆盖「有阻断 + 可下单」两类）
    names.sort(key=lambda d: os.path.getmtime(os.path.join(src, d)), reverse=True)
    for d in names[:6]:
        os.makedirs(os.path.join(tmp, d), exist_ok=True)
        for f in ['_run.json', '_log.json']:
            p = os.path.join(src, d, f)
            if os.path.exists(p):
                shutil.copyfile(p, os.path.join(tmp, d, f))
        # fabcheck 需要更多文件才能跑；用符号链接不现实，改为复制关键文件
        for f in os.listdir(os.path.join(src, d)):
            sp = os.path.join(src, d, f)
            dp = os.path.join(tmp, d, f)
            if os.path.isfile(sp) and not os.path.exists(dp) and os.path.getsize(sp) < 3_000_000:
                shutil.copyfile(sp, dp)
    fn(tmp)
    return tmp


results = []

# ① 把某个「可下单」产物的 generatedAt 改到未来 → 它仍可下单，不影响；
#    要点是让某个**阻断**产物变成最新的。改为：把阻断产物的 generatedAt 改到 2099。
def inj1(tmp):
    for d in os.listdir(tmp):
        p = os.path.join(tmp, d, '_run.json')
        if not os.path.exists(p):
            continue
        try:
            j = json.load(io.open(p, encoding='utf-8'))
        except Exception:
            continue
        j['generatedAt'] = '2099-01-01T00:00:00.000Z'
        io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False))

tmp = make_tmp(inj1)
try:
    code, out = run({'PCB_AUTO_OUT_ROOT': tmp})
finally:
    shutil.rmtree(tmp, ignore_errors=True)
results.append(('① 阻断产物时间改到 2099（成为最新）', code, 1))

# ② 删掉所有 generatedAt
def inj2(tmp):
    for d in os.listdir(tmp):
        p = os.path.join(tmp, d, '_run.json')
        if not os.path.exists(p):
            continue
        try:
            j = json.load(io.open(p, encoding='utf-8'))
        except Exception:
            continue
        j.pop('generatedAt', None)
        io.open(p, 'w', encoding='utf-8').write(json.dumps(j, ensure_ascii=False))

tmp = make_tmp(inj2)
try:
    code, out = run({'PCB_AUTO_OUT_ROOT': tmp})
finally:
    shutil.rmtree(tmp, ignore_errors=True)
results.append(('② 删掉所有 generatedAt', code, 1))

# ③ FIXES 的 commit 改成不存在 → exit 2
OLD_C = "    commit: 'c6c1466',"
if good.count(OLD_C) == 1:
    io.open(GATE, 'w', encoding='utf-8').write(good.replace(OLD_C, "    commit: 'deadbeef',"))
    code, out = run()
    io.open(GATE, 'w', encoding='utf-8').write(good)
    results.append(('③ 修复提交改成不存在的 sha → exit 2', code, 2))
else:
    results.append(('③ 锚点不匹配', None, 2))

# 恢复后
code, out = run()
results.append(('恢复后 → PASS', code, 0))
io.open(GATE, 'w', encoding='utf-8').write(good)

print('反向证明：blocked-artifact-staleness')
print('=' * 78)
allok = True
for label, code, want in results:
    ok = code == want
    if not ok:
        allok = False
    print('  %s  %-42s exit=%s 期望=%s' % ('✓' if ok else '✗', label, code, want))
print('')
print('三处注入都按预期' if allok else '有注入未按预期')
sys.exit(0 if allok else 1)
