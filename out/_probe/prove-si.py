r"""反向证明 structural-infeasibility：六处注入。

① 真语料 → PASS
② 造一条 leg < need 的记录 → 计入结构性无解
③ 造一条 leg >= need 的记录 → 计入长度不足
④ 造一条缺 legA/legB 的记录 → 单独记账，不进任何一类
⑤ 空 out/ → exit 2
⑥ --dir 指向不存在的产物 → exit 2
"""
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = os.path.abspath('test/structural-infeasibility.mjs')
ANSI = re.compile(r'\x1b\[[0-9;]*m')
assert 'PCB_AUTO_SI_ROOT' in io.open(GATE, encoding='utf-8').read()


def run(root, extra=None):
    env = dict(os.environ)
    if root:
        env['PCB_AUTO_SI_ROOT'] = root
    r = subprocess.run(['node', GATE] + (extra or []), capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp():
    tmp = tempfile.mkdtemp(prefix='si-')
    os.makedirs(os.path.join(tmp, 'out'))
    return tmp


def add_dir(root, name, recs):
    d = os.path.join(root, 'out', f'{name}-20260101-000001')
    os.makedirs(d)
    entries = [{'s': 'clearanceSkipTooShort', 'v': v} for v in recs]
    io.open(os.path.join(d, '_log.json'), 'w', encoding='utf-8').write(
        json.dumps({'entries': entries}, ensure_ascii=False))
    return d


def rec(line, legA, legB, need=6, ln=10.0, push=8.0, why=None):
    r = {'line': line, 'net': '5V', 'len': ln, 'push': push, 'need': need, 'cur': 0}
    if legA is not None:
        r['legA'] = legA
    if legB is not None:
        r['legB'] = legB
    r['why'] = why if why is not None else 'len < push*4 且两条端桩也达不到 NEED（几何不允许）'
    return r


results = []

# ① 真语料
c, o = run(None)
results.append(('① 真语料 → exit 0', c, 0, 'STRUCTURAL-INEASIBILITY=PASS' in o))

# ② 一条结构性无解
tmp = make_tmp()
add_dir(tmp, 'A', [rec('aaaa0001', 2.0, 18.0)])
c, o = run(tmp)
ok2 = '结构性无解（腿 < need' in o and '1 = 100.0%' in o
results.append(('② leg<need → 结构性无解 1/1', c, 0, ok2))
shutil.rmtree(tmp, ignore_errors=True)

# ③ 一条长度不足
tmp = make_tmp()
add_dir(tmp, 'A', [rec('aaaa0002', 20.0, 22.0)])
c, o = run(tmp)
ok3 = '只是长度不足（腿 >= need' in o and '1 = 100.0%' in o
results.append(('③ leg>=need → 长度不足 1/1', c, 0, ok3))
shutil.rmtree(tmp, ignore_errors=True)

# ④ 缺 leg → 单独记账
tmp = make_tmp()
add_dir(tmp, 'A', [rec('aaaa0003', None, None, why='len < push*4，平移到障碍物另一侧会扯断与两端焊盘的连接')])
c, o = run(tmp)
ok4 = ('缺 legA/legB: 1 条' in o and '旧放弃分支 1' in o
       and '已被排除在两类之外' in o and c == 0)
results.append(('④ 缺 leg → 单独记账不进任何一类', c, 0, ok4))
shutil.rmtree(tmp, ignore_errors=True)

# ⑤ 空 out/ → exit 2
tmp = make_tmp()
c, o = run(tmp)
results.append(('⑤ 空 out/ → exit 2', c, 2, '没测成' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑥ --dir 不存在 → exit 2
tmp = make_tmp()
add_dir(tmp, 'A', [rec('aaaa0004', 2.0, 18.0)])
c, o = run(tmp, ['--dir', 'NONEXISTENT'])
results.append(('⑥ --dir 不存在 → exit 2', c, 2, '找不到产物' in o))
shutil.rmtree(tmp, ignore_errors=True)

print('')
print('反向证明：structural-infeasibility')
print('=' * 92)
allok = True
for label, code, want, extra in results:
    ok = (code == want) and extra
    if not ok:
        allok = False
    print('  %s  %-44s exit=%-3s 期望=%-3s 输出符合=%s'
          % ('✓' if ok else '✗', label, code, want, extra))
print('')
print('六处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
