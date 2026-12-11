r"""修 prove-ano 注入②：它的输出文字与我的期望不符。

注入② 把 fix-artifacts 挪到 continue 之后，闸门 exit=1（正确），
但我期望输出含「之后」或「永远到不了」——实际可能是：
  · 解析器定位到了**另一处** fix-artifacts（成功分支的错误位置）
  · 或者判据② 通过了（因为它比较的是 fixLine < failContinue，而两处都变了）
先把注入② 的实际输出打出来，再定期望。
"""
import io
import re
import os
import shutil
import subprocess
import tempfile

GATE = 'test/artifact-normalize-order.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
RUNALL = 'run-all.ps1'

src = io.open(RUNALL, encoding='utf-8').read()
lines = src.split('\n')

fix_idx = None
for i, ln in enumerate(lines):
    if 'fix-artifacts.js' in ln and '$OutDir' in ln and not ln.strip().startswith('#'):
        fix_idx = i
        break
assert fix_idx is not None, 'no fix line'
print(f'  fix-artifacts 在 L{fix_idx + 1}')

cont_idx = None
for i in range(fix_idx, max(0, fix_idx - 60), -1):
    if lines[i].strip() == 'continue':
        cont_idx = i
        break
print(f'  continue 在 L{(cont_idx + 1) if cont_idx is not None else "?"}')

# 造「挪后」版本：把 fix 调用移动到 continue 之后
new_lines = list(lines)
new_lines.insert(cont_idx + 1, lines[fix_idx])
del new_lines[fix_idx]
print(f'  已构造挪后版本')

tmp = tempfile.mkdtemp(prefix='ano2-')
os.makedirs(os.path.join(tmp, 'out'))
io.open(os.path.join(tmp, RUNALL), 'w', encoding='utf-8').write('\n'.join(new_lines))
shutil.copytree('out/_probe/__nonexistent__', os.path.join(tmp, 'x'), dirs_exist_ok=True) if False else None

env = dict(os.environ)
env['PCB_AUTO_ANO_ROOT'] = tmp
r = subprocess.run(['node', os.path.abspath(GATE)], capture_output=True, text=True, env=env)
out = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
print(f'  exit={r.returncode}')
print('  ---- 输出 ----')
for ln in out.split('\n'):
    if ln.strip():
        print('  ' + ln)
shutil.rmtree(tmp, ignore_errors=True)
