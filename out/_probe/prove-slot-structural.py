"""反向证明 slot-keepout-structural —— 全程只碰临时副本，不碰共享的 pipeline3.js。

四处注入：
① 删掉「槽孔是焊盘孔，不是填充图元」的认知注释 → ④ 红（根因解释过期）
② 删掉「只普查、不建禁布区」的决定 → ④ 红（推迟决定的理由丢失）
③ 把 pcb_PrimitiveFill(12) 改成 pcb_PrimitivePad → ④ 红（根因不再成立）
④ 删掉遥测读取 → exit 2（没测成，不是通过）

①②③ 用 PCB_AUTO_PIPE_PATH 指向临时副本；④ 注入闸门自身的副本。
"""
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/slot-keepout-structural.mjs'
PIPE = 'scripts/pipeline3.js'
ANSI = re.compile(r'\x1b\[[0-9;]*m')

gate_good = io.open(GATE, encoding='utf-8').read()
pipe_good = io.open(PIPE, encoding='utf-8').read()

tmpdir = tempfile.mkdtemp(prefix='slot-proof-')
pipe_tmp = os.path.join(tmpdir, 'pipeline3.copy.js')
shutil.copyfile(PIPE, pipe_tmp)


def run(env_extra=None, cwd='.'):
    env = dict(os.environ)
    if env_extra:
        env.update(env_extra)
    r = subprocess.run(['node', os.path.abspath(GATE)], capture_output=True, text=True,
                       env=env, cwd=cwd)
    out = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
    return r.returncode, out


def inject_pipe(old, new):
    """往临时副本里注入，返回是否成功。"""
    base = io.open(pipe_tmp, encoding='utf-8').read()
    n = base.count(old)
    if n != 1:
        return False
    io.open(pipe_tmp, 'w', encoding='utf-8').write(base.replace(old, new))
    return True


def restore_pipe():
    shutil.copyfile(PIPE, pipe_tmp)


results = []

# ①②③：注入临时副本
CASES = [
    ('① 删掉「槽孔是焊盘孔」的认知注释', '槽孔是焊盘孔，不是填充图元', ''),
    ('② 删掉「只普查、不建禁布区」的决定', '只普查、不建禁布区', '(已删除)'),
    ('③ 把 Fill(12) 改成 Pad（根因不再成立）',
     'pcb_PrimitiveFill.getAllPrimitiveId(12)', 'pcb_PrimitivePad.getAllPrimitiveId(12)'),
]
for label, old, new in CASES:
    restore_pipe()
    if not inject_pipe(old, new):
        results.append((label, None, '锚点不唯一，未能注入'))
        continue
    code, out = run({'PCB_AUTO_PIPE_PATH': pipe_tmp})
    results.append((label, code, 'exit=%s 期望=1' % code))
restore_pipe()

# ④：注入闸门自身副本（放在 test/ 同目录，保证相对路径解析一致）
gate_copy = 'test/_tmp-slot-proof-copy.mjs'
io.open(gate_copy, 'w', encoding='utf-8').write(gate_good.replace(
    "  const ev = (lg.entries || []).find((e) => e && e.s === 'slotKeepout');",
    "  const ev = null; /* TB */"))
r = subprocess.run(['node', gate_copy], capture_output=True, text=True)
code4 = r.returncode
results.append(('④ 删掉遥测读取 → 应 exit 2', code4, 'exit=%s 期望=2' % code4))
os.remove(gate_copy)

# 恢复后
code, out = run()
results.append(('恢复后 → PASS', code, 'exit=%s 期望=0' % code))

shutil.rmtree(tmpdir, ignore_errors=True)

print('反向证明：slot-keepout-structural（只碰临时副本）')
print('=' * 78)
allok = True
for label, code, detail in results:
    want = 0 if label.startswith('恢复后') else (2 if label.startswith('④') else 1)
    ok = (code == want)
    if not ok:
        allok = False
    print('  %s  %-40s %s' % ('✓' if ok else '✗', label, detail))
print('')
print('四处注入都按预期，共享文件未被触碰' if allok else '有注入未按预期')
sys.exit(0 if allok else 1)
