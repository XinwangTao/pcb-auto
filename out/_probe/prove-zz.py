"""反向证明 drc-zero-zero：三个对照。

A. 分类塌陷（clean 放宽到 leaves===0，与 zz 完全重叠）→ 期望 exit 1
   验「划分不变量能抓住塌陷」。
B. 同样的塌陷 + 把不变量的 exit(1) 降级为只打印 → 期望 exit 0
   与 A 形成对照，证明**不变量是抓住塌陷的唯一防线**，
   而不是别的东西碰巧抓住了它。
C. 系统级声明的 denominator 改成 0 → 不应崩（除零检查）。

每个注入支持多处替换（list of (old, new)）。
"""
import io
import re
import subprocess
import sys

P = 'test/drc-zero-zero.mjs'
ANSI = re.compile(r'\x1b\[[0-9;]*m')
good = io.open(P, encoding='utf-8').read()


def run():
    r = subprocess.run(['node', P], capture_output=True, text=True)
    out = ANSI.sub('', (r.stdout or '') + (r.stderr or ''))
    return r.returncode, out


# 先确认所有锚点唯一，避免跑到一半才发现锚点不匹配
COLLAPSE = ("const clean = rows.filter((r) => r.leaves === 0 && r.total > 0);",
            "const clean = rows.filter((r) => r.leaves === 0); /* TB */")
# 不变量块里的退出：从 problems.length 判到 process.exit(1)
INVAR_EXIT = ("    process.exit(1);", "    /* TB: 不退出，只打印 */")

INJ = [
    ('A 分类塌陷（clean 与 zz 重叠）', [COLLAPSE], 1),
    ('B 塌陷 + 关掉不变量退出', [COLLAPSE, INVAR_EXIT], 0),
    ('C 分母改成 0',
     [("  denominator: 247,          // 带 drc 计数的产物数",
       "  denominator: 0,            // TB")], 0),
]

# 前置：所有锚点必须唯一
for label, subs, _ in INJ:
    for old, _ in subs:
        n = good.count(old)
        if n != 1:
            print('✗ 锚点不唯一（%s）：出现 %d 次: %r' % (label, n, old[:60]))
            sys.exit(2)

results = []
for label, subs, want in INJ:
    src = good
    for old, new in subs:
        src = src.replace(old, new)
    io.open(P, 'w', encoding='utf-8').write(src)
    code, out = run()
    crashed = ('TypeError' in out) or ('RangeError' in out) or ('SyntaxError' in out)
    results.append((label, code, want, crashed))
    io.open(P, 'w', encoding='utf-8').write(good)

io.open(P, 'w', encoding='utf-8').write(good)
code, out = run()
results.append(('恢复后 → PASS', code, 0, False))

print('反向证明：drc-zero-zero')
print('=' * 78)
allok = True
for label, code, want, crashed in results:
    ok = (code == want) and not crashed
    if not ok:
        allok = False
    print('  %s  %-38s exit=%s 期望=%s 异常=%s'
          % ('✓' if ok else '✗', label, code, want, crashed))
print('')
if allok:
    print('A 抓住塌陷、B 证明不变量是唯一防线、C 不崩、恢复后 PASS')
else:
    print('有注入未按预期 —— 那些断言是假的')
sys.exit(0 if allok else 1)
