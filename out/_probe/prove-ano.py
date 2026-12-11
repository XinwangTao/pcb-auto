r"""反向证明 artifact-normalize-order：六处注入。

① 真语料 → 判据①②③绿、④红（历史旧账），exit 1
② 把规范化的行号挪到 continue 之后 → 判据②红
③ 让成功分支重复调用规范化 → 判据③红
④ 造一组「两组都规范化」的语料 → 判据④绿、exit 0
⑤ 造一组「失败组全原始」的语料 → 判据④红
⑥ 缺 run-all.ps1 → exit 2
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/artifact-normalize-order.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
assert 'PCB_AUTO_ANO_ROOT' in io.open(GATE, encoding='utf-8').read()

RUNALL = 'run-all.ps1'


def run(root):
    env = dict(os.environ)
    if root:
        env['PCB_AUTO_ANO_ROOT'] = root
    r = subprocess.run(['node', os.path.abspath(GATE)],
                       capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp(pipe_runall=None):
    tmp = tempfile.mkdtemp(prefix='ano-')
    os.makedirs(os.path.join(tmp, 'out'))
    if pipe_runall is not None:
        io.open(os.path.join(tmp, RUNALL), 'w', encoding='utf-8').write(pipe_runall)
    else:
        shutil.copyfile(RUNALL, os.path.join(tmp, RUNALL))
    return tmp


def add_run(root, name, ok, raw, seq):
    d = os.path.join(root, 'out', f'{name}-20260101-{seq}')
    os.makedirs(d)
    io.open(os.path.join(d, '_run.json'), 'w', encoding='utf-8').write(
        json.dumps({'ok': ok, 'boardWidthMil': 1000, 'boardHeightMil': 1000,
                    'generatedAt': '2026-12-08T00:00:00Z'}, ensure_ascii=False))
    if raw:
        # UTF-16LE + TAB + mm 后缀
        txt = ('"Designator"\t"Mid X"\n"C1"\t"10.5mm"\n')
        io.open(os.path.join(d, 'PnP.csv'), 'wb').write(
            b'\xff\xfe' + txt.encode('utf-16le'))
    else:
        txt = 'Designator,Mid X\nC1,10.5\n'
        io.open(os.path.join(d, 'PnP.csv'), 'wb').write(txt.encode('utf-8'))


results = []

# ① 真语料：判据④ 改成 ④b（只看修复后产物）后应 PASS，
#    且必须**如实报出历史落差**（那是缺陷规模的证据，不能因为不判红就不说）。
c, o = run(None)
ok1 = (c == 0 and '落差' in o and 'ARTIFACT-NORMALIZE-ORDER=PASS' in o)
results.append(('① 真语料：PASS 且报出历史落差', c, 0, ok1))

# ② 把 continue 提到 fix 调用之前 → 规范化落到失败分支之后 → 判据②红
#
# 修复后的布局是 fix(L1349) → continue(L1361) → 成功分支(L1367)。
# 注入想让「规范化在 continue 之后」，正确做法是**把 continue 行上移到 fix 之前**。
# （我上一版想把 fix 往下移，但搜索方向写反了，找不到 continue。）
src = io.open(RUNALL, encoding='utf-8').read()
lines = src.split('\n')
fix_idx = None
for i, ln in enumerate(lines):
    if 'fix-artifacts.js' in ln and '$OutDir' in ln and not ln.strip().startswith('#'):
        fix_idx = i
        break
assert fix_idx is not None, 'no fix line'
# continue 在 fix 之后
cont_idx = None
for i in range(fix_idx + 1, min(len(lines), fix_idx + 80)):
    if lines[i].strip() == 'continue':
        cont_idx = i
        break
assert cont_idx is not None, 'continue 不在 fix 之后'
new_lines = list(lines)
# 把 continue 行上移到 fix 之前
new_lines.insert(fix_idx, '    continue')
del new_lines[cont_idx + 1]
tmp = make_tmp('\n'.join(new_lines))
add_run(tmp, 'A', True, False, '000001')
add_run(tmp, 'B', False, True, '000002')
c, o = run(tmp)
results.append(('② continue 提到 fix 之前 → exit 1', c, 1,
                'FAIL' in o and ('之后' in o or '永远到不了' in o)))
shutil.rmtree(tmp, ignore_errors=True)

# ③ 成功分支重复调用 → 判据③红
tmp = make_tmp()
p = os.path.join(tmp, RUNALL)
t = io.open(p, encoding='utf-8').read()
lines = t.split('\n')
se = None
for i, ln in enumerate(lines):
    if '流水线自述通过，开始独立校验' in ln:
        se = i
        break
assert se is not None
lines.insert(se + 3, "  $zz = (& $nodeVerify (Join-Path $Root 'scripts\\fix-artifacts.js') $OutDir 2>&1 | Out-String)")
io.open(p, 'w', encoding='utf-8').write('\n'.join(lines))
add_run(tmp, 'A', True, False, '000001')
add_run(tmp, 'B', False, False, '000002')
c, o = run(tmp)
results.append(('③ 成功分支重复调用 → exit 1', c, 1, 'FAIL' in o and '又调了一次' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ④ 两组都规范化 → 判据④绿
tmp = make_tmp()
add_run(tmp, 'A', True, False, '000001')
add_run(tmp, 'A', True, False, '000002')
add_run(tmp, 'B', False, False, '000003')
add_run(tmp, 'B', False, False, '000004')
c, o = run(tmp)
results.append(('④ 两组都规范化 → exit 0', c, 0, 'ARTIFACT-NORMALIZE-ORDER=PASS' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑤ 新语料（tmp 里刚建，mtime 晚于 run-all.ps1）带原始格式 → ④b 红
tmp = make_tmp()
add_run(tmp, 'A', True, False, '000001')
add_run(tmp, 'B', False, True, '000003')
c, o = run(tmp)
results.append(('⑤ 新语料带原始格式 → ④b 红、exit 1', c, 1,
                'FAIL' in o and '仍是原始格式' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑥ 缺 run-all.ps1 → exit 2
tmp = make_tmp()
os.remove(os.path.join(tmp, RUNALL))
c, o = run(tmp)
results.append(('⑥ 缺 run-all.ps1 → exit 2', c, 2, '没测成' in o))
shutil.rmtree(tmp, ignore_errors=True)

print('')
print('反向证明：artifact-normalize-order')
print('=' * 92)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and extra
    if not ok:
        allok = False
    print('  %s  %-46s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('六处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
