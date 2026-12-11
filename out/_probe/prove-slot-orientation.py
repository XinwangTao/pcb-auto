"""反向证明 slot-orientation：四处注入必须按预期。

① 把某个产物的 holeBox 宽高对调（模拟朝向正确）→ 会打破「100% 不一致」声明 → 应打印告警并 PASS（因为是一致的样本出现）
   —— 这不是「红」，而是「提示复核基线」。所以改测别的：
① 把声明里的 mismatched 改成 0 → 与现状不符 → 判据② 应红
② 让 drillSlots 读到空槽（模拟「文件在但没 G85」）→ comparable 归零 → exit 2
③ 改 PY 指向不存在 → exit 2
④ 破坏遥测名 → exit 2（什么都没核到）

核心要验的是：**任何让「可对照条数」塌成 0 或让读数与声明不符的改动，都不能静默 PASS。**
"""
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile

GATE = 'test/slot-orientation.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
good = io.open(GATE, encoding='utf-8').read()


def run(env_extra=None):
    env = dict(os.environ)
    if env_extra:
        env.update(env_extra)
    r = subprocess.run(['node', GATE], capture_output=True, text=True, env=env)
    out = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
    return r.returncode, out


def inject(subs):
    src = good
    for old, new in subs:
        n = src.count(old)
        if n != 1:
            return None, '锚点出现 %d 次: %r' % (n, old[:60])
        src = src.replace(old, new)
    io.open(GATE, 'w', encoding='utf-8').write(src)
    return True, None


CASES = [
    ('① 声明 mismatched 改成 5（与现状不符）',
     [("  mismatched: 24,\n  agree: 0,", "  mismatched: 5,\n  agree: 0,")], 1),
    ('② 槽解析永不产出（模拟无槽）',
     [("    if (!g) continue;", "    if (true) continue; /* TB */")], 2),
    ('③ 遥测事件名改成不存在',
     [("(e) => e && e.s === 'slotHoleUsed'", "(e) => e && e.s === 'slotHoleUsed_TYPO'")], 2),
]

results = []
for label, subs, want in CASES:
    ok, err = inject(subs)
    if not ok:
        results.append((label, None, want, err))
        io.open(GATE, 'w', encoding='utf-8').write(good)
        continue
    code, out = run()
    results.append((label, code, want, ''))
    io.open(GATE, 'w', encoding='utf-8').write(good)

# ④ PY 指向不存在 → exit 2（不碰文件）
code, out = run({'PCB_AUTO_PYTHON': 'C:\\definitely\\not\\here\\python.exe'})
results.append(('④ PY 路径不存在', code, 2, ''))

# 恢复
code, out = run()
results.append(('恢复后 → PASS', code, 0, ''))
io.open(GATE, 'w', encoding='utf-8').write(good)

print('反向证明：slot-orientation')
print('=' * 80)
allok = True
for label, code, want, err in results:
    ok = (code == want) and not err
    if not ok:
        allok = False
    print('  %s  %-38s exit=%s 期望=%s %s'
          % ('✓' if ok else '✗', label, code, want, err or ''))
print('')
print('四处注入都按预期' if allok else '有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
