"""反向证明 test/gates-degrade-safely.mjs 真的能抓到「退化成空集+通过」的闸门。

这是最要紧的一条反向证明：本闸门的全部价值就是「抓坏闸门」。
如果它抓不到，它就只是一堆自我感觉良好的断言。

四处注入，每处改一个**被判闸门**（不是判闸门自己），看它是否变红：
  ① antenna-coverage：把「designs/ 不存在 ⇒ exit 2」改成 exit 0（假装通过）
  ② slot-keepout-telemetry：把「空集 ⇒ exit 2」改成假
  ③ fabcheck-matrix：把「--baseline 不存在 ⇒ exit 2」改成放行
  ④ 正常态对照：把某个闸门改成永远 exit 2（这样「坏输入退 2」全对但闸门是废的）

④ 特别重要：它验证「坏输入退 2」这类断言有配套的「正常态必须 PASS」，
否则一个永远退 2 的废闸门能骗过全部 ①②③。

⚠ 本脚本第一版在拼 results.append 时少写一个右括号，直接 SyntaxError。
   这类「自己的量具先崩了」的错误在这里记一笔。
"""
import io
import re
import subprocess
import sys

ANSI = re.compile(r'\x1b\[[0-9;]*m')


def run():
    r = subprocess.run(['node', 'test/gates-degrade-safely.mjs'],
                       capture_output=True, text=True)
    return r.returncode, ANSI.sub('', (r.stdout or '') + (r.stderr or ''))


def summarise(code, out):
    fails = [l.strip() for l in out.split('\n') if l.strip().startswith('FAIL')]
    first = fails[0][:70] if fails else '-'
    return 'exit=%s，FAIL 行=%d；例：%s' % (code, len(fails), first)


INJECTIONS = [
    (
        '① antenna-coverage 遇 designs/ 缺失假装通过',
        'test/antenna-coverage.mjs',
        "if (!existsSync(designsDir)) {\n"
        "  console.error('\u73af\u5883\u95ee\u9898\uff1a\u6ca1\u6709 designs/ \u76ee\u5f55');\n"
        "  process.exit(2);\n}",
        "if (!existsSync(designsDir)) {\n"
        "  console.log('ANTENNA-COVERAGE=PASS');\n"
        "  process.exit(0); /* TEMP-BROKEN */\n}",
    ),
    (
        '② slot-keepout 空集假装通过',
        'test/slot-keepout-telemetry.mjs',
        "if (!runs.length) {",
        "if (false) { /* TEMP-BROKEN */",
    ),
    (
        '③ fabcheck-matrix 显式基线不存在时放行',
        'test/fabcheck-matrix.mjs',
        "} else if (baselineArg) {",
        "} else if (false) { /* TEMP-BROKEN */",
    ),
]

results = []

for label, path, old, new in INJECTIONS:
    s = io.open(path, encoding='utf-8').read()
    n = s.count(old)
    if n != 1:
        results.append((label, None, '锚点出现 %d 次，未能注入' % n))
        continue
    io.open(path, 'w', encoding='utf-8').write(s.replace(old, new))
    code, out = run()
    results.append((label, code, summarise(code, out)))
    io.open(path, 'w', encoding='utf-8').write(s)

# ── ④ 永远退 2 的废闸门 ─────────────────────────────────────────────
path = 'test/antenna-coverage.mjs'
s = io.open(path, encoding='utf-8').read()
old4 = "console.log('\\nANTENNA-COVERAGE=PASS  带天线模组的设计全部有显式摆放或已声明');\nprocess.exit(0);"
new4 = "console.log('\\nANTENNA-COVERAGE=PASS');\nprocess.exit(2); /* TEMP-BROKEN 永远退 2 */"
if s.count(old4) == 1:
    io.open(path, 'w', encoding='utf-8').write(s.replace(old4, new4))
    code, out = run()
    results.append(('④ 永远退 2 的废闸门（正常态对照应抓到）', code, summarise(code, out)))
    io.open(path, 'w', encoding='utf-8').write(s)
else:
    results.append(('④ 永远退 2 的废闸门', None, '锚点不唯一=%d，未能注入' % s.count(old4)))

# ── 恢复后必须 PASS ─────────────────────────────────────────────────
code, out = run()
results.append(('恢复后 → PASS', code, 'exit=%s' % code))

print('反向证明：本闸门能不能抓到「坏闸门」')
print('=' * 70)
allok = True
for label, code, detail in results:
    want_red = not label.startswith('恢复后')
    ok = (code == 1) if want_red else (code == 0)
    if not ok:
        allok = False
    print('  %s  %-44s %s' % ('✓' if ok else '✗', label, detail))
print('')
print('本闸门能抓到坏闸门' if allok else '有注入没被抓到 —— 这道闸门是废的')
sys.exit(0 if allok else 1)
