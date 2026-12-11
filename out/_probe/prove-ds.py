r"""反向证明 drill-semantics：六处注入。

① 真语料静态 → PASS
② 未修产物 → ④a 红（194/101）
③ 已修产物 → ④a 绿（101/101）
④ 把方向改回「删 Via 文件」→ ② 红
⑤ 去掉直径判据 → ③ 红
⑥ 删掉 dropRedundantDrill 的调用 → ① 红
"""
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
import json

GATE = os.path.abspath('test/drill-semantics.mjs')
FIXER_REL = os.path.join('scripts', 'fix-artifacts.js')
ANSI = re.compile(r'\x1b\[[0-9;]*m')


def run(root, artifact=None):
    env = dict(os.environ)
    if root:
        env['PCB_AUTO_DS_ROOT'] = root
    args = ['node', GATE]
    if artifact:
        args += ['--artifact', artifact]
    r = subprocess.run(args, capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


results = []

# ① 真语料静态
c, o = run(None)
results.append(('① 真语料静态 → exit 0', c, 0, 'DRILL-SEMANTICS=PASS' in o))

# ② 未修产物 → ④a 红
c, o = run(None, 'out/ESP32S3_Wireless_Mic_V3-20261208-063502')
results.append(('② 未修产物 → ④a 红（194/101）', c, 1,
                'FAIL' in o and '重复 93' in o))

# ③ 已修副本 → 绿
c, o = run(None, 'out/_probe/_drilltest2')
results.append(('③ 已修副本 → 101/101 绿', c, 0,
                '101 声明 / 101 唯一' in o and 'PASS' in o))


def tmp_with_fixer(mutate):
    tmp = tempfile.mkdtemp(prefix='ds-')
    os.makedirs(os.path.join(tmp, 'scripts'))
    src = io.open('scripts/fix-artifacts.js', encoding='utf-8').read()
    src = mutate(src)
    io.open(os.path.join(tmp, FIXER_REL), 'w', encoding='utf-8').write(src)
    return tmp


# ④ 方向改回「删 Via 文件」→ ② 红
def mut_delete_via(s):
    # 把改写 PTH 的写法换成删条目的写法
    return s.replace('pthE.changed = true;', 'model.entries = model.entries.filter((e) => e !== viaE);')


tmp = tmp_with_fixer(mut_delete_via)
c, o = run(tmp)
results.append(('④ 方向改回删 Via 文件 → ② 红', c, 1,
                'FAIL' in o and '删文件写法=true' in o.replace(' ', '')))
shutil.rmtree(tmp, ignore_errors=True)

# ⑤ 去掉直径判据 → ③ 红
def mut_no_dia(s):
    s = s.replace('const VIA_MAX_MM = 0.5;', 'const VIA_MAX_MM_KEEP = 0.5;')
    s = s.replace('VIA_MAX_MM', '999')
    return s

tmp = tmp_with_fixer(mut_no_dia)
c, o = run(tmp)
results.append(('⑤ 去掉直径判据 → ③ 红', c, 1, 'FAIL' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑥ 删掉调用 → ① 红
def mut_no_call(s):
    return s.replace('const drillRes = dropRedundantDrill(dir);',
                     'const drillRes = null;')

tmp = tmp_with_fixer(mut_no_call)
c, o = run(tmp)
results.append(('⑥ 删掉调用 → ① 红', c, 1, 'FAIL' in o))
shutil.rmtree(tmp, ignore_errors=True)

print('')
print('反向证明：drill-semantics')
print('=' * 92)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and extra
    if not ok:
        allok = False
    print('  %s  %-40s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('六处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
