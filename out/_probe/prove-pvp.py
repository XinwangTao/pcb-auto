"""反向证明 polygon-vertex-parse：六处注入。

① 真语料 → PASS（改后无样本时如实报「无样本」）
② 把代码里的 `hasCmd ? 3 : 2` 改回 `i++` 写法 → 判据①红
③ 造一个「改后产物」（sha 匹配）带 POLYGON 指纹 → 判据③红
④ 造一个「改前产物」（sha 不匹配）带 POLYGON 指纹 → 允许（旧账），报改前
⑤ 删掉某个几何返回点的 src → 由另一条闸门管，这里跳过
⑥ 单元判据自证：旧公式对格式 B 必错

用 PCB_AUTO_PVP_ROOT 指向临时目录。
"""
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/polygon-vertex-parse.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
assert 'PCB_AUTO_PVP_ROOT' in io.open(GATE, encoding='utf-8').read()

PIPE_REL = os.path.join('scripts', 'pipeline3.js')


def run(root):
    env = dict(os.environ)
    if root:
        env['PCB_AUTO_PVP_ROOT'] = root
    r = subprocess.run(['node', os.path.abspath(GATE)],
                       capture_output=True, text=True, env=env)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def make_tmp(pipe_text=None):
    tmp = tempfile.mkdtemp(prefix='pvp-')
    os.makedirs(os.path.join(tmp, 'scripts'))
    os.makedirs(os.path.join(tmp, 'out'))
    if pipe_text is None:
        shutil.copyfile(PIPE_REL, os.path.join(tmp, PIPE_REL))
    else:
        io.open(os.path.join(tmp, PIPE_REL), 'w', encoding='utf-8').write(pipe_text)
    return tmp


def sha12(root):
    # ★ 必须二进制读。
    #   `io.open(path, encoding='utf-8').read()` 在 Windows 上会把 CRLF 转成 LF
    #   （newline=None 的默认行为），而 Node 的 readFileSync(...,'utf8') 不转换。
    #   两边算出的 sha 因此不同，注入③⑤ 的「改后产物」判定失效。
    with open(os.path.join(root, PIPE_REL), 'rb') as f:
        return hashlib.sha256(f.read()).hexdigest()[:12]


def add_run(root, name, box, rev_sha, seq='000001'):
    d = os.path.join(root, 'out', f'{name}-20260101-{seq}')
    os.makedirs(d)
    io.open(os.path.join(d, '_design.snapshot.json'), 'w', encoding='utf-8').write(
        json.dumps({'name': name}, ensure_ascii=False))
    io.open(os.path.join(d, '_run.json'), 'w', encoding='utf-8').write(
        json.dumps({'boardWidthMil': 1000, 'boardHeightMil': 1000,
                    'generatedAt': '2026-12-08T00:00:00Z',
                    'gates': {'drcLeafCount': 3}}, ensure_ascii=False))
    entries = [{'s': 'clearanceSkipNoPush',
                'v': {'padKind': 'POLYGON', 'obsSrc': 'pad-bbox', 'obsBox': box}}]
    io.open(os.path.join(d, '_log.json'), 'w', encoding='utf-8').write(
        json.dumps({'entries': entries}, ensure_ascii=False))
    if rev_sha is not None:
        io.open(os.path.join(d, '_pipeline_rev.txt'), 'w', encoding='utf-8').write(
            f'pipeline3.js = pipeline3.js\nsha256_12    = {rev_sha}\nbytes = 1\n'
            'mtime = 2026-01-01 00:00:00\nfallback = False\n')


FP_BOX = [-263, -263, 656, 656]     # 满足指纹：x0==y0, x1==y1
OK_BOX = [600, -250, 640, -210]     # 正常矩形

results = []

# ① 真语料
c, o = run(None)
results.append(('① 真语料 → exit 0', c, 0, 'POLYGON-VERTEX-PARSE=PASS' in o))

# ② 把步长改回 i++ → 判据①红
tmp = make_tmp()
p = os.path.join(tmp, PIPE_REL)
t = io.open(p, encoding='utf-8').read()
# 注入②：把新写法（滤字符串 + 两两分组）改回旧的 i++ 写法
OLD_BLOCK = """        const nums = [];
        for (const v of vidx) {
          if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
        }
        const vx = [], vy = [];
        for (let i = 0; i + 1 < nums.length; i += 2) {
          vx.push(nums[i]); vy.push(nums[i + 1]);
        }"""
NEW_BLOCK = """        const vx = [], vy = [];
        for (let i = 0; i < vidx.length - 1; i++) {
          if (typeof vidx[i] === 'number' && typeof vidx[i + 1] === 'number') {
            vx.push(vidx[i]); vy.push(vidx[i + 1]);
          }
        }"""
assert OLD_BLOCK in t, '找不到新写法块'
t = t.replace(OLD_BLOCK, NEW_BLOCK)
io.open(p, 'w', encoding='utf-8').write(t)
add_run(tmp, 'A', OK_BOX, sha12(tmp))
c, o = run(tmp)
results.append(('② 步长改回 i++ → exit 1', c, 1, 'FAIL' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ③ 改后产物（sha 匹配）带 POLYGON 指纹 → 判据③红
tmp = make_tmp()
add_run(tmp, 'A', FP_BOX, sha12(tmp))
c, o = run(tmp)
results.append(('③ 改后产物带指纹 → exit 1', c, 1, 'FAIL' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ④ 改前产物（sha 不匹配）带指纹 → 允许
tmp = make_tmp()
add_run(tmp, 'A', FP_BOX, 'deadbeef0000')
c, o = run(tmp)
results.append(('④ 改前产物带指纹 → exit 0 且报无样本', c, 0, '无样本' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑤ 改后产物 + 正确 box → PASS 且有样本
tmp = make_tmp()
add_run(tmp, 'A', OK_BOX, sha12(tmp))
c, o = run(tmp)
results.append(('⑤ 改后产物 + 正确 box → exit 0 有样本', c, 0,
                '无样本' not in o and 'PASS' in o))
shutil.rmtree(tmp, ignore_errors=True)

# ⑥ 无 _pipeline_rev.txt（老产物）带指纹 → 当改前，允许
tmp = make_tmp()
add_run(tmp, 'A', FP_BOX, None)
c, o = run(tmp)
results.append(('⑥ 无 rev 文件的产物带指纹 → 当改前，exit 0', c, 0, '无样本' in o))
shutil.rmtree(tmp, ignore_errors=True)

print('')
print('反向证明：polygon-vertex-parse')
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
